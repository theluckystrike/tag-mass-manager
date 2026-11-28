// "What Pro adds" for this plugin: each Pro feature runs the real tag engine, audit, or undo code
// on sample in-memory data. Demos never read or write vault files and never turn Pro on.
import type { App } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { demoText, showWhatProAdds, type WhatProDemoFeature, type WhatProModal } from './license/github-obsidian';
import { PRO_UI, SPONSORS } from './pro';
import { PRO_FEATURES } from './pro-features';
import { auditVaultTags, planBatchTagAction } from './tag-engine';
import type { TagNoteInput } from './types';
import { UndoStack } from './undo';

export const SAMPLE_TAG_DATA: {
	notes: TagNoteInput[];
} = {
	notes: [
		{
			path: 'Projects/Q4 Launch.md',
			content: '---\ntags:\n  - project/q4\n  - Meeting_Notes\n  - draft\n---\n# Q4 launch\nReview #project/q4/specs and #todo items.\n',
		},
		{
			path: 'Projects/Mobile App.md',
			content: '---\ntags: [project/mobile, meeting-notes, tasks]\n---\n# Mobile app\nTrack #project/mobile/ui and #meetng notes.\n',
		},
		{
			path: 'Archive/Old Note.md',
			content: '---\ntags:\n  - meeting-notes\n  - one-off-orphan\n---\n# Old note\nHistorical #draft reference.\n',
		},
	],
};

const DEMOS: Record<string, (el: HTMLElement) => void> = {
	unlimited: (el) => {
		const bigSet: TagNoteInput[] = Array.from({ length: 38 }, (_, i) => ({
			path: `Notes/Note-${i + 1}.md`,
			content: '---\ntags:\n  - draft\n---\nBody with #draft tag.\n',
		}));
		const freePreview = planBatchTagAction(bigSet, { kind: 'rename', fromTag: 'draft', toTag: 'review' }, false);
		const proPreview = planBatchTagAction(bigSet, { kind: 'rename', fromTag: 'draft', toTag: 'review' }, true);
		const lines = [
			`Free mode: ${freePreview.changedCount} planned, ${freePreview.skippedByFreeLimit} skipped (30-note cap)`,
			`Pro mode: ${proPreview.changedCount} planned across entire vault, 0 skipped`,
		];
		demoText(el, 'Pro lifts the 30-note cap across your entire vault:', lines.join('\n'));
	},
	refactor: (el) => {
		const preview = planBatchTagAction(
			SAMPLE_TAG_DATA.notes,
			{ kind: 'refactor-hierarchy', fromPrefix: 'project', toPrefix: 'archive/2026' },
			true,
		);
		const first = preview.plans[0];
		const lines = first
			? [
					`Refactored #project/* -> #archive/2026/* across ${preview.changedCount} notes`,
					`Diff for ${first.path}:`,
					...first.diffLines
						.filter((d) => d.kind !== 'same')
						.map((d) => `- ${d.beforeLine}  |  + ${d.afterLine}`),
				]
			: ['No changes'];
		demoText(el, 'Nested hierarchy refactor with dry-run side-by-side diff:', lines.join('\n'));
	},
	audit: (el) => {
		const report = auditVaultTags(SAMPLE_TAG_DATA.notes);
		const lines = [
			`Scanned ${report.totalNotes} notes (${report.totalUniqueTags} unique tags)`,
			`Orphan tags (1 note): ${report.orphans.map((o) => `#${o.tag}`).slice(0, 4).join(', ')}`,
			`Typo and casing pairs: ${report.typos.map((t) => `#${t.typoTag} -> #${t.canonicalTag} (${t.reason})`).join('; ')}`,
		];
		demoText(el, 'Orphan and typo tag audit report:', lines.join('\n'));
	},
	undo: (el) => {
		const stack = new UndoStack();
		const preview = planBatchTagAction(
			SAMPLE_TAG_DATA.notes,
			{ kind: 'merge', sourceTags: ['todo', 'tasks'], targetTag: 'action' },
			true,
		);
		const snapshots = preview.plans.map((p) => {
			const orig = SAMPLE_TAG_DATA.notes.find((n) => n.path === p.path)!;
			return { path: p.path, before: orig.content, after: p.nextContent };
		});
		stack.push('Merge #todo, #tasks -> #action', snapshots);
		const popped = stack.pop();
		const lines = [
			`Recorded ${snapshots.length} note snapshots before atomic write`,
			`One-click undo restores ${popped?.files.length ?? 0} notes: ${(popped?.files ?? []).map((f) => f.path).join(', ')}`,
		];
		demoText(el, 'Atomic batch undo stack simulation:', lines.join('\n'));
	},
};

export function whatProFeatures(): WhatProDemoFeature[] {
	return PRO_FEATURES.map((f) => ({
		...f,
		demo:
			DEMOS[f.id] ??
			((el: HTMLElement) => {
				el.createEl('p', { text: f.line });
			}),
	}));
}

export function openWhatPro(
	app: App,
	pro: SponsorsManager | null,
	pluginId: string,
	pluginName: string,
): WhatProModal {
	return showWhatProAdds(
		app,
		pro,
		{ pluginId, pluginName, features: whatProFeatures(), priceText: PRO_UI.priceText },
		SPONSORS,
	);
}
