// The Pro features of this plugin, one line each. The "What Pro adds" window, the README Pro section and notemods.com
// use these lines word for word. Each gate is a text of the Pro check in src; tests/what-pro.test.ts checks it.
// No imports with code: tools and tests read this file as plain data.
import type { WhatProFeature } from './license/github-obsidian';

export const PRO_FEATURES: WhatProFeature[] = [
	{
		id: 'unlimited',
		line: 'Update unlimited notes across your entire vault without the 30-note free cap.',
		gate: { file: 'src/main.ts', text: "if (!this.needPro('Unlimited vault-wide tag actions')) return;" },
	},
	{
		id: 'refactor',
		line: 'Refactor nested tag hierarchies, merge or split tags, normalize casing, and inspect dry-run side-by-side diffs.',
		gate: { file: 'src/main.ts', text: "if (!this.needPro('Tag hierarchy refactoring and rules')) return;" },
	},
	{
		id: 'audit',
		line: 'Audit single-use orphan tags and near-duplicate typo or case mismatches with one-click cleanup.',
		gate: { file: 'src/main.ts', text: "if (!this.needPro('Orphan and typo tag audit')) return;" },
	},
	{
		id: 'undo',
		line: 'Revert an entire tag batch atomically in one click while automatically skipping notes edited after the batch.',
		gate: { file: 'src/main.ts', text: "if (!this.needPro('One-click batch undo')) return 0;" },
	},
];
