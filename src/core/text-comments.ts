export interface TextCommentRange { start: number; end: number; kind: 'line' | 'block'; closed: boolean }
export interface TextCommentScan { masked: string; ranges: TextCommentRange[]; unterminated?: number }

const recentScans = new Map<string, TextCommentScan>();
const recentLineScans = new Map<string, TextCommentScan>();

export function scanTextComments(source: string): TextCommentScan {
  if (!source.includes('//') && !source.includes('/*')) return { masked: source, ranges: [] };
  const cache = /[\r\n]/.test(source) ? recentScans : recentLineScans;
  const cached = cache.get(source);
  if (cached) return cached;
  const ranges: TextCommentRange[] = [];
  let quote = '', escaped = false;
  for (let offset = 0; offset < source.length; offset++) {
    const character = source[offset];
    if (character === '\n' || character === '\r') { quote = ''; escaped = false; continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" && !/[\p{L}\p{N}]/u.test(source[offset - 1] ?? '')) { quote = character; continue; }
    if (character !== '/') continue;
    if (source[offset + 1] === '/' && source[offset - 1] === ':' && /[a-z][a-z\d+.-]*:$/i.test(source.slice(Math.max(0, offset - 32), offset))) {
      while (offset + 1 < source.length && !/[\s"'<>「」“”]/u.test(source[offset + 1])) offset++;
      continue;
    }
    if (source[offset + 1] === '/') {
      let end = offset + 2;
      while (end < source.length && source[end] !== '\r' && source[end] !== '\n') end++;
      ranges.push({ start: offset, end, kind: 'line', closed: true }); offset = end - 1;
    } else if (source[offset + 1] === '*') {
      const close = source.indexOf('*/', offset + 2), end = close < 0 ? source.length : close + 2;
      ranges.push({ start: offset, end, kind: 'block', closed: close >= 0 }); offset = end - 1;
    }
  }
  const parts: string[] = [];
  let offset = 0;
  for (const range of ranges) {
    parts.push(source.slice(offset, range.start), source.slice(range.start, range.end).replace(/[^\r\n]/g, ' '));
    offset = range.end;
  }
  parts.push(source.slice(offset));
  const result: TextCommentScan = { masked: ranges.length ? parts.join('') : source, ranges,
    ...(ranges.at(-1)?.closed === false ? { unterminated: ranges.at(-1)!.start } : {}) };
  if (cache.size >= 4) cache.delete(cache.keys().next().value!);
  cache.set(source, result);
  return result;
}

export function textCommentAt(source: string, offset: number): TextCommentRange | undefined {
  const ranges = scanTextComments(source).ranges;
  let lower = 0, upper = ranges.length;
  while (lower < upper) {
    const middle = (lower + upper) >>> 1;
    if (ranges[middle].start <= offset) lower = middle + 1; else upper = middle;
  }
  const range = ranges[lower - 1];
  return range && (offset < range.end || offset === range.end && (range.kind === 'line' || !range.closed)) ? range : undefined;
}

export function rewriteCommentedRows(source: string, rewrite: (row: string, index: number) => string[]): string {
  const normalized = source.replace(/\r\n?/g, '\n'), scan = scanTextComments(normalized), raw = normalized.split('\n'), masked = scan.masked.split('\n');
  const rewritten = masked.map(rewrite);
  if (!scan.ranges.length) return rewritten.flat().join('\n');
  if (rewritten.every((rows, index) => rows.length === 1 && rows[0] === masked[index])) return source;
  const starts = [0];
  raw.forEach((row, index) => { starts[index + 1] = starts[index] + row.length + 1; });
  const retained = raw.map((row, index) => rewritten[index].length === 1 && rewritten[index][0] === masked[index] ? row : rewritten[index].join('\n'));
  const detached: string[] = [];
  let startLine = 0, endLine = 0;
  for (const range of scan.ranges) {
    while (starts[startLine + 1] <= range.start) startLine++;
    endLine = startLine;
    while (starts[endLine + 1] < range.end) endLine++;
    const changed = masked.slice(startLine, endLine + 1).some((row, offset) => rewritten[startLine + offset].length !== 1 || rewritten[startLine + offset][0] !== row);
    if (!changed) continue;
    for (let index = startLine; index <= endLine; index++) {
      if (rewritten[index].length === 1 && rewritten[index][0] === masked[index]) retained[index] = masked[index];
    }
    const comment = normalized.slice(range.start, range.end);
    if (range.kind === 'line' && rewritten[startLine].length) retained[startLine] = retained[startLine].trimEnd() + ' ' + comment;
    else detached.push(comment);
  }
  const generated = retained.filter((row, index) => rewritten[index].length || row).join('\n');
  return detached.length ? preserveTextComments(detached.join('\n'), generated) : generated;
}

export function preserveTextComments(previous: string, generated: string): string {
  if (previous === generated) return generated;
  const original = scanTextComments(previous);
  if (!original.ranges.length) return generated;
  if (original.unterminated !== undefined) throw new Error('请先补齐块注释末尾的 */，再修改剧情结构。');
  const existing = scanTextComments(generated), remaining = new Map<string, number>();
  for (const range of existing.ranges) {
    const text = generated.slice(range.start, range.end);
    remaining.set(text, (remaining.get(text) ?? 0) + 1);
  }
  const oldRows = original.masked.split(/\r\n|\r|\n/), rows = generated.split(/\r\n|\r|\n/), activeRows = existing.masked.split(/\r\n|\r|\n/);
  const lineStarts = [0];
  for (const match of previous.matchAll(/\r\n|\r|\n/g)) lineStarts.push(match.index + match[0].length);
  const identity = (line: string) => /^\s*(?:#|[@／/]\s*(?:对白标记|节点标记|选项标记)\s*[:：])/.test(line)
    ? line.match(/【([a-z][a-z0-9_]{0,63})】\s*$/)?.[1] ?? line.match(/(?:对白标记|节点标记|选项标记)\s*[:：]\s*([a-z][a-z0-9_]{0,63})\s*$/)?.[1] : undefined;
  const byIdentity = new Map<string, number>(), byText = new Map<string, number[]>();
  activeRows.forEach((line, index) => {
    const id = identity(line); if (id) byIdentity.set(id, index);
    const key = line.trim();
    if (key) {
      const indices = byText.get(key);
      if (indices) indices.push(index); else byText.set(key, [index]);
    }
  });
  const previousAnchors: (number | undefined)[] = [], followingAnchors: (number | undefined)[] = [];
  let previousAnchor: number | undefined, followingAnchor: number | undefined;
  oldRows.forEach((line, index) => {
    const id = identity(line);
    if (id && byIdentity.has(id)) previousAnchor = byIdentity.get(id)! + (/^\s*#/.test(line) ? 1 : 0);
    previousAnchors[index] = previousAnchor;
  });
  for (let index = oldRows.length - 1; index >= 0; index--) {
    followingAnchors[index] = followingAnchor;
    const id = identity(oldRows[index]), candidates = byText.get(oldRows[index].trim());
    if (id && byIdentity.has(id)) followingAnchor = byIdentity.get(id);
    else if (candidates?.length === 1) followingAnchor = candidates[0];
  }
  const additions = new Map<number, string[]>();
  let rowIndex = 0;
  for (const range of original.ranges) {
    const text = previous.slice(range.start, range.end), count = remaining.get(text) ?? 0;
    if (count) { remaining.set(text, count - 1); continue; }
    while (rowIndex + 1 < lineStarts.length && lineStarts[rowIndex + 1] <= range.start) rowIndex++;
    const matches = byText.get(oldRows[rowIndex].trim());
    let target: number | undefined;
    if (matches?.length === 1) target = matches[0];
    target ??= previousAnchors[rowIndex] ?? followingAnchors[rowIndex];
    target ??= rows.length;
    const inline = matches?.length === 1 && range.kind === 'line' && previous.slice(lineStarts[rowIndex], range.start).trim();
    if (inline && !textCommentAt(rows[target] ?? '', (rows[target] ?? '').length)) {
      rows[target] = rows[target].trimEnd() + ' ' + text;
      continue;
    }
    while (target > 0 && /^\s*[@／/]\s*(?:局部文字语法|对白标记|选项标记)\s*[:：]/.test(activeRows[target - 1])) target--;
    additions.set(target, [...(additions.get(target) ?? []), text]);
  }
  return [...rows.flatMap((line, index) => [...(additions.get(index) ?? []), line]), ...(additions.get(rows.length) ?? [])].join(generated.includes('\r\n') ? '\r\n' : '\n');
}
