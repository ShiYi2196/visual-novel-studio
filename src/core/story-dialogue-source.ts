import type { Project, StoryLine } from './model';
import { scanTextComments } from './text-comments';
import { expandTextControlFlow } from './text-control-flow';
import { applyTextScript, projectToText } from './text-script';

const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export function patchStoryDialogueSource(before: Project, after: Project, read: typeof applyTextScript = applyTextScript, expected = projectToText(after)): string | undefined {
  const source = before.scriptText?.content;
  if (source === undefined || before.nodes === after.nodes || before.nodes.length !== after.nodes.length || source.includes('\r')) return;
  const changes: { nodeId: string; before: StoryLine; after: StoryLine }[] = [];
  for (const [index, prior] of before.nodes.entries()) {
    const current = after.nodes[index];
    if (prior === current || equal(prior, current)) continue;
    if (prior.kind !== 'passage' || current.kind !== 'passage' || !equal({ ...prior, lines: [] }, { ...current, lines: [] }) || prior.lines.length !== current.lines.length) return;
    for (const [position, oldLine] of prior.lines.entries()) {
      const newLine = current.lines[position];
      if (equal(oldLine, newLine)) continue;
      if (!oldLine.text || /[\r\n]/.test(oldLine.text + newLine.text) || !equal({ ...oldLine, text: '' }, { ...newLine, text: '' })) return;
      changes.push({ nodeId: prior.id, before: oldLine, after: newLine });
    }
  }
  if (!changes.length) return;
  const parsed = read(before, source);
  if (parsed.issues.some(issue => issue.severity === 'error')) return;
  const masked = scanTextComments(source).masked;
  const starts = [0];
  for (const match of masked.matchAll(/\n/g)) starts.push(match.index + 1);
  const rows = expandTextControlFlow(masked).rows;
  const edits: { start: number; end: number; text: string }[] = [];
  for (const change of changes) {
    const locations = parsed.sourceMap.filter(location => !location.reference && location.actionCount === undefined && location.nodeId === change.nodeId && location.lineId === change.before.id);
    if (locations.length !== 1) return;
    const rowNumber = locations[0].sourceLine;
    const candidates = rows.filter(row => !row.control && row.sourceLine === rowNumber && !/^\s*[@／/#]/.test(row.text) && row.text.trimEnd().endsWith(change.before.text));
    if (candidates.length !== 1) return;
    const row = candidates[0], end = (row.sourceOffset ?? starts[rowNumber - 1]) + row.text.trimEnd().length;
    edits.push({ start: end - change.before.text.length, end, text: change.after.text });
  }
  let result = source;
  edits.sort((left, right) => right.start - left.start);
  for (const [index, edit] of edits.entries()) {
    if (index && edit.end > edits[index - 1].start) return;
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  const verified = read(after, result);
  return !verified.issues.some(issue => issue.severity === 'error') && projectToText(verified.project) === expected ? result : undefined;
}
