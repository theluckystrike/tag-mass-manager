export type TagLocation = 'frontmatter' | 'inline';

export type CaseNormalizeMode = 'lowercase' | 'kebab-case' | 'snake_case';

export interface TagNoteInput {
	path: string;
	content: string;
}

export interface TagInventoryItem {
	tag: string;
	noteCount: number;
	totalCount: number;
	frontmatterCount: number;
	inlineCount: number;
	samplePaths: string[];
}

export type TagAction =
	| {
			kind: 'add';
			tag: string;
			target: TagLocation;
	  }
	| {
			kind: 'rename';
			fromTag: string;
			toTag: string;
	  }
	| {
			kind: 'delete';
			tag: string;
	  }
	| {
			kind: 'refactor-hierarchy';
			fromPrefix: string;
			toPrefix: string;
	  }
	| {
			kind: 'merge';
			sourceTags: string[];
			targetTag: string;
	  }
	| {
			kind: 'split';
			sourceTag: string;
			targetTags: string[];
	  }
	| {
			kind: 'normalize-case';
			mode: CaseNormalizeMode;
			scopePrefix?: string;
	  };

export interface TagChangeSummary {
	location: TagLocation;
	action: 'added' | 'renamed' | 'deleted' | 'merged' | 'split' | 'normalized';
	before?: string;
	after?: string;
}

export interface TagDiffLine {
	lineNumber: number;
	kind: 'same' | 'added' | 'removed' | 'changed';
	beforeLine: string;
	afterLine: string;
}

export interface NoteTagPlan {
	path: string;
	matched: boolean;
	changed: boolean;
	nextContent: string;
	changes: TagChangeSummary[];
	diffLines: TagDiffLine[];
}

export interface BatchTagPreview {
	totalScanned: number;
	matchedCount: number;
	changedCount: number;
	skippedByFreeLimit: number;
	plans: NoteTagPlan[];
	originalContentByPath: Record<string, string>;
}

export interface OrphanTagFinding {
	tag: string;
	path: string;
	location: TagLocation;
}

export interface TypoTagPair {
	typoTag: string;
	canonicalTag: string;
	typoCount: number;
	canonicalCount: number;
	reason: 'case' | 'separator' | 'typo';
	distance: number;
}

export interface TagAuditReport {
	totalNotes: number;
	totalUniqueTags: number;
	orphans: OrphanTagFinding[];
	typos: TypoTagPair[];
}

export interface UndoFileSnapshot {
	path: string;
	before: string;
	after: string;
}

export interface UndoBatchEntry {
	id: string;
	label: string;
	timestamp: number;
	files: UndoFileSnapshot[];
}

export interface TagMassManagerSettings {
	defaultFolder: string;
	defaultAddTarget: TagLocation;
	showStatusBar: boolean;
	requirePreview: boolean;
}
