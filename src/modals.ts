import { type App, Modal, Notice } from 'obsidian';
import type TagMassManagerPlugin from './main';
import { type ProUpgradeSurface, proUpgradeUrl } from './pro';
import { FREE_NOTE_LIMIT, isValidTag, normalizeFolderPrefix, normalizeTag } from './tag-engine';
import type {
	BatchTagPreview,
	CaseNormalizeMode,
	TagAction,
	TagAuditReport,
	TagInventoryItem,
	TagLocation,
} from './types';

function renderUpgradeCard(
	container: HTMLElement,
	plugin: TagMassManagerPlugin,
	surface: ProUpgradeSurface,
	title: string,
	description: string,
): void {
	const card = container.createDiv({ cls: 'tmm-upgrade-card' });
	card.createDiv({ cls: 'tmm-upgrade-title', text: title });
	card.createEl('p', { cls: 'tmm-upgrade-desc', text: description });
	const actions = card.createDiv({ cls: 'tmm-upgrade-actions' });
	const link = actions.createEl('a', {
		cls: 'tmm-upgrade-link',
		text: 'Upgrade to Pro',
		href: proUpgradeUrl(surface),
	});
	link.setAttr('href', proUpgradeUrl(surface));
	link.setAttr('target', '_blank');
	link.setAttr('rel', 'noopener noreferrer');

	const whatProBtn = actions.createEl('button', { text: 'What Pro adds' });
	whatProBtn.addEventListener('click', () => {
		plugin.openWhatPro();
	});
}

function renderDiffGrid(container: HTMLElement, preview: BatchTagPreview): void {
	const list = container.createDiv({ cls: 'tmm-diff-list' });
	const maxLinesPerNote = 50;
	for (const plan of preview.plans.slice(0, 40)) {
		const item = list.createDiv({ cls: 'tmm-diff-note' });
		item.createDiv({ cls: 'tmm-diff-path', text: plan.path });
		const grid = item.createDiv({ cls: 'tmm-diff-grid' });
		for (const d of plan.diffLines.slice(0, maxLinesPerNote)) {
			const row = grid.createDiv({ cls: `tmm-diff-row tmm-diff-${d.kind}` });
			row.createSpan({ cls: 'tmm-diff-lineno', text: String(d.lineNumber) });
			row.createSpan({ cls: 'tmm-diff-before', text: d.beforeLine || ' ' });
			row.createSpan({ cls: 'tmm-diff-after', text: d.afterLine || ' ' });
		}
		if (plan.diffLines.length > maxLinesPerNote) {
			item.createEl('p', {
				cls: 'tmm-muted',
				text: `Showing first ${maxLinesPerNote} of ${plan.diffLines.length} diff lines.`,
			});
		}
	}
	if (preview.plans.length > 40) {
		list.createEl('p', {
			cls: 'tmm-muted',
			text: `Showing first 40 of ${preview.plans.length} affected notes.`,
		});
	}
}

export interface MassActionModalInit {
	mode?: 'add' | 'rename' | 'delete';
	sourceTag?: string;
	targetTag?: string;
	folder?: string;
}

export class TagMassActionModal extends Modal {
	private readonly plugin: TagMassManagerPlugin;
	private mode: 'add' | 'rename' | 'delete';
	private sourceTag: string;
	private targetTag: string;
	private addTarget: TagLocation;
	private folder: string;
	private preview: BatchTagPreview | null = null;
	private previewEl: HTMLElement | null = null;
	private applyBtn: HTMLButtonElement | null = null;

	constructor(app: App, plugin: TagMassManagerPlugin, init: MassActionModalInit = {}) {
		super(app);
		this.plugin = plugin;
		this.mode = init.mode ?? 'rename';
		this.sourceTag = init.sourceTag ?? '';
		this.targetTag = init.targetTag ?? '';
		this.addTarget = plugin.settings.defaultAddTarget;
		this.folder = init.folder ?? plugin.settings.defaultFolder;
	}

	onOpen(): void {
		this.modalEl.addClass('tmm-action-modal');
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private buildAction(): TagAction | null {
		if (this.mode === 'add') {
			const tag = normalizeTag(this.sourceTag);
			if (!isValidTag(tag)) return null;
			return { kind: 'add', tag, target: this.addTarget };
		}
		if (this.mode === 'rename') {
			const fromTag = normalizeTag(this.sourceTag);
			const toTag = normalizeTag(this.targetTag);
			if (!isValidTag(fromTag) || !isValidTag(toTag)) return null;
			return { kind: 'rename', fromTag, toTag };
		}
		const tag = normalizeTag(this.sourceTag);
		if (!isValidTag(tag)) return null;
		return { kind: 'delete', tag };
	}

	private actionLabel(action: TagAction): string {
		if (action.kind === 'add') return `Add #${action.tag}`;
		if (action.kind === 'rename') return `Rename #${action.fromTag} to #${action.toTag}`;
		if (action.kind === 'delete') return `Delete #${action.tag}`;
		return 'Tag batch';
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.preview = null;

		contentEl.createEl('h2', { text: 'Mass add, rename, or delete a tag' });
		const limitNote = this.plugin.isProActive()
			? 'Pro active: updates unlimited matching notes across your entire vault.'
			: `Free tier: updates up to ${FREE_NOTE_LIMIT} matching notes per batch with live preview and atomic writes.`;
		contentEl.createEl('p', { cls: 'tmm-subtitle', text: limitNote });

		const form = contentEl.createDiv({ cls: 'tmm-form' });

		// Action mode
		const modeRow = form.createDiv({ cls: 'tmm-row' });
		modeRow.createEl('label', { text: 'Action' });
		const modeSel = modeRow.createEl('select');
		modeSel.createEl('option', { value: 'rename', text: 'Rename tag' });
		modeSel.createEl('option', { value: 'add', text: 'Add tag' });
		modeSel.createEl('option', { value: 'delete', text: 'Delete tag' });
		modeSel.value = this.mode;
		modeSel.addEventListener('change', () => {
			const val = modeSel.value;
			this.mode = val === 'add' || val === 'delete' ? val : 'rename';
			this.render();
		});

		// Folder filter
		const folderRow = form.createDiv({ cls: 'tmm-row' });
		folderRow.createEl('label', { text: 'Folder prefix (optional)' });
		const folderInput = folderRow.createEl('input', {
			type: 'text',
			placeholder: 'Leave empty for entire vault',
			value: this.folder,
		});
		folderInput.addEventListener('input', () => {
			this.folder = folderInput.value;
			this.invalidatePreview();
		});

		// Source / primary tag
		const tagRow = form.createDiv({ cls: 'tmm-row' });
		tagRow.createEl('label', {
			text: this.mode === 'add' ? 'Tag to add' : this.mode === 'rename' ? 'Existing tag' : 'Tag to delete',
		});
		const sourceInput = tagRow.createEl('input', {
			type: 'text',
			placeholder: 'project/draft',
			value: this.sourceTag,
		});
		sourceInput.addEventListener('input', () => {
			this.sourceTag = sourceInput.value;
			this.invalidatePreview();
		});

		// Target tag (rename only)
		if (this.mode === 'rename') {
			const targetRow = form.createDiv({ cls: 'tmm-row' });
			targetRow.createEl('label', { text: 'New tag' });
			const targetInput = targetRow.createEl('input', {
				type: 'text',
				placeholder: 'project/review',
				value: this.targetTag,
			});
			targetInput.addEventListener('input', () => {
				this.targetTag = targetInput.value;
				this.invalidatePreview();
			});
		}

		// Add target (add only)
		if (this.mode === 'add') {
			const locRow = form.createDiv({ cls: 'tmm-row' });
			locRow.createEl('label', { text: 'Add location' });
			const locSel = locRow.createEl('select');
			locSel.createEl('option', { value: 'frontmatter', text: 'YAML frontmatter tags' });
			locSel.createEl('option', { value: 'inline', text: 'Inline at end of note' });
			locSel.value = this.addTarget;
			locSel.addEventListener('change', () => {
				this.addTarget = locSel.value === 'inline' ? 'inline' : 'frontmatter';
				this.invalidatePreview();
			});
		}

		const actions = contentEl.createDiv({ cls: 'tmm-actions' });
		const previewBtn = actions.createEl('button', { text: 'Preview changes' });
		previewBtn.addEventListener('click', () => {
			void this.runPreview();
		});

		this.applyBtn = actions.createEl('button', { cls: 'mod-cta', text: 'Apply batch' });
		this.applyBtn.disabled = this.plugin.settings.requirePreview;
		this.applyBtn.addEventListener('click', () => {
			void this.runApply();
		});

		this.previewEl = contentEl.createDiv({ cls: 'tmm-preview' });
	}

	private invalidatePreview(): void {
		this.preview = null;
		if (this.previewEl) this.previewEl.empty();
		if (this.applyBtn) this.applyBtn.disabled = this.plugin.settings.requirePreview;
	}

	async runPreview(): Promise<void> {
		const action = this.buildAction();
		if (!action) {
			new Notice('Enter a valid tag name (letters, numbers, -, _, /; not all digits).');
			return;
		}
		const preview = await this.plugin.buildPreview(action, normalizeFolderPrefix(this.folder));
		this.preview = preview;
		this.renderPreview(preview);
		if (this.applyBtn) {
			this.applyBtn.disabled = preview.changedCount === 0;
		}
	}

	private renderPreview(preview: BatchTagPreview): void {
		if (!this.previewEl) return;
		this.previewEl.empty();

		const summaryText =
			preview.changedCount === 0
				? `Scanned ${preview.totalScanned} notes. No notes will change.`
				: `Will update ${preview.changedCount} of ${preview.totalScanned} scanned notes.`;
		this.previewEl.createDiv({ cls: 'tmm-preview-summary', text: summaryText });

		if (preview.skippedByFreeLimit > 0) {
			renderUpgradeCard(
				this.previewEl,
				this.plugin,
				'free-limit',
				`${preview.skippedByFreeLimit} more matching ${preview.skippedByFreeLimit === 1 ? 'note' : 'notes'} skipped by the ${FREE_NOTE_LIMIT}-note free cap`,
				'Upgrade to Pro to update unlimited notes across your entire vault in one atomic batch, with side-by-side diffs and one-click undo.',
			);
		}

		const list = this.previewEl.createDiv({ cls: 'tmm-preview-list' });
		for (const plan of preview.plans.slice(0, 50)) {
			const row = list.createDiv({ cls: 'tmm-preview-row' });
			row.createSpan({ cls: 'tmm-preview-path', text: plan.path });
			const delta = plan.changes
				.map((c) => {
					if (c.action === 'added') return `+${c.after ?? ''} (${c.location})`;
					if (c.action === 'deleted') return `-${c.before ?? ''} (${c.location})`;
					return `${c.before ?? ''} -> ${c.after ?? ''} (${c.location})`;
				})
				.join(', ');
			row.createSpan({ cls: 'tmm-preview-delta', text: delta });
		}
		if (preview.plans.length > 50) {
			list.createEl('p', {
				cls: 'tmm-muted',
				text: `Showing first 50 of ${preview.plans.length} matched notes.`,
			});
		}
	}

	async runApply(): Promise<void> {
		const action = this.buildAction();
		if (!action) {
			new Notice('Enter a valid tag name.');
			return;
		}
		const preview = this.preview ?? (await this.plugin.buildPreview(action, normalizeFolderPrefix(this.folder)));
		if (preview.changedCount === 0) {
			new Notice('No matching notes to update.');
			return;
		}
		const updated = await this.plugin.applyPreview(preview, this.actionLabel(action));
		new Notice(`Updated ${updated} ${updated === 1 ? 'note' : 'notes'}.`);
		this.close();
	}
}

export class TagInventoryModal extends Modal {
	private readonly plugin: TagMassManagerPlugin;
	private readonly items: TagInventoryItem[];
	private readonly totalNotes: number;
	private filterText = '';
	private listEl: HTMLElement | null = null;

	constructor(app: App, plugin: TagMassManagerPlugin, items: TagInventoryItem[], totalNotes: number) {
		super(app);
		this.plugin = plugin;
		this.items = items;
		this.totalNotes = totalNotes;
	}

	onOpen(): void {
		this.modalEl.addClass('tmm-inventory-modal');
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl('h2', { text: 'Vault tag inventory' });
		contentEl.createEl('p', {
			cls: 'tmm-subtitle',
			text: `Found ${this.items.length} unique tags across ${this.totalNotes} notes.`,
		});

		const filterRow = contentEl.createDiv({ cls: 'tmm-row' });
		const filterInput = filterRow.createEl('input', {
			type: 'text',
			placeholder: 'Filter tags...',
			value: this.filterText,
		});
		filterInput.addEventListener('input', () => {
			this.filterText = filterInput.value.trim().replace(/^#+/, '').toLowerCase();
			this.renderList();
		});

		this.listEl = contentEl.createDiv({ cls: 'tmm-inventory-list' });
		this.renderList();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private renderList(): void {
		if (!this.listEl) return;
		this.listEl.empty();

		const filtered = this.filterText
			? this.items.filter((item) => item.tag.toLowerCase().includes(this.filterText))
			: this.items;

		if (filtered.length === 0) {
			this.listEl.createEl('p', { cls: 'tmm-muted', text: 'No matching tags found.' });
			return;
		}

		for (const item of filtered.slice(0, 200)) {
			const row = this.listEl.createDiv({ cls: 'tmm-inventory-row' });
			const info = row.createDiv({ cls: 'tmm-inventory-info' });
			info.createSpan({ cls: 'tmm-tag-pill', text: `#${item.tag}` });
			info.createSpan({
				cls: 'tmm-inventory-meta',
				text: `${item.noteCount} ${item.noteCount === 1 ? 'note' : 'notes'} (${item.frontmatterCount} YAML, ${item.inlineCount} inline)`,
			});

			const btns = row.createDiv({ cls: 'tmm-inventory-actions' });
			const renameBtn = btns.createEl('button', { text: 'Rename' });
			renameBtn.addEventListener('click', () => {
				this.close();
				this.plugin.openMassActionModal({ mode: 'rename', sourceTag: item.tag, folder: '' });
			});

			const deleteBtn = btns.createEl('button', { text: 'Delete' });
			deleteBtn.addEventListener('click', () => {
				this.close();
				this.plugin.openMassActionModal({ mode: 'delete', sourceTag: item.tag, folder: '' });
			});
		}

		if (filtered.length > 200) {
			this.listEl.createEl('p', {
				cls: 'tmm-muted',
				text: `Showing first 200 of ${filtered.length} tags. Narrow your filter to see more.`,
			});
		}
	}
}

export interface RefactorModalInit {
	ruleKind?: 'refactor-hierarchy' | 'merge' | 'split' | 'normalize-case';
	fromPrefix?: string;
	toPrefix?: string;
	sourceTags?: string;
	targetTag?: string;
	sourceTag?: string;
	targetTags?: string;
	caseMode?: CaseNormalizeMode;
	folder?: string;
}

export class TagRefactorModal extends Modal {
	private readonly plugin: TagMassManagerPlugin;
	private ruleKind: 'refactor-hierarchy' | 'merge' | 'split' | 'normalize-case';
	private fromPrefix: string;
	private toPrefix: string;
	private sourceTags: string;
	private targetTag: string;
	private sourceTag: string;
	private targetTags: string;
	private caseMode: CaseNormalizeMode;
	private scopePrefix = '';
	private folder: string;
	private preview: BatchTagPreview | null = null;
	private previewEl: HTMLElement | null = null;
	private applyBtn: HTMLButtonElement | null = null;

	constructor(app: App, plugin: TagMassManagerPlugin, init: RefactorModalInit = {}) {
		super(app);
		this.plugin = plugin;
		this.ruleKind = init.ruleKind ?? 'refactor-hierarchy';
		this.fromPrefix = init.fromPrefix ?? '';
		this.toPrefix = init.toPrefix ?? '';
		this.sourceTags = init.sourceTags ?? '';
		this.targetTag = init.targetTag ?? '';
		this.sourceTag = init.sourceTag ?? '';
		this.targetTags = init.targetTags ?? '';
		this.caseMode = init.caseMode ?? 'kebab-case';
		this.folder = init.folder ?? plugin.settings.defaultFolder;
	}

	onOpen(): void {
		this.modalEl.addClass('tmm-refactor-modal');
		this.render();
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private buildAction(): TagAction | null {
		switch (this.ruleKind) {
			case 'refactor-hierarchy': {
				const fromPrefix = normalizeTag(this.fromPrefix.replace(/\/\*+$/, ''));
				const toPrefix = normalizeTag(this.toPrefix.replace(/\/\*+$/, ''));
				if (!isValidTag(fromPrefix) || !isValidTag(toPrefix)) return null;
				return { kind: 'refactor-hierarchy', fromPrefix, toPrefix };
			}
			case 'merge': {
				const sources = this.sourceTags
					.split(',')
					.map((s) => normalizeTag(s))
					.filter((s) => isValidTag(s));
				const targetTag = normalizeTag(this.targetTag);
				if (sources.length === 0 || !isValidTag(targetTag)) return null;
				return { kind: 'merge', sourceTags: sources, targetTag };
			}
			case 'split': {
				const sourceTag = normalizeTag(this.sourceTag);
				const targets = this.targetTags
					.split(',')
					.map((t) => normalizeTag(t))
					.filter((t) => isValidTag(t));
				if (!isValidTag(sourceTag) || targets.length === 0) return null;
				return { kind: 'split', sourceTag, targetTags: targets };
			}
			case 'normalize-case': {
				return {
					kind: 'normalize-case',
					mode: this.caseMode,
					scopePrefix: this.scopePrefix.trim() ? normalizeTag(this.scopePrefix) : undefined,
				};
			}
		}
	}

	private actionLabel(action: TagAction): string {
		switch (action.kind) {
			case 'refactor-hierarchy':
				return `Refactor #${action.fromPrefix}/* to #${action.toPrefix}/*`;
			case 'merge':
				return `Merge ${action.sourceTags.map((s) => `#${s}`).join(', ')} into #${action.targetTag}`;
			case 'split':
				return `Split #${action.sourceTag} into ${action.targetTags.map((t) => `#${t}`).join(', ')}`;
			case 'normalize-case':
				return `Normalize tags to ${action.mode}`;
			default:
				return 'Tag refactor';
		}
	}

	private render(): void {
		const { contentEl } = this;
		contentEl.empty();
		this.preview = null;

		contentEl.createEl('h2', { text: 'Refactor, merge, split, or normalize tags' });
		contentEl.createEl('p', {
			cls: 'tmm-subtitle',
			text: 'Run unlimited vault-wide tag refactoring with dry-run side-by-side diffs and one-click atomic undo.',
		});

		const form = contentEl.createDiv({ cls: 'tmm-form' });

		const ruleRow = form.createDiv({ cls: 'tmm-row' });
		ruleRow.createEl('label', { text: 'Rule type' });
		const ruleSel = ruleRow.createEl('select');
		ruleSel.createEl('option', { value: 'refactor-hierarchy', text: 'Nested hierarchy refactor (#a/* to #b/*)' });
		ruleSel.createEl('option', { value: 'merge', text: 'Merge multiple tags into one' });
		ruleSel.createEl('option', { value: 'split', text: 'Split one tag into multiple tags' });
		ruleSel.createEl('option', { value: 'normalize-case', text: 'Normalize tag case' });
		ruleSel.value = this.ruleKind;
		ruleSel.addEventListener('change', () => {
			const v = ruleSel.value;
			if (v === 'refactor-hierarchy' || v === 'merge' || v === 'split' || v === 'normalize-case') {
				this.ruleKind = v;
				this.render();
			}
		});

		const folderRow = form.createDiv({ cls: 'tmm-row' });
		folderRow.createEl('label', { text: 'Folder prefix (optional)' });
		const folderInput = folderRow.createEl('input', {
			type: 'text',
			placeholder: 'Leave empty for entire vault',
			value: this.folder,
		});
		folderInput.addEventListener('input', () => {
			this.folder = folderInput.value;
			this.invalidatePreview();
		});

		if (this.ruleKind === 'refactor-hierarchy') {
			const fromRow = form.createDiv({ cls: 'tmm-row' });
			fromRow.createEl('label', { text: 'From prefix' });
			const fromInput = fromRow.createEl('input', {
				type: 'text',
				placeholder: 'project',
				value: this.fromPrefix,
			});
			fromInput.addEventListener('input', () => {
				this.fromPrefix = fromInput.value;
				this.invalidatePreview();
			});

			const toRow = form.createDiv({ cls: 'tmm-row' });
			toRow.createEl('label', { text: 'To prefix' });
			const toInput = toRow.createEl('input', {
				type: 'text',
				placeholder: 'archive/2026',
				value: this.toPrefix,
			});
			toInput.addEventListener('input', () => {
				this.toPrefix = toInput.value;
				this.invalidatePreview();
			});
		} else if (this.ruleKind === 'merge') {
			const srcRow = form.createDiv({ cls: 'tmm-row' });
			srcRow.createEl('label', { text: 'Source tags (comma-separated)' });
			const srcInput = srcRow.createEl('input', {
				type: 'text',
				placeholder: 'todo, tasks',
				value: this.sourceTags,
			});
			srcInput.addEventListener('input', () => {
				this.sourceTags = srcInput.value;
				this.invalidatePreview();
			});

			const tgtRow = form.createDiv({ cls: 'tmm-row' });
			tgtRow.createEl('label', { text: 'Target canonical tag' });
			const tgtInput = tgtRow.createEl('input', {
				type: 'text',
				placeholder: 'action',
				value: this.targetTag,
			});
			tgtInput.addEventListener('input', () => {
				this.targetTag = tgtInput.value;
				this.invalidatePreview();
			});
		} else if (this.ruleKind === 'split') {
			const srcRow = form.createDiv({ cls: 'tmm-row' });
			srcRow.createEl('label', { text: 'Tag to split' });
			const srcInput = srcRow.createEl('input', {
				type: 'text',
				placeholder: 'work-urgent',
				value: this.sourceTag,
			});
			srcInput.addEventListener('input', () => {
				this.sourceTag = srcInput.value;
				this.invalidatePreview();
			});

			const tgtRow = form.createDiv({ cls: 'tmm-row' });
			tgtRow.createEl('label', { text: 'Replacement tags (comma-separated)' });
			const tgtInput = tgtRow.createEl('input', {
				type: 'text',
				placeholder: 'work, urgent',
				value: this.targetTags,
			});
			tgtInput.addEventListener('input', () => {
				this.targetTags = tgtInput.value;
				this.invalidatePreview();
			});
		} else {
			const modeRow = form.createDiv({ cls: 'tmm-row' });
			modeRow.createEl('label', { text: 'Case style' });
			const modeSel = modeRow.createEl('select');
			modeSel.createEl('option', { value: 'lowercase', text: 'lowercase' });
			modeSel.createEl('option', { value: 'kebab-case', text: 'kebab-case' });
			modeSel.createEl('option', { value: 'snake_case', text: 'snake_case' });
			modeSel.value = this.caseMode;
			modeSel.addEventListener('change', () => {
				const v = modeSel.value;
				if (v === 'lowercase' || v === 'kebab-case' || v === 'snake_case') {
					this.caseMode = v;
					this.invalidatePreview();
				}
			});

			const prefixRow = form.createDiv({ cls: 'tmm-row' });
			prefixRow.createEl('label', { text: 'Tag prefix scope (optional)' });
			const prefixInput = prefixRow.createEl('input', {
				type: 'text',
				placeholder: 'Leave empty for all tags',
				value: this.scopePrefix,
			});
			prefixInput.addEventListener('input', () => {
				this.scopePrefix = prefixInput.value;
				this.invalidatePreview();
			});
		}

		const actions = contentEl.createDiv({ cls: 'tmm-actions' });
		const previewBtn = actions.createEl('button', { text: 'Dry-run diff preview' });
		previewBtn.addEventListener('click', () => {
			void this.runPreview();
		});

		this.applyBtn = actions.createEl('button', { cls: 'mod-cta', text: 'Apply refactor' });
		this.applyBtn.disabled = this.plugin.settings.requirePreview;
		this.applyBtn.addEventListener('click', () => {
			void this.runApply();
		});

		this.previewEl = contentEl.createDiv({ cls: 'tmm-preview' });
	}

	private invalidatePreview(): void {
		this.preview = null;
		if (this.previewEl) this.previewEl.empty();
		if (this.applyBtn) this.applyBtn.disabled = this.plugin.settings.requirePreview;
	}

	async runPreview(): Promise<void> {
		const action = this.buildAction();
		if (!action) {
			new Notice('Enter valid tag names for this refactor rule.');
			return;
		}
		const preview = await this.plugin.buildPreview(action, normalizeFolderPrefix(this.folder));
		this.preview = preview;
		if (this.previewEl) {
			this.previewEl.empty();
			const summary =
				preview.changedCount === 0
					? `Scanned ${preview.totalScanned} notes. No notes will change.`
					: `Dry-run diff: ${preview.changedCount} of ${preview.totalScanned} notes will update.`;
			this.previewEl.createDiv({ cls: 'tmm-preview-summary', text: summary });
			if (preview.changedCount > 0) {
				renderDiffGrid(this.previewEl, preview);
			}
		}
		if (this.applyBtn) {
			this.applyBtn.disabled = preview.changedCount === 0;
		}
	}

	async runApply(): Promise<void> {
		const action = this.buildAction();
		if (!action) {
			new Notice('Enter valid tag names.');
			return;
		}
		const preview = this.preview ?? (await this.plugin.buildPreview(action, normalizeFolderPrefix(this.folder)));
		if (preview.changedCount === 0) {
			new Notice('No matching notes to update.');
			return;
		}
		const updated = await this.plugin.applyPreview(preview, this.actionLabel(action));
		new Notice(`Refactored tags in ${updated} ${updated === 1 ? 'note' : 'notes'}.`);
		this.close();
	}
}

export class TagAuditModal extends Modal {
	private readonly plugin: TagMassManagerPlugin;
	private readonly report: TagAuditReport;

	constructor(app: App, plugin: TagMassManagerPlugin, report: TagAuditReport) {
		super(app);
		this.plugin = plugin;
		this.report = report;
	}

	onOpen(): void {
		this.modalEl.addClass('tmm-audit-modal');
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl('h2', { text: 'Orphan and typo tag audit' });
		contentEl.createEl('p', {
			cls: 'tmm-subtitle',
			text: `Scanned ${this.report.totalNotes} notes and ${this.report.totalUniqueTags} unique tags. Found ${this.report.typos.length} near-duplicate pairs and ${this.report.orphans.length} single-use orphan tags.`,
		});

		contentEl.createEl('h3', { text: 'Possible typos and case mismatches' });
		if (this.report.typos.length === 0) {
			contentEl.createEl('p', { cls: 'tmm-muted', text: 'No typo or case mismatch pairs detected.' });
		} else {
			const typoList = contentEl.createDiv({ cls: 'tmm-audit-list' });
			for (const pair of this.report.typos.slice(0, 50)) {
				const row = typoList.createDiv({ cls: 'tmm-audit-row' });
				const info = row.createDiv({ cls: 'tmm-audit-info' });
				info.createSpan({
					cls: 'tmm-tag-pill',
					text: `#${pair.typoTag} (${pair.typoCount}) -> #${pair.canonicalTag} (${pair.canonicalCount})`,
				});
				info.createSpan({ cls: 'tmm-audit-badge', text: pair.reason });

				const fixBtn = row.createEl('button', { text: 'Merge into canonical' });
				fixBtn.addEventListener('click', () => {
					this.close();
					this.plugin.openRefactorModal({
						ruleKind: 'merge',
						sourceTags: pair.typoTag,
						targetTag: pair.canonicalTag,
						folder: '',
					});
				});
			}
		}

		contentEl.createEl('h3', { text: 'Single-use orphan tags' });
		if (this.report.orphans.length === 0) {
			contentEl.createEl('p', { cls: 'tmm-muted', text: 'No single-use orphan tags detected.' });
		} else {
			const orphanList = contentEl.createDiv({ cls: 'tmm-audit-list' });
			for (const orphan of this.report.orphans.slice(0, 100)) {
				const row = orphanList.createDiv({ cls: 'tmm-audit-row' });
				const info = row.createDiv({ cls: 'tmm-audit-info' });
				info.createSpan({ cls: 'tmm-tag-pill', text: `#${orphan.tag}` });
				info.createSpan({ cls: 'tmm-inventory-meta', text: `${orphan.path} (${orphan.location})` });

				const btns = row.createDiv({ cls: 'tmm-inventory-actions' });
				const renameBtn = btns.createEl('button', { text: 'Rename' });
				renameBtn.addEventListener('click', () => {
					this.close();
					this.plugin.openMassActionModal({ mode: 'rename', sourceTag: orphan.tag, folder: '' });
				});
				const deleteBtn = btns.createEl('button', { text: 'Delete' });
				deleteBtn.addEventListener('click', () => {
					this.close();
					this.plugin.openMassActionModal({ mode: 'delete', sourceTag: orphan.tag, folder: '' });
				});
			}
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
