import { argumentText, bindArguments } from './text-arguments';
import { commandSignature } from './command-parameters';
import { scanTextComments } from './text-comments';
import { sourceTextOffset, visibleTextOffset, type TextDocument } from './text-document';
import { textHeading } from './text-headings';
import type { TextParseResult } from './text-script';

export interface TextCommandLink { start: number; end: number; targetLine: number; label: string }

export function textCommandLinks(document: TextDocument, parsed: TextParseResult): TextCommandLink[] {
  const masked = scanTextComments(document.source).masked;
  const rows = masked.split(/\r\n|\r|\n/);
  const locations = new Map(parsed.nodeLocations.map(location => [location.nodeId, location.sourceLine]));
  const nodes = new Map(parsed.project.nodes.map(node => [node.id, node]));
  const headings = new Map<string, number>();
  rows.forEach((row, index) => {
    const heading = textHeading(row);
    if (heading?.nameFrom === undefined) return;
    const identity = row.slice(heading.nameFrom).trim().match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
    if (identity && !headings.has(identity)) headings.set(identity, index + 1);
  });
  return (parsed.jumpLocations ?? []).flatMap(location => {
    const projection = document.projection[location.sourceLine - 1];
    if (!projection || projection.hidden) return [];
    const row = rows[location.sourceLine - 1] ?? '';
    const command = row.match(/^(\s*[@／/]\s*(剧本跳转|剧本调用|跳转|调用|jump|探索出口)(?:\s*[:：]\s*|\s+))(.*)$/i);
    if (!command) return [];
    try {
      const argumentsStart = command[1].length;
      const parameters = commandSignature(command[2])!.parameters;
      const binding = bindArguments(command[3], parameters, true).bindings.find(item => parameters[item.index]?.kind === 'target');
      if (!binding?.token.raw) return [];
      const { token } = binding;
      const value = argumentText(token.raw), identity = value.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
      const target = nodes.get(location.targetNodeId);
      const targetLine = identity && headings.get(identity) || locations.get(location.targetNodeId);
      if (!target || !targetLine) return [];
      let from = argumentsStart + token.valueStart, to = argumentsStart + token.end;
      while (to > from && /\s/.test(row[to - 1])) to--;
      if ((row[from] === '"' || row[from] === "'") && row[to - 1] === row[from]) { from++; to--; }
      const legacy = command[2] === '探索出口' ? -1 : row.slice(from, to).search(/[-，,\s](?:切换方式|参数)\s*[:：-]/);
      if (legacy >= 0) to = from + legacy;
      const start = visibleTextOffset(document, projection.rawStart + from), end = visibleTextOffset(document, projection.rawStart + to);
      if (start >= end || sourceTextOffset(document, start) < projection.rawStart) return [];
      return [{ start, end, targetLine, label: value.replace(/【[^】]*】$/, '') || target.name }];
    } catch { return []; }
  }).sort((left, right) => left.start - right.start);
}
