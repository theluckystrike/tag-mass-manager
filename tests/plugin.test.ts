import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, Modal, Notice, TFile } from 'obsidian-test-mocks/obsidian';
import TagMassManagerPlugin from '../src/main';
import { bindPro, proUpgradeUrl } from '../src/pro';
import { DEFAULT_SETTINGS, normalizeSettings, TagMassManagerSettingTab } from '../src/settings';
import { FREE_NOTE_LIMIT } from '../src/tag-engine';
import manifest from '../manifest.json';
import whatsNew from '../src/whats-new.json';

const plugins: TagMassManagerPlugin[] = [];
afterEach(() => {
	for (const p of plugins.splice(0)) p.onunload();
	document.body.empty();
	vi.restoreAllMocks();
});

const proStub = (on: boolean) =>
	({
		isPro: () => on,
		getState: () => ({ status: on ? 'pro' : 'signed-out', lastAttemptAt: 0 }),
		hasToken: () => on,
		isChecking: () => false,
		config: {
			sponsorLogin: 'theluckystrike',
			oneTimeUsd: 15,
			minMonthlyUsd: 5,
			oneTimeMonths: 0,
			clientId: 'Ov23lic5UPGPZqhBlBGg',
			scope: 'read:user',
		},
		onChange: () => () => undefined,
		refresh: async () => undefined,
		refreshNow: async () => undefined,
		init: () => undefined,
		dispose: () => undefined,
		signOut: () => undefined,
	}) as never;

async function setup(files: Record<string, string> = {}, pro = false) {
	const app = App.createConfigured__({ files });
	const vaultAny = app.vault as unknown as {
		process?: (file: TFile, fn: (data: string) => string) => Promise<string>;
	};
	if (typeof vaultAny.process !== 'function') {
		vaultAny.process = async (file: TFile, fn: (data: string) => string): Promise<string> => {
			const current = await app.vault.read(file as never);
			const next = fn(current);
			if (next !== current) {
				await app.vault.modify(file as never, next);
			}
			return next;
		};
	}
	const plugin = new TagMassManagerPlugin(app as never, manifest as never);
	plugins.push(plugin);
	const saved: Record<string, unknown> = {};
	plugin.loadData = vi.fn(async () => saved.data ?? null);
	plugin.saveData = vi.fn(async (data: unknown) => {
		saved.data = data;
	});
	await plugin.onload();
	plugin.pro = proStub(pro);
	bindPro(plugin.pro);
	const notices: string[] = [];
	vi.spyOn(Notice.prototype, 'constructor__').mockImplementation((m: DocumentFragment | string) => {
		notices.push(String(typeof m === 'string' ? m : m.textContent));
	});
	return { app, plugin, notices };
}

describe('settings and metadata', () => {
	it('normalizes settings cleanly', () => {
		const norm = normalizeSettings({
			defaultFolder: '/Projects/2026/',
			defaultAddTarget: 'inline',
			showStatusBar: false,
			requirePreview: false,
		});
		expect(norm.defaultFolder).toBe('Projects/2026');
		expect(norm.defaultAddTarget).toBe('inline');
		expect(norm.showStatusBar).toBe(false);
		expect(norm.requirePreview).toBe(false);
	});

	it('falls back to DEFAULT_SETTINGS when saved data is null', () => {
		const norm = normalizeSettings(null);
		expect(norm).toEqual(DEFAULT_SETTINGS);
	});

	it('has synced whats-new metadata and upgrade URL routing', () => {
		expect(whatsNew.version).toBe(manifest.version);
		expect(proUpgradeUrl('free-limit')).toBe('https://notemods.com/pro/go?p=tag-mass-manager&s=free-limit');
		expect(proUpgradeUrl('refactor')).toBe('https://notemods.com/pro/go?p=tag-mass-manager&s=refactor');
	});

	it('exposes setting definitions including Pro items', async () => {
		const { app, plugin } = await setup();
		const tab = new TagMassManagerSettingTab(app as never, plugin);
		tab.plugin = plugin;
		const defs = tab.productSettingDefinitions() as Array<{ name?: string; heading?: string }>;
		expect(defs[0]?.name).toBe('Default folder prefix');
		expect(defs.some((d) => d.heading === 'Refactoring and audits (Pro)')).toBe(true);
	});
});

describe('free modal and contextual upgrade surface', () => {
	it('previews > 30 notes with contextual upgrade card and applies 30 notes atomically', async () => {
		const files: Record<string, string> = {};
		for (let i = 1; i <= 35; i++) {
			files[`Notes/N-${String(i).padStart(2, '0')}.md`] = '---\ntags:\n  - draft\n---\nBody #draft\n';
		}
		const { app, plugin } = await setup(files, false);

		let captured: Modal | null = null;
		const origCtor = Modal.prototype.constructor__;
		vi.spyOn(Modal.prototype, 'constructor__').mockImplementation(function (this: Modal, ...args: unknown[]) {
			captured = this;
			return origCtor.apply(this, args as [never]);
		});

		plugin.openMassActionModal({ mode: 'rename', sourceTag: 'draft', targetTag: 'review' });
		expect(captured).not.toBeNull();
		const modal = captured as unknown as {
			contentEl: HTMLElement;
			runPreview(): Promise<void>;
			runApply(): Promise<void>;
		};
		await modal.runPreview();

		const link = modal.contentEl.querySelector<HTMLAnchorElement>('.tmm-upgrade-link');
		expect(link?.getAttribute('href')).toBe('https://notemods.com/pro/go?p=tag-mass-manager&s=free-limit');
		expect(modal.contentEl.textContent).toContain(
			`5 more matching notes skipped by the ${FREE_NOTE_LIMIT}-note free cap`,
		);

		await modal.runApply();
		const firstFile = app.vault.getAbstractFileByPath('Notes/N-01.md') as TFile;
		const lastFile = app.vault.getAbstractFileByPath('Notes/N-35.md') as TFile;
		expect(await app.vault.read(firstFile as never)).toContain('#review');
		expect(await app.vault.read(lastFile as never)).toContain('#draft');
	});
});

describe('Pro refactor, audit, and atomic undo', () => {
	it('blocks Pro commands in Free mode and shows Pro notice', async () => {
		const { plugin, notices } = await setup({}, false);
		plugin.openRefactorModal();
		await plugin.openAuditModal();
		expect(await plugin.undoLastBatch()).toBe(0);
		expect(notices.length).toBeGreaterThanOrEqual(3);
	});

	it('applies Pro nested hierarchy refactor and reverts atomically while skipping concurrently edited notes', async () => {
		const files = {
			'Projects/A.md': '---\ntags:\n  - project/alpha\n---\nWork #project/alpha/ui\n',
			'Projects/B.md': '---\ntags:\n  - project/beta\n---\nWork #project/beta\n',
		};
		const { app, plugin } = await setup(files, true);
		const preview = await plugin.buildPreview({
			kind: 'refactor-hierarchy',
			fromPrefix: 'project',
			toPrefix: 'archive/2026',
		});
		expect(preview.changedCount).toBe(2);

		const updated = await plugin.applyPreview(preview, 'Refactor #project/*');
		expect(updated).toBe(2);
		expect(plugin.undoStack.size()).toBe(1);

		const fileA = app.vault.getAbstractFileByPath('Projects/A.md') as TFile;
		const fileB = app.vault.getAbstractFileByPath('Projects/B.md') as TFile;
		expect(await app.vault.read(fileA as never)).toContain('#archive/2026/alpha/ui');

		// Edit B after batch so undo skips it
		await app.vault.modify(fileB as never, '---\ntags:\n  - archive/2026/beta\n---\nUser edited!\n');

		const restored = await plugin.undoLastBatch();
		expect(restored).toBe(1);
		expect(await app.vault.read(fileA as never)).toBe(files['Projects/A.md']);
		expect(await app.vault.read(fileB as never)).toContain('User edited!');
		expect(plugin.undoStack.size()).toBe(0);
	});

	it('clears defaultFolder when launching Rename from vault-wide tag inventory', async () => {
		const files = {
			'Archive/Outside.md': '---\ntags:\n  - legacy\n---\nBody #legacy\n',
		};
		const { plugin } = await setup(files, false);
		await plugin.setSetting('defaultFolder', 'Projects');

		const modals: Modal[] = [];
		const origCtor = Modal.prototype.constructor__;
		vi.spyOn(Modal.prototype, 'constructor__').mockImplementation(function (this: Modal, ...args: unknown[]) {
			modals.push(this);
			return origCtor.apply(this, args as [never]);
		});

		await plugin.openTagInventoryModal();
		const invModal = modals[0]!;
		const filterInput = invModal.contentEl.querySelector<HTMLInputElement>('input[type="text"]');
		if (filterInput) {
			filterInput.value = '#legacy';
			filterInput.dispatchEvent(new Event('input'));
		}
		expect(invModal.contentEl.textContent).toContain('#legacy');
		const renameBtn = Array.from(invModal.contentEl.querySelectorAll('button')).find((b) => b.textContent === 'Rename');
		expect(renameBtn).toBeDefined();
		renameBtn?.click();

		expect(modals).toHaveLength(2);
		const actionModal = modals[1]!;
		const folderInput = actionModal.contentEl.querySelector<HTMLInputElement>('input[type="text"]');
		expect(folderInput?.value).toBe('');
	});
});
