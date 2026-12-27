import { effectiveUiComponents, type Diagnostic, type Project, type StageAction, type UiComponent, type BlueprintValue } from './model';
import { projectGraphs } from './project-resources';
import { textCommandAction } from './text-script';
import { gameFlowPhaseNames, type GameFlowPhase } from './game-flow-schema';
import { uiPageNames } from './ui-names';
import { collectReferences, graphShape } from './project-references';
import type { UiClickLeafStep } from './ui-interaction-stack-schema';
import { storyObjectKey } from './story-object-schema';
import { storyObjectOptions } from './story-objects';

type ClickStepAddress = { planId: string; stepId: string; branch?: { parentId: string; value?: string | boolean } };

export type BlueprintUsageLocation =
  | { kind: 'blueprint'; graphId: string; nodeId: string }
  | { kind: 'story'; nodeId: string; lineId?: string; actionIndex?: number }
  | { kind: 'scene'; sceneId: string }
  | { kind: 'sceneTrigger'; sceneId?: string; objectId?: string; prefabId?: string }
  | { kind: 'character'; characterId: string; featureId?: string }
  | { kind: 'effect'; effectId: string }
  | { kind: 'minigame'; minigameId: string }
  | ({ kind: 'clickPlan' } & ClickStepAddress)
  | { kind: 'ui'; target: NonNullable<Diagnostic['ui']> }
  | { kind: 'gameFlow'; phase: GameFlowPhase; stepId: string }
  | { kind: 'storyObject'; objectId: string; componentId: string }
  | { kind: 'gameRuntime'; objectId: string; componentId: string };
export interface BlueprintUsage {
  key: string; label: string; location: BlueprintUsageLocation;
  /** Explicit arguments only: inherited defaults must not masquerade as overrides. */
  inputs?: Record<string, BlueprintValue>; linkedInputs?: string[]; outputOnly?: boolean;
  inputBindings?: Record<string, string>;
  outputs?: Record<string, string>;
  clickStep?: ClickStepAddress;
}

/** Authored direct call sites and event bindings, not an assertion that every site is reachable. */
export function blueprintUsages(project: Project, graphId: string, options: { includeMounts?: boolean } = {}): BlueprintUsage[] {
  const usages: BlueprintUsage[] = [], graphs = projectGraphs(project), target = graphs.find(graph => graph.id === graphId);
  const add = (id: unknown, usage: BlueprintUsage) => { if (id === graphId) usages.push(usage); };
  const action = (value: StageAction | undefined, usage: BlueprintUsage) => {
    if (value && 'afterBlueprintId' in value && value.afterBlueprintId) add(value.afterBlueprintId, { ...usage, label: usage.label + ' / 对象事件', inputs: value.afterBlueprintInputs && { ...value.afterBlueprintInputs } });
    if (value?.kind === 'blueprint') add(value.blueprintId, { ...usage, inputs: value.inputs && { ...value.inputs },
      ...(value.inputBindings && { inputBindings: { ...value.inputBindings }, linkedInputs: Object.keys(value.inputBindings) }),
      ...(value.outputs && { outputs: { ...value.outputs } }) });
  };
  for (const graph of graphs) if (graph.script?.version === 2 || graph.componentDefinition?.version === 2) {
    const references = collectReferences(graph, graphShape).filter(reference => reference.role === 'use' && reference.kind === 'graph' && ['script', 'componentDefinition'].includes(String(reference.path[0])));
    if (references.some(reference => reference.id === graphId)) usages.push({ key: 'component-function:' + graph.id + ':' + graphId,
      label: graph.name + ' / 组件能力与脚本调用', location: { kind: 'blueprint', graphId: graph.id, nodeId: graph.nodes[0]?.id ?? '' }, linkedInputs: target?.exposedInputs.map(pin => pin.id) });
  }
  for (const graph of graphs) for (const node of graph.nodes) {
    const usage: BlueprintUsage = { key: 'node:' + graph.id + ':' + node.id, label: graph.name + ' / ' + node.name, location: { kind: 'blueprint', graphId: graph.id, nodeId: node.id } };
    if (['callFunction', 'callMacro', 'startTask', 'debounce', 'waitTask', 'startGame'].includes(node.type)) {
      const inputs: Record<string, BlueprintValue> = {};
      for (const [index, pin] of (target?.exposedInputs ?? []).entries()) {
        const value = node.properties['arg_' + pin.id] ?? node.properties['arg_' + index];
        if (value !== undefined) inputs[pin.id] = value;
      }
      const linkedInputs = graph.links.filter(link => link.toNodeId === node.id && link.toPinId.startsWith('arg_')).map(link => {
        const id = link.toPinId.slice(4);
        return /^\d+$/.test(id) ? target?.exposedInputs[Number(id)]?.id ?? id : id;
      });
      add(node.properties.graphId, { ...usage, inputs, linkedInputs, ...(node.type === 'waitTask' ? { outputOnly: true } : {}) });
    } else if (node.type === 'savedAction') {
      try { action(JSON.parse(String(node.properties.action)) as StageAction, usage); } catch { /* Malformed commands stay in diagnostics. */ }
    } else if (node.type === 'sceneAction') action(textCommandAction(project, String(node.properties.command ?? '')), usage);
  }
  for (const node of project.nodes) if (node.kind === 'passage') for (const line of node.lines) line.actions.forEach((value, index) => action(value, {
    key: 'story:' + node.id + ':' + line.id + ':' + index, label: '剧本 / ' + node.name + ' / ' + (line.text.slice(0, 36) || '空台词') + ' / 演出 ' + (index + 1),
    location: { kind: 'story', nodeId: node.id, lineId: line.id, actionIndex: index },
  }));
  for (const scene of project.scenes) {
    const usage: BlueprintUsage = { key: 'scene:' + scene.id, label: '场景 / ' + scene.name, location: { kind: 'scene', sceneId: scene.id } };
    for (const object of scene.objects ?? []) {
      for (const key of ['enterBlueprintId', 'leaveBlueprintId'] as const) add(object.overrides[key], {
        key: usage.key + ':trigger:' + object.id + ':' + key,
        label: usage.label + ' / ' + object.name + (key === 'enterBlueprintId' ? ' / 进入触发区' : ' / 离开触发区'),
        location: { kind: 'sceneTrigger', sceneId: scene.id, objectId: object.id },
      });
    }
    add(scene.blueprintId, { ...usage, inputs: scene.parameters && { ...scene.parameters } });
    scene.entryActions?.forEach((value, index) => action(value, { ...usage, key: usage.key + ':entry:' + index, label: usage.label + ' / 进入演出 ' + (index + 1) }));
  }
  for (const prefab of project.scenePrefabs ?? []) {
    for (const key of ['enterBlueprintId', 'leaveBlueprintId'] as const) add(prefab.traits[key], {
      key: 'scenePrefab:' + prefab.id + ':' + key,
      label: '场景预制体 / ' + prefab.name + (key === 'enterBlueprintId' ? ' / 进入触发区' : ' / 离开触发区'),
      location: { kind: 'sceneTrigger', prefabId: prefab.id },
    });
  }
  for (const character of project.characters) {
    const usage: BlueprintUsage = { key: 'character:' + character.id, label: '角色 / ' + character.name, location: { kind: 'character', characterId: character.id } };
    add(character.blueprintId, usage);
    for (const feature of character.features ?? []) feature.actions?.forEach((value, index) => action(value, {
      key: usage.key + ':' + feature.id + ':' + index, label: usage.label + ' / ' + feature.name + ' / 演出 ' + (index + 1), location: { kind: 'character', characterId: character.id, featureId: feature.id },
    }));
  }
  for (const effect of project.effects) {
    const usage: BlueprintUsage = { key: 'effect:' + effect.id, label: '演出效果 / ' + effect.name, location: { kind: 'effect', effectId: effect.id } };
    effect.actions?.forEach((value, index) => action(value, { ...usage, key: usage.key + ':action:' + index, label: usage.label + ' / 演出 ' + (index + 1) }));
    effect.commands.forEach((command, index) => action(textCommandAction(project, command), { ...usage, key: usage.key + ':command:' + index, label: usage.label + ' / 指令 ' + (index + 1) }));
  }
  for (const definition of project.minigames) if (definition.mode === 'blueprint') add(definition.blueprintId, {
    key: 'minigame:' + definition.id, label: '小游戏 / ' + definition.name, location: { kind: 'minigame', minigameId: definition.id },
  });
  if (options.includeMounts !== false) for (const definition of project.minigames) for (const object of definition.stageObjects ?? []) for (const behavior of object.components) add(behavior.graphId, {
    key: `stage-component:${definition.id}:${behavior.id}`, label: `${definition.name} / 舞台组件：${behavior.name || target?.name || behavior.graphId}`,
    location: { kind: 'minigame', minigameId: definition.id }, linkedInputs: Object.keys(behavior.inputs),
  });
  const planMounts = new Map<string, { label: string; target: NonNullable<Diagnostic['ui']> }>();
  const component = (c: UiComponent, prefix: string, label: string, uiTarget: NonNullable<Diagnostic['ui']>) => {
    const usage: BlueprintUsage = { key: prefix + ':' + c.id, label: label + ' / ' + (c.name || c.text || c.id), location: { kind: 'ui', target: { ...uiTarget, componentId: c.id } } };
    if (c.action === 'blueprint') add(c.blueprintId, { ...usage, key: usage.key + ':action', label: usage.label + ' / 点击动作' });
    if (c.action === 'start' && c.newGame) add(c.newGame.graphId, { ...usage, key: usage.key + ':newGame', label: usage.label + ' / 新游戏初始化', inputs: c.newGame.inputs });
    for (const [index, route] of (c.controller?.routes ?? []).entries()) if (route.kind === 'action' && route.action === 'blueprint') {
      add(route.blueprintId, { ...usage, key: `${usage.key}:controller:${index}`, label: `${usage.label} / 页面控制器：第 ${index + 1} 项` });
    }
    for (const [event, name] of [['beforeClick', '点击前'], ['onClick', '点击时'], ['onShow', '显示时']] as const) add(c.events?.[event], { ...usage, key: usage.key + ':' + event, label: usage.label + ' / ' + name });
    for (const mount of c.scriptBehaviors ?? []) {
      const planId = mount.builtin?.type === 'clickSteps' && mount.builtin.fields.plan;
      if (typeof planId === 'string' && !planMounts.has(planId)) planMounts.set(planId, { label: usage.label, target: { ...uiTarget, componentId: c.id } });
    }
    if (options.includeMounts === false) return;
    for (const behavior of c.scriptBehaviors ?? []) add(behavior.graphId, { ...usage, key: usage.key + ':behavior:' + behavior.id, label: usage.label + ' / ' + (behavior.name || (behavior.definition ? target?.name || '缺失的组件定义' : '脚本挂载')), inputs: Object.fromEntries(Object.entries(behavior.inputs).flatMap(([id, input]) => {
      if (input.source === 'constant') return Array.isArray(input.value) ? [] : [[id, input.value]];
      const value = input.source === 'component' ? input.componentId : input.source === 'object' ? input.objectId : input.source === 'asset' ? input.assetId : input.source === 'variable' ? input.variableId : input.source === 'self' ? c.id : undefined;
      return value === undefined ? [] : [[id, value]];
    })), linkedInputs: Object.entries(behavior.inputs).filter(([, input]) => ['parameter', 'value', 'previous', 'pageInput', 'message', 'list'].includes(input.source) || input.source === 'constant' && Array.isArray(input.value)).map(([id]) => id) });
  };
  for (const scheme of [{ id: undefined, name: '基础界面' }, ...(project.ui.instances ?? [])]) {
    const prefix = 'ui:' + (scheme.id ?? 'base');
    for (const c of effectiveUiComponents({ ...project.ui, activeInstanceId: scheme.id })) component(c, prefix, scheme.name + ' / ' + uiPageNames[c.page], { page: c.page, instanceId: scheme.id });
    if ('blueprintId' in scheme) add(scheme.blueprintId, { key: prefix + ':show', label: scheme.name + ' / 方案显示事件', location: { kind: 'ui', target: { page: 'main', instanceId: scheme.id } } });
  }
  for (const page of project.ui.customPages) {
    const target: NonNullable<Diagnostic['ui']> = { page: 'custom', customPageId: page.id }, prefix = 'page:' + page.id;
    add(page.onShowBlueprintId, { key: prefix + ':show', label: page.name + ' / 页面显示时', location: { kind: 'ui', target } });
    for (const c of page.components) component(c, prefix, page.name, target);
  }
  for (const plan of project.ui.clickPlans ?? []) {
    const mount = planMounts.get(plan.id), prefix = `${mount ? mount.label + ' / ' : ''}点击步骤「${plan.name}」`;
    const call = (step: UiClickLeafStep, position: string, branch?: ClickStepAddress['branch'], disabled = false) => {
      if (step.kind === 'builtin' && step.newGame?.graphId === graphId) {
        const clickStep = { planId: plan.id, stepId: step.id, ...(branch ? { branch } : {}) };
        usages.push({ key: `click-step:${plan.id}:${step.id}:newGame`, label: `${prefix} / ${position} · 新游戏初始化`, location: mount ? { kind: 'ui', target: mount.target } : { kind: 'clickPlan', ...clickStep }, clickStep, inputs: step.newGame.inputs });
      }
      if (step.kind !== 'blueprint' && step.kind !== 'module') return;
      if (step.graphId !== graphId || step.kind === 'module' && options.includeMounts === false) return;
      const inputs: Record<string, BlueprintValue> = {}, linkedInputs: string[] = [];
      for (const [id, stack] of Object.entries(step.inputs ?? {})) {
        const base = stack.base;
        if (stack.modifiers?.some(modifier => modifier.enabled !== false)) linkedInputs.push(id);
        else if (base.kind === 'literal' && !Array.isArray(base.value)) inputs[id] = base.value;
        else if (base.kind === 'resource') inputs[id] = base.id;
        else linkedInputs.push(id);
      }
      const clickStep = { planId: plan.id, stepId: step.id, ...(branch ? { branch } : {}) };
      usages.push({ key: `click-step:${plan.id}:${step.id}`, label: `${prefix} / ${position} · ${step.kind === 'module' ? '动作模块' : '调用蓝图'}${disabled || step.enabled === false ? '（已停用）' : ''}`,
        location: mount ? { kind: 'ui', target: mount.target } : { kind: 'clickPlan', ...clickStep }, clickStep, inputs, linkedInputs });
    };
    const visit = (rows: UiClickLeafStep[], prefix = '', address?: ClickStepAddress['branch'], disabled = false) => rows.forEach((step, index) => {
      const position = `${prefix}第 ${index + 1} 步`, inactive = disabled || step.enabled === false;
      call(step, position, address, inactive);
      if (step.kind === 'sequence') visit(step.steps, position + ' / ', { parentId: step.id }, inactive);
      if (step.kind === 'condition' || step.kind === 'dialog') for (const branch of step.branches ?? []) {
        const name = typeof branch.value === 'boolean' ? branch.value ? '满足' : '不满足' : branch.value;
        visit(branch.steps, `${position} / 分支「${name}」/ `, { parentId: step.id, value: branch.value }, inactive);
      }
    });
    visit(plan.steps);
  }
  for (const phase of ['beforeTitle', 'beforeNewGame'] as const) {
    const steps = phase === 'beforeTitle' ? project.gameFlow?.beforeTitle.steps : project.gameFlow?.beforeNewGame;
    for (const step of steps ?? []) if (step.kind === 'blueprint') add(step.graphId, {
      key: 'flow:' + phase + ':' + step.id, label: gameFlowPhaseNames[phase] + ' / ' + (step.name || target?.name || step.id),
      location: { kind: 'gameFlow', phase, stepId: step.id }, inputs: step.inputs && { ...step.inputs },
      ...(step.inputBindings && { inputBindings: { ...step.inputBindings }, linkedInputs: Object.keys(step.inputBindings) }),
      ...(step.outputs && { outputs: { ...step.outputs } }),
    });
  }
  if (options.includeMounts !== false && project.storyObjects?.some(object => object.components.some(mount => mount.graphId === graphId))) {
    const labels = new Map(storyObjectOptions(project).map(option => [storyObjectKey(option.target), option.label]));
    for (const object of project.storyObjects) for (const mount of object.components) if (mount.graphId === graphId) usages.push({
      key: `storyObject:${object.id}:${mount.id}`, label: `在场组件 / ${labels.get(storyObjectKey(object.target))} / ${mount.name || target?.name || '组件定义'}`,
      location: { kind: 'storyObject', objectId: object.id, componentId: mount.id },
    });
  }
  if (options.includeMounts !== false) for (const object of project.gameRuntime?.objects ?? []) for (const mount of object.components) if (mount.behavior?.graphId === graphId) usages.push({
    key: `gameRuntime:${object.id}:${mount.id}`, label: `游戏运行 / ${object.name} / ${target?.name ?? '组件定义'}`,
    location: { kind: 'gameRuntime', objectId: object.id, componentId: mount.id },
  });
  return usages;
}
