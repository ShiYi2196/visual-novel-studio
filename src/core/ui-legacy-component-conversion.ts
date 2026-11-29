import type { ScriptProgram } from './behavior-script';
import { behaviorScriptProblem, compileBehaviorScript, validScriptValue } from './behavior-script';
import { uiBehaviorDefinitionV2Schema, type UiBehaviorDefinitionV2, type UiScriptBehavior } from './behavior-script-schema';
import { blueprintUsages } from './blueprint-usages';
import { uiComponentArguments } from './component-v2-contract';
import { componentV2ProjectFormat, requireProjectFormat } from './project-format';
import { sameProjectValue } from './project-history';
import { projectReferences } from './project-references';
import { addProjectGraphs, projectGraphs } from './project-resources';
import { syncUiBehaviorGraphFromRoutes } from './ui-behavior-graph';
import { inspectUiBehaviorBindings, uiScriptArguments, uiScriptEventNames } from './ui-script-behaviors';
import { resolveUiControllerPage, uiControllerRouteBase, uiControllerRouteGuards, type UiControllerResolveOptions } from './ui-controller-routes';
import { uiControllerSlotSource, uiControllerSchema, uiControllerOwnerProblem, type UiControllerRoute } from './ui-controller-schema';
import { uiControllerPageInputs, uiControllerPageOutput } from './ui-controller-page-ports';
import { uiBehaviorDefinitionProblem, uiBehaviorIsRouteOnly, type UiBehaviorTargetKind } from './ui-behavior-definition';
import { assertUnlocked, templatePage } from './ui-component-templates';
import { uiPropertyControlFor } from './ui-property-control';
import { uiRepeatRow } from './ui-repeat';
import { availableBlueprintName } from './blueprint-names';
import { isUiStageDisplayActive } from './ui-stage-display';
import { effectiveUiComponents, makeId, type BlueprintGraph, type BlueprintPin, type Project, type UiComponent } from './model';

export interface UiLegacyComponentEntry {
  kind: 'script' | 'controller' | 'event';
  id: string;
  name: string;
  detail: string;
  graphId?: string;
  behaviorId?: string;
  conversionProblem?: string;
}

function mountReferenceIsCurrent(project: Project, component: UiComponent, behavior: UiScriptBehavior, path: readonly (string | number)[]): boolean {
  const mountPath = path.indexOf('scriptBehaviors');
  const behaviorIndex = path[mountPath + 1];
  if (path[0] !== 'ui' || mountPath < 0 || path[mountPath + 2] !== 'graphId' || typeof behaviorIndex !== 'number') return false;
  let owner: unknown = project;
  for (const part of path.slice(0, mountPath)) owner = owner && typeof owner === 'object' ? (owner as Record<string | number, unknown>)[part] : undefined;
  return owner === component && component.scriptBehaviors?.[behaviorIndex] === behavior;
}

function scriptArgumentProblem(behavior: UiScriptBehavior, graph: BlueprintGraph): string | undefined {
  const pins = new Map(graph.exposedInputs.map(pin => [pin.id, pin]));
  for (const [id, input] of Object.entries(behavior.inputs)) {
    const pin = pins.get(id);
    if (!pin) return `脚本输入“${id}”已不存在。`;
    if (input.source === 'constant') {
      if (typeof input.value === 'object' || Array.isArray(input.value) || typeof input.value !== pin.dataType) return `脚本输入“${pin.name}”不是旧版可等价迁移的标量常量。`;
      continue;
    }
    if (input.source === 'component') {
      if (pin.dataType !== 'component') return `脚本输入“${pin.name}”的组件来源与声明类型不符。`;
      continue;
    }
    if (input.source === 'self') {
      if (pin.dataType !== 'component') return `脚本输入“${pin.name}”的自身来源与声明类型不符。`;
      continue;
    }
    return `脚本输入“${pin.name}”使用了“${input.source}”来源；新旧挂载在来源缺失时的默认值和失败行为无法证明一致。`;
  }
  return;
}

function sameProgram(left: ScriptProgram, right: ScriptProgram): boolean {
  const shape = (program: ScriptProgram) => ({ name: program.name, inputs: program.inputs, output: program.output, body: program.body });
  return JSON.stringify(shape(left)) === JSON.stringify(shape(right));
}

function simpleLegacyWriteProblem(program: ScriptProgram): string | undefined {
  const only = program.body.length === 1 ? program.body[0] : undefined;
  if (program.output !== 'void' || Object.keys(program.functions ?? { [program.name]: program }).length !== 1 || program.inputs.length !== 1 || program.inputs[0].type !== 'component'
    || only?.kind !== 'expression' || only.expression.kind !== 'call' || only.expression.name !== 'setText' || only.expression.args.length !== 2
    || only.expression.args[0].kind !== 'name' || only.expression.args[0].name !== program.inputs[0].id
    || only.expression.args[1].kind !== 'literal' || typeof only.expression.args[1].value !== 'string') {
    return '仅支持可证明等价的最小旧逻辑：一个组件输入和一次无条件的固定文本写入；复杂语句、计算值、数值写入或多个函数保持原样。';
  }
  return;
}

interface ScriptConversionPlan { graph: BlueprintGraph; behavior: UiScriptBehavior; nextGraph: BlueprintGraph; nextBehavior: UiScriptBehavior }

function scriptConversionPlan(project: Project, peers: readonly UiComponent[], component: UiComponent, behaviorId: string): string | ScriptConversionPlan {
  const mounts = component.scriptBehaviors?.filter(item => item.id === behaviorId) ?? [];
  if (mounts.length !== 1) return '脚本挂载的实例标识不唯一，不能安全转换。';
  const behavior = mounts[0];
  if (!behavior || behavior.definition || behavior.builtin) return '该挂载不是可转换的旧版脚本实例。';
  const graph = projectGraphs(project).find(item => item.id === behavior.graphId);
  if (!graph || !graph.script) return '旧脚本资源不存在，保留原挂载以便修复引用。';
  if (graph.script.version !== 1 || graph.componentDefinition) return '只转换未定义为组件、且使用第一版受限脚本的独立函数；当前脚本版本或定义不适用。';
  if (graph.native || graph.kind !== 'function' || graph.timeline || graph.uiPageId || graph.uiInstanceId || graph.nodes.length || graph.links.length || graph.localVariables?.length) return '该资源不是可独立升级的第一版脚本函数。';
  const graphProblem = behaviorScriptProblem(graph);
  if (graphProblem) return `旧脚本当前无效，先修复后再转换：${graphProblem}`;
  if (behavior.event === 'valueChanged' || behavior.event === 'textCommitted') return '转换会为输入事件添加页面实例校验，可能改变原触发时机；保持旧挂载。';
  if (behavior.event !== 'show' && behavior.event !== 'click') return '该事件缺少可等价表达的组件触发契约；保留旧挂载和原触发阶段。';
  if (behavior.event !== 'show' && component.objectRoot) return '旧脚本的触发对象是当前对象根；组件版点击／输入事件改由根对象的输入部件触发，无法保持来源一致。';
  if (behavior.sourceId !== undefined || behavior.eventSources !== undefined || behavior.version !== undefined) return '该挂载已经含有新的来源或版本信息，不能安全重解释。';
  const argumentProblem = scriptArgumentProblem(behavior, graph);
  if (argumentProblem) return argumentProblem;
  const bindingProblems = inspectUiBehaviorBindings(project, peers, [component]).problems.filter(problem => problem.graphId === graph.id);
  if (bindingProblems.length) return `旧挂载当前无法通过原有校验：${bindingProblems[0].message}`;
  let legacy: ScriptProgram, promoted: ScriptProgram;
  try {
    legacy = compileBehaviorScript(graph.script.source, { version: 1 });
    promoted = compileBehaviorScript(graph.script.source, { version: 2 });
  } catch { return '旧脚本不能由两个版本以相同语法解析；保持原状。'; }
  if (!sameProgram(legacy, promoted)) return '第一版与第二版解析出的程序结构不同；不能证明输入默认及执行结果一致。';
  const simpleProblem = simpleLegacyWriteProblem(legacy);
  if (simpleProblem) return simpleProblem;
  const target = legacy.inputs[0].id;
  const legacyValues = uiScriptArguments(graph, behavior, component.id, {}, () => undefined);
  for (const input of legacy.inputs) if (!validScriptValue(legacyValues[input.id], input.type)) return `脚本输入“${input.id}”没有可等价保留的有效初值或固定同页来源。`;
  if (Object.keys(behavior.inputs).length !== 1 || behavior.inputs[target]?.source !== 'component') return '目标必须是唯一且固定的同页组件来源；缺省、动态或额外输入的预检时机不同，保持原挂载。';
  if (Object.keys(legacyValues).length !== 1 || typeof legacyValues[target] !== 'string') return '旧挂载存在第二版会提前校验或丢弃的额外输入；保持原挂载。';
  const usages = blueprintUsages(project, graph.id);
  const location = usages[0]?.location;
  if (usages.length !== 1 || location?.kind !== 'ui' || location.target.componentId !== component.id || !usages[0].key.endsWith(`:behavior:${behavior.id}`)) return '该脚本还被普通调用、页面事件、其他挂载或派生页面引用；必须先解除其他引用才能转换。';
  const scope = location.target;
  const pageId = scope.customPageId ?? `ui:${component.page}`;
  if (component.page !== 'custom' && scope.instanceId !== project.ui.activeInstanceId || !templatePage(project, pageId)?.local.includes(component)) return '该脚本挂在继承对象上；请在唯一的原始挂载页面或方案编辑，不能复制一份并升级共享图。';
  const references = projectReferences(project).filter(reference => reference.kind === 'graph' && reference.id === graph.id && reference.role === 'use' && reference.path[0] !== 'contentBrowser');
  if (references.length !== 1 || !mountReferenceIsCurrent(project, component, behavior, references[0].path)) return '工程引用索引发现此脚本还有普通调用、预制体或扩展衍生引用；必须先解除其他引用才能转换。';
  const controlTarget = peers.find(peer => peer.id === legacyValues[target]);
  if (!controlTarget || controlTarget.page !== component.page || controlTarget.kind !== 'text' || controlTarget.objectRoot || controlTarget.repeat
    || controlTarget.propertyControls?.text || uiRepeatRow(peers, controlTarget)) return '唯一写入目标必须是同页、非重复的普通文字组件且没有属性关联；保持旧挂载。';
  const projected = resolveUiControllerPage(project, peers, pageId, { deferActive: true }).components.find(peer => peer.id === controlTarget.id) ?? controlTarget;
  if ([controlTarget, projected].some(peer => uiPropertyControlFor(project, peer, 'text'))) return '目标文字仍有关联控制；新事务的属性批次校验可能改变旧版提交结果，保持原挂载。';
  const fields = Object.fromEntries(legacy.inputs.map(pin => [pin.id, { type: pin.type, targetKind: controlTarget.kind, defaultValue: graph.exposedInputs.find(input => input.id === pin.id)?.defaultValue }]));
  const definition = uiBehaviorDefinitionV2Schema.safeParse({ version: 2, fields, events: [{ id: 'legacy_event', event: behavior.event, scriptFunction: promoted.name }], capabilities: { objects: [{ fieldId: target, access: 'write' }] } });
  if (!definition.success) return '旧输入签名或默认值无法原样保存到组件字段。';
  const nextGraph: BlueprintGraph = { ...graph, script: { ...graph.script, version: 2 }, componentDefinition: definition.data };
  const definitionProblem = uiBehaviorDefinitionProblem(nextGraph);
  if (definitionProblem) return `转换后的组件定义无效：${definitionProblem}`;
  const nextBehavior: UiScriptBehavior = { ...behavior, version: 2, definition: true };
  if (!sameProjectValue(legacyValues, uiComponentArguments(nextGraph, nextBehavior, component.id, {}, { parameter: () => undefined }))) return '转换前后传递的输入值不同；未转换。';
  const activeHost = { ...component, scriptBehaviors: component.scriptBehaviors?.map(mount => mount === behavior && mount.enabled === false ? { ...mount, enabled: true } : mount) };
  const activePeers = peers.map(peer => peer.id === component.id ? activeHost : peer);
  const oldBindings = inspectUiBehaviorBindings(project, activePeers).bindings;
  const oldBinding = oldBindings.find(binding => binding.host.id === component.id && binding.behavior.id === behavior.id);
  const nextHost = { ...component, scriptBehaviors: component.scriptBehaviors?.map(mount => mount === behavior ? { ...nextBehavior, enabled: true } : mount) };
  const nextPeers = peers.map(peer => peer.id === component.id ? nextHost : peer);
  const candidateProject = { ...project, blueprints: project.blueprints.map(item => item === graph ? nextGraph : item) };
  const inspection = inspectUiBehaviorBindings(candidateProject, nextPeers);
  const nextBinding = inspection.bindings.find(binding => binding.host.id === component.id && binding.behavior.id === behavior.id);
  if (!oldBinding || !nextBinding || nextBinding.source.id !== oldBinding.source.id || nextBinding.behavior.event !== oldBinding.behavior.event) return '转换前后有效事件或触发来源不一致；未转换。';
  if (oldBindings.some(binding => binding !== oldBinding && binding.behavior.event === behavior.event && (behavior.event === 'show' || binding.source.id === oldBinding.source.id))) return '该触发组还有其他组件共享执行预算；升级会改变预算消耗，不能保证后续行为不变。';
  const executionOrder = (bindings: typeof oldBindings) => bindings.map(binding => [binding.host.id, binding.behavior.id, binding.source.id, binding.behavior.event]);
  if (!sameProjectValue(executionOrder(oldBindings), executionOrder(inspection.bindings))) return '转换会改变页面组件的触发次序；未转换。';
  return { graph, behavior, nextGraph, nextBehavior };
}

export function uiLegacyScriptConversionProblem(project: Project, peers: readonly UiComponent[], component: UiComponent, behaviorId: string): string | undefined {
  const plan = scriptConversionPlan(project, peers, component, behaviorId);
  return typeof plan === 'string' ? plan : undefined;
}

export function convertUiLegacyScriptToComponent(project: Project, peers: readonly UiComponent[], component: UiComponent, behaviorId: string): void {
  const plan = scriptConversionPlan(project, peers, component, behaviorId);
  if (typeof plan === 'string') throw new Error(plan);
  plan.graph.script = plan.nextGraph.script;
  plan.graph.componentDefinition = plan.nextGraph.componentDefinition;
  Object.assign(plan.behavior, plan.nextBehavior);
  requireProjectFormat(project, componentV2ProjectFormat);
}

function routeTargetKind(route: UiControllerRoute, target: UiComponent): UiBehaviorTargetKind {
  return route.kind === 'stageDisplay' ? 'stageDisplay' : target.kind;
}

interface ControllerConversionPlan { graph: BlueprintGraph; behavior: UiScriptBehavior }

function projectedProperties({ controller: _controller, scriptBehaviors: _scriptBehaviors, ...component }: UiComponent) {
  return component;
}

function projectionSignature(project: Project, peers: readonly UiComponent[], pageId: string, options?: UiControllerResolveOptions, newMountId?: string) {
  const result = resolveUiControllerPage(project, peers, pageId, options);
  if (result.problems.length) throw new Error('控制器所在页存在无效、冲突或不兼容路由；请先修复，暂不转换。');
  const components = result.components.map(component => ({
    properties: projectedProperties(component),
    stageDisplayActive: isUiStageDisplayActive(component),
    pageInputs: uiControllerPageInputs(component), pageOutput: uiControllerPageOutput(component),
    fallback: projectedProperties(uiControllerRouteBase(component)),
    guards: uiControllerRouteGuards(component).map(({ ownerId, route, displaced, behaviorId }) => ({
      ownerId, route, displaced: !!displaced, behaviorId: behaviorId === newMountId ? undefined : behaviorId,
    })),
  }));
  return { components, stageObjectId: result.stageObjectId,
    stageOwnerId: result.stageOwner?.id, actionTargets: [...result.actionTargets ?? []].sort() };
}

function controllerConversionPlan(project: Project, peers: readonly UiComponent[], pageId: string, owner: UiComponent): ControllerConversionPlan | undefined {
  const controller = owner.controller;
  if (!controller) return;
  if (uiControllerOwnerProblem(owner)) throw new Error('页面控制器只能从有效空对象转换。');
  const page = templatePage(project, pageId);
  if (!page || !page.local.includes(owner) || !peers.includes(owner)) throw new Error('控制器属于继承对象或不在当前页面；请在原始页面转换。');
  assertUnlocked(page, owner);
  if (owner.page !== 'custom' && project.ui.instances?.some(instance => instance.id !== project.ui.activeInstanceId
    && effectiveUiComponents({ ...project.ui, activeInstanceId: instance.id }).includes(owner))) throw new Error('控制器仍由其他界面方案继承，不能只按当前方案转换。');
  if (!uiControllerSchema.safeParse(controller).success) throw new Error('控制器含有格式无效的路由或版本；保持原状。');
  if (!controller.routes.length || controller.openSlots?.length) throw new Error('控制器没有可迁移的已接路线，或还含未完成的待接槽；保持原状。');
  if ((owner.scriptBehaviors?.length ?? 0) >= 16) throw new Error('对象上的组件实例已达上限，无法安全添加路由组件。');
  if (controller.routes.length > 128) throw new Error('控制器路由超过单个自定义组件可声明的 128 个字段上限。');
  for (const route of controller.routes) {
    if (route.kind === 'stage') throw new Error('舞台区域路由指向空对象根，而当前组件路由字段只支持同页组件；保持控制器原状。');
    const target = peers.find(peer => peer.id === route.targetId);
    if (!target || target.page !== owner.page || target.objectRoot) throw new Error('控制器有目标缺失、跨页面或指向对象根的路由；保持原状。');
  }
  const replaceOwner = (replacement: UiComponent) => peers.map(peer => peer === owner ? replacement : peer);
  const graph: BlueprintGraph = { id: makeId('blueprint'), name: availableBlueprintName(project, `${owner.name || '页面逻辑'} · 组件`), kind: 'function', nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
  const fields: NonNullable<UiBehaviorDefinitionV2['fields']> = {}, targets: NonNullable<UiBehaviorDefinitionV2['targets']> = {}, routes: NonNullable<UiBehaviorDefinitionV2['routes']> = {};
  const inputs: BlueprintPin[] = [];
  for (const [index, route] of controller.routes.entries()) {
    const id = `route_${index + 1}`;
    const target = peers.find(peer => peer.id === route.targetId)!;
    const targetKind = routeTargetKind(route, target);
    fields[id] = { type: 'component', targetKind };
    targets[id] = targetKind;
    routes[id] = uiControllerSlotSource(route);
    inputs.push({ id, name: `第 ${index + 1} 条路由目标`, direction: 'input', dataType: 'component', required: true });
  }
  graph.exposedInputs = inputs;
  graph.componentDefinition = uiBehaviorDefinitionV2Schema.parse({ version: 2, fields, routes, targets });
  syncUiBehaviorGraphFromRoutes(graph);
  if (!uiBehaviorIsRouteOnly(graph)) throw new Error('生成的路由组件不是纯声明式联动，未执行转换。');
  const definitionProblem = uiBehaviorDefinitionProblem(graph);
  if (definitionProblem) throw new Error(`无法生成等价的声明式联动组件：${definitionProblem}`);
  const mount: UiScriptBehavior = { id: makeId('behavior'), graphId: graph.id, event: 'show', version: 2, definition: true,
    ...(controller.enabled === false ? { enabled: false } : {}), inputs: Object.fromEntries(controller.routes.map((route, index) => [`route_${index + 1}`, { source: 'component' as const, componentId: route.targetId }])) };
  const candidateOwner = { ...owner, controller: undefined, scriptBehaviors: [...owner.scriptBehaviors ?? [], mount] };
  const candidatePeers = replaceOwner(candidateOwner);
  const candidateProject = { ...project, blueprints: [...project.blueprints, graph] };
  if (!sameProjectValue(projectionSignature(project, peers, pageId), projectionSignature(candidateProject, candidatePeers, pageId, undefined, mount.id))) {
    throw new Error('转换前后有效目标或投影不一致；保持旧控制器原状。');
  }
  const oldEnabled = controller.enabled === false ? replaceOwner({ ...owner, controller: { ...controller, enabled: true } }) : peers;
  const newEnabled = mount.enabled === false ? replaceOwner({ ...candidateOwner, scriptBehaviors: [...owner.scriptBehaviors ?? [], { ...mount, enabled: true }] }) : candidatePeers;
  const inactiveIds = new Set([owner.id, ...controller.routes.map(route => route.targetId)]);
  const cases: UiControllerResolveOptions[] = [{ deferActive: true }, ...[...inactiveIds].map(id => ({ active: (component: UiComponent) => component.id === id ? false : undefined }))];
  for (const options of cases) if (!sameProjectValue(projectionSignature(project, oldEnabled, pageId, options), projectionSignature(candidateProject, newEnabled, pageId, options, mount.id))) {
    throw new Error('控制器或目标停用后的回退，或延迟生效守卫不一致；保持旧控制器原状。');
  }
  return { graph, behavior: mount };
}

export function uiLegacyControllerConversionProblem(project: Project, peers: readonly UiComponent[], pageId: string, owner: UiComponent): string | undefined {
  try { return controllerConversionPlan(project, peers, pageId, owner) ? undefined : '没有页面控制器。'; }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

export function convertUiLegacyControllerToComponent(project: Project, peers: readonly UiComponent[], pageId: string, owner: UiComponent): void {
  const plan = controllerConversionPlan(project, peers, pageId, owner);
  if (!plan) throw new Error('没有页面控制器。');
  requireProjectFormat(project, componentV2ProjectFormat);
  addProjectGraphs(project, plan.graph);
  owner.scriptBehaviors = [...owner.scriptBehaviors ?? [], plan.behavior];
  delete owner.controller;
}

export function uiLegacyComponentEntries(project: Project, peers: readonly UiComponent[], component: UiComponent, pageId: string): UiLegacyComponentEntry[] {
  const entries: UiLegacyComponentEntry[] = [];
  for (const behavior of component.scriptBehaviors ?? []) if (!behavior.definition && !behavior.builtin) {
    const graph = projectGraphs(project).find(item => item.id === behavior.graphId);
    const conversionProblem = uiLegacyScriptConversionProblem(project, peers, component, behavior.id);
    entries.push({ kind: 'script', id: behavior.id, behaviorId: behavior.id, graphId: behavior.graphId,
      name: graph?.name ?? `缺失脚本 ${behavior.graphId}`, detail: `旧脚本挂载 · ${uiScriptEventNames[behavior.event]}${behavior.enabled === false ? ' · 已停用' : ''}`, conversionProblem });
  }
  for (const event of ['beforeClick', 'onClick', 'onShow'] as const) {
    const graphId = component.events?.[event];
    if (!graphId) continue;
    const graph = projectGraphs(project).find(item => item.id === graphId);
    const labels = { beforeClick: '点击前事件图', onClick: '点击时事件图', onShow: '页面显示事件图' };
    entries.push({ kind: 'event', id: event, graphId, name: graph?.name ?? `缺失事件图 ${graphId}`, detail: `${labels[event]} · 保持原执行阶段` });
  }
  if (component.controller) {
    const conversionProblem = uiLegacyControllerConversionProblem(project, peers, pageId, component);
    entries.push({ kind: 'controller', id: `controller:${component.id}`, name: `${component.name || '页面逻辑'}控制器`,
      detail: `旧页面控制器 · ${component.controller.routes.length} 条已接路线${component.controller.openSlots?.length ? ` · ${component.controller.openSlots.length} 个待接槽` : ''}`,
      conversionProblem });
  }
  return entries;
}
