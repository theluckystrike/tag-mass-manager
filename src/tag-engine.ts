import type {
	BatchTagPreview,
	CaseNormalizeMode,
	NoteTagPlan,
	OrphanTagFinding,
	TagAction,
	TagAuditReport,
	TagChangeSummary,
	TagDiffLine,
	TagInventoryItem,
	TagLocation,
	TagNoteInput,
	TypoTagPair,
} from './types';

export const FREE_NOTE_LIMIT = 30;

const TAG_CHAR_RE = /^[\p{L}\p{N}_/-]+$/u;
const HAS_NON_DIGIT_RE = /[^\p{N}]/u;
const TAG_CHAR_SINGLE_RE = /[\p{L}\p{N}_/-]/u;

export function normalizeTag(raw: string): string {
	return raw
		.trim()
		.replace(/^#+/, '')
		.replace(/\/{2,}/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

export function normalizeFolderPrefix(raw: string): string {
	return raw
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+|\/+$/g, '');
}

export function isValidTag(raw: string): boolean {
	const cleaned = normalizeTag(raw);
	if (cleaned.length === 0) return false;
	if (!TAG_CHAR_RE.test(cleaned)) return false;
	if (!HAS_NON_DIGIT_RE.test(cleaned)) return false;
	const segments = cleaned.split('/');
	return segments.every((s) => s.length > 0);
}

export function formatNormalizedCase(tag: string, mode: CaseNormalizeMode): string {
	const cleaned = normalizeTag(tag);
	if (!cleaned) return '';
	return cleaned
		.split('/')
		.map((segment) => {
			if (mode === 'lowercase') {
				return segment.toLowerCase();
			}
			// Split camelCase boundaries before normalizing separators.
			const splitCamel = segment.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1-$2');
			if (mode === 'kebab-case') {
				return splitCamel.replace(/_+/g, '-').replace(/-{2,}/g, '-').toLowerCase();
			}
			return splitCamel.replace(/-+/g, '_').replace(/_{2,}/g, '_').toLowerCase();
		})
		.join('/');
}

interface FrontmatterSplit {
	hasFrontmatter: boolean;
	frontmatterLines: string[];
	body: string;
	eol: '\n' | '\r\n';
}

function splitFrontmatter(content: string): FrontmatterSplit {
	const eol: '\n' | '\r\n' = content.includes('\r\n') ? '\r\n' : '\n';
	const normalized = eol === '\r\n' ? content.replace(/\r\n/g, '\n') : content;

	if (!normalized.startsWith('---\n') && normalized !== '---') {
		return { hasFrontmatter: false, frontmatterLines: [], body: normalized, eol };
	}

	const lines = normalized.split('\n');
	let closeIdx = -1;
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i] ?? '';
		if (line.trim() === '---' || line.trim() === '...') {
			closeIdx = i;
			break;
		}
	}

	if (closeIdx === -1) {
		return { hasFrontmatter: false, frontmatterLines: [], body: normalized, eol };
	}

	const frontmatterLines = lines.slice(1, closeIdx);
	const bodyLines = lines.slice(closeIdx + 1);
	const body = bodyLines.join('\n');
	return { hasFrontmatter: true, frontmatterLines, body, eol };
}

function joinFrontmatter(split: FrontmatterSplit, fmLines: string[], body: string, hasFm: boolean): string {
	let out: string;
	if (hasFm) {
		const fmBlock = fmLines.length > 0 ? `---\n${fmLines.join('\n')}\n---` : '---\n---';
		out = body.length > 0 ? `${fmBlock}\n${body}` : `${fmBlock}\n`;
	} else {
		out = body;
	}
	return split.eol === '\r\n' ? out.replace(/\n/g, '\r\n') : out;
}

interface FrontmatterTagItem {
	tag: string;
	comment: string;
}

interface FrontmatterTagsBlock {
	startLine: number;
	endLine: number; // inclusive
	keyName: string;
	style: 'block' | 'inline-array' | 'scalar';
	items: FrontmatterTagItem[];
	tags: string[];
	indent: string;
	headerComment: string;
}

/** Splits an unquoted trailing YAML comment (preceded by whitespace) from a YAML value. */
function splitYamlComment(raw: string): { value: string; comment: string } {
	let inSingle = false;
	let inDouble = false;
	for (let i = 0; i < raw.length; i++) {
		const ch = raw[i];
		if (ch === "'" && !inDouble) {
			inSingle = !inSingle;
		} else if (ch === '"' && !inSingle && raw[i - 1] !== '\\') {
			inDouble = !inDouble;
		} else if (ch === '#' && !inSingle && !inDouble && i > 0 && /\s/.test(raw[i - 1] ?? '')) {
			let start = i;
			while (start > 0 && /\s/.test(raw[start - 1] ?? '')) start--;
			return { value: raw.slice(0, start), comment: raw.slice(start) };
		}
	}
	return { value: raw, comment: '' };
}

function unquoteYamlItem(raw: string): string {
	const trimmed = raw.trim();
	if (
		(trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
		(trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
	) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

function isYamlNullLiteral(raw: string): boolean {
	const trimmed = raw.trim();
	return trimmed === '' || trimmed === '~' || trimmed.toLowerCase() === 'null';
}

function parseYamlTagEntry(raw: string): FrontmatterTagItem | null {
	const { value, comment } = splitYamlComment(raw.trim());
	if (isYamlNullLiteral(value)) return null;
	const unquoted = unquoteYamlItem(value);
	const tag = normalizeTag(unquoted);
	if (tag.length === 0) return null;
	return { tag, comment };
}

function parseFrontmatterTagsBlock(fmLines: string[]): FrontmatterTagsBlock | null {
	for (let i = 0; i < fmLines.length; i++) {
		const line = fmLines[i] ?? '';
		const match = /^(tags?):\s*(.*)$/i.exec(line);
		if (!match) continue;

		const keyName = match[1] ?? 'tags';
		const rawRest = (match[2] ?? '').trim();
		const { value: rest, comment: headerComment } = rawRest.startsWith('#')
			? { value: '', comment: ` ${rawRest}` }
			: splitYamlComment(rawRest);
		const trimmedRest = rest.trim();

		// Inline array: tags: [a, b, "c"] # optional comment
		if (trimmedRest.startsWith('[') && trimmedRest.endsWith(']')) {
			const inner = trimmedRest.slice(1, -1).trim();
			const items: FrontmatterTagItem[] =
				inner.length === 0
					? []
					: inner
							.split(',')
							.map((entry) => parseYamlTagEntry(entry))
							.filter((item): item is FrontmatterTagItem => item !== null);
			return {
				startLine: i,
				endLine: i,
				keyName,
				style: 'inline-array',
				items,
				tags: items.map((it) => it.tag),
				indent: '  ',
				headerComment,
			};
		}

		// Inline scalar: tags: foo, bar OR tags: foo (ignore tags: null / tags: ~)
		if (trimmedRest.length > 0 && !trimmedRest.startsWith('#') && !isYamlNullLiteral(trimmedRest)) {
			const parts = trimmedRest.includes(',') ? trimmedRest.split(',') : trimmedRest.split(/\s+/);
			const items = parts
				.map((entry) => parseYamlTagEntry(entry))
				.filter((item): item is FrontmatterTagItem => item !== null);
			return {
				startLine: i,
				endLine: i,
				keyName,
				style: 'scalar',
				items,
				tags: items.map((it) => it.tag),
				indent: '  ',
				headerComment,
			};
		}

		// Block list (supports both 0-space indent `tags:\n- a` and indented `tags:\n  - a`)
		const items: FrontmatterTagItem[] = [];
		let endLine = i;
		let indent = '  ';
		let sawIndent = false;
		for (let j = i + 1; j < fmLines.length; j++) {
			const nextLine = fmLines[j] ?? '';
			const itemMatch = /^(\s*)-\s+(.*)$/.exec(nextLine);
			if (itemMatch) {
				if (!sawIndent) {
					indent = itemMatch[1] ?? '';
					sawIndent = true;
				}
				const parsed = parseYamlTagEntry(itemMatch[2] ?? '');
				if (parsed) items.push(parsed);
				endLine = j;
				continue;
			}
			if (nextLine.trim() === '') {
				const peek = fmLines[j + 1] ?? '';
				if (/^\s*-\s+/.test(peek)) {
					endLine = j;
					continue;
				}
				break;
			}
			break;
		}
		return {
			startLine: i,
			endLine,
			keyName,
			style: 'block',
			items,
			tags: items.map((it) => it.tag),
			indent,
			headerComment,
		};
	}
	return null;
}

function serializeFrontmatterTagsBlock(block: FrontmatterTagsBlock, nextItems: FrontmatterTagItem[]): string[] {
	const commentSuffix = block.headerComment;
	if (nextItems.length === 0) {
		return [`${block.keyName}: []${commentSuffix}`];
	}
	if (block.style === 'inline-array') {
		return [`${block.keyName}: [${nextItems.map((it) => it.tag).join(', ')}]${commentSuffix}`];
	}
	if (block.style === 'scalar' && nextItems.length === 1) {
		return [`${block.keyName}: ${nextItems[0]!.tag}${commentSuffix}`];
	}
	const lines = [`${block.keyName}:${commentSuffix}`];
	for (const item of nextItems) {
		lines.push(`${block.indent}- ${item.tag}${item.comment}`);
	}
	return lines;
}

interface InlineTagMatch {
	start: number; // index of '#'
	end: number; // exclusive end index
	tag: string; // normalized tag without '#'
}

interface ProtectedSpan {
	start: number;
	end: number;
}

function findProtectedSpans(line: string): ProtectedSpan[] {
	const spans: ProtectedSpan[] = [];
	const len = line.length;
	let i = 0;

	while (i < len) {
		// Inline code spans: one or more backticks
		if (line[i] === '`') {
			let tickCount = 0;
			while (i + tickCount < len && line[i + tickCount] === '`') tickCount++;
			const closeMarker = '`'.repeat(tickCount);
			const closeIdx = line.indexOf(closeMarker, i + tickCount);
			if (closeIdx !== -1) {
				spans.push({ start: i, end: closeIdx + tickCount });
				i = closeIdx + tickCount;
				continue;
			}
			i += tickCount;
			continue;
		}

		// HTML comments <!-- ... -->
		if (line.startsWith('<!--', i)) {
			const closeIdx = line.indexOf('-->', i + 4);
			if (closeIdx !== -1) {
				spans.push({ start: i, end: closeIdx + 3 });
				i = closeIdx + 3;
				continue;
			}
		}

		// Obsidian inline comments %% ... %%
		if (line.startsWith('%%', i)) {
			const closeIdx = line.indexOf('%%', i + 2);
			if (closeIdx !== -1) {
				spans.push({ start: i, end: closeIdx + 2 });
				i = closeIdx + 2;
				continue;
			}
		}

		// Wikilinks [[...]]
		if (line.startsWith('[[', i)) {
			const closeIdx = line.indexOf(']]', i + 2);
			if (closeIdx !== -1) {
				spans.push({ start: i, end: closeIdx + 2 });
				i = closeIdx + 2;
				continue;
			}
		}

		// Markdown link/image destination ](...)
		if (line.startsWith('](', i)) {
			let depth = 1;
			let j = i + 2;
			while (j < len && depth > 0) {
				if (line[j] === '(') depth++;
				else if (line[j] === ')') depth--;
				j++;
			}
			if (depth === 0) {
				spans.push({ start: i + 1, end: j });
				i = j;
				continue;
			}
		}

		// Autolinks / URLs with scheme (http, https, obsidian, file, mailto)
		if (
			line.startsWith('https://', i) ||
			line.startsWith('http://', i) ||
			line.startsWith('obsidian://', i) ||
			line.startsWith('file://', i) ||
			line.startsWith('mailto:', i)
		) {
			let j = i;
			while (j < len && !/[\s<>)\]]/.test(line[j] ?? '')) j++;
			spans.push({ start: i, end: j });
			i = j;
			continue;
		}

		i++;
	}

	return spans;
}

function isInsideProtectedSpan(pos: number, spans: ProtectedSpan[]): boolean {
	for (const span of spans) {
		if (pos >= span.start && pos < span.end) return true;
	}
	return false;
}

export function extractInlineTagsFromLine(line: string): InlineTagMatch[] {
	const spans = findProtectedSpans(line);
	const matches: InlineTagMatch[] = [];
	const len = line.length;

	for (let i = 0; i < len; i++) {
		if (line[i] !== '#') continue;
		if (isInsideProtectedSpan(i, spans)) continue;

		// Must be preceded by start-of-line or whitespace (not word char, not another '#')
		if (i > 0 && !/\s/.test(line[i - 1] ?? '')) continue;

		let j = i + 1;
		while (j < len && TAG_CHAR_SINGLE_RE.test(line[j] ?? '')) {
			j++;
		}

		// Trim trailing slashes that aren't valid tag endings
		while (j > i + 1 && line[j - 1] === '/') {
			j--;
		}

		if (j === i + 1) continue;
		const rawTag = line.slice(i + 1, j);
		if (!isValidTag(rawTag)) continue;

		matches.push({ start: i, end: j, tag: rawTag });
		i = j - 1;
	}

	return matches;
}

function isFenceLine(line: string): { char: '`' | '~'; length: number } | null {
	const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
	if (!m) return null;
	const seq = m[1] ?? '';
	const info = m[2] ?? '';
	const char = seq[0] === '~' ? '~' : '`';
	// CommonMark: backtick fence info string cannot contain backticks (prevents ```inline``` opening a fence)
	if (char === '`' && info.includes('`')) return null;
	return { char, length: seq.length };
}

function isFenceClose(line: string, fence: { char: '`' | '~'; length: number }): boolean {
	const trimmed = line.trim();
	if (trimmed.length < fence.length) return false;
	for (let i = 0; i < trimmed.length; i++) {
		if (trimmed[i] !== fence.char) return false;
	}
	return true;
}

export interface ExtractedNoteTags {
	frontmatterTags: string[];
	inlineTags: string[];
}

export function extractNoteTags(content: string): ExtractedNoteTags {
	const split = splitFrontmatter(content);
	const fmBlock = split.hasFrontmatter ? parseFrontmatterTagsBlock(split.frontmatterLines) : null;
	const frontmatterTags = fmBlock ? [...fmBlock.tags] : [];

	const inlineTags: string[] = [];
	const bodyLines = split.body.split('\n');
	let activeFence: { char: '`' | '~'; length: number } | null = null;

	for (const line of bodyLines) {
		if (activeFence) {
			if (isFenceClose(line, activeFence)) {
				activeFence = null;
			}
			continue;
		}
		const openFence = isFenceLine(line);
		if (openFence) {
			activeFence = openFence;
			continue;
		}
		for (const m of extractInlineTagsFromLine(line)) {
			inlineTags.push(m.tag);
		}
	}

	return { frontmatterTags, inlineTags };
}

function matchesTagExact(tag: string, target: string): boolean {
	return normalizeTag(tag).toLowerCase() === normalizeTag(target).toLowerCase();
}

function transformSingleTag(
	tag: string,
	action: TagAction,
): { changed: boolean; replacement: string[]; summaryAction?: TagChangeSummary['action'] } {
	const norm = normalizeTag(tag);

	switch (action.kind) {
		case 'rename': {
			const from = normalizeTag(action.fromTag);
			const to = normalizeTag(action.toTag);
			if (!from || !to || !isValidTag(to)) return { changed: false, replacement: [norm] };
			if (matchesTagExact(norm, from) && norm !== to) {
				return { changed: true, replacement: [to], summaryAction: 'renamed' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'delete': {
			const target = normalizeTag(action.tag);
			if (!target) return { changed: false, replacement: [norm] };
			if (matchesTagExact(norm, target)) {
				return { changed: true, replacement: [], summaryAction: 'deleted' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'refactor-hierarchy': {
			const fromPrefix = normalizeTag(action.fromPrefix);
			const toPrefix = normalizeTag(action.toPrefix);
			if (!fromPrefix || !toPrefix || !isValidTag(toPrefix)) return { changed: false, replacement: [norm] };
			const normLower = norm.toLowerCase();
			const fromLower = fromPrefix.toLowerCase();
			if (normLower === fromLower) {
				if (norm === toPrefix) return { changed: false, replacement: [norm] };
				return { changed: true, replacement: [toPrefix], summaryAction: 'renamed' };
			}
			if (normLower.startsWith(`${fromLower}/`)) {
				const suffix = norm.slice(fromPrefix.length);
				const next = `${toPrefix}${suffix}`;
				if (next === norm) return { changed: false, replacement: [norm] };
				return { changed: true, replacement: [next], summaryAction: 'renamed' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'merge': {
			const target = normalizeTag(action.targetTag);
			const sources = action.sourceTags.map((s) => normalizeTag(s)).filter((s) => s.length > 0);
			if (!target || !isValidTag(target) || sources.length === 0) return { changed: false, replacement: [norm] };
			if (sources.some((s) => matchesTagExact(norm, s)) && norm !== target) {
				return { changed: true, replacement: [target], summaryAction: 'merged' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'split': {
			const source = normalizeTag(action.sourceTag);
			const targets = action.targetTags.map((t) => normalizeTag(t)).filter((t) => isValidTag(t));
			if (!source || targets.length === 0) return { changed: false, replacement: [norm] };
			if (matchesTagExact(norm, source)) {
				return { changed: true, replacement: targets, summaryAction: 'split' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'normalize-case': {
			const scope = action.scopePrefix ? normalizeTag(action.scopePrefix).toLowerCase() : '';
			if (scope) {
				const lower = norm.toLowerCase();
				if (lower !== scope && !lower.startsWith(`${scope}/`)) {
					return { changed: false, replacement: [norm] };
				}
			}
			const next = formatNormalizedCase(norm, action.mode);
			if (next && next !== norm) {
				return { changed: true, replacement: [next], summaryAction: 'normalized' };
			}
			return { changed: false, replacement: [norm] };
		}

		case 'add':
			return { changed: false, replacement: [norm] };
	}
}

function dedupeFrontmatterItems(items: FrontmatterTagItem[]): FrontmatterTagItem[] {
	const seen = new Set<string>();
	const out: FrontmatterTagItem[] = [];
	for (const item of items) {
		const key = item.tag.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(item);
	}
	return out;
}

function rewriteInlineLine(line: string, action: TagAction, changes: TagChangeSummary[]): string {
	const matches = extractInlineTagsFromLine(line);
	if (matches.length === 0) return line;

	// Pre-collect unchanged tags on the line so right-hand duplicates are also deduplicated cleanly.
	const seenOnLine = new Set<string>();
	const results = matches.map((m) => {
		const res = transformSingleTag(m.tag, action);
		if (!res.changed) {
			seenOnLine.add(m.tag.toLowerCase());
		}
		return res;
	});

	let out = '';
	let cursor = 0;
	let anyChanged = false;

	const removeTagSpan = (beforeChunk: string, endPos: number): number => {
		const nextChar = line[endPos];
		const prevChar = beforeChunk.length > 0 ? beforeChunk[beforeChunk.length - 1] : out[out.length - 1];
		if (prevChar === ' ' && nextChar === ' ') {
			out += beforeChunk;
			return endPos + 1;
		}
		if (prevChar === ' ' && (nextChar === undefined || nextChar === '\n' || /[.,;:!?)]/.test(nextChar))) {
			if (beforeChunk.length > 0) {
				out += beforeChunk.slice(0, -1);
			} else if (out.endsWith(' ')) {
				out = out.slice(0, -1);
			}
			return endPos;
		}
		if (prevChar === undefined && nextChar === ' ') {
			out += beforeChunk;
			return endPos + 1;
		}
		out += beforeChunk;
		return endPos;
	};

	for (let idx = 0; idx < matches.length; idx++) {
		const m = matches[idx]!;
		const res = results[idx]!;
		if (!res.changed) continue;

		anyChanged = true;
		const beforeChunk = line.slice(cursor, m.start);

		if (res.replacement.length === 0) {
			cursor = removeTagSpan(beforeChunk, m.end);
			changes.push({ location: 'inline', action: 'deleted', before: `#${m.tag}` });
		} else {
			const uniqueNext = res.replacement.filter((t) => {
				const k = t.toLowerCase();
				if (seenOnLine.has(k)) return false;
				seenOnLine.add(k);
				return true;
			});
			const replacementText = uniqueNext.map((t) => `#${t}`).join(' ');
			if (replacementText.length === 0) {
				cursor = removeTagSpan(beforeChunk, m.end);
			} else {
				out += beforeChunk + replacementText;
				cursor = m.end;
			}
			changes.push({
				location: 'inline',
				action: res.summaryAction ?? 'renamed',
				before: `#${m.tag}`,
				after: res.replacement.map((t) => `#${t}`).join(' '),
			});
		}
	}

	if (!anyChanged) return line;
	out += line.slice(cursor);
	return out;
}

interface RawDiffOp {
	kind: 'same' | 'removed' | 'added';
	beforeLine: string;
	afterLine: string;
	beforeIdx: number;
	afterIdx: number;
}

function alignLineDiff(beforeLines: string[], afterLines: string[]): TagDiffLine[] {
	// Trim matching prefix and suffix so LCS only runs on the changed core.
	let prefix = 0;
	while (prefix < beforeLines.length && prefix < afterLines.length && beforeLines[prefix] === afterLines[prefix]) {
		prefix++;
	}
	let suffix = 0;
	while (
		suffix < beforeLines.length - prefix &&
		suffix < afterLines.length - prefix &&
		beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
	) {
		suffix++;
	}

	const aMid = beforeLines.slice(prefix, beforeLines.length - suffix);
	const bMid = afterLines.slice(prefix, afterLines.length - suffix);

	const ops: RawDiffOp[] = [];
	for (let i = 0; i < prefix; i++) {
		ops.push({ kind: 'same', beforeLine: beforeLines[i] ?? '', afterLine: afterLines[i] ?? '', beforeIdx: i, afterIdx: i });
	}

	const m = aMid.length;
	const n = bMid.length;

	// Myers O((m+n)*D) shortest edit script: handles 10,000+ line notes in sub-millisecond time
	// when frontmatter and a distant bottom inline tag both change.
	const maxD = Math.min(m + n, 400);
	const offset = maxD;
	const v = new Int32Array(2 * maxD + 1);
	const trace: Int32Array[] = [];
	let foundD = -1;

	outer: for (let d = 0; d <= maxD; d++) {
		trace.push(v.slice());
		for (let k = -d; k <= d; k += 2) {
			const idx = k + offset;
			let x: number;
			if (k === -d || (k !== d && (v[idx - 1] ?? 0) < (v[idx + 1] ?? 0))) {
				x = v[idx + 1] ?? 0;
			} else {
				x = (v[idx - 1] ?? 0) + 1;
			}
			let y = x - k;
			while (x < m && y < n && aMid[x] === bMid[y]) {
				x++;
				y++;
			}
			v[idx] = x;
			if (x >= m && y >= n) {
				foundD = d;
				break outer;
			}
		}
	}

	if (foundD >= 0) {
		const midOps: RawDiffOp[] = [];
		let x = m;
		let y = n;
		for (let d = foundD; d > 0; d--) {
			const prevV = trace[d]!;
			const k = x - y;
			let prevK: number;
			if (k === -d || (k !== d && (prevV[k - 1 + offset] ?? 0) < (prevV[k + 1 + offset] ?? 0))) {
				prevK = k + 1;
			} else {
				prevK = k - 1;
			}
			const prevX = prevV[prevK + offset] ?? 0;
			const prevY = prevX - prevK;

			while (x > prevX && y > prevY) {
				x--;
				y--;
				midOps.push({
					kind: 'same',
					beforeLine: aMid[x] ?? '',
					afterLine: bMid[y] ?? '',
					beforeIdx: prefix + x,
					afterIdx: prefix + y,
				});
			}
			if (x === prevX) {
				y--;
				midOps.push({
					kind: 'added',
					beforeLine: '',
					afterLine: bMid[y] ?? '',
					beforeIdx: prefix + x,
					afterIdx: prefix + y,
				});
			} else {
				x--;
				midOps.push({
					kind: 'removed',
					beforeLine: aMid[x] ?? '',
					afterLine: '',
					beforeIdx: prefix + x,
					afterIdx: prefix + y,
				});
			}
		}
		while (x > 0 && y > 0) {
			x--;
			y--;
			midOps.push({
				kind: 'same',
				beforeLine: aMid[x] ?? '',
				afterLine: bMid[y] ?? '',
				beforeIdx: prefix + x,
				afterIdx: prefix + y,
			});
		}
		for (let r = midOps.length - 1; r >= 0; r--) {
			ops.push(midOps[r]!);
		}
	} else {
		// Fallback only when more than 400 lines changed in a single note: match identical lines by index
		// before emitting removed/added so unchanged lines are never marked as changed.
		const common = Math.min(m, n);
		for (let i = 0; i < common; i++) {
			if (aMid[i] === bMid[i]) {
				ops.push({ kind: 'same', beforeLine: aMid[i] ?? '', afterLine: bMid[i] ?? '', beforeIdx: prefix + i, afterIdx: prefix + i });
			} else {
				ops.push({ kind: 'removed', beforeLine: aMid[i] ?? '', afterLine: '', beforeIdx: prefix + i, afterIdx: prefix + i });
				ops.push({ kind: 'added', beforeLine: '', afterLine: bMid[i] ?? '', beforeIdx: prefix + i, afterIdx: prefix + i });
			}
		}
		for (let i = common; i < m; i++) {
			ops.push({ kind: 'removed', beforeLine: aMid[i] ?? '', afterLine: '', beforeIdx: prefix + i, afterIdx: prefix + n });
		}
		for (let j = common; j < n; j++) {
			ops.push({ kind: 'added', beforeLine: '', afterLine: bMid[j] ?? '', beforeIdx: prefix + m, afterIdx: prefix + j });
		}
	}

	for (let k = 0; k < suffix; k++) {
		const bi = beforeLines.length - suffix + k;
		const ai = afterLines.length - suffix + k;
		ops.push({ kind: 'same', beforeLine: beforeLines[bi] ?? '', afterLine: afterLines[ai] ?? '', beforeIdx: bi, afterIdx: ai });
	}

	// Pair consecutive removed + added runs into side-by-side 'changed' rows.
	const rows: TagDiffLine[] = [];
	let idx = 0;
	while (idx < ops.length) {
		const op = ops[idx]!;
		if (op.kind === 'same') {
			rows.push({
				lineNumber: op.afterIdx + 1,
				kind: 'same',
				beforeLine: op.beforeLine,
				afterLine: op.afterLine,
			});
			idx++;
			continue;
		}
		const removedRun: RawDiffOp[] = [];
		const addedRun: RawDiffOp[] = [];
		while (idx < ops.length && ops[idx]!.kind === 'removed') {
			removedRun.push(ops[idx]!);
			idx++;
		}
		while (idx < ops.length && ops[idx]!.kind === 'added') {
			addedRun.push(ops[idx]!);
			idx++;
		}
		const pairCount = Math.min(removedRun.length, addedRun.length);
		for (let p = 0; p < pairCount; p++) {
			rows.push({
				lineNumber: addedRun[p]!.afterIdx + 1,
				kind: 'changed',
				beforeLine: removedRun[p]!.beforeLine,
				afterLine: addedRun[p]!.afterLine,
			});
		}
		for (let p = pairCount; p < removedRun.length; p++) {
			rows.push({
				lineNumber: removedRun[p]!.beforeIdx + 1,
				kind: 'removed',
				beforeLine: removedRun[p]!.beforeLine,
				afterLine: '',
			});
		}
		for (let p = pairCount; p < addedRun.length; p++) {
			rows.push({
				lineNumber: addedRun[p]!.afterIdx + 1,
				kind: 'added',
				beforeLine: '',
				afterLine: addedRun[p]!.afterLine,
			});
		}
	}

	// Keep only changed rows + 1 context line before and after each change.
	const keep = new Set<number>();
	for (let r = 0; r < rows.length; r++) {
		if (rows[r]!.kind !== 'same') {
			if (r > 0) keep.add(r - 1);
			keep.add(r);
			if (r + 1 < rows.length) keep.add(r + 1);
		}
	}

	return Array.from(keep)
		.sort((a, b) => a - b)
		.map((r) => rows[r]!);
}

export function computeDiffLines(before: string, after: string): TagDiffLine[] {
	if (before === after) return [];
	const beforeLines = before.replace(/\r\n/g, '\n').split('\n');
	const afterLines = after.replace(/\r\n/g, '\n').split('\n');
	return alignLineDiff(beforeLines, afterLines);
}

export function planSingleNoteTagAction(
	path: string,
	content: string,
	action: TagAction,
	folderPrefix = '',
): NoteTagPlan {
	const normFolder = normalizeFolderPrefix(folderPrefix).toLowerCase();
	if (normFolder !== '') {
		const pathLower = path.replace(/^\/+/, '').toLowerCase();
		if (!pathLower.startsWith(`${normFolder}/`)) {
			return {
				path,
				matched: false,
				changed: false,
				nextContent: content,
				changes: [],
				diffLines: [],
			};
		}
	}

	const split = splitFrontmatter(content);
	const changes: TagChangeSummary[] = [];
	let fmLines = [...split.frontmatterLines];
	let hasFm = split.hasFrontmatter;
	let body = split.body;

	if (action.kind === 'add') {
		const tagToAdd = normalizeTag(action.tag);
		if (!isValidTag(tagToAdd)) {
			return { path, matched: true, changed: false, nextContent: content, changes: [], diffLines: [] };
		}

		const existing = extractNoteTags(content);
		const alreadyHas = [...existing.frontmatterTags, ...existing.inlineTags].some((t) =>
			matchesTagExact(t, tagToAdd),
		);
		if (alreadyHas) {
			return { path, matched: true, changed: false, nextContent: content, changes: [], diffLines: [] };
		}

		if (action.target === 'frontmatter') {
			if (hasFm) {
				const block = parseFrontmatterTagsBlock(fmLines);
				if (block) {
					const nextItems = dedupeFrontmatterItems([...block.items, { tag: tagToAdd, comment: '' }]);
					const serialized = serializeFrontmatterTagsBlock(block, nextItems);
					fmLines.splice(block.startLine, block.endLine - block.startLine + 1, ...serialized);
				} else {
					fmLines.push('tags:', `  - ${tagToAdd}`);
				}
			} else {
				hasFm = true;
				fmLines = ['tags:', `  - ${tagToAdd}`];
			}
			changes.push({ location: 'frontmatter', action: 'added', after: `#${tagToAdd}` });
		} else {
			const trimmedEnd = body.endsWith('\n') ? body : `${body}\n`;
			body = trimmedEnd.length === 1 && trimmedEnd === '\n' ? `#${tagToAdd}\n` : `${trimmedEnd}#${tagToAdd}\n`;
			changes.push({ location: 'inline', action: 'added', after: `#${tagToAdd}` });
		}

		const nextContent = joinFrontmatter(split, fmLines, body, hasFm);
		return {
			path,
			matched: true,
			changed: nextContent !== content,
			nextContent,
			changes,
			diffLines: computeDiffLines(content, nextContent),
		};
	}

	// Transform frontmatter tags (preserving unrelated tags, emoji tags, and YAML comments)
	if (hasFm) {
		const block = parseFrontmatterTagsBlock(fmLines);
		if (block && block.items.length > 0) {
			let fmChanged = false;
			const nextRaw: FrontmatterTagItem[] = [];
			for (const item of block.items) {
				const res = transformSingleTag(item.tag, action);
				if (res.changed) {
					fmChanged = true;
					changes.push({
						location: 'frontmatter',
						action: res.summaryAction ?? 'renamed',
						before: `#${item.tag}`,
						after: res.replacement.length > 0 ? res.replacement.map((r) => `#${r}`).join(' ') : undefined,
					});
					for (let r = 0; r < res.replacement.length; r++) {
						nextRaw.push({ tag: res.replacement[r]!, comment: r === 0 ? item.comment : '' });
					}
				} else {
					nextRaw.push(item);
				}
			}
			if (fmChanged) {
				const nextItems = dedupeFrontmatterItems(nextRaw);
				const serialized = serializeFrontmatterTagsBlock(block, nextItems);
				fmLines.splice(block.startLine, block.endLine - block.startLine + 1, ...serialized);
			}
		}
	}

	// Transform inline body tags (code block and URL safe)
	const bodyLines = body.split('\n');
	let activeFence: { char: '`' | '~'; length: number } | null = null;
	const nextBodyLines: string[] = [];
	for (const line of bodyLines) {
		if (activeFence) {
			nextBodyLines.push(line);
			if (isFenceClose(line, activeFence)) {
				activeFence = null;
			}
			continue;
		}
		const openFence = isFenceLine(line);
		if (openFence) {
			activeFence = openFence;
			nextBodyLines.push(line);
			continue;
		}
		nextBodyLines.push(rewriteInlineLine(line, action, changes));
	}
	body = nextBodyLines.join('\n');

	if (changes.length === 0) {
		return {
			path,
			matched: true,
			changed: false,
			nextContent: content,
			changes: [],
			diffLines: [],
		};
	}

	const nextContent = joinFrontmatter(split, fmLines, body, hasFm);
	const changed = nextContent !== content;

	return {
		path,
		matched: true,
		changed,
		nextContent,
		changes: changed ? changes : [],
		diffLines: changed ? computeDiffLines(content, nextContent) : [],
	};
}

export function planBatchTagAction(
	notes: TagNoteInput[],
	action: TagAction,
	isPro: boolean,
	folderPrefix = '',
): BatchTagPreview {
	const sortedNotes = [...notes].sort((a, b) => a.path.localeCompare(b.path));
	const contentByPath = new Map<string, string>();
	for (const n of sortedNotes) contentByPath.set(n.path, n.content);

	const allChangedPlans: NoteTagPlan[] = [];
	const originalContentByPath: Record<string, string> = {};
	let matchedCount = 0;

	for (const note of sortedNotes) {
		const plan = planSingleNoteTagAction(note.path, note.content, action, folderPrefix);
		if (plan.matched) matchedCount++;
		if (plan.changed) {
			allChangedPlans.push(plan);
		}
	}

	const limit = isPro ? allChangedPlans.length : FREE_NOTE_LIMIT;
	const appliedPlans = allChangedPlans.slice(0, limit);
	const skippedByFreeLimit = Math.max(0, allChangedPlans.length - appliedPlans.length);

	for (const p of appliedPlans) {
		const orig = contentByPath.get(p.path);
		if (orig !== undefined) originalContentByPath[p.path] = orig;
	}

	return {
		totalScanned: sortedNotes.length,
		matchedCount,
		changedCount: appliedPlans.length,
		skippedByFreeLimit,
		plans: appliedPlans,
		originalContentByPath,
	};
}

export function buildTagInventory(notes: TagNoteInput[], folderPrefix = ''): TagInventoryItem[] {
	const normFolder = normalizeFolderPrefix(folderPrefix).toLowerCase();
	const map = new Map<
		string,
		{
			tag: string;
			notes: Set<string>;
			totalCount: number;
			frontmatterCount: number;
			inlineCount: number;
		}
	>();

	for (const note of notes) {
		if (normFolder !== '') {
			const pathLower = note.path.replace(/^\/+/, '').toLowerCase();
			if (!pathLower.startsWith(`${normFolder}/`)) continue;
		}
		const { frontmatterTags, inlineTags } = extractNoteTags(note.content);

		const record = (rawTag: string, loc: TagLocation) => {
			const tag = normalizeTag(rawTag);
			if (tag.length === 0) return;
			let entry = map.get(tag);
			if (!entry) {
				entry = { tag, notes: new Set<string>(), totalCount: 0, frontmatterCount: 0, inlineCount: 0 };
				map.set(tag, entry);
			}
			entry.notes.add(note.path);
			entry.totalCount++;
			if (loc === 'frontmatter') entry.frontmatterCount++;
			else entry.inlineCount++;
		};

		for (const t of frontmatterTags) record(t, 'frontmatter');
		for (const t of inlineTags) record(t, 'inline');
	}

	return Array.from(map.values())
		.map((entry) => ({
			tag: entry.tag,
			noteCount: entry.notes.size,
			totalCount: entry.totalCount,
			frontmatterCount: entry.frontmatterCount,
			inlineCount: entry.inlineCount,
			samplePaths: Array.from(entry.notes).sort().slice(0, 5),
		}))
		.sort((a, b) => b.noteCount - a.noteCount || a.tag.localeCompare(b.tag));
}

export function levenshteinDistance(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	if (m === 0) return n;
	if (n === 0) return m;
	let prev = Array.from({ length: n + 1 }, (_, i) => i);
	let curr = new Array<number>(n + 1).fill(0);

	for (let i = 1; i <= m; i++) {
		curr[0] = i;
		for (let j = 1; j <= n; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
		}
		const tmp = prev;
		prev = curr;
		curr = tmp;
	}
	return prev[n] ?? 0;
}

export function auditVaultTags(notes: TagNoteInput[], folderPrefix = ''): TagAuditReport {
	const inventory = buildTagInventory(notes, folderPrefix);
	const orphans: OrphanTagFinding[] = [];

	for (const item of inventory) {
		if (item.noteCount === 1 && item.samplePaths[0]) {
			orphans.push({
				tag: item.tag,
				path: item.samplePaths[0],
				location: item.frontmatterCount > 0 ? 'frontmatter' : 'inline',
			});
		}
	}
	orphans.sort((a, b) => a.tag.localeCompare(b.tag));

	const typos: TypoTagPair[] = [];
	const capped = inventory.slice(0, 400);

	for (let i = 0; i < capped.length; i++) {
		const a = capped[i]!;
		for (let j = i + 1; j < capped.length; j++) {
			const b = capped[j]!;
			const aLower = a.tag.toLowerCase();
			const bLower = b.tag.toLowerCase();

			let reason: TypoTagPair['reason'] | null = null;
			let distance = 0;

			if (aLower === bLower) {
				reason = 'case';
				distance = 0;
			} else if (aLower.replace(/[-_]/g, '') === bLower.replace(/[-_]/g, '')) {
				reason = 'separator';
				distance = 1;
			} else {
				const maxLen = Math.max(aLower.length, bLower.length);
				const minLen = Math.min(aLower.length, bLower.length);
				const threshold = maxLen >= 7 ? 2 : maxLen >= 4 ? 1 : 0;
				if (threshold > 0 && maxLen - minLen <= threshold) {
					const dist = levenshteinDistance(aLower, bLower);
					if (dist > 0 && dist <= threshold) {
						reason = 'typo';
						distance = dist;
					}
				}
			}

			if (!reason) continue;

			const aIsCanonical = a.noteCount > b.noteCount || (a.noteCount === b.noteCount && a.tag < b.tag);
			const canonical = aIsCanonical ? a : b;
			const typo = aIsCanonical ? b : a;

			typos.push({
				typoTag: typo.tag,
				canonicalTag: canonical.tag,
				typoCount: typo.noteCount,
				canonicalCount: canonical.noteCount,
				reason,
				distance,
			});
		}
	}

	typos.sort((a, b) => a.distance - b.distance || b.canonicalCount - a.canonicalCount || a.typoTag.localeCompare(b.typoTag));

	return {
		totalNotes: notes.length,
		totalUniqueTags: inventory.length,
		orphans,
		typos,
	};
}
