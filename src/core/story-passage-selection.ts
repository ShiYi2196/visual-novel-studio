import { passageTextBodyStart, passageTextRowAt, type PassageTextDraft } from './story-passage-text';

export interface PassageTextRange { start: number; end: number; direction: 'forward' | 'backward' | 'none' }

export function relocatePassageTextSelection(before: PassageTextDraft, after: PassageTextDraft, selection: PassageTextRange): PassageTextRange {
  const positions = new Map(after.rows.flatMap(row => row.lineId ? [[row.lineId, row] as const] : []));
  const relocate = (offset: number) => {
    const index = passageTextRowAt(before.rows, offset), row = before.rows[index];
    if (!row) return 0;
    const target = row.lineId ? positions.get(row.lineId) : undefined;
    if (target) {
      const sourceBody = passageTextBodyStart(row.raw), targetBody = passageTextBodyStart(target.raw), relative = Math.max(0, offset - row.start);
      return target.start + (relative < sourceBody ? Math.min(targetBody, relative)
        : targetBody + Math.min(target.raw.length - targetBody, relative - sourceBody));
    }
    for (let distance = 1; distance < before.rows.length; distance++) {
      const following = before.rows[index + distance]?.lineId, preceding = before.rows[index - distance]?.lineId;
      const next = following ? positions.get(following) : undefined;
      if (next) return next.start;
      const previous = preceding ? positions.get(preceding) : undefined;
      if (previous) return previous.end;
    }
    const fallback = after.rows[Math.min(index, after.rows.length - 1)];
    return fallback ? fallback.start + Math.max(0, Math.min(fallback.raw.length, offset - row.start)) : 0;
  };
  const start = relocate(selection.start), end = relocate(selection.end);
  return start <= end ? { start, end, direction: selection.direction }
    : { start: end, end: start, direction: selection.direction === 'backward' ? 'forward' : 'backward' };
}
