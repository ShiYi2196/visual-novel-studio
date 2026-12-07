import { foldedTextOffset, textFoldAt, visibleLineNumberAt, type TextDocument, type TextFoldRange } from './text-document';
import { textHeading } from './text-headings';
import { scanTextComments } from './text-comments';

export function textSections(source: string) {
  source = scanTextComments(source).masked;
  const occurrences = new Map<string, number>();
  const headings: { key: string; name: string; level: number; line: number; start: number; contentStart: number; end: number }[] = [], open: number[] = [];
  let start = 0;
  for (let lineNumber = 1; start <= source.length; lineNumber++) {
    const newline = source.indexOf('\n', start), end = newline < 0 ? source.length : newline;
    const line = source.slice(start, end);
    const heading = textHeading(line, true);
    if (heading?.nameFrom !== undefined) {
      const name = line.slice(heading.nameFrom), identity = heading.kind + ':' + name, occurrence = occurrences.get(identity) ?? 0;
      const level = heading.kind === '章节' ? 1 : heading.kind === '小章节' ? 2 : 3;
      occurrences.set(identity, occurrence + 1);
      while (open.length && headings[open[open.length - 1]].level >= level) headings[open.pop()!].end = start;
      open.push(headings.length);
      headings.push({ key: identity + ':' + occurrence, name, level, line: lineNumber, start, contentStart: Math.min(source.length, end + 1), end: source.length });
    }
    start = end + 1;
  }
  return headings.filter(heading => heading.end > heading.contentStart);
}

const sectionsCache = new WeakMap<TextDocument, ReturnType<typeof textSections>>();
const foldCache = new WeakMap<TextDocument, { keys: Set<string>; folded: TextDocument }>();

function sectionsOf(document: TextDocument) {
  let sections = sectionsCache.get(document);
  if (!sections) { sections = textSections(document.text); sectionsCache.set(document, sections); }
  return sections;
}

/** A reversible projection: collapsed text remains in the source and in edits. */
export function foldTextDocument(document: TextDocument, collapsed: Set<string>): TextDocument {
  if (!collapsed.size) return document;
  const cached = foldCache.get(document);
  if (cached && cached.keys.size === collapsed.size && [...cached.keys].every(key => collapsed.has(key))) return cached.folded;
  const ranges: TextFoldRange[] = [];
  let removed = 0;
  for (const section of sectionsOf(document)) {
    if (collapsed.has(section.key) && section.start >= (ranges.at(-1)?.end ?? 0)) {
      ranges.push({ key: section.key, start: section.contentStart, end: section.end, visibleHeading: section.start - removed, visibleStart: section.contentStart - removed });
      removed += section.end - section.contentStart;
    }
  }
  if (!ranges.length) return document;
  const parts: string[] = []; let at = 0;
  for (const range of ranges) { parts.push(document.text.slice(at, range.start)); at = range.end; }
  parts.push(document.text.slice(at));
  const text = parts.join('');
  const projection = document.projection.map(line => ({ ...line, start: foldedTextOffset(ranges, line.start), hidden: line.hidden || !!textFoldAt(ranges, line.start) }));
  const references = document.references.filter(reference => !textFoldAt(ranges, reference.start)).map(reference => ({ ...reference,
    at: foldedTextOffset(ranges, reference.at), start: foldedTextOffset(ranges, reference.start), end: foldedTextOffset(ranges, reference.end) }));
  const folded: TextDocument = { ...document, text, projection, references, sourceLines: [], folding: { document, ranges } };
  folded.sourceLines = projection.map(line => visibleLineNumberAt(folded, line.start));
  foldCache.set(document, { keys: new Set(collapsed), folded });
  return folded;
}

export function visibleTextSections(document: TextDocument, collapsed: Set<string>) {
  const base = document.folding?.document ?? document, ranges = document.folding?.ranges ?? [];
  return sectionsOf(base).filter(section => !textFoldAt(ranges, section.start)).map(section => ({ ...section, collapsed: collapsed.has(section.key),
    line: ranges.length ? visibleLineNumberAt(document, foldedTextOffset(ranges, section.start)) : section.line }));
}

export function textSourceLineIsCollapsed(document: TextDocument, sourceLine: number) {
  const projection = document.projection[sourceLine - 1];
  return !!document.folding && !!projection && (projection.hidden || document.folding.ranges.some(range => range.visibleHeading === projection.start));
}
