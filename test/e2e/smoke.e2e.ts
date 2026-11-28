import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { pluginId, reloadPlugin } from './load';

async function setPro(on: boolean): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, value) => {
			interface Pro {
				opts: { http: unknown };
				refreshNow(): Promise<void>;
				signOut(): void;
			}
			const p = (app as unknown as { plugins: { plugins: Record<string, { pro: Pro }> } }).plugins.plugins[id]!;
			if (!value) {
				p.pro.signOut();
				return;
			}
			const reply = {
				status: 200,
				json: {
					data: {
						viewer: { login: 'demo-reader' },
						user: {
							sponsorshipForViewerAsSponsor: {
								isActive: true,
								isOneTimePayment: false,
								tier: { name: '$5 a month', monthlyPriceInCents: 500 },
							},
						},
					},
				},
			};
			p.pro.opts.http = () => Promise.resolve(reply);
			app.secretStorage.setSecret(`${id}-github-token`, `gho_${'0'.repeat(36)}`);
			await p.pro.refreshNow();
		},
		pluginId,
		on,
	);
}

describe(`${pluginId} smoke test`, function () {
	it('is enabled and reloads with no console errors', async function () {
		const state = await reloadPlugin(pluginId);
		expect(state).toEqual({ enabled: true, reloaded: true, errors: [] });
	});

	it('runs Free mass tag rename with preview and atomic vault.process write preserving code blocks', async function () {
		await setPro(false);
		const notePath = 'Projects/FreeTagNote.md';
		await obsidianPage.write(
			notePath,
			'---\ntags:\n  - draft\n---\n# Free note\nReview #draft now.\n```md\n#draft inside code\n```\n',
		);

		await browser.executeObsidianCommand(`${pluginId}:mass-tag-action`);
		await browser.$('.modal.tmm-action-modal').waitForExist({ timeout: 5000 });

		await browser.execute(() => {
			const modal = document.querySelector('.modal.tmm-action-modal');
			if (!modal) return;
			const inputs = Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="text"]'));
			if (inputs[0]) {
				inputs[0].value = 'Projects';
				inputs[0].dispatchEvent(new Event('input'));
			}
			if (inputs[1]) {
				inputs[1].value = 'draft';
				inputs[1].dispatchEvent(new Event('input'));
			}
			if (inputs[2]) {
				inputs[2].value = 'review';
				inputs[2].dispatchEvent(new Event('input'));
			}
			const btns = Array.from(modal.querySelectorAll<HTMLButtonElement>('button'));
			btns.find((b) => b.textContent === 'Preview changes')?.click();
		});

		await browser.waitUntil(
			async () =>
				browser.execute(() =>
					(document.querySelector('.modal.tmm-action-modal .tmm-preview')?.textContent ?? '').includes(
						'Projects/FreeTagNote.md',
					),
				),
			{ timeout: 5000, timeoutMsg: 'expected preview list to include Projects/FreeTagNote.md' },
		);

		await browser.execute(() => {
			const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal.tmm-action-modal button'));
			btns.find((b) => b.textContent === 'Apply batch')?.click();
		});
		await browser.$('.modal.tmm-action-modal').waitForExist({ timeout: 5000, reverse: true });

		await browser.waitUntil(
			async () => {
				const content = await obsidianPage.read(notePath);
				return (
					content.includes('  - review') &&
					content.includes('Review #review now.') &&
					content.includes('#draft inside code')
				);
			},
			{ timeout: 5000, timeoutMsg: 'expected Free mass rename to update note while preserving code block' },
		);
	});

	it('runs Pro nested hierarchy refactor with dry-run diff preview and 1-click atomic undo', async function () {
		await setPro(true);
		const targetPath = 'Projects/HierarchyTarget.md';
		const origContent = '---\ntags:\n  - project/alpha\n---\n# Hierarchy\nTrack #project/alpha/specs here.\n';
		await obsidianPage.write(targetPath, origContent);

		await browser.executeObsidianCommand(`${pluginId}:refactor-tag-hierarchy`);
		await browser.$('.modal.tmm-refactor-modal').waitForExist({ timeout: 5000 });

		await browser.execute(() => {
			const modal = document.querySelector('.modal.tmm-refactor-modal');
			if (!modal) return;
			const inputs = Array.from(modal.querySelectorAll<HTMLInputElement>('input[type="text"]'));
			if (inputs[0]) {
				inputs[0].value = 'Projects';
				inputs[0].dispatchEvent(new Event('input'));
			}
			if (inputs[1]) {
				inputs[1].value = 'project';
				inputs[1].dispatchEvent(new Event('input'));
			}
			if (inputs[2]) {
				inputs[2].value = 'archive/2026';
				inputs[2].dispatchEvent(new Event('input'));
			}
			const btns = Array.from(modal.querySelectorAll<HTMLButtonElement>('button'));
			btns.find((b) => b.textContent === 'Dry-run diff preview')?.click();
		});

		await browser.waitUntil(
			async () =>
				browser.execute(() => Boolean(document.querySelector('.modal.tmm-refactor-modal .tmm-diff-grid'))),
			{ timeout: 5000, timeoutMsg: 'expected side-by-side diff preview to render' },
		);

		const diffText = await browser.execute(
			() => document.querySelector('.modal.tmm-refactor-modal .tmm-diff-list')?.textContent ?? '',
		);
		expect(diffText).toContain('Projects/HierarchyTarget.md');
		expect(diffText).toContain('archive/2026/alpha');

		await browser.execute(() => {
			const btns = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal.tmm-refactor-modal button'));
			btns.find((b) => b.textContent === 'Apply refactor')?.click();
		});
		await browser.$('.modal.tmm-refactor-modal').waitForExist({ timeout: 5000, reverse: true });

		await browser.waitUntil(
			async () => (await obsidianPage.read(targetPath)).includes('#archive/2026/alpha/specs'),
			{ timeout: 5000, timeoutMsg: 'expected hierarchy refactor to update nested tag' },
		);

		await browser.executeObsidianCommand(`${pluginId}:undo-last-tag-batch`);
		await browser.waitUntil(
			async () => (await obsidianPage.read(targetPath)) === origContent,
			{ timeout: 5000, timeoutMsg: 'expected undo to restore original note content' },
		);

		await setPro(false);
	});

	it('opens the settings tab and renders controls cleanly without error', async function () {
		const settingsCheck = await browser.executeObsidian(async ({ app }, id) => {
			interface SettingApi {
				open(): void;
				openTabById(tabId: string): void;
				close(): void;
			}
			const setting = (app as unknown as { setting: SettingApi }).setting;
			const errors: string[] = [];
			const originalError = console.error;
			console.error = (...args: unknown[]) => {
				errors.push(args.map(String).join(' '));
				originalError(...args);
			};
			try {
				setting.open();
				setting.openTabById(id);
				await new Promise((r) => setTimeout(r, 350));
				const content = activeDocument.querySelector<HTMLElement>(
					'.modal.mod-settings .vertical-tab-content, .vertical-tab-content',
				);
				const text = content?.textContent ?? '';
				const controls = content?.querySelectorAll('input, select, button, .checkbox-container').length ?? 0;
				return {
					hasContent: Boolean(content),
					hasFolderSetting: text.includes('Default folder prefix'),
					hasStatusBarSetting: text.includes('Show status bar summary'),
					hasActionSection: text.includes('Mass add, rename, or delete a tag'),
					hasProSection: text.includes('Pro'),
					controlsCount: controls,
					errors,
				};
			} finally {
				console.error = originalError;
				setting.close();
			}
		}, pluginId);

		expect(settingsCheck.hasContent).toBe(true);
		expect(settingsCheck.hasFolderSetting).toBe(true);
		expect(settingsCheck.hasStatusBarSetting).toBe(true);
		expect(settingsCheck.hasActionSection).toBe(true);
		expect(settingsCheck.hasProSection).toBe(true);
		expect(settingsCheck.controlsCount).toBeGreaterThanOrEqual(4);
		expect(settingsCheck.errors).toEqual([]);
	});
});
