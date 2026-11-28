import { blueprintInputValue } from './blueprint';
import { defaultShowCharacter, resolveShowTarget } from './character-presets';
import { actionSchema, effectiveCharacter, makeId, type Project, type StageAction, type StoryLine } from './model';
import { projectGraphs } from './project-resources';
import { sameProjectValue } from './project-history';
import { actionText, expandStageAction, linePerformanceText, textCommandAction, type TextSourceLocation } from './text-script';
import { dialogueMarkupDeclarationRows } from './text-spans';

export type QuickPerformanceScope = { kind: 'all' } | { kind: 'lines' | 'passages'; ids: ReadonlySet<string> };
export type QuickPerformanceOperation = { kind: 'speakerPortrait' } | { kind: 'custom'; action: StageAction; includeNarration: boolean };

interface Target {
  nodeId: string;
  nodeName: string;
  line: StoryLine;
  speaker: string;
  sourceRow: number;
  insertionRow: number;
}

const lineKey = (nodeId: string, lineId: string) => `${nodeId}/${lineId}`;

function portraitPerformanceCheck(project: Project) {
  const graphs = new Map(projectGraphs(project).map(graph => [graph.id, graph]));
  const graphResults = new Map<string, boolean>();
  const graphTouchesPortrait = (graphId: string, active: ReadonlySet<string>): boolean => {
    const cached = graphResults.get(graphId);
    if (cached !== undefined) return cached;
    const graph = graphs.get(graphId);
    if (!graph || graph.script || graph.native || active.has(graphId)) return true;
    const path = new Set(active).add(graphId);
    const touchesPortrait = graph.nodes.some(node => {
      if (node.type === 'showCharacter' || node.type === 'hideCharacter') return true;
      if (node.type === 'savedAction' && typeof node.properties.action === 'string') {
        try { return touches([actionSchema.parse(JSON.parse(node.properties.action))], path); } catch { return true; }
      }
      if (node.type === 'sceneAction' || node.type === 'effect') {
        const pinId = node.type === 'sceneAction' ? 'command' : 'effectId';
        if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === pinId)) return true;
        const value = blueprintInputValue(node, pinId);
        if (typeof value !== 'string' || !value) return false;
        const action = node.type === 'sceneAction' ? textCommandAction(project, value) : { kind: 'effect' as const, effectId: value };
        return !!action && touches([action], path);
      }
      if (['callFunction', 'callMacro', 'startTask', 'debounce'].includes(node.type)) {
        if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'graphId')) return true;
        return graphTouchesPortrait(String(node.properties.graphId ?? ''), path);
      }
      return false;
    });
    graphResults.set(graphId, touchesPortrait);
    return touchesPortrait;
  };
  const touches = (actions: readonly StageAction[], active: ReadonlySet<string> = new Set()): boolean => actions.some(action => {
    if (action.kind === 'show' || action.kind === 'hide' || action.kind === 'animate') return true;
    if (action.kind === 'blueprint') return graphTouchesPortrait(action.blueprintId, active);
    return (action.kind === 'effect' || action.kind === 'characterFeature') && expandStageAction(project, action).some(item => touches([item], active));
  });
  return touches;
}

export function planQuickPerformance(project: Project, source: string, sourceMap: readonly TextSourceLocation[], scope: QuickPerformanceScope, operation: QuickPerformanceOperation) {
  const action = operation.kind === 'speakerPortrait' ? defaultShowCharacter() : operation.action;
  const written = actionText(project, action);
  const comparableAction = written ? textCommandAction(project, written) ?? action : action;
  const originalRows = source.split(/\r\n?|\n/);
  originalRows[0] = originalRows[0].replace(/^\uFEFF/, '');
  const dialogue = new Map<string, number>();
  const actionRows = new Map<string, TextSourceLocation[]>();
  for (const location of sourceMap) {
    if (location.reference) continue;
    const key = lineKey(location.nodeId, location.lineId);
    if (location.actionCount === undefined) {
      if (!dialogue.has(key)) dialogue.set(key, location.sourceLine - 1);
    } else if (!location.playback) {
      const rows = actionRows.get(key);
      if (rows) rows.push(location);
      else actionRows.set(key, [location]);
    }
  }
  const touchesPortrait = action.kind === 'show' ? portraitPerformanceCheck(project) : undefined;
  const portraits = new Map<string, boolean>();
  const names = new Map(project.characters.map(character => [character.id, character.name]));
  const portraitAssets = new Set(project.assets.filter(asset => asset.kind === 'image').map(asset => asset.id));
  const hasPortrait = (speakerId: string): boolean => {
    const cached = portraits.get(speakerId);
    if (cached !== undefined) return cached;
    const show = action.kind === 'show' ? resolveShowTarget(project, action, speakerId) : undefined;
    const character = show && effectiveCharacter(project, show.characterId);
    const expression = character?.expressions.find(expression => expression.id === show?.expressionId);
    const available = !!expression && portraitAssets.has(expression.assetId);
    portraits.set(speakerId, available);
    return available;
  };
  const targets: Target[] = [];
  const skipped = { narration: 0, noPortrait: 0, existing: 0, unmapped: 0 };
  for (const node of project.nodes) {
    if (node.kind !== 'passage' || scope.kind === 'passages' && !scope.ids.has(node.id)) continue;
    for (const line of node.lines) {
      if (line.silent || scope.kind === 'lines' && !scope.ids.has(line.id)) continue;
      if (!line.speakerId && (operation.kind === 'speakerPortrait' || !operation.includeNarration || action.kind === 'show' && !action.characterId)) { skipped.narration++; continue; }
      if (touchesPortrait ? touchesPortrait(line.actions) : line.actions.some(existing => action.kind === 'blueprint' && existing.kind === 'blueprint' ? existing.blueprintId === action.blueprintId : sameProjectValue(existing, action) || sameProjectValue(existing, comparableAction))) { skipped.existing++; continue; }
      if (action.kind === 'show' && !hasPortrait(line.speakerId ?? '')) { skipped.noPortrait++; continue; }
      const key = lineKey(node.id, line.id);
      const sourceRow = dialogue.get(key);
      if (sourceRow === undefined || sourceRow < 0 || sourceRow >= originalRows.length) { skipped.unmapped++; continue; }
      let insertionRow = dialogueMarkupDeclarationRows(originalRows, sourceRow).at(-1) ?? sourceRow;
      const startDialogue = operation.kind === 'speakerPortrait' ? line.actions.findIndex(existing => existing.kind === 'startDialogue') : -1;
      if (startDialogue >= 0) {
        const cue = actionRows.get(key)?.find(location => location.actionCount! > startDialogue);
        if (cue && cue.sourceLine - 1 < insertionRow) insertionRow = cue.sourceLine - 1;
      }
      targets.push({ nodeId: node.id, nodeName: node.name, line, speaker: names.get(line.speakerId ?? '') ?? '旁白', sourceRow, insertionRow });
    }
  }
  targets.sort((left, right) => left.sourceRow - right.sourceRow);
  return { source, action, targets, skipped };
}

export type QuickPerformancePlan = ReturnType<typeof planQuickPerformance>;

export function applyQuickPerformancePlan(project: Project, plan: QuickPerformancePlan) {
  if (!plan.targets.length) return { source: plan.source, mapOffset: (offset: number) => offset };
  const first = plan.targets[0];
  const node = project.nodes.find(item => item.id === first.nodeId);
  if (node?.kind !== 'passage') throw new Error('要添加演出的段落已不存在。');
  let directive = linePerformanceText(project, node, { ...first.line, actions: [plan.action] })[0];
  let effect: Project['effects'][number] | undefined;
  if (!directive || directive.startsWith('@演出实例：')) {
    const title = '快捷演出';
    const effectId = makeId('txt_performance');
    effect = { id: effectId, name: title, commands: [], actions: [plan.action] };
    directive = `@演出实例：${title} 使用【${effectId}】`;
  }
  const rows = plan.source.split(/(\r\n?|\n)/);
  const targetRows = new Set(plan.targets.map(target => target.insertionRow));
  const newLine = plan.source.match(/\r\n?|\n/)?.[0] ?? '\n';
  const inserts = new Map<number, string>();
  let offset = 0;
  for (let index = 0; index < rows.length; index++) {
    if (index % 2 === 0 && targetRows.has(index / 2)) {
      const bom = index === 0 && rows[0].startsWith('\uFEFF') ? 1 : 0;
      inserts.set(offset + bom, directive + (rows[index + 1] ?? rows[index - 1] ?? newLine));
    }
    offset += rows[index].length;
  }
  if (inserts.size !== plan.targets.length) throw new Error('无法准确定位要添加演出的台词。请重开快捷演出。');
  if (effect) project.effects.push(effect);
  const pieces: string[] = [];
  let previous = 0;
  for (const [insertAt, text] of inserts) { pieces.push(plan.source.slice(previous, insertAt), text); previous = insertAt; }
  pieces.push(plan.source.slice(previous));
  return { source: pieces.join(''), mapOffset: (position: number) => position + [...inserts].reduce((extra, [at, text]) => extra + (at <= position ? text.length : 0), 0) };
}

export function quickPerformanceCommand(project: Project, plan: QuickPerformancePlan) {
  return actionText(project, plan.action) || '内嵌演出';
}
