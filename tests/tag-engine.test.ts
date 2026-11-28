import { describe, expect, it } from 'vitest';
import vectors from './vectors/tag-mass-manager.json';
import {
	auditVaultTags,
	buildTagInventory,
	extractNoteTags,
	formatNormalizedCase,
	FREE_NOTE_LIMIT,
	isValidTag,
	levenshteinDistance,
	normalizeTag,
	planBatchTagAction,
	planSingleNoteTagAction,
} from '../src/tag-engine';
import type { TagAction, TagNoteInput } from '../src/types';
import { MAX_UNDO_BATCHES, UndoStack } from '../src/undo';

describe('golden vectors for planSingleNoteTagAction', () => {
	for (const c of vectors.cases) {
		it(c.name, () => {
			const [path, content, action, folder] = c.args as [string, string, TagAction, string];
			expect(planSingleNoteTagAction(path, content, action, folder)).toEqual(c.expected);
		});
	}
});

describe('tag normalization and validation', () => {
	it('normalizes leading hashes, spaces, and duplicate slashes', () => {
		expect(normalizeTag('  ##project//2026/ ')).toBe('project/2026');
		expect(isValidTag('#project/alpha')).toBe(true);
		expect(isValidTag('12345')).toBe(false);
		expect(isValidTag('')).toBe(false);
		expect(isValidTag('bad tag')).toBe(false);
	});

	it('normalizes case modes across nested tag segments', () => {
		expect(formatNormalizedCase('Project_Alpha/WeeklySync', 'lowercase')).toBe('project_alpha/weeklysync');
		expect(formatNormalizedCase('Project_Alpha/WeeklySync', 'kebab-case')).toBe('project-alpha/weekly-sync');
		expect(formatNormalizedCase('Project-Alpha/WeeklySync', 'snake_case')).toBe('project_alpha/weekly_sync');
	});
});

describe('code blocks, inline code, URLs, and CRLF preservation', () => {
	it('ignores tags inside fenced blocks (``` and ~~~), inline code, URLs, markdown links, wikilinks, and HTML comments', () => {
		const content = [
			'---',
			'tags:',
			'  - target',
			'---',
			'# Heading',
			'Real #target here.',
			'Inline `#target` and ``#target`` untouched.',
			'URL https://notemods.com/page#target untouched.',
			'Link [docs](https://notemods.com/a#target) untouched.',
			'Wikilink [[Note#target]] untouched.',
			'Comment <!-- #target --> untouched.',
			'```ts',
			'const x = "#target";',
			'```',
			'~~~md',
			'#target inside tilde fence',
			'~~~',
			'',
		].join('\n');

		const extracted = extractNoteTags(content);
		expect(extracted.frontmatterTags).toEqual(['target']);
		expect(extracted.inlineTags).toEqual(['target']);

		const plan = planSingleNoteTagAction('Note.md', content, { kind: 'rename', fromTag: 'target', toTag: 'done' });
		expect(plan.changed).toBe(true);
		expect(plan.nextContent).toContain('  - done\n');
		expect(plan.nextContent).toContain('Real #done here.');
		expect(plan.nextContent).toContain('Inline `#target` and ``#target`` untouched.');
		expect(plan.nextContent).toContain('https://notemods.com/page#target');
		expect(plan.nextContent).toContain('[docs](https://notemods.com/a#target)');
		expect(plan.nextContent).toContain('[[Note#target]]');
		expect(plan.nextContent).toContain('<!-- #target -->');
		expect(plan.nextContent).toContain('const x = "#target";');
		expect(plan.nextContent).toContain('#target inside tilde fence');
	});

	it('preserves CRLF line endings when modifying notes', () => {
		const content = '---\r\ntags:\r\n  - draft\r\n---\r\nLine with #draft.\r\n';
		const plan = planSingleNoteTagAction('Win.md', content, { kind: 'rename', fromTag: 'draft', toTag: 'final' });
		expect(plan.nextContent).toBe('---\r\ntags:\r\n  - final\r\n---\r\nLine with #final.\r\n');
	});

	it('does not duplicate a tag on add if the note already has it', () => {
		const content = '---\ntags:\n  - Inbox\n---\nBody\n';
		const plan = planSingleNoteTagAction('Note.md', content, { kind: 'add', tag: 'inbox', target: 'frontmatter' });
		expect(plan.changed).toBe(false);
	});

	it('preserves unrelated emoji frontmatter tags, YAML comments, and inline array trailing comments', () => {
		const blockContent = '---\ntags: # main tags\n  - 🔥\n  - draft # needs review\n  - ✅/done\n---\nBody\n';
		const blockPlan = planSingleNoteTagAction('Emoji.md', blockContent, {
			kind: 'rename',
			fromTag: 'draft',
			toTag: 'ready',
		});
		expect(blockPlan.nextContent).toBe(
			'---\ntags: # main tags\n  - 🔥\n  - ready # needs review\n  - ✅/done\n---\nBody\n',
		);

		const inlineArrayContent = '---\ntags: [draft, keep] # inline comment\n---\nBody\n';
		const inlinePlan = planSingleNoteTagAction('Arr.md', inlineArrayContent, {
			kind: 'rename',
			fromTag: 'draft',
			toTag: 'ready',
		});
		expect(inlinePlan.nextContent).toBe('---\ntags: [ready, keep] # inline comment\n---\nBody\n');
	});

	it('handles 0-space indented YAML block lists and tags: null cleanly', () => {
		const zeroIndent = '---\ntags:\n- draft\n- keep\n---\nBody\n';
		const renamed = planSingleNoteTagAction('Zero.md', zeroIndent, {
			kind: 'rename',
			fromTag: 'draft',
			toTag: 'review',
		});
		expect(renamed.nextContent).toBe('---\ntags:\n- review\n- keep\n---\nBody\n');

		const added = planSingleNoteTagAction('Zero.md', zeroIndent, {
			kind: 'add',
			tag: 'inbox',
			target: 'frontmatter',
		});
		expect(added.nextContent).toBe('---\ntags:\n- draft\n- keep\n- inbox\n---\nBody\n');

		const nullTags = '---\ntags: null\n---\nBody\n';
		expect(extractNoteTags(nullTags).frontmatterTags).toEqual([]);
	});

	it('aligns LCS diffs cleanly when YAML lines are inserted above a distant inline edit', () => {
		const filler = Array.from({ length: 16 }, (_, i) => `Paragraph line ${i + 1}.`).join('\n');
		const content = `---\ntags:\n  - work-urgent\n---\n${filler}\nBottom #work-urgent note.\n`;
		const plan = planSingleNoteTagAction('Long.md', content, {
			kind: 'split',
			sourceTag: 'work-urgent',
			targetTags: ['work', 'urgent'],
		});
		expect(plan.changed).toBe(true);
		const changedRows = plan.diffLines.filter((d) => d.kind !== 'same');
		// Only the YAML split (2 rows) and the bottom inline line (1 row) should be marked changed — NOT the 16 filler lines!
		expect(changedRows).toHaveLength(3);
		expect(plan.diffLines.some((d) => d.afterLine.includes('Bottom #work #urgent note.'))).toBe(true);
	});

	it('aligns Myers diffs cleanly on 250-line notes with frontmatter and distant bottom edits', () => {
		const filler = Array.from({ length: 240 }, (_, i) => `Long body line ${i + 1}.`).join('\n');
		const content = `---\ntags:\n  - project/alpha\n---\n${filler}\nFooter #project/alpha/spec here.\n`;
		const plan = planSingleNoteTagAction('Large.md', content, {
			kind: 'refactor-hierarchy',
			fromPrefix: 'project',
			toPrefix: 'archive/2026',
		});
		expect(plan.changed).toBe(true);
		const changedRows = plan.diffLines.filter((d) => d.kind !== 'same');
		expect(changedRows).toHaveLength(2);
		expect(changedRows[0]?.afterLine).toBe('  - archive/2026/alpha');
		expect(changedRows[1]?.afterLine).toBe('Footer #archive/2026/alpha/spec here.');
		expect(plan.diffLines.length).toBeLessThanOrEqual(8);
	});

	it('deduplicates right-hand inline duplicates, trims space before punctuation, and ignores inline triple backticks', () => {
		const merged = planSingleNoteTagAction('M.md', 'Do #todo #action today.\n', {
			kind: 'merge',
			sourceTags: ['todo'],
			targetTag: 'action',
		});
		expect(merged.nextContent).toBe('Do #action today.\n');

		const deleted = planSingleNoteTagAction('D.md', 'Drop #obsolete.\n', {
			kind: 'delete',
			tag: 'obsolete',
		});
		expect(deleted.nextContent).toBe('Drop.\n');

		const inlineBackticks = '```inline``` code\nKeep #draft here.\n';
		const fenced = planSingleNoteTagAction('F.md', inlineBackticks, {
			kind: 'rename',
			fromTag: 'draft',
			toTag: 'final',
		});
		expect(fenced.nextContent).toBe('```inline``` code\nKeep #final here.\n');

		const blockDelete = planSingleNoteTagAction('B.md', '---\ntags:\n  - obsolete\n---\nBody\n', {
			kind: 'delete',
			tag: 'obsolete',
		});
		expect(blockDelete.nextContent).toBe('---\ntags: []\n---\nBody\n');

		const dotCloser = '---\ntitle: Test\n...\nNo matching tags here.';
		const untouched = planSingleNoteTagAction('U.md', dotCloser, {
			kind: 'rename',
			fromTag: 'missing',
			toTag: 'other',
		});
		expect(untouched.changed).toBe(false);
		expect(untouched.nextContent).toBe(dotCloser);
	});
});

describe('batch planning, Free 30-note cap, and Pro unlimited', () => {
	it('caps Free batches at 30 notes and reports skippedByFreeLimit, while Pro processes all notes', () => {
		const notes: TagNoteInput[] = Array.from({ length: 42 }, (_, i) => ({
			path: `Notes/N-${String(i + 1).padStart(2, '0')}.md`,
			content: '---\ntags:\n  - draft\n---\n#draft\n',
		}));

		const freePreview = planBatchTagAction(notes, { kind: 'rename', fromTag: 'draft', toTag: 'review' }, false);
		expect(freePreview.totalScanned).toBe(42);
		expect(freePreview.changedCount).toBe(FREE_NOTE_LIMIT);
		expect(freePreview.skippedByFreeLimit).toBe(12);
		expect(freePreview.plans).toHaveLength(30);

		const proPreview = planBatchTagAction(notes, { kind: 'rename', fromTag: 'draft', toTag: 'review' }, true);
		expect(proPreview.changedCount).toBe(42);
		expect(proPreview.skippedByFreeLimit).toBe(0);
		expect(proPreview.plans).toHaveLength(42);
	});
});

describe('tag inventory and orphan/typo audit', () => {
	it('builds sorted inventory with frontmatter vs inline counts', () => {
		const notes: TagNoteInput[] = [
			{ path: 'A.md', content: '---\ntags: [alpha, beta]\n---\n#alpha\n' },
			{ path: 'B.md', content: 'Body #alpha #gamma\n' },
		];
		const inv = buildTagInventory(notes);
		expect(inv[0]).toMatchObject({ tag: 'alpha', noteCount: 2, totalCount: 3, frontmatterCount: 1, inlineCount: 2 });
		expect(inv.map((i) => i.tag)).toEqual(['alpha', 'beta', 'gamma']);
	});

	it('detects orphans, case mismatches, separator mismatches, and typos', () => {
		const notes: TagNoteInput[] = [
			{ path: 'A.md', content: '---\ntags: [meeting-notes, project]\n---\nBody\n' },
			{ path: 'B.md', content: '---\ntags: [meeting-notes, project]\n---\nBody\n' },
			{ path: 'C.md', content: '---\ntags: [meeting_notes, Project, meetng-notes, lone-orphan]\n---\nBody\n' },
		];
		const report = auditVaultTags(notes);
		expect(report.orphans.map((o) => o.tag)).toContain('lone-orphan');
		expect(report.typos.some((t) => t.reason === 'case' && t.typoTag === 'Project' && t.canonicalTag === 'project')).toBe(
			true,
		);
		expect(
			report.typos.some(
				(t) => t.reason === 'separator' && t.typoTag === 'meeting_notes' && t.canonicalTag === 'meeting-notes',
			),
		).toBe(true);
		expect(
			report.typos.some(
				(t) => t.reason === 'typo' && t.typoTag === 'meetng-notes' && t.canonicalTag === 'meeting-notes',
			),
		).toBe(true);
		expect(levenshteinDistance('meeting', 'meetng')).toBe(1);
	});
});

describe('UndoStack', () => {
	it('caps entries at MAX_UNDO_BATCHES and pops LIFO', () => {
		const stack = new UndoStack();
		for (let i = 0; i < MAX_UNDO_BATCHES + 5; i++) {
			stack.push(`Batch ${i}`, [{ path: `N${i}.md`, before: 'a', after: 'b' }]);
		}
		expect(stack.size()).toBe(MAX_UNDO_BATCHES);
		expect(stack.pop()?.label).toBe(`Batch ${MAX_UNDO_BATCHES + 4}`);
	});
});
