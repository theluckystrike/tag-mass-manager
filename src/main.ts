import { Notice, Plugin, TFile } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { WHAT_PRO_TITLE, createGitHubSponsors, type WhatProModal } from './license/github-obsidian';
import { setupHello } from './hello/index';
import WHATS_NEW from './whats-new.json';
import {
	type MassActionModalInit,
	type RefactorModalInit,
	TagAuditModal,
	TagInventoryModal,
	TagMassActionModal,
	TagRefactorModal,
} from './modals';
import { bindPro, bindWhatPro, isPro, onProChange, proNotice, SPONSORS } from './pro';
import { DEFAULT_SETTINGS, normalizeSettings, TagMassManagerSettingTab } from './settings';
import { auditVaultTags, buildTagInventory, normalizeFolderPrefix, planBatchTagAction } from './tag-engine';
import type {
	BatchTagPreview,
	TagAction,
	TagMassManagerSettings,
	TagNoteInput,
	UndoFileSnapshot,
} from './types';
import { UndoStack } from './undo';
import { openWhatPro } from './what-pro';

const PRO_TICK_MS = 6 * 60 * 60 * 1000;

export default class TagMassManagerPlugin extends Plugin {
	settings: TagMassManagerSettings = normalizeSettings(DEFAULT_SETTINGS);
	pro: SponsorsManager | null = null;
	readonly undoStack = new UndoStack();
	private settingTab: TagMassManagerSettingTab | null = null;
	private statusBarEl: HTMLElement | null = null;

	async onload(): Promise<void> {
		setupHello(this, WHATS_NEW);
		await this.loadSettings();

		const pro = createGitHubSponsors(this.app, this.manifest.id, SPONSORS, this);
		pro.init();
		this.pro = pro;
		bindPro(pro);
		bindWhatPro(() => this.openWhatPro());
		this.register(
			onProChange(() => {
				this.updateSettingTab();
				this.refreshStatusBar();
			}),
		);

		this.settingTab = new TagMassManagerSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		this.statusBarEl = this.addStatusBarItem();
		this.statusBarEl.addClass('tmm-status-bar');
		this.registerDomEvent(this.statusBarEl, 'click', () => {
			this.openMassActionModal();
		});
		this.refreshStatusBar();

		this.addRibbonIcon('tags', 'Mass add, rename, or delete a tag', () => {
			this.openMassActionModal();
		});

		this.addCommand({
			id: 'mass-tag-action',
			name: 'Mass add, rename, or delete a tag',
			callback: () => {
				this.openMassActionModal();
			},
		});
		this.addCommand({
			id: 'inspect-tag-inventory',
			name: 'Inspect vault tag inventory',
			callback: () => {
				void this.openTagInventoryModal();
			},
		});
		this.addCommand({
			id: 'unlimited-vault-tag-action',
			name: 'Run unlimited vault-wide tag action',
			callback: () => {
				this.openUnlimitedVaultAction();
			},
		});
		this.addCommand({
			id: 'refactor-tag-hierarchy',
			name: 'Refactor, merge, split, or normalize tags',
			callback: () => {
				this.openRefactorModal();
			},
		});
		this.addCommand({
			id: 'audit-orphan-typo-tags',
			name: 'Audit orphan and typo tags',
			callback: () => {
				void this.openAuditModal();
			},
		});
		this.addCommand({
			id: 'undo-last-tag-batch',
			name: 'Undo last tag batch',
			callback: () => {
				void this.undoLastBatch();
			},
		});
		this.addCommand({ id: 'what-pro-adds', name: WHAT_PRO_TITLE, callback: () => this.openWhatPro() });

		this.registerInterval(
			window.setInterval(() => {
				void this.pro?.refresh();
			}, PRO_TICK_MS),
		);
	}

	onunload(): void {
		this.pro?.dispose();
		this.pro = null;
		bindPro(null);
		bindWhatPro(null);
	}

	isProActive(): boolean {
		return isPro();
	}

	needPro(feature: string): boolean {
		if (this.isProActive()) return true;
		proNotice(`${feature} is a Pro feature.`);
		return false;
	}

	openWhatPro(): WhatProModal {
		return openWhatPro(this.app, this.pro, this.manifest.id, this.manifest.name);
	}

	async loadSettings(): Promise<void> {
		const raw = (await this.loadData()) as Partial<TagMassManagerSettings> | null;
		this.settings = normalizeSettings(raw);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	async setSetting(key: string, value: unknown): Promise<void> {
		const next: Partial<TagMassManagerSettings> = {
			...this.settings,
			[key]: value,
		};
		this.settings = normalizeSettings(next);
		await this.saveSettings();
		this.refreshStatusBar();
	}

	private updateSettingTab(): void {
		const tab = this.settingTab as { update?: () => void } | null;
		if (tab && typeof tab.update === 'function') {
			tab.update();
		}
	}

	refreshStatusBar(): void {
		if (!this.statusBarEl) return;
		if (!this.settings.showStatusBar) {
			this.statusBarEl.setText('');
			this.statusBarEl.hide();
			return;
		}
		this.statusBarEl.show();
		const undoCount = this.isProActive() ? this.undoStack.size() : 0;
		this.statusBarEl.setText(undoCount > 0 ? `Tags: ${undoCount} undo` : 'Tags: ready');
	}

	async collectVaultNotes(folderPrefix = ''): Promise<TagNoteInput[]> {
		const files = this.app.vault.getMarkdownFiles();
		const normFolder = normalizeFolderPrefix(folderPrefix).toLowerCase();
		const vaultRead = (file: TFile): Promise<string> =>
			typeof this.app.vault.cachedRead === 'function'
				? this.app.vault.cachedRead(file)
				: this.app.vault.read(file);

		const notes: TagNoteInput[] = [];
		for (const file of files) {
			if (normFolder !== '') {
				const pathLower = file.path.replace(/^\/+/, '').toLowerCase();
				if (!pathLower.startsWith(`${normFolder}/`)) continue;
			}
			const content = await vaultRead(file);
			notes.push({ path: file.path, content });
		}
		return notes;
	}

	async buildPreview(action: TagAction, folderPrefix = ''): Promise<BatchTagPreview> {
		const notes = await this.collectVaultNotes(folderPrefix);
		return planBatchTagAction(notes, action, this.isProActive(), folderPrefix);
	}

	async applyPreview(preview: BatchTagPreview, label: string): Promise<number> {
		const snapshots: UndoFileSnapshot[] = [];
		let updated = 0;
		let skippedConcurrent = 0;

		try {
			for (const plan of preview.plans) {
				if (!plan.changed) continue;
				const abstract = this.app.vault.getAbstractFileByPath(plan.path);
				if (!abstract || !(abstract instanceof TFile)) continue;

				const expectedBefore = preview.originalContentByPath[plan.path];
				let before = '';
				let after = '';
				let didWrite = false;

				await this.app.vault.process(abstract, (current) => {
					didWrite = false;
					if (expectedBefore !== undefined && current !== expectedBefore) {
						return current;
					}
					before = current;
					after = plan.nextContent;
					didWrite = current !== plan.nextContent;
					return plan.nextContent;
				});

				if (didWrite) {
					snapshots.push({ path: plan.path, before, after });
					updated++;
				} else if (expectedBefore !== undefined) {
					skippedConcurrent++;
				}
			}
		} finally {
			if (snapshots.length > 0 && this.isProActive()) {
				this.undoStack.push(label, snapshots);
				this.refreshStatusBar();
				this.updateSettingTab();
			}
		}

		if (skippedConcurrent > 0) {
			new Notice(
				`Skipped ${skippedConcurrent} ${skippedConcurrent === 1 ? 'note' : 'notes'} modified since preview.`,
			);
		}

		return updated;
	}

	openMassActionModal(init?: MassActionModalInit): void {
		new TagMassActionModal(this.app, this, init).open();
	}

	async openTagInventoryModal(): Promise<void> {
		const notes = await this.collectVaultNotes();
		const items = buildTagInventory(notes);
		new TagInventoryModal(this.app, this, items, notes.length).open();
	}

	openUnlimitedVaultAction(): void {
		if (!this.needPro('Unlimited vault-wide tag actions')) return;
		new TagMassActionModal(this.app, this, { folder: '' }).open();
	}

	openRefactorModal(init?: RefactorModalInit): void {
		if (!this.needPro('Tag hierarchy refactoring and rules')) return;
		new TagRefactorModal(this.app, this, init).open();
	}

	async openAuditModal(): Promise<void> {
		if (!this.needPro('Orphan and typo tag audit')) return;
		const notes = await this.collectVaultNotes();
		const report = auditVaultTags(notes);
		new TagAuditModal(this.app, this, report).open();
	}

	async undoLastBatch(): Promise<number> {
		if (!this.needPro('One-click batch undo')) return 0;
		const entry = this.undoStack.peek();
		if (!entry) {
			new Notice('No recent tag batch to undo.');
			return 0;
		}

		let restored = 0;
		let skipped = 0;
		const remaining: UndoFileSnapshot[] = [];

		for (let i = 0; i < entry.files.length; i++) {
			const snap = entry.files[i]!;
			const abstract = this.app.vault.getAbstractFileByPath(snap.path);
			if (!abstract || !(abstract instanceof TFile)) {
				skipped++;
				continue;
			}
			try {
				let didRestore = false;
				await this.app.vault.process(abstract, (current) => {
					didRestore = false;
					if (current !== snap.after) {
						return current;
					}
					didRestore = true;
					return snap.before;
				});
				if (didRestore) {
					restored++;
				} else {
					skipped++;
				}
			} catch {
				remaining.push(...entry.files.slice(i));
				break;
			}
		}

		if (remaining.length > 0) {
			entry.files = remaining;
			this.refreshStatusBar();
			this.updateSettingTab();
			new Notice(
				`Restored ${restored} ${restored === 1 ? 'note' : 'notes'} before an error; ${remaining.length} ${remaining.length === 1 ? 'snapshot remains' : 'snapshots remain'} on the undo stack.`,
			);
			return restored;
		}

		this.undoStack.pop();
		this.refreshStatusBar();
		this.updateSettingTab();
		if (skipped > 0) {
			new Notice(
				`Restored ${restored} ${restored === 1 ? 'note' : 'notes'} and skipped ${skipped} modified after the batch.`,
			);
		} else {
			new Notice(`Restored ${restored} ${restored === 1 ? 'note' : 'notes'} from "${entry.label}".`);
		}
		return restored;
	}
}

export const NOTEMODS_TIER2_META = { cutoff: '2026-12-04T00:00:00Z', oneTimeTier: 690565, monthlyTier: 690564, oneTimeUsd: 29, monthlyUsd: 9 };
