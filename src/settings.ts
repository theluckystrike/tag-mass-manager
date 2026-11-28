import { type App, PluginSettingTab, type SettingDefinitionItem } from 'obsidian';
import { sponsorsSettingItemsWithWhatPro } from './license/github-obsidian';
import { helloSettingItems } from './hello/settings';
import type TagMassManagerPlugin from './main';
import { PRO_UI } from './pro';
import { FREE_NOTE_LIMIT, normalizeFolderPrefix } from './tag-engine';
import type { TagLocation, TagMassManagerSettings } from './types';

export const DEFAULT_SETTINGS: TagMassManagerSettings = {
	defaultFolder: '',
	defaultAddTarget: 'frontmatter',
	showStatusBar: true,
	requirePreview: true,
};

export function normalizeSettings(
	saved: Partial<TagMassManagerSettings> | null | undefined,
): TagMassManagerSettings {
	const s = (saved ?? {}) as Record<string, unknown>;
	const defaultFolder = typeof s.defaultFolder === 'string' ? normalizeFolderPrefix(s.defaultFolder) : '';
	const defaultAddTarget: TagLocation = s.defaultAddTarget === 'inline' ? 'inline' : 'frontmatter';

	return {
		defaultFolder,
		defaultAddTarget,
		showStatusBar: typeof s.showStatusBar === 'boolean' ? s.showStatusBar : DEFAULT_SETTINGS.showStatusBar,
		requirePreview: typeof s.requirePreview === 'boolean' ? s.requirePreview : DEFAULT_SETTINGS.requirePreview,
	};
}

export class TagMassManagerSettingTab extends PluginSettingTab {
	declare plugin: TagMassManagerPlugin;

	constructor(app: App, plugin: TagMassManagerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [...this.productSettingDefinitions(), ...helloSettingItems()];
	}

	productSettingDefinitions(): SettingDefinitionItem[] {
		const p = this.plugin;
		const limitSummary = p.isProActive()
			? 'Unlimited notes across the entire vault (Pro).'
			: `Up to ${FREE_NOTE_LIMIT} matching notes per batch in Free.`;

		const items: SettingDefinitionItem[] = [
			{
				name: 'Default folder prefix',
				desc: `Optional folder path pre-filled in tag action modals. Leave empty for the whole vault. ${limitSummary}`,
				control: {
					type: 'text',
					key: 'defaultFolder',
					defaultValue: DEFAULT_SETTINGS.defaultFolder,
					placeholder: 'Projects',
				},
			},
			{
				name: 'Default add tag location',
				desc: 'Choose whether newly added tags go into YAML frontmatter tags or inline at the end of the note.',
				control: {
					type: 'dropdown',
					key: 'defaultAddTarget',
					defaultValue: DEFAULT_SETTINGS.defaultAddTarget,
					options: {
						frontmatter: 'YAML frontmatter tags',
						inline: 'Inline at end of note',
					},
				},
			},
			{
				name: 'Show status bar summary',
				desc: 'Display the quick-launch tag manager button and undo count in the Obsidian status bar.',
				control: {
					type: 'toggle',
					key: 'showStatusBar',
					defaultValue: DEFAULT_SETTINGS.showStatusBar,
				},
			},
			{
				name: 'Require preview before writing',
				desc: 'Always generate and display the matched note preview list before enabling the apply button.',
				control: {
					type: 'toggle',
					key: 'requirePreview',
					defaultValue: DEFAULT_SETTINGS.requirePreview,
				},
			},
			{
				type: 'group',
				heading: 'Tag actions',
				items: [
					{
						name: 'Mass add, rename, or delete a tag',
						desc: 'Update a single inline and YAML frontmatter tag across matching notes with live preview.',
						action: () => {
							p.openMassActionModal();
						},
					},
					{
						name: 'Inspect vault tag inventory',
						desc: 'List every inline and frontmatter tag across your vault with note counts and quick actions.',
						action: () => {
							void p.openTagInventoryModal();
						},
					},
				],
			},
			{
				type: 'group',
				heading: 'Refactoring and audits (Pro)',
				items: [
					{
						name: 'Refactor, merge, split, or normalize tags',
						desc: 'Refactor nested tag hierarchies, merge or split tags, normalize casing, and review side-by-side diffs (Pro).',
						action: () => {
							p.openRefactorModal();
						},
					},
					{
						name: 'Audit orphan and typo tags',
						desc: 'Detect single-use orphan tags and near-duplicate typo or casing pairs across your vault (Pro).',
						action: () => {
							void p.openAuditModal();
						},
					},
					{
						name: 'Undo last tag batch',
						desc: `Atomically restore files from the last applied tag batch (${p.undoStack.size()} available, Pro).`,
						action: () => {
							void p.undoLastBatch();
						},
					},
				],
			},
		];

		if (p.pro) {
			items.push(...sponsorsSettingItemsWithWhatPro(p.pro, PRO_UI, () => p.openWhatPro()));
		}
		return items;
	}

	getControlValue(key: string): unknown {
		return (this.plugin.settings as unknown as Record<string, unknown>)[key];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		await this.plugin.setSetting(key, value);
	}
}
