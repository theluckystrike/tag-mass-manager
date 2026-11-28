import type { UndoBatchEntry, UndoFileSnapshot } from './types';

export const MAX_UNDO_BATCHES = 20;

export class UndoStack {
	private readonly entries: UndoBatchEntry[] = [];

	push(label: string, files: UndoFileSnapshot[]): UndoBatchEntry | null {
		if (files.length === 0) return null;
		const entry: UndoBatchEntry = {
			id: `batch-${Date.now()}-${this.entries.length + 1}`,
			label,
			timestamp: Date.now(),
			files: files.map((f) => ({ ...f })),
		};
		this.entries.push(entry);
		while (this.entries.length > MAX_UNDO_BATCHES) {
			this.entries.shift();
		}
		return entry;
	}

	pop(): UndoBatchEntry | null {
		return this.entries.pop() ?? null;
	}

	peek(): UndoBatchEntry | null {
		return this.entries[this.entries.length - 1] ?? null;
	}

	size(): number {
		return this.entries.length;
	}

	clear(): void {
		this.entries.length = 0;
	}
}
