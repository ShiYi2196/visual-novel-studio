import { by, define, lazy, list, none, object, ownedIdentity, pageAddress, record, storyTargetAddress, uiAnimationPresetAddress, use, visitShape, withReferenceContext, writes, type InteractionNodeContract, type InteractionReferenceScope, type ReferenceContext, type ReferenceOwner, type ReferencePath, type ReferenceShape } from './reference-shapes';
import type { ReferenceKind } from './project-references';
import { defaultConfirmationPageId } from './ui-confirmation-schema';
import { newGameShape, storyEntryShape, storyEntryTransitionShape } from './new-game-references';

const literal = none('界面交互的固定文字、选项或局部编辑标记，不引用工程资源');
const dictionary = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const entries = (value: unknown): Record<string, unknown>[] => Array.isArray(value) ? value.map(dictionary) : [];
const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
const owner = (kind: ReferenceOwner['kind'], id?: string): ReferenceOwner[] => id ? [{ kind, id }] : [];
export const pageOwners = (context: ReferenceContext) => (context.interactionScope?.pages ?? []).map(id => ({ kind: 'page' as const, id }));
export const graphOwners = (context: ReferenceContext) => owner('graph', context.interactionScope?.graphId);
const planOwners = (context: ReferenceContext) => owner('uiClickPlan', context.interactionScope?.planId);
const hostPageOwners = (context: ReferenceContext) => (context.interactionScope?.planPages ?? []).map(id => ({ kind: 'page' as const, id }));
const setScope = (context: ReferenceContext, fields: Partial<InteractionReferenceScope>): ReferenceContext => ({ ...context, interactionScope: { ...context.interactionScope, ...fields } });
export const inPageScope = (shape: ReferenceShape, getPage: (value: Record<string, unknown>, path: ReferencePath) => string | undefined) => withReferenceContext(shape, (value, path, context) => {
  const id = getPage(dictionary(value), path);
  return id ? setScope(context, { pages: [id] }) : context;
});
const literalTree: ReferenceShape = { t: 'custom', shape: literal, manual: true, visit(value, path, walk) {
  if (Array.isArray(value)) value.forEach((part, index) => visitShape(literalTree, part, [...path, index], walk));
  else if (value && typeof value === 'object') for (const [key, part] of Object.entries(value)) {
    walk.literal?.([...path, key], true);
    visitShape(literalTree, part, [...path, key], walk);
  } else if (typeof value === 'string') walk.literal?.(path);
} };
const variableResource: ReferenceShape = { t: 'custom', shape: use('variable'), manual: true, visit(value, path, walk, replace) {
  visitShape(walk.context.interactionScope?.variableWrite ? writes('variable') : use('variable'), value, path, walk, replace);
} };
const resourceShapes: Readonly<Record<string, ReferenceShape>> = {
  asset: use('asset'), variable: variableResource, scene: use('scene'), character: use('character'), story: storyTargetAddress, ui: pageAddress, object: use('component'), component: use('component'),
};
export function interactionValueShape(type?: string, itemType?: string, variableWrite = false): ReferenceShape {
  const shape = type === 'list' ? list(itemType && Object.hasOwn(resourceShapes, itemType) ? resourceShapes[itemType] : literalTree)
    : type && Object.hasOwn(resourceShapes, type) ? resourceShapes[type] : literalTree;
  return variableWrite ? withReferenceContext(shape, (_value, _path, context) => setScope(context, { variableWrite: true })) : shape;
}
const fixedProducerOutput: ReferenceShape = { t: 'custom', shape: literal, manual: true, visit(value, path, walk, replace) {
  const stored = dictionary(value), producer = walk.context.interactionScope?.producerAt?.(String(stored.stepId), path);
  const field = producer && !(producer.kind === 'page' && (stored.outputId === 'actionId' || stored.outputId === 'reason'))
    ? ownedIdentity(producer.kind === 'page' ? 'pageOutput' : producer.kind === 'graph' ? 'graphOutput' : 'uiClickPlanOutput', () => [producer]) : literal;
  visitShape(object({ outputId: field, stepId: ownedIdentity('uiClickStep', planOwners) }), value, path, walk, replace);
} };
const fromStepShape: ReferenceShape = { ...fixedProducerOutput, shape: object({ stepId: use('uiClickStep'), outputId: literal }) };

function valueSources(literalValue: ReferenceShape) {
  const cases = {
    design: object({}), literal: object({ value: literalValue }), resource: by('resource', Object.fromEntries(Object.entries(resourceShapes).map(([type, shape]) => [type, object({ id: shape })])), object({ resource: literal })),
    variable: object({ variableId: use('variable') }), preference: object({ key: literal, characterId: use('character') }), content: object({ binding: literal }),
    pageInput: inPageScope(object({ pageId: pageAddress, parameterId: ownedIdentity('pageInput', pageOwners) }), stored => text(stored.pageId)),
    pageState: inPageScope(object({ pageId: pageAddress, variableId: ownedIdentity('pageVariable', pageOwners) }), stored => text(stored.pageId)),
    gameData: object({ field: literal }), row: object({ field: literal }), system: object({ field: literal }), stepOutput: fromStepShape,
    planInput: object({ inputId: ownedIdentity('uiClickPlanInput', planOwners) }),
  };
  const tag = object({ kind: literal }), atom = by('kind', cases, tag);
  const part: ReferenceShape = { t: 'custom', shape: atom, manual: true, visit(value, path, walk, replace) { visitShape(typeof value === 'string' ? literal : atom, value, path, walk, replace); } };
  return by('kind', { ...cases, template: object({ parts: list(part) }), select: object({ condition: atom, whenTrue: atom, whenFalse: atom }) }, tag);
}
const modifier = by('kind', {
  number: object({ operation: literal, value: literal }), clamp: object({ min: literal, max: literal }), transform: object({ operation: literal, value: literalTree }),
  affix: object({ prefix: literal, suffix: literal }), format: object({ format: literalTree }), color: object({ color: literal, amount: literal }), opacity: object({ factor: literal }),
}, object({ id: literal, enabled: literal, kind: literal }));
const stackShape = (literalValue: ReferenceShape) => object({ version: literal, type: literal, itemType: literal, base: valueSources(literalValue), modifiers: list(modifier) });
const plainStack = stackShape(literalTree);
const resourceLists = new Map(Object.entries(resourceShapes).map(([type, shape]) => [type, stackShape(list(shape))]));
export const uiValueStackShape: ReferenceShape = { t: 'custom', shape: plainStack, manual: true, visit(value, path, walk, replace) {
  const stack = dictionary(value);
  visitShape(stack.type === 'list' ? resourceLists.get(String(stack.itemType)) ?? plainStack : plainStack, value, path, walk, replace);
} };

export const uiDialogActionShape = object({ id: ownedIdentity('uiDialogAction', pageOwners, 'define'), label: literal, role: literal });
export const uiActionModuleShape = object({ version: literal, passOutputId: ownedIdentity('graphOutput', graphOwners), eventId: ownedIdentity('componentEvent', graphOwners) });
const targetInputs = (kind: ReferenceKind, owners: (context: ReferenceContext) => ReferenceOwner[]) => record(ownedIdentity(kind, owners), uiValueStackShape);
const callToPage = (shape: ReferenceShape) => inPageScope(shape, stored => text(stored.pageId) ?? defaultConfirmationPageId);
export const uiConfirmationRouteShape = callToPage(object({ pageId: pageAddress, enabled: literal, message: literal, inputs: targetInputs('pageInput', pageOwners), acceptActionId: ownedIdentity('uiDialogAction', pageOwners), when: uiValueStackShape }));
const member = (kind: ReferenceKind, role: 'define' | 'use' = 'use') => ownedIdentity(kind, planOwners, role);
const stepBase = object({ id: member('uiClickStep', 'define'), kind: literal, enabled: literal });
const memberCall = (method: 'module' | 'blueprint' | 'plan') => {
  const graph = method !== 'plan', key = graph ? 'graphId' : 'planId';
  const shape = object({ [key]: use(graph ? 'graph' : 'uiClickPlan'), inputs: record(use(graph ? 'graphInput' : 'uiClickPlanInput'), uiValueStackShape) });
  return { t: 'custom' as const, shape, manual: true, visit(value, path, walk, replace) {
    const owners = owner(graph ? 'graph' : 'uiClickPlan', text(dictionary(value)[key]));
    const inputs = record(ownedIdentity(graph ? 'graphInput' : 'uiClickPlanInput', () => owners), withReferenceContext(uiValueStackShape, (_value, path, context) => setScope(context, {
      variableWrite: method !== 'blueprint' && !!owners[0] && context.interactionVariableWrite?.(graph ? 'module' : 'planInput', owners[0].id, String(path.at(-1))),
    })));
    visitShape(object({ [key]: use(graph ? 'graph' : 'uiClickPlan'), inputs }), value, path, walk, replace);
  } } satisfies ReferenceShape;
};
function stepCases(branch?: ReferenceShape): Record<string, ReferenceShape> {
  const branches = (result: ReferenceShape) => branch ? { branches: list(object({ value: result, steps: list(branch) })) } : {} as Record<string, ReferenceShape>;
  const dialog = object({ pageId: pageAddress, inputs: targetInputs('pageInput', pageOwners), passActionId: ownedIdentity('uiDialogAction', pageOwners), confirms: literal, ...branches(ownedIdentity('uiDialogAction', pageOwners)) });
  return {
    condition: object({ condition: uiValueStackShape, ...branches(literal) }), dialog: callToPage(dialog),
    setVariable: object({ variableId: writes('variable'), value: uiValueStackShape }),
    animation: object({ targetId: use('component'), presetId: uiAnimationPresetAddress, duration: uiValueStackShape, speed: uiValueStackShape, wait: literal }),
    sound: object({ asset: uiValueStackShape }), builtin: object({ action: literal, newGame: newGameShape, preference: literal, characterId: use('character'), value: uiValueStackShape }),
    blueprint: memberCall('blueprint'), module: memberCall('module'), plan: memberCall('plan'),
    playStory: object({ nodeId: use('node'), entry: storyEntryShape, transition: storyEntryTransitionShape, target: uiValueStackShape, dialoguePageId: pageAddress, mode: literal }),
    finishDialog: object({ actionId: ownedIdentity('uiDialogAction', hostPageOwners), outputs: targetInputs('pageOutput', hostPageOwners) }), stop: object({}), noop: object({}), sequence: object({ steps: list(branch ?? literal) }),
  };
}
const recursiveStep: ReferenceShape = lazy(() => clickStep);
const clickStep = by('kind', stepCases(recursiveStep), stepBase);
function portShape(kind: 'uiClickPlanInput' | 'uiClickPlanOutput'): ReferenceShape {
  const shape = object({ id: member(kind, 'define'), type: literal, itemType: literal, name: literal, ...(kind === 'uiClickPlanOutput' ? { value: uiValueStackShape } : {}) });
  return withReferenceContext({ t: 'custom', shape, before: true, visit(value, path, walk) {
    const port = dictionary(value);
    visitShape(interactionValueShape(text(port.type), text(port.itemType)), port.defaultValue, [...path, 'defaultValue'], walk, next => { port.defaultValue = next; });
  } }, (value, _path, context) => setScope(context, { variableWrite: context.interactionVariableWrite?.(kind === 'uiClickPlanInput' ? 'planInput' : 'planOutput', context.interactionScope?.planId ?? '', String(dictionary(value).id)) }));
}
function allSteps(value: unknown): Record<string, unknown>[] {
  return entries(value).flatMap(step => [step, ...(step.kind === 'sequence' ? allSteps(step.steps) : []), ...entries(step.branches).flatMap(branch => allSteps(branch.steps))]);
}
function indexProducers(steps: unknown, root: ReferencePath) {
  const scopes: { path: ReferencePath; visible: Map<string, ReferenceOwner> }[] = [];
  const collect = (rows: unknown, path: ReferencePath, visible: Map<string, ReferenceOwner>) => {
    entries(rows).forEach((step, index) => {
      const here = [...path, index];
      scopes.push({ path: here, visible: new Map(visible) });
      const target = step.kind === 'dialog' ? owner('page', text(step.pageId)) : step.kind === 'plan' ? owner('uiClickPlan', text(step.planId))
        : step.kind === 'blueprint' || step.kind === 'module' ? owner('graph', text(step.graphId)) : [];
      if (step.enabled !== false && target[0] && typeof step.id === 'string') visible.set(step.id, target[0]);
      if (step.kind === 'sequence') collect(step.steps, [...here, 'steps'], new Map(visible));
      entries(step.branches).forEach((branch, branchIndex) => collect(branch.steps, [...here, 'branches', branchIndex, 'steps'], new Map(visible)));
    });
  };
  const outputs = new Map<string, ReferenceOwner>();
  collect(steps, [...root, 'steps'], outputs);
  scopes.push({ path: [...root, 'outputs'], visible: outputs });
  scopes.sort((first, second) => second.path.length - first.path.length);
  return (id: string, path: ReferencePath) => {
    return scopes.find(scope => scope.path.every((part, index) => path[index] === part))?.visible.get(id);
  };
}
const planContents = (id: ReferenceShape) => withReferenceContext(object({ id, version: literal, name: literal, description: literal, reusable: literal,
  inputs: list(portShape('uiClickPlanInput')), outputs: list(portShape('uiClickPlanOutput')), steps: list(clickStep) }), (value, path, context) => {
  const plan = dictionary(value), planId = text(plan.id), hosts = planId ? context.clickPlanPages?.(planId) : undefined;
  return setScope(context, { planId, producerAt: indexProducers(plan.steps, path), planPages: hosts?.length ? hosts : context.interactionScope?.pages });
});
export const uiClickPlanShape = planContents(define('uiClickPlan'));
export const uiClickPlanBaselineShape = planContents(use('uiClickPlan'));

export function interactionNodeContract(node: Record<string, unknown>, page?: string): InteractionNodeContract | undefined {
  const properties = dictionary(node.properties), type = node.type;
  if (type === 'runClickPlan' && text(properties.planId)) return { type, owner: { kind: 'uiClickPlan', id: String(properties.planId) } };
  if (type === 'startGame' && text(properties.graphId)) return { type, owner: { kind: 'graph', id: String(properties.graphId) } };
  if (type === 'openDataDialog' || type === 'finishDataDialog') {
    const id = text(properties.pageId) ?? (type === 'finishDataDialog' ? page : defaultConfirmationPageId);
    if (id) return { type, owner: { kind: 'page', id } };
  }
}
export const withGraphReferenceScope = (shape: ReferenceShape) => withReferenceContext(shape, (value, _path, context) => {
  const graph = dictionary(value), nodes = new Map<string, InteractionNodeContract>(), page = text(graph.uiPageId) ?? context.interactionScope?.pages?.[0];
  for (const node of entries(graph.nodes)) {
    const contract = interactionNodeContract(node, page);
    if (contract && typeof node.id === 'string') nodes.set(node.id, contract);
  }
  return setScope(context, { graphId: text(graph.id), nodes, pages: page ? [page] : context.interactionScope?.pages });
});

export function interactionPinShape(contract: InteractionNodeContract): ReferenceShape {
  return { t: 'custom', shape: literal, manual: true, visit(value, path, walk, replace) {
    if (typeof value !== 'string') return;
    const prefix = value.startsWith('arg_') ? 'arg_' : value.startsWith('out_') ? 'out_' : undefined;
    if (!prefix) { walk.literal?.(path); return; }
    const kind = contract.owner.kind === 'page' ? prefix === 'arg_' ? 'pageInput' : 'pageOutput' : contract.owner.kind === 'graph' ? prefix === 'arg_' ? 'graphInput' : 'graphOutput' : prefix === 'arg_' ? 'uiClickPlanInput' : 'uiClickPlanOutput';
    visitShape(ownedIdentity(kind, () => [contract.owner]), value.slice(4), path, walk, next => { if (typeof next === 'string') replace(prefix + next); });
  } };
}
export const interactionLinkShape: ReferenceShape = { t: 'custom', shape: object({ id: define('graphLink'), fromNodeId: use('graphNode'), toNodeId: use('graphNode') }), before: true, visit(value, path, walk) {
  const link = dictionary(value);
  for (const end of ['from', 'to']) {
    const target = walk.context.interactionScope?.nodes?.get(String(link[end + 'NodeId']));
    if (target) visitShape(interactionPinShape(target), link[end + 'PinId'], [...path, end + 'PinId'], walk, next => { link[end + 'PinId'] = next; });
  }
} };

function planPageIndex(project: Record<string, unknown>) {
  const links = new Map<string, Set<string>>(), pending: [string, string][] = [], pages = new Map<string, Set<string>>();
  const connect = (from: string, to: string) => { const edges = links.get(from) ?? new Set<string>(); edges.add(to); links.set(from, edges); };
  const point = (page: string | undefined, kind: 'graph' | 'plan', id: unknown) => { if (page && typeof id === 'string' && id) pending.push([kind + ':' + id, page]); };
  const mounts = (rows: unknown, page?: string) => {
    for (const mount of entries(rows)) {
      point(page, 'graph', mount.graphId);
      const builtin = dictionary(mount.builtin);
      if (builtin.type === 'clickSteps') point(page, 'plan', dictionary(builtin.fields).plan);
    }
  };
  const components = (rows: unknown, enclosingPage?: string) => {
    for (const item of entries(rows)) {
      const page = enclosingPage ?? (typeof item.page === 'string' && item.page !== 'custom' ? 'ui:' + item.page : undefined);
      point(page, 'graph', item.blueprintId);
      const events = dictionary(item.events);
      for (const key of ['beforeClick', 'onClick', 'onShow']) point(page, 'graph', events[key]);
      for (const route of entries(dictionary(item.controller).routes)) if (route.kind === 'action') point(page, 'graph', route.blueprintId);
      mounts(item.scriptBehaviors, page);
    }
  };
  const graphs = (rows: unknown, page?: string) => {
    for (const graph of entries(rows)) {
      if (typeof graph.id !== 'string') continue;
      point(text(graph.uiPageId) ?? page, 'graph', graph.id);
      for (const node of entries(graph.nodes)) {
        const properties = dictionary(node.properties);
        if (node.type === 'runClickPlan' && text(properties.planId)) connect('graph:' + graph.id, 'plan:' + properties.planId);
        if (['callFunction', 'callMacro', 'startTask', 'debounce'].includes(String(node.type)) && text(properties.graphId)) connect('graph:' + graph.id, 'graph:' + properties.graphId);
      }
      const functions = dictionary(dictionary(graph.componentDefinition).capabilities).functions;
      for (const target of Array.isArray(functions) ? functions : []) {
        if (text(target)) connect('graph:' + graph.id, 'graph:' + target);
      }
    }
  };
  const plan = (stored: Record<string, unknown>) => {
    for (const step of allSteps(stored.steps)) {
      if (step.kind === 'plan' && text(step.planId)) connect('plan:' + stored.id, 'plan:' + step.planId);
      if ((step.kind === 'blueprint' || step.kind === 'module') && text(step.graphId)) connect('plan:' + stored.id, 'graph:' + step.graphId);
    }
  };
  const pageContent = (value: unknown, page?: string) => {
    const stored = dictionary(value), custom = dictionary(stored.page), ownerId = text(custom.id) ?? page;
    components(stored.components ?? custom.components, ownerId); graphs(dictionary(stored.logic).graphs, ownerId);
    point(ownerId, 'graph', custom.onShowBlueprintId);
    for (const instance of entries(stored.prefabInstances)) {
      const baseline = dictionary(instance.baseline), address = text(instance.pageId) ?? ownerId;
      components(baseline.components, address); graphs(baseline.graphs, address);
    }
  };
  const ui = dictionary(project.ui);
  components(ui.components); graphs(project.blueprints); graphs(project.timelinePresets);
  for (const instance of entries(ui.instances)) components(instance.components);
  for (const custom of entries(ui.customPages)) pageContent({ page: custom });
  for (const prefab of entries(ui.prefabs)) { components(prefab.components); graphs(prefab.graphs); }
  pageContent({ prefabInstances: ui.prefabInstances });
  entries(ui.clickPlans).forEach(plan);
  for (const game of entries(project.minigames)) { point(text(game.uiPageId), 'graph', game.blueprintId); for (const stage of entries(game.stageObjects)) mounts(stage.components, text(game.uiPageId)); }
  const extensions = dictionary(project.extensions);
  for (const installation of entries(extensions.installed)) for (const resource of entries(installation.resources)) {
    const baseline = dictionary(resource.baseline);
    if (resource.kind === 'clickPlan') plan(baseline);
    if (resource.kind === 'blueprint') graphs([baseline]);
    if (resource.kind === 'prefab') { components(baseline.components); graphs(baseline.graphs); }
    if (resource.kind === 'gamePage') pageContent(baseline);
    if (resource.kind === 'page') { const page = text(resource.slot) && 'ui:' + resource.slot; pageContent(baseline, page); pageContent(resource.local, page); }
  }
  for (const adoption of entries(extensions.adoptions)) {
    const previous = dictionary(adoption.previous), page = text(adoption.slot) && 'ui:' + adoption.slot;
    pageContent(previous, page); pageContent(previous.effective, page);
  }
  for (let index = 0; index < pending.length; index++) {
    const [key, page] = pending[index], known = pages.get(key) ?? new Set<string>();
    if (known.has(page)) continue;
    known.add(page); pages.set(key, known);
    for (const next of links.get(key) ?? []) pending.push([next, page]);
  }
  return pages;
}

type AccessPort = 'module' | 'planInput' | 'planOutput';
const accessKey = (kind: AccessPort, owner: string, id: string) => kind + ':' + owner + ':' + id;
function variableWriteIndex(project: Record<string, unknown>, plans: Record<string, unknown>[]) {
  const written = new Set<string>(), forwards = new Map<string, Set<string>>();
  for (const graph of [...entries(project.blueprints), ...entries(project.timelinePresets)]) {
    const definition = dictionary(graph.componentDefinition);
    if (dictionary(graph.actionModule).version !== 1 || definition.version !== 2) continue;
    for (const grant of entries(dictionary(definition.capabilities).variables)) if (grant.access === 'readWrite' && typeof graph.id === 'string' && typeof grant.fieldId === 'string') written.add(accessKey('module', graph.id, grant.fieldId));
  }
  if (!written.size) return written;
  for (const plan of plans) {
    if (typeof plan.id !== 'string') continue;
    const planId = plan.id, steps = allSteps(plan.steps), producers = new Map(steps.filter(step => step.kind === 'plan').map(step => [step.id, step.planId]));
    const trace = (sink: string, value: unknown) => {
      const source = dictionary(dictionary(value).base);
      for (const atom of source.kind === 'select' ? [dictionary(source.whenTrue), dictionary(source.whenFalse)] : [source]) {
        const producer = text(producers.get(atom.stepId));
        const upstream = atom.kind === 'planInput' && text(atom.inputId) ? accessKey('planInput', planId, String(atom.inputId))
          : atom.kind === 'stepOutput' && producer && text(atom.outputId) ? accessKey('planOutput', producer, String(atom.outputId)) : undefined;
        if (upstream) { const links = forwards.get(sink) ?? new Set<string>(); links.add(upstream); forwards.set(sink, links); }
      }
    };
    for (const port of entries(plan.outputs)) if (typeof port.id === 'string') trace(accessKey('planOutput', planId, port.id), port.value);
    for (const step of steps) if (step.kind === 'module' || step.kind === 'plan') {
      const target = text(step.kind === 'module' ? step.graphId : step.planId);
      if (target) for (const [id, stack] of Object.entries(dictionary(step.inputs))) trace(accessKey(step.kind === 'module' ? 'module' : 'planInput', target, id), stack);
    }
  }
  for (const sink of written) for (const next of forwards.get(sink) ?? []) written.add(next);
  return written;
}

function portTypes(definition: Record<string, unknown>, typeKey: 'type' | 'dataType') {
  const ports = new Map<string, { type: string; itemType?: string }>();
  for (const direction of ['inputs', 'outputs']) for (const port of entries(definition[direction])) {
    const type = text(port[typeKey]);
    if (type) ports.set(direction + ':' + port.id, { type, itemType: text(port.itemType) });
  }
  return ports;
}

function installationReferenceContext(project: Record<string, unknown>, installation: unknown, context: ReferenceContext): ReferenceContext {
  const plans = new Map<string, Record<string, unknown>>(), graphs = new Map<string, Record<string, unknown>>(), pages = new Map<string, ReturnType<typeof portTypes>>();
  for (const resource of entries(dictionary(installation).resources)) {
    const stored = dictionary(resource.baseline);
    if (resource.kind === 'clickPlan' && typeof stored.id === 'string') plans.set(stored.id, stored);
    else if (resource.kind === 'blueprint' && typeof stored.id === 'string') graphs.set(stored.id, stored);
    else if (resource.kind === 'page' || resource.kind === 'gamePage') {
      const page = resource.kind === 'page' && text(resource.slot) ? 'ui:' + resource.slot : text(dictionary(stored.page).id);
      if (page) pages.set(page, portTypes(dictionary(stored.pageInterface), 'dataType'));
      for (const graph of entries(dictionary(stored.logic).graphs)) if (typeof graph.id === 'string') graphs.set(graph.id, graph);
    }
  }
  if (!plans.size && !graphs.size && !pages.size) return context;
  const type = (page: string, direction: 'inputs' | 'outputs', id: string) => {
    if (pages.has(page) && !(page === defaultConfirmationPageId && id === (direction === 'inputs' ? 'message' : 'confirmed'))) return pages.get(page)?.get(direction + ':' + id)?.type;
    return (direction === 'inputs' ? context.pageInputType : context.pageOutputType)?.(page, id);
  };
  const ports = new Map([...plans].map(([id, entry]) => [id, portTypes(entry, 'type')]));
  const merge = (rows: Record<string, unknown>[], overrides: Map<string, Record<string, unknown>>) => [...rows.filter(row => !overrides.has(String(row.id))), ...overrides.values()];
  const livePlans = entries(dictionary(project.ui).clickPlans);
  const written = (plans.size || livePlans.length && graphs.size) ? variableWriteIndex({ blueprints: merge([...entries(project.blueprints), ...entries(project.timelinePresets)], graphs) }, merge(livePlans, plans)) : undefined;
  return { ...context, pageInputType: (page, id) => type(page, 'inputs', id), pageOutputType: (page, id) => type(page, 'outputs', id),
    clickPlanPort: (id, direction, key) => ports.has(id) ? ports.get(id)?.get(direction + ':' + key) : context.clickPlanPort?.(id, direction, key),
    interactionVariableWrite: (kind, id, port) => written?.has(accessKey(kind, id, port)) ?? !!context.interactionVariableWrite?.(kind, id, port),
  };
}

export function interactionReferenceContext(value: unknown): Pick<ReferenceContext, 'clickPlanPort' | 'clickPlanPages' | 'interactionVariableWrite' | 'installationContext'> {
  const project = dictionary(value), ui = dictionary(project.ui);
  const plans = entries(ui.clickPlans);
  const ports = new Map(plans.flatMap(plan => typeof plan.id === 'string' ? [[plan.id, portTypes(plan, 'type')] as const] : []));
  const stored = ports.size || entries(dictionary(project.extensions).installed).some(record => entries(record.resources).some(resource => resource.kind === 'clickPlan'));
  const pages = stored ? planPageIndex(project) : undefined;
  const written = stored ? variableWriteIndex(project, plans) : undefined;
  return {
    clickPlanPages: id => [...(pages?.get('plan:' + id) ?? [])],
    clickPlanPort: (id, direction, portId) => ports.get(id)?.get(direction + ':' + portId),
    interactionVariableWrite: (kind, owner, id) => written?.has(accessKey(kind, owner, id)) ?? false,
    installationContext: (installation, context) => installationReferenceContext(project, installation, context),
  };
}
