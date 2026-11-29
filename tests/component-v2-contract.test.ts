import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { uiBehaviorDefinitionSchema, uiScriptBehaviorSchema, type UiScriptBehavior } from '../src/core/behavior-script-schema';
import { componentFieldSchema, componentStateSchema } from '../src/core/component-v2-schema';
import { componentFieldValueProblem, componentInitialState, componentV2DefinitionProblem, uiComponentArguments } from '../src/core/component-v2-contract';
import { componentV2ProjectFormat, pageAndBindingFormat, usesComponentV2Features, withAuthorWorkflowFormat } from '../src/core/project-format';
import { componentShape, graphShape, projectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { createProject, minigameDefinitionSchema, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { inspectUiBehaviorBindings, uiScriptArguments } from '../src/core/ui-script-behaviors';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { removeUiComponentBehaviors } from '../src/core/ui-component-removal';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { validateSharedCallbacks } from '../src/core/ui-clipboard-events';
import { parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { createUiBuiltinMount, uiBuiltinCornerBadge } from '../src/core/ui-builtin-components';
import { restoreInheritedUiObject } from '../src/core/ui-hierarchy-edit';

const component = (id: string, fields: Partial<UiComponent> = {}): UiComponent => ({ id, page: 'say', kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...fields });

function fixture() {
  const project = createProject('第二版组件契约');
  const graph = createBlueprintGraph('function', '倒计时组件');
  graph.id = 'countdown';
  const show = graph.nodes.find(node => node.type === 'event')!;
  show.id = 'show_entry';
  const timer = { ...structuredClone(show), id: 'timer_entry' };
  graph.nodes.push(timer);
  graph.exposedInputs = [
    { id: 'seconds', name: '秒数', direction: 'input', dataType: 'number', required: true },
    { id: 'target', name: '文字目标', direction: 'input', dataType: 'component', required: true },
  ];
  graph.componentDefinition = {
    version: 2,
    fields: { seconds: { type: 'number', min: 0, defaultValue: 5, width: 'half' }, target: { type: 'component', targetKind: 'text' } },
    events: [{ id: 'shown', event: 'show', entryNodeId: show.id }, { id: 'tick', event: 'timer', entryNodeId: timer.id, intervalSeconds: 1 }],
    state: [{ id: 'remaining', name: '剩余秒数', type: 'number', initial: 0 }],
    messages: [{ name: '倒计时结束', payloadType: 'number' }],
    capabilities: { objects: [{ fieldId: 'target', access: 'write' }], emits: ['倒计时结束'] },
  };
  const mount: UiScriptBehavior = { id: 'timer_mount', graphId: graph.id, version: 2, definition: true, event: 'show', inputs: { target: { source: 'component', componentId: 'caption' } } };
  const owner = component('window', { objectRoot: true, scriptBehaviors: [mount] });
  const text = component('caption', { kind: 'text', objectId: owner.id });
  project.blueprints = [graph];
  project.ui.components = [owner, text];
  project.schemaVersion = componentV2ProjectFormat;
  return { project, graph, owner, text, mount };
}

test('component v2 keeps v1 schema distinct and rejects invalid metadata or unsafe values', () => {
  assert.deepEqual(uiBehaviorDefinitionSchema.parse({ version: 1 }), { version: 1 });
  assert.equal(uiBehaviorDefinitionSchema.safeParse({ version: 1, state: [] }).success, false);
  assert.equal(uiBehaviorDefinitionSchema.safeParse({ version: 2, events: [{ id: 'shown', event: 'show', scriptFunction: 'onShow' }] }).success, true);
  assert.equal(componentFieldSchema.safeParse({ type: 'enum' }).success, false);
  assert.equal(componentFieldSchema.safeParse({ type: 'enum', options: [{ value: 'same', label: '一' }, { value: 'same', label: '二' }] }).success, false);
  assert.equal(componentFieldSchema.safeParse({ type: 'number', min: 5, max: 2 }).success, false);
  assert.equal(componentFieldSchema.safeParse({ type: 'list' }).success, false);
  assert.equal(componentStateSchema.safeParse({ id: 'private', name: '状态', type: 'number', initial: '0' }).success, false);
  assert.equal(componentStateSchema.safeParse({ id: 'private', name: '状态', type: 'number', initial: 0, itemType: 'number' }).success, false);
  assert.match(componentFieldValueProblem({ type: 'list', itemType: 'number' }, [1, '2'])!, /第 2 项/);
  assert.ok(componentFieldValueProblem({ type: 'uiTransform' }, { x: 1, unknown: 2 }));
  assert.equal(uiScriptBehaviorSchema.safeParse({ id: 'mount', graphId: '', event: 'show', inputs: {} }).success, false);
  assert.equal(uiScriptBehaviorSchema.safeParse({ id: 'mount', graphId: 'graph', event: 'show', inputs: { targets: { source: 'list', itemType: 'component', values: ['some text'] } } }).success, false);
  assert.equal(uiScriptBehaviorSchema.safeParse({ id: 'mount', graphId: 'graph', event: 'show', inputs: { targets: { source: 'list', itemType: 'number', values: [1], access: 'readWrite' } } }).success, false);
});

test('multi-event bindings share one private instance but retain separate graph entries', () => {
  const { project, graph, owner, mount } = fixture();
  assert.equal(componentV2DefinitionProblem(graph), undefined);
  const { bindings, problems } = inspectUiBehaviorBindings(project, project.ui.components);
  assert.deepEqual(problems, []);
  assert.deepEqual(bindings.map(binding => [binding.eventId, binding.entryNodeId, binding.behavior.event]), [['shown', 'show_entry', 'show'], ['tick', 'timer_entry', 'timer']]);
  assert.ok(bindings.every(binding => binding.host === owner && binding.behavior.id === mount.id));
  const dispatch = uiBehaviorPageDispatch(project, project.ui.components).entries;
  assert.equal(dispatch.get('timer:')?.[0].intervalSeconds, 1);
  const first = componentInitialState(graph), second = componentInitialState(graph);
  first.remaining = 99;
  assert.deepEqual(second, { remaining: 0 });
  assert.equal(uiComponentArguments(graph, mount, owner.id, {}, { parameter: () => undefined }).seconds, 5);
  mount.eventSources = { shown: 'missing_component' };
  assert.match(inspectUiBehaviorBindings(project, project.ui.components).problems.map(problem => problem.message).join('；'), /当前页面/);
});

test('typed arguments preserve transforms and lists without enlarging legacy scalar arguments', () => {
  const { graph, mount, owner } = fixture();
  graph.exposedInputs.push({ id: 'motion', name: '变换', direction: 'input', dataType: 'uiTransform', required: false }, { id: 'items', name: '列表', direction: 'input', dataType: 'list', required: false });
  if (graph.componentDefinition?.version !== 2) assert.fail('fixture v2');
  graph.componentDefinition.fields!.motion = { type: 'uiTransform', defaultValue: { scaleX: 1 } };
  graph.componentDefinition.fields!.items = { type: 'list', itemType: 'number', defaultValue: [1, 2] };
  mount.inputs.motion = { source: 'constant', value: { x: .2, scaleX: .8 } };
  const values = uiComponentArguments(graph, mount, owner.id, {}, { parameter: () => undefined });
  assert.deepEqual(values.motion, { x: .2, scaleX: .8 });
  assert.deepEqual(values.items, [1, 2]);
  assert.equal(uiScriptArguments(graph, mount, owner.id, {}, () => undefined).motion, undefined);
  assert.equal(uiScriptArguments(graph, mount, owner.id, {}, () => undefined).items, undefined);
});

test('legacy scalar argument handling preserves existing uncapped strings and missing event payloads', () => {
  const graph = createBlueprintGraph('function', '旧版脚本');
  graph.exposedInputs = [{ id: 'text', name: '文字', direction: 'input', dataType: 'string', defaultValue: '默认', required: false }];
  const behavior: UiScriptBehavior = { id: 'legacy', graphId: graph.id, event: 'show', inputs: { text: { source: 'parameter', parameterId: 'story_text' } } };
  const text = '长'.repeat(40000);
  assert.equal(uiScriptArguments(graph, behavior, 'owner', {}, () => text).text, text);
  behavior.inputs.text = { source: 'value' };
  assert.deepEqual(uiScriptArguments(graph, behavior, 'owner', {}, () => undefined), {});
});

test('explicit variable access is recorded for packaging and rejects engine data writes', () => {
  const { project, graph, mount } = fixture();
  graph.exposedInputs.push({ id: 'score', name: '积分', direction: 'input', dataType: 'string', required: true });
  if (graph.componentDefinition?.version !== 2) assert.fail('fixture v2');
  graph.componentDefinition.fields!.score = { type: 'variable', variableType: 'number', access: 'readWrite' };
  graph.componentDefinition.capabilities!.variables = [{ fieldId: 'score', access: 'readWrite' }];
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 0, persistent: false });
  mount.inputs.score = { source: 'variable', variableId: 'score', access: 'readWrite' };
  assert.deepEqual(inspectUiBehaviorBindings(project, project.ui.components).problems, []);
  const references = projectReferences(project).filter(reference => reference.role === 'use' && reference.kind === 'variable' && reference.id === 'score');
  assert.equal(references.length, 1);
  assert.equal(references[0].writes, true);
  mount.inputs.score.access = 'read';
  assert.match(inspectUiBehaviorBindings(project, project.ui.components).problems.map(problem => problem.message).join('；'), /明确允许修改/);
});

test('all explicit resource sources and event entries remap while instance contract names remain stable', () => {
  const { owner, graph, mount } = fixture();
  mount.eventSources = { tick: 'caption' };
  mount.inputs.icon = { source: 'asset', assetId: 'icon' };
  mount.inputs.window = { source: 'object', objectId: 'window' };
  mount.inputs.targets = { source: 'list', itemType: 'component', values: ['caption'] };
  mount.inputs.literal = { source: 'constant', value: 'caption' };
  const moved = rewriteReferences(structuredClone(owner), componentShape, reference => ['component', 'asset'].includes(reference.kind) ? 'new_' + reference.id : undefined);
  assert.deepEqual(moved.scriptBehaviors![0].inputs.targets, { source: 'list', itemType: 'component', values: ['new_caption'] });
  assert.deepEqual(moved.scriptBehaviors![0].inputs.literal, { source: 'constant', value: 'caption' });
  assert.equal(moved.scriptBehaviors![0].eventSources!.tick, 'new_caption');
  const copied = rewriteReferences(structuredClone(graph), graphShape, reference => reference.kind === 'graphNode' ? 'new_' + reference.id : undefined);
  if (copied.componentDefinition?.version !== 2) assert.fail('fixture v2');
  assert.equal(copied.componentDefinition.events![0].entryNodeId, 'new_show_entry');
  assert.equal(copied.componentDefinition.events![0].id, 'shown');
});

test('typed default values and conditional reference values share the same remapping rules', () => {
  const { graph } = fixture();
  if (graph.componentDefinition?.version !== 2) assert.fail('fixture v2');
  graph.componentDefinition.fields!.icon = { type: 'asset', defaultValue: 'icon' };
  graph.componentDefinition.fields!.caption = { type: 'string', defaultValue: 'icon', visibleWhen: { fieldId: 'icon', equals: 'icon' } };
  const copied = rewriteReferences(graph, graphShape, reference => reference.kind === 'asset' ? 'new_' + reference.id : reference.kind === 'graphInput' ? 'new_' + reference.id : undefined);
  if (copied.componentDefinition?.version !== 2) assert.fail('fixture v2');
  assert.equal(copied.componentDefinition.fields!.new_icon.defaultValue, 'new_icon');
  assert.equal(copied.componentDefinition.fields!.new_caption.defaultValue, 'icon');
  assert.deepEqual(copied.componentDefinition.fields!.new_caption.visibleWhen, { fieldId: 'new_icon', equals: 'new_icon' });
});

test('script function calls and capability declarations remap together without changing ordinary text', () => {
  const graph = createBlueprintGraph('function', '调用组件函数');
  graph.nodes = [];
  graph.script = { language: 'vns-ts', version: 2, source: 'function invoke(): void { const label = "callee"; callBlueprint("callee"); }' };
  graph.componentDefinition = { version: 2, capabilities: { functions: ['callee'] } };
  const copied = rewriteReferences(graph, graphShape, reference => reference.kind === 'graph' && reference.role === 'use' && reference.id === 'callee' ? 'installed_function' : undefined);
  assert.match(copied.script!.source, /callBlueprint\("installed_function"\)/);
  assert.match(copied.script!.source, /const label = "callee"/);
  if (copied.componentDefinition?.version !== 2) assert.fail('fixture v2');
  assert.deepEqual(copied.componentDefinition.capabilities!.functions, ['installed_function']);
});

test('shared callback traversal and usage protection include script-declared blueprint functions', () => {
  const { project, graph, owner } = fixture();
  graph.nodes = [];
  graph.script = { language: 'vns-ts', version: 2, source: 'function invoke(): void { callBlueprint("callee"); }' };
  graph.componentDefinition = { version: 2, capabilities: { functions: ['callee'] } };
  const called = createBlueprintGraph('function', '被调用函数');
  called.id = 'callee';
  called.exposedInputs = [{ id: 'target', name: '固定目标', dataType: 'component', direction: 'input', defaultValue: owner.id, required: false }];
  project.blueprints.push(called);
  assert.equal(blueprintUsages(project, called.id).filter(usage => usage.key.startsWith('component-function:')).length, 1);
  assert.throws(() => validateSharedCallbacks(project, [graph.id], new Set([owner.id]), 'ui:say', false, false), /固定引用/);
});

test('copying object trees remaps list and event references and deletion protects every target', () => {
  const { project, graph, owner, text, mount } = fixture();
  graph.exposedInputs.push({ id: 'all_targets', name: '所有目标', direction: 'input', dataType: 'list', required: false });
  if (graph.componentDefinition?.version !== 2) assert.fail('fixture v2');
  graph.componentDefinition.fields!.all_targets = { type: 'list', itemType: 'component' };
  mount.inputs.all_targets = { source: 'list', itemType: 'component', values: [text.id] };
  mount.eventSources = { shown: text.id };
  assert.throws(() => removeUiComponentBehaviors(project, new Map([[text.id, text]])), /仍引用/);
  const copied = pasteUiSelection(project, captureUiSelection(project, 'ui:say', [owner.id]), 'ui:say');
  const duplicate = project.ui.components.find(component => component.id === copied[0])!;
  const duplicateText = project.ui.components.find(component => component.objectId === duplicate.id)!;
  assert.deepEqual(duplicate.scriptBehaviors![0].inputs.all_targets, { source: 'list', itemType: 'component', values: [duplicateText.id] });
  assert.equal(duplicate.scriptBehaviors![0].eventSources!.shown, duplicateText.id);
  assert.notEqual(duplicate.scriptBehaviors![0].id, mount.id);
});

test('restoring an inherited component preserves the types required by v2 fields', () => {
  const { project, text } = fixture();
  project.ui.instances = [{ id: 'variant', name: '派生界面', components: [structuredClone(text)] }];
  project.ui.activeInstanceId = 'variant';
  text.kind = 'image';
  const before = structuredClone(project);
  assert.throws(() => restoreInheritedUiObject(project, text.id), /仍引用/);
  assert.deepEqual(project, before);
});

test('format 23 is opt-in and scans prefabs plus retained extension game pages', () => {
  const { project, graph, owner } = fixture();
  assert.equal(usesComponentV2Features(project), true);
  project.schemaVersion = 22;
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, 23);
  const baseline = createProject('旧工程');
  assert.equal(usesComponentV2Features(baseline), false);
  assert.ok(pageAndBindingFormat(baseline) < 23);
  const stored = { ui: {}, extensions: { installed: [{ resources: [{ kind: 'gamePage', baseline: { page: { components: [owner] }, logic: { graphs: [graph] } } }] }], adoptions: [] } };
  assert.equal(usesComponentV2Features(stored as unknown as Parameters<typeof usesComponentV2Features>[0]), true);
  const graphOnly = { ui: {}, blueprints: [graph as BlueprintGraph] };
  assert.equal(pageAndBindingFormat(graphOnly), 23);
});

test('stage mounts keep references scoped to minigames and remap encoded object selectors', () => {
  const { project, graph, mount, owner, text } = fixture();
  project.variables.push({ id: 'counter', name: '计数变量', type: 'number', initial: 0, persistent: false }, { id: 'replacement', name: '替换变量', type: 'number', initial: 0, persistent: false });
  const stageMount = { ...structuredClone(mount), inputs: { target: { source: 'component' as const, componentId: text.id }, counter: { source: 'variable' as const, variableId: 'counter', access: 'readWrite' as const } } };
  project.minigames = [minigameDefinitionSchema.parse({ id: 'pilot', name: '舞台试点', mode: 'blueprint', blueprintId: graph.id, uiPageId: 'pilot_page', stageObjects: [{ target: { kind: 'actor', characterId: 'hero', instanceId: '2' }, components: [stageMount] }] })];
  const node = { id: 'stage_selector', type: 'getStageObject' as const, name: '舞台对象', x: 0, y: 0, collapsed: false, pins: [], properties: { stageObjectId: 'stage:actor:actor-number:hero:2' } };
  graph.nodes.push(node);
  assert.equal(usesComponentV2Features({ ui: {}, minigames: project.minigames }), true);
  assert.equal(usesComponentV2Features({ ui: {}, minigames: [{ ...project.minigames[0], stageObjects: [] }] }), false);
  const copied = rewriteReferences(project, projectShape, reference => reference.id === 'hero' ? 'other_hero' : reference.kind === 'variable' && reference.id === 'counter' ? 'other_counter' : reference.kind === 'graph' && reference.id === graph.id ? 'other_graph' : undefined);
  const target = copied.minigames[0].stageObjects![0].target;
  assert.equal(target.kind === 'actor' && target.characterId, 'other_hero');
  assert.equal(copied.blueprints[0].nodes.find(node => node.id === 'stage_selector')!.properties.stageObjectId, 'stage:actor:actor-number:other_hero:2');
  assert.equal(copied.minigames[0].stageObjects![0].components[0].graphId, 'other_graph');
  assert.deepEqual(copied.minigames[0].stageObjects![0].components[0].inputs.counter, { source: 'variable', variableId: 'other_counter', access: 'readWrite' });
  assert.equal(parameterUsages(project, 'counter').some(usage => usage.key.startsWith('stage:') && usage.location.kind === 'ui'), true);
  removeParameter(project, 'counter', 'replacement');
  assert.deepEqual(project.minigames[0].stageObjects![0].components[0].inputs.counter, { source: 'variable', variableId: 'replacement', access: 'readWrite' });
  owner.scriptBehaviors = [];
  assert.throws(() => removeUiComponentBehaviors(project, new Map([[text.id, text]])), /舞台组件.*仍引用/);
});

test('prefabs carry v2 list references and explicit read-write variable bindings into separate instances', () => {
  const { project, graph, owner, mount, text } = fixture();
  graph.exposedInputs.push({ id: 'targets', name: '文字列表', direction: 'input', dataType: 'list', required: true }, { id: 'counter', name: '计数变量', direction: 'input', dataType: 'string', required: true });
  if (graph.componentDefinition?.version !== 2) assert.fail('fixture v2');
  graph.componentDefinition.fields!.targets = { type: 'list', itemType: 'component' };
  graph.componentDefinition.fields!.counter = { type: 'variable', variableType: 'number', access: 'readWrite' };
  mount.inputs.targets = { source: 'list', itemType: 'component', values: [text.id] };
  mount.inputs.counter = { source: 'variable', variableId: 'counter', access: 'readWrite' };
  project.variables.push({ id: 'counter', name: '计数变量', type: 'number', initial: 0, persistent: false });
  const prefab = createUiPrefab(project, 'ui:say', [owner.id], '倒计时预制体');
  assert.equal(prefab.bindings.find(binding => binding.id === 'counter')?.access, 'readWrite');
  const first = instantiateUiPrefab(project, prefab.id, 'ui:say', { counter: 'counter' });
  const second = instantiateUiPrefab(project, prefab.id, 'ui:say', { counter: 'counter' });
  const firstOwner = project.ui.components.find(component => component.id === first)!;
  const secondOwner = project.ui.components.find(component => component.id === second)!;
  const firstInputs = firstOwner.scriptBehaviors![0].inputs;
  const secondInputs = secondOwner.scriptBehaviors![0].inputs;
  assert.notDeepEqual(firstInputs.targets, secondInputs.targets);
  assert.deepEqual(firstInputs.counter, { source: 'variable', variableId: 'counter', access: 'readWrite' });
  assert.notEqual(firstOwner.scriptBehaviors![0].id, secondOwner.scriptBehaviors![0].id);
});

test('builtin component fields use descriptor validation and retain typed asset references through copies', () => {
  const { project, text: host } = fixture();
  const mount = createUiBuiltinMount(uiBuiltinCornerBadge, 'badge');
  host.scriptBehaviors = [mount];
  assert.deepEqual(inspectUiBehaviorBindings(project, project.ui.components).problems, []);
  mount.builtin.fields.asset = 'badge_art';
  mount.builtin.fields.label = 'badge_art';
  assert.match(inspectUiBehaviorBindings(project, project.ui.components).problems.map(problem => problem.message).join('；'), /素材不存在/);
  const copied = rewriteReferences(host, componentShape, reference => reference.kind === 'asset' ? 'installed_' + reference.id : undefined);
  assert.equal(copied.scriptBehaviors![0].builtin!.fields.asset, 'installed_badge_art');
  assert.equal(copied.scriptBehaviors![0].builtin!.fields.label, 'badge_art');
  mount.builtin.fields.asset = '';
  mount.builtin.version = 99;
  assert.match(inspectUiBehaviorBindings(project, project.ui.components).problems.map(problem => problem.message).join('；'), /需要版本/);
});
