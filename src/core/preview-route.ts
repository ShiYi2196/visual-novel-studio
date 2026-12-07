import { effectiveScene, targets, type Condition, type Project, type StoryNode, type VariableValue } from './model';
import { createPreviewActionExpander, previewActionContext } from './preview-actions';
import { initialPreviewStage, linePlaybackPlan } from './line-preview';
import { sampleLineStoryCues } from './line-story-cue';
import { createStoryCallFlow, type StoryCallFrame } from './story-call-scope';
import { updatePreviewGameData } from './ui-preview-game-data';

export type PreviewRouteChoices = Record<string, string>;
export interface PreviewRouteDecision { key: string; nodeId: string; name: string; selected: string; options: { id: string; label: string }[] }

export function matches(condition: Condition, values: Record<string, VariableValue>): boolean {
  if (condition.kind === 'not') return !matches(condition.condition, values);
  if (condition.kind === 'all') return condition.conditions.every(item => matches(item, values));
  if (condition.kind === 'any') return condition.conditions.some(item => matches(item, values));
  if (condition.kind !== 'compare') return false;
  const left = values[condition.variableId], right = condition.value;
  return condition.operator === 'eq' ? left === right : condition.operator === 'ne' ? left !== right : condition.operator === 'gt' ? Number(left) > Number(right) : condition.operator === 'gte' ? Number(left) >= Number(right) : condition.operator === 'lt' ? Number(left) < Number(right) : Number(left) <= Number(right);
}

/** Find a valid route to an authoring target, tracking calls and deterministic variables. */
export function previewRoute(project: Project, targetId: string, preferences: PreviewRouteChoices = {}, expandActions = createPreviewActionExpander(project)) {
  type Candidate = { id: string; parent?: number; stack: StoryCallFrame[]; context: ReturnType<typeof previewActionContext>; sceneId?: string; choices: string[]; decisions: PreviewRouteDecision[] };
  const flow = createStoryCallFlow(project);
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const pending: Candidate[] = [{ id: project.entryId, stack: [], context: previewActionContext(project), choices: [], decisions: [] }];
  const visited = new Set<string>();
  const hasPreferences = Object.keys(preferences).length > 0;
  for (let cursor = 0; cursor < pending.length && cursor < 4096; cursor++) {
    const current = pending[cursor], node = nodes.get(current.id); if (!node) continue;
    if (node.id === targetId) {
      const path: StoryNode[] = [];
      for (let parent: number | undefined = cursor; parent !== undefined; parent = pending[parent].parent) path.push(nodes.get(pending[parent].id)!);
      return { nodes: path.reverse(), choices: current.choices, decisions: current.decisions, incomplete: current.context.incomplete };
    }
    const signature = JSON.stringify([node.id, current.stack, current.context.variables, current.context.gameData?.('dialogue'), current.context.gameData?.('speaker'), [...current.context.actors], current.context.incomplete, current.sceneId, hasPreferences ? current.decisions.map(item => item.key) : undefined]);
    if (visited.has(signature)) continue; visited.add(signature);
    const context = { ...current.context, variables: { ...current.context.variables }, actors: new Map(current.context.actors) };
    updatePreviewGameData(project, context, node.id);
    let sceneId = current.sceneId;
    if (node.kind === 'set' && (!node.when || matches(node.when, context.variables))) {
      const previous = context.variables[node.variableId];
      context.variables[node.variableId] = node.operation === 'add' ? Number(previous) + Number(node.value) : node.value;
    }
    let routedImmediately = false;
    if (node.kind === 'passage') {
      const scene = effectiveScene(project, node.sceneId);
      for (const line of node.lines) {
        context.speakerId = line.speakerId;
        if (line.silent) updatePreviewGameData(project, context, node.id, line);
        const entry = sceneId !== node.sceneId ? [...(scene?.entryActions ?? []), ...(scene?.blueprintId ? [{ kind: 'blueprint' as const, blueprintId: scene.blueprintId }] : [])] : [];
        sceneId = node.sceneId;
        if (entry.length || line.actions.length) {
          const expanded = expandActions([...entry, ...line.actions], context);
          if (expanded.some(action => action.kind === 'linePerformance' && action.cues.some(cue => cue.action.kind === 'storyCue'))) {
            const story = sampleLineStoryCues(project, linePlaybackPlan(initialPreviewStage(), expanded, project).steps, Infinity, context.variables);
            if (story.targetId) {
              const moved = flow.move(story.targetId, current.stack);
              if (moved.target && pending.length < 4096) pending.push({ id: moved.target, parent: cursor, stack: moved.stack, context: { ...context, variables: story.variables, actors: new Map([...context.actors].filter(([, actor]) => actor.lifetime !== 'line')) }, sceneId, choices: current.choices, decisions: current.decisions });
              if (story.routeAt === 0) { routedImmediately = true; break; }
              context.incomplete = true;
            } else context.variables = story.variables;
          }
        }
        if (!line.silent) {
          updatePreviewGameData(project, context, node.id, line);
          for (const [id, actor] of context.actors) if (actor.lifetime === 'line') context.actors.delete(id);
        }
      }
    }
    if (routedImmediately) continue;
    if (node.kind === 'jump' && node.sceneTransition) sceneId = undefined;
    if (node.kind === 'minigame' && (node.template === 'custom' || node.template === 'preset')) context.incomplete = true;
    const enqueue = (id: string | undefined, stack = current.stack, choice?: string, decision?: PreviewRouteDecision, prepared = false) => {
      const moved = prepared ? { target: id, stack } : flow.move(id, stack);
      if (moved.target && moved.stack.length <= 32 && pending.length < 4096) pending.push({ id: moved.target, parent: cursor, stack: moved.stack, context, sceneId, choices: choice ? [...current.choices, choice] : current.choices, decisions: decision ? [...current.decisions, decision] : current.decisions });
    };
    const branch = (options: { id: string; label: string; target?: string }[]) => {
      const key = `${node.id}:${current.decisions.filter(item => item.nodeId === node.id).length}`;
      const available = options.filter(option => option.target);
      for (const option of available) if (preferences[key] === undefined || preferences[key] === option.id) {
        enqueue(option.target, current.stack, option.label, { key, nodeId: node.id, name: node.name, selected: option.id, options: available.map(({ id, label }) => ({ id, label })) });
      }
    };
    if (node.kind === 'condition') enqueue(matches(node.condition, context.variables) ? node.yes : node.no);
    else if (node.kind === 'choice') {
      branch(node.choices.filter(choice => !choice.condition || matches(choice.condition, context.variables)).map(choice => ({ id: choice.id, label: choice.text, target: choice.target })));
    }
    else if (node.kind === 'interaction') {
      branch([
        ...node.hotspots.filter(hotspot => (!hotspot.condition || matches(hotspot.condition, context.variables)) && (!hotspot.characterId || [...context.actors.values()].some(actor => actor.characterId === hotspot.characterId))).map(hotspot => ({ id: `hotspot:${hotspot.id}`, label: `${node.name}：${hotspot.name}`, target: hotspot.target })),
        ...(node.timeoutSeconds > 0 ? [{ id: 'timeout', label: `${node.name}：超时`, target: node.timeout }] : []),
        { id: 'cancel', label: `${node.name}：取消`, target: node.cancel },
      ]);
    }
    else if (node.kind === 'call') { const entered = flow.enter(node, current.stack); enqueue(entered.target, entered.stack, undefined, undefined, true); }
    else if (node.kind === 'return') { const returned = flow.leave(current.stack); enqueue(returned.target, returned.stack, undefined, undefined, true); }
    else if (node.kind === 'minigame') branch(targets(node).map(edge => ({ id: edge.port, label: `${node.name}：${edge.port}`, target: edge.target })));
    else for (const edge of targets(node)) enqueue(edge.target);
  }
  return undefined;
}
