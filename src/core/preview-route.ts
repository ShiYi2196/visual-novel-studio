import { effectiveScene, targets, variableValueType, type Condition, type Project, type StoryNode, type Variable, type VariableValue } from './model';
import { copyStoryPreferences, createPreviewActionExpander, storyPreviewContext, type PreviewActionContext } from './preview-actions';
import { finishPreviewLine, finishPreviewPerformance, initialPreviewStage, interactionPreviewStage, linePlaybackPlan, linePreviewBoundary, linePreviewExit, sampleLinePlaybackFrame, type PreviewStage } from './line-preview';
import { interactionObjectFor, interactionPreviewObjects } from './interaction-object-preview';
import { sampleLineStoryCues } from './line-story-cue';
import { createStoryCallFlow, type StoryCallFrame } from './story-call-scope';
import { entersStoryScene, hasStorySceneLifecycle, sceneEntryActions } from './story-scene';
import { updatePreviewGameData } from './ui-preview-game-data';
import { previewExitSteps, previewSceneTriggerSteps } from './scene-world-preview';

export type PreviewRouteChoices = Record<string, string>;
export interface PreviewRouteDecision { key: string; nodeId: string; name: string; selected: string; options: { id: string; label: string }[] }

export function enterPreviewScene(project: Project, node: StoryNode, previous: string | undefined, sceneLifecycle: boolean, context: PreviewActionContext, expand: ReturnType<typeof createPreviewActionExpander>) {
  if (sceneLifecycle && entersStoryScene(node, sceneLifecycle)) {
    for (const step of previewSceneTriggerSteps(project, previous, node.sceneId, context.occupiedExit)) {
      Object.assign(context.variables, step.changes);
      if (step.actions.length) expand(step.actions, context);
    }
    if (previous !== node.sceneId) delete context.occupiedExit;
  }
  context.storyObjects?.scene(context, node.sceneId);
  if (node.kind !== 'passage' || !node.lines.length) context.speakerId = undefined;
  if (previous === node.sceneId || !entersStoryScene(node, sceneLifecycle) || node.kind === 'passage' && node.lines.length) return;
  const scene = effectiveScene(project, node.sceneId);
  if (!scene?.entryActions?.length && !scene?.blueprintId) return [];
  const carried = new Map(context.actors);
  const actions = expand(sceneEntryActions(scene), context);
  for (const [id, actor] of context.actors) if (actor.lifetime === 'line' && actor !== carried.get(id)) context.actors.delete(id);
  return actions;
}

export function takePreviewExit(project: Project, sceneId: string, objectId: string, context: PreviewActionContext, expand: ReturnType<typeof createPreviewActionExpander>) {
  for (const step of previewExitSteps(project, sceneId, objectId, context.occupiedExit)) {
    Object.assign(context.variables, step.changes);
    if (step.actions.length) expand(step.actions, context);
  }
  context.occupiedExit = objectId;
  context.incomplete = true;
}

export function storyConditionReadable(condition: Condition, parameters: ReadonlyMap<string, Variable>): boolean {
  if (condition.kind === 'not') return storyConditionReadable(condition.condition, parameters);
  if (condition.kind !== 'compare') return condition.conditions.every(child => storyConditionReadable(child, parameters));
  const parameter = parameters.get(condition.variableId);
  return !!parameter && !parameter.source && variableValueType(parameter) === typeof condition.value
    && (condition.operator === 'eq' || condition.operator === 'ne' || typeof condition.value === 'number');
}

export function matches(condition: Condition, values: Record<string, VariableValue>): boolean {
  if (condition.kind === 'not') return !matches(condition.condition, values);
  if (condition.kind === 'all') return condition.conditions.every(item => matches(item, values));
  if (condition.kind === 'any') return condition.conditions.some(item => matches(item, values));
  if (condition.kind !== 'compare') return false;
  const left = values[condition.variableId], right = condition.value;
  return condition.operator === 'eq' ? left === right : condition.operator === 'ne' ? left !== right : condition.operator === 'gt' ? Number(left) > Number(right) : condition.operator === 'gte' ? Number(left) >= Number(right) : condition.operator === 'lt' ? Number(left) < Number(right) : Number(left) <= Number(right);
}

function forkPreviewContext(source: PreviewActionContext): PreviewActionContext {
  return { ...source, ...copyStoryPreferences(source), storyObjects: source.storyObjects?.fork(), variables: { ...source.variables }, actors: new Map(source.actors) };
}

/** Find a valid route to an authoring target, tracking calls and deterministic variables. */
export function previewRoute(project: Project, targetId: string, preferences: PreviewRouteChoices = {}, expandActions = createPreviewActionExpander(project), initial = storyPreviewContext(project)) {
  type Candidate = { id: string; parent?: number; viaCue?: string; stack: StoryCallFrame[]; context: PreviewActionContext; stage?: PreviewStage; sceneId?: string; choices: string[]; decisions: PreviewRouteDecision[] };
  const flow = createStoryCallFlow(project);
  const sceneLifecycle = hasStorySceneLifecycle(project);
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const followObjects = !!initial.storyObjects || project.nodes.some(node => node.kind === 'interaction' && node.hotspots.some(area => area.objectTarget)
    || node.kind === 'passage' && node.lines.some(line => line.actions.some(action => action.kind === 'linePerformance'
      && action.cues.some(cue => ['blueprint', 'effect', 'characterFeature'].includes(cue.action.kind)))));
  const pending: Candidate[] = [{ id: project.entryId, stack: [], context: initial, stage: followObjects ? initialPreviewStage() : undefined, choices: [], decisions: [] }];
  const visited = new Set<string>();
  const hasPreferences = Object.keys(preferences).length > 0;
  for (let cursor = 0; cursor < pending.length && cursor < 4096; cursor++) {
    const current = pending[cursor], node = nodes.get(current.id); if (!node) continue;
    if (node.id === targetId) {
      const path: Candidate[] = [];
      for (let parent: number | undefined = cursor; parent !== undefined; parent = pending[parent].parent) path.push(pending[parent]);
      path.reverse();
      const cueExits = new Map<number, string>();
      for (const [index, step] of path.entries()) if (step.viaCue) cueExits.set(index - 1, step.viaCue);
      return { nodes: path.map(step => nodes.get(step.id)!), choices: current.choices, decisions: current.decisions, incomplete: current.context.incomplete, ...(cueExits.size ? { cueExits } : {}) };
    }
    let stage = current.stage;
    const stageKey = stage && [stage.camera, [...stage.actors], [...stage.pendingActorExits ?? []], [...stage.visuals].map(([id, value]) => [id, value.elapsed, value.blend?.exiting, value.object.keyframes])];
    const signature = JSON.stringify([node.id, current.stack, current.context.variables, current.context.preferences, current.context.characterVolumes, current.context.gameData?.('dialogue'), current.context.gameData?.('speaker'), [...current.context.actors], current.context.incomplete, current.sceneId, current.context.occupiedExit, stageKey, current.context.storyObjects?.signature(), hasPreferences ? current.decisions.map(item => item.key) : undefined]);
    if (visited.has(signature)) continue; visited.add(signature);
    const context = forkPreviewContext(current.context);
    updatePreviewGameData(project, context, node.id);
    let sceneId = current.sceneId;
    const entered = enterPreviewScene(project, node, sceneId, sceneLifecycle, context, expandActions);
    if (entered) sceneId = node.sceneId;
    if (stage && (entered?.length || node.kind === 'interaction' || node.kind === 'choice' || node.kind === 'exploration')) stage = interactionPreviewStage(project, stage, entered ?? [], context.actors);
    if (node.kind === 'chapterTitle') context.storyObjects?.finishLine(context, true, node.duration);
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
        const entry = sceneId !== node.sceneId ? sceneEntryActions(scene) : [];
        sceneId = node.sceneId;
        if (stage || entry.length || line.actions.length) {
          const expanded = entry.length || line.actions.length
            ? expandActions([...entry, ...line.actions], context, undefined, { nodeId: node.id, line, visuals: stage?.visuals, selected: false }) : [];
          if (stage || context.storyObjects || expanded.some(action => action.kind === 'linePerformance')) {
            const plan = linePlaybackPlan(stage ?? initialPreviewStage(), expanded, project);
            if (plan.dialogueDeferred && plan.storyExitAt === undefined && !line.silent) context.incomplete = true;
            const duration = linePreviewBoundary(plan, !!line.silent);
            const finish = (branch: PreviewActionContext, at: number) => {
              if (branch.storyObjects) branch.storyObjects.finishLine(branch, !!line.silent, at / 1000, true);
              else branch.variables = sampleLineStoryCues(project, plan.steps, at, branch.variables).variables;
              if (!stage) return;
              const sampled = sampleLinePlaybackFrame(stage, plan, at).state;
              if (line.silent) finishPreviewPerformance(sampled, expanded);
              else finishPreviewLine(sampled);
              return sampled;
            };
            const exit = linePreviewExit(plan);
            if (exit) {
              const moved = flow.move(exit.targetId, current.stack);
              const branch = { ...context, ...copyStoryPreferences(context), storyObjects: context.storyObjects?.fork(), variables: { ...context.variables }, actors: new Map(context.actors) };
              const routedStage = finish(branch, exit.routeAt);
              if (!line.silent && exit.dialogueVisible) updatePreviewGameData(project, branch, node.id, line);
              for (const [id, actor] of branch.actors) if (actor.lifetime === 'line') branch.actors.delete(id);
              if (moved.target && pending.length < 4096) pending.push({ id: moved.target, parent: cursor, viaCue: line.id, stack: moved.stack, context: branch, stage: routedStage, sceneId, choices: current.choices, decisions: current.decisions });
              if (exit.routeAt <= duration || plan.dialogueDeferred) { routedImmediately = true; break; }
            }
            stage = finish(context, duration);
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
      if (!moved.target || moved.stack.length > 32 || pending.length >= 4096) return;
      const exit = node.kind === 'exploration' && node.exits.find(item => item.id === decision?.selected);
      const next = exit ? forkPreviewContext(context) : context;
      if (exit) takePreviewExit(project, node.sceneId, exit.objectId, next, expandActions);
      pending.push({ id: moved.target, parent: cursor, stack: moved.stack, context: next, stage, sceneId, choices: choice ? [...current.choices, choice] : current.choices, decisions: decision ? [...current.decisions, decision] : current.decisions });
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
    else if (node.kind === 'exploration') {
      branch(node.exits.map(exit => ({ id: exit.id, label: node.name + '：' + exit.name, target: exit.target })));
    }
    else if (node.kind === 'interaction') {
      const objects = stage && interactionPreviewObjects(project, stage, node.sceneId);
      branch([
        ...node.hotspots.filter(hotspot => (!hotspot.condition || matches(hotspot.condition, context.variables))
          && (!hotspot.characterId || [...context.actors.values()].some(actor => actor.characterId === hotspot.characterId))
          && (!hotspot.objectTarget || objects && interactionObjectFor(objects, hotspot.objectTarget)?.rect))
          .map(hotspot => ({ id: `hotspot:${hotspot.id}`, label: `${node.name}：${hotspot.name}`, target: hotspot.target })),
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
