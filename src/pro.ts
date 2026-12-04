// Pro through GitHub Sponsors. product.yaml pro: holds the same values; fx check compares them.
// This file is the one Pro facade: every Pro check in the plugin calls isPro() or onProChange().
import type { SponsorsConfig, SponsorsManager } from './license/index';
import { showProNoticeWithWhatPro } from './license/github-obsidian';

export const SPONSORS: SponsorsConfig = {
	clientId: 'Ov23lic5UPGPZqhBlBGg',
	sponsorLogin: 'theluckystrike',
	minMonthlyUsd: 9,
	oneTimeUsd: 29,
	oneTimeMonths: 0,
	scope: 'read:user',
};

export const PRO_UI = {
	proSummary:
		'Pro adds unlimited vault-wide tag batches, nested tag hierarchy refactoring, merge/split/normalize-case rules, dry-run side-by-side diff previews, orphan and typo tag audits, and one-click atomic batch undo.',
	priceText: 'Sponsor $9 a month, or $29 once. When you have paid $29 in total, Pro stays on.',
};

export type ProUpgradeSurface = 'free-limit' | 'refactor' | 'diff' | 'audit' | 'undo' | 'settings';

export function proUpgradeUrl(surface: ProUpgradeSurface): string {
	return `https://notemods.com/pro/go?p=tag-mass-manager&s=${surface}`;
}

let manager: SponsorsManager | null = null;
let whatPro: (() => void) | null = null;

export function bindPro(m: SponsorsManager | null): void {
	manager = m;
}

export function isPro(): boolean {
	return manager?.isPro() ?? false;
}

export function onProChange(cb: () => void): () => void {
	return manager ? manager.onChange(cb) : () => undefined;
}

export function bindWhatPro(open: (() => void) | null): void {
	whatPro = open;
}

export function proNotice(lead: string): void {
	showProNoticeWithWhatPro(manager, lead, () => whatPro?.());
}
