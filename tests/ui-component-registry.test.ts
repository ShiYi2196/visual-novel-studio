import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, editableUiComponent, effectiveUiComponents, projectSchema, uiComponentSchema, type Project, type UiComponent } from '../src/core/model';
import { createUiComponent, uiComponentCatalog, uiComponentKinds, uiNativePageKinds, uiPaletteKinds } from '../src/core/ui-component-catalog';
import { uiComponentContract, uiComponentEvents } from '../src/core/ui-component-registry';
import { addUiPart, removeUiPart, uiPartOptions, uiPartParameterCandidates, type UiPartKind } from '../src/core/ui-component-parts';
import { prepareUiComponentsForPaste, uiComponentPageProblems } from '../src/core/ui-component-page';
import { uiControlDefinition } from '../src/core/ui-control-properties';
import { changeUiControlBinding } from '../src/core/ui-control-authoring';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { componentName } from '../src/core/ui-names';
import { createUiEventGraph } from '../src/core/ui-logic';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';

const pageId = 'ui:main';
const newParts = ['progress', 'video', 'spine', 'parameterControl'] as const;

function fixture(kind: UiComponent['kind'] = 'panel') {
  const project = createProject('可组合组件');
  project.variables = [
    { id: 'amount', name: '进度', type: 'number', initial: .25, persistent: false, setting: { min: 0, max: 1, step: .01 } },
    { id: 'other', name: '另一进度', type: 'number', initial: .6, persistent: false },
    { id: 'enabled', name: '显示详情', type: 'boolean', initial: true, persistent: false },
    { id: 'name', name: '角色姓名', type: 'string', initial: '小雨', persistent: false },
    { id: 'style', name: '风格', type: 'string', initial: '纸色', persistent: false, setting: { options: ['纸色', '墨蓝'] } },
    { id: 'source', name: '当前说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
    { id: 'picture', name: '图片来源', type: 'asset', initial: '', persistent: false, assetKind: 'image' },
  ];
  project.assets = [
    { id: 'video_asset', name: '背景视频', kind: 'video', path: 'assets/background.webm' },
    { id: 'spine_asset', name: '角色动画', kind: 'spine', path: 'assets/actor.json' },
  ];
  const root = createUiComponent(project, 'main', kind, 'host', [], { name: '宿主', x: .1, y: .2, width: .5, height: .2 });
  const sibling = createUiComponent(project, 'main', 'text', 'sibling', [], { text: '其他控件' });
  project.ui.components = [root, sibling];
  project.ui.pages = { main: { layout: 'custom' } };
  return { project, root, sibling };
}

function current(project: Project, id: string) {
  const component = effectiveUiComponents(project.ui).find(item => item.id === id);
  assert.ok(component);
  return component;
}

function installed(project: Project, rootId: string, kind: UiPartKind) {
  const option = uiPartOptions(project, pageId, rootId).find(item => item.kind === kind);
  assert.ok(option?.component);
  assert.equal(option.problem, undefined);
  return option.component;
}

test('component factories create valid defaults on their allowed pages and retain explicit author patches', () => {
  const { project } = fixture();
  for (const kind of uiComponentKinds) {
    const entry = uiComponentCatalog[kind];
    const page = entry.requiredPage ?? (entry.palette === 'settings' ? 'preferences' : 'main');
    const component = createUiComponent(project, page, kind, 'created_' + kind.toLowerCase());
    assert.equal(uiComponentSchema.safeParse(component).success, true, kind);
    assert.deepEqual(uiComponentPageProblems(component), [], kind);
    assert.equal(component.kind, kind);
  }
  assert.equal(createUiComponent(project, 'main', 'button', 'start').action, 'start');
  assert.equal(createUiComponent(project, 'custom', 'button', 'back').action, 'return');
  assert.equal(createUiComponent(project, 'main', 'video', 'movie').assetId, 'video_asset');
  assert.equal(createUiComponent(project, 'main', 'spine', 'actor').assetId, 'spine_asset');
  const changed = createUiComponent(project, 'main', 'button', 'patched', [], { x: .8, text: '自定文字', action: 'preferences', style: { background: '#123456' } });
  assert.equal(changed.x, .8); assert.equal(changed.action, 'preferences');
  assert.deepEqual(changed.style, { background: '#123456', textColor: '#f5f7f7' });
});

test('page palettes and cross-page paste follow the same system component contract', () => {
  const { project } = fixture();
  const history = createUiComponent(project, 'history', 'historyList', 'history');
  assert.ok(uiPaletteKinds('history').includes('historyList'));
  assert.equal(uiPaletteKinds('main').includes('historyList'), true);
  assert.equal(uiNativePageKinds.history, 'historyList');
  const before = structuredClone(history);
  assert.equal(prepareUiComponentsForPaste([history], 'main')[0].kind, 'historyList');
  assert.deepEqual(history, before);
  const variable = createUiComponent(project, 'main', 'preference', 'input', [], { preference: undefined, parameterId: 'amount' });
  assert.deepEqual(uiComponentPageProblems(variable), []);
  assert.deepEqual(uiComponentPageProblems({ ...variable, parameterId: undefined }), []);
  assert.equal(uiComponentSchema.safeParse({ ...variable, parameterId: undefined }).success, false);
});

test('component contracts expose applicable properties and typed read/write references', () => {
  const { project, root } = fixture();
  const video = addUiPart(project, pageId, root.id, 'video');
  video.posterId = 'poster';
  const contract = uiComponentContract(project, video);
  assert.ok(contract.events.some(event => event.type === 'eventVideo' && event.trigger === 'ended'));
  assert.ok(contract.properties.some(property => property.id === 'video'));
  assert.equal(contract.properties.some(property => property.id === 'numberValue'), false);
  assert.ok(contract.references.some(reference => reference.kind === 'asset' && reference.id === 'video_asset' && reference.role === 'use'));
  assert.ok(contract.references.some(reference => reference.kind === 'asset' && reference.id === 'poster'));
  const input = addUiPart(project, pageId, root.id, 'parameterControl', 'amount');
  const reference = uiComponentContract(project, input).references.find(reference => reference.kind === 'variable');
  assert.equal(reference?.id, 'amount'); assert.equal(reference?.writes, true);
});

for (const kind of newParts) {
  test(`${kind} is an independent format-12 part that survives reopening and leaves siblings and assets intact when removed`, () => {
    const { project, root, sibling } = fixture();
    const originalRoot = structuredClone(root), originalSibling = structuredClone(sibling), assets = structuredClone(project.assets);
    const part = addUiPart(project, pageId, root.id, kind, kind === 'parameterControl' ? 'amount' : undefined);
    assert.notEqual(part.id, root.id); assert.equal(part.parentId, root.id); assert.equal(part.templatePart, kind);
    assert.equal(project.schemaVersion, 12); assert.deepEqual(current(project, root.id), originalRoot);
    const beforeDuplicate = structuredClone(project);
    assert.equal(addUiPart(project, pageId, root.id, kind).id, part.id);
    assert.deepEqual(project, beforeDuplicate);
    const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const reopenedRoot = structuredClone(current(reopened, root.id));
    assert.equal(installed(reopened, root.id, kind).id, part.id);
    assert.equal(projectSchema.safeParse({ ...reopened, schemaVersion: 11 }).success, false);
    removeUiPart(reopened, pageId, root.id, kind);
    assert.equal(effectiveUiComponents(reopened.ui).some(component => component.id === part.id), false);
    assert.deepEqual(current(reopened, root.id), reopenedRoot);
    assert.equal(current(reopened, sibling.id).text, originalSibling.text);
    assert.deepEqual(reopened.assets, assets);
  });
}

test('variable input requires an explicit writable source and adapts events and input mode to its type', () => {
  const { project, root } = fixture();
  assert.deepEqual(uiPartParameterCandidates(project).map(variable => variable.id), ['amount', 'other', 'enabled', 'name', 'style']);
  for (const invalid of [undefined, 'missing', 'source', 'picture']) {
    const before = structuredClone(project);
    assert.throws(() => addUiPart(project, pageId, root.id, 'parameterControl', invalid), /请选择.*变量/);
    assert.deepEqual(project, before);
  }
  const input = addUiPart(project, pageId, root.id, 'parameterControl', 'amount');
  assert.equal(uiControlDefinition(project, input)?.slider, true);
  changeUiControlBinding(project, input, 'parameter:enabled');
  assert.equal(uiControlDefinition(project, input)?.type, 'boolean');
  changeUiControlBinding(project, input, 'parameter:name');
  assert.equal(uiControlDefinition(project, input)?.textInput, true);
  assert.deepEqual(uiComponentEvents(project, input).map(event => event.type), ['eventValueChanged', 'eventTextCommitted']);
  changeUiControlBinding(project, input, 'parameter:style');
  assert.equal(uiControlDefinition(project, input)?.choice, true);
  assert.equal(uiControlDefinition(project, input)?.textInput, false);
  assert.deepEqual(uiComponentEvents(project, input).map(event => event.type), ['eventValueChanged']);
  for (const invalid of ['parameter:source', 'parameter:picture', 'musicVolume']) {
    const before = structuredClone(input);
    assert.throws(() => changeUiControlBinding(project, input, invalid), /可写|变量输入/);
    assert.deepEqual(input, before);
  }
});

for (const kind of ['progress', 'video', 'spine', 'parameterControl'] as const) {
  test(`removing an unreferenced ${kind} root capability preserves the root and its child tree`, () => {
    const { project, root, sibling } = fixture(kind === 'parameterControl' ? 'preference' : kind);
    if (kind === 'parameterControl') { root.parameterId = 'amount'; delete root.preference; }
    const child = createUiComponent(project, 'main', 'text', 'root_child', [], { parentId: root.id, text: '保留子对象' });
    project.ui.components.push(child);
    const others = structuredClone([sibling, child]), assets = structuredClone(project.assets);
    removeUiPart(project, pageId, root.id, kind);
    const retained = current(project, root.id);
    assert.equal(retained.kind, 'panel'); assert.equal(retained.x, root.x); assert.equal(retained.width, root.width);
    assert.equal(retained.assetId, undefined); assert.equal(retained.parameterId, undefined);
    for (const other of others) assert.deepEqual(current(project, other.id), other);
    assert.deepEqual(project.assets, assets); assert.equal(projectSchema.parse(project).schemaVersion, 12);
  });
}

for (const kind of newParts) {
  test(`removing inherited ${kind} hides only its local instance and reinstallation preserves its identity and override`, () => {
    const { project, root } = fixture();
    const part = addUiPart(project, pageId, root.id, kind, 'amount');
    project.ui.instances = [{ id: 'parent', name: '父方案', components: [] }, { id: 'derived', name: '派生', baseUiId: 'parent', components: [] }, { id: 'parallel', name: '旁系', baseUiId: 'parent', components: [] }];
    project.ui.activeInstanceId = 'derived';
    const edited = editableUiComponent(project.ui, part.id)!; edited.name = '局部部件'; edited.x = .07;
    const local = structuredClone(edited), base = structuredClone(project.ui.components), siblingScheme = structuredClone(project.ui.instances[2]);
    removeUiPart(project, pageId, root.id, kind);
    assert.ok(project.ui.instances![1].hiddenComponentIds?.includes(part.id));
    assert.equal(uiPartOptions(project, pageId, root.id).find(option => option.kind === kind)?.restoring, true);
    assert.equal(effectiveUiComponents(project.ui).some(component => component.id === part.id), false);
    assert.ok(effectiveUiComponents({ ...project.ui, activeInstanceId: 'parallel' }).some(component => component.id === part.id));
    assert.deepEqual(addUiPart(project, pageId, root.id, kind), local);
    assert.deepEqual(project.ui.components, base); assert.deepEqual(project.ui.instances![2], siblingScheme);
  });
}

test('progress root removal rejects property control, animation and blueprint consumers atomically', () => {
  for (const dependency of ['property', 'animation', 'blueprint'] as const) {
    const { project, root } = fixture('progress');
    if (dependency === 'property') root.propertyControls = { value: { mode: 'follow', parameterId: 'amount' } };
    else if (dependency === 'animation') addUiAnimationTrack(createUiAnimationClip(project, pageId), root, 'value');
    else {
      const graph = createUiEventGraph(project, pageId, '读取进度');
      const read = blueprintNodeDefaults('getUiProperty'); read.properties = { componentId: root.id, property: 'value' }; graph.nodes.push(read);
    }
    const before = structuredClone(project);
    assert.throws(() => removeUiPart(project, pageId, root.id, 'progress'), /参数控制|动画|蓝图/);
    assert.deepEqual(project, before);
  }
});

for (const [kind, operation] of [['video', 'playUiVideo'], ['video', 'pauseUiVideo'], ['video', 'stopUiVideo'], ['spine', 'playSpine'], ['spine', 'pauseSpine'], ['spine', 'setSpineSpeed'], ['video', 'eventVideo'], ['spine', 'eventSpine']] as const) {
  test(`${operation} protects the media capability, including targets supplied by typed literals`, () => {
    const { project, root } = fixture(kind), graph = createUiEventGraph(project, pageId, '媒体使用');
    const node = blueprintNodeDefaults(operation); node.properties.componentId = root.id; graph.nodes.push(node);
    if (!operation.startsWith('event')) {
      const literal = blueprintNodeDefaults('literal'); literal.pins[0].dataType = 'component'; literal.properties.value = root.id;
      graph.nodes.push(literal); delete node.properties.componentId;
      assert.equal(connectBlueprintPins(graph, literal.id, literal.pins[0].id, node.id, 'componentId'), undefined);
    }
    const before = structuredClone(project);
    assert.throws(() => removeUiPart(project, pageId, root.id, kind), /蓝图.*媒体使用/);
    assert.deepEqual(project, before);
  });
}

test('text behaviors referencing a removable child or its root capability prevent dangling targets', () => {
  for (const useChild of [true, false]) for (const inherited of [false, true]) for (const published of [false, true]) {
    const { project, root, sibling } = fixture(useChild ? 'panel' : 'progress');
    const target = useChild ? addUiPart(project, pageId, root.id, 'progress') : root;
    let graphId = 'missing_old_script';
    if (published) {
      const graph = createBlueprintGraph('function', '读取进度');
      graph.exposedInputs = [{ id: 'target', name: '目标', direction: 'input', dataType: 'component', required: false }];
      project.blueprints.push(graph); setUiBehaviorDefinition(project, graph.id, true);
      graph.componentDefinition!.targets = { target: 'progress' }; graphId = graph.id;
    }
    if (inherited) {
      project.ui.instances = [{ id: 'color_scheme', name: '另一种配色', components: [] }];
      project.ui.activeInstanceId = 'color_scheme';
    }
    const host = inherited ? editableUiComponent(project.ui, sibling.id)! : current(project, sibling.id);
    host.scriptBehaviors = [{ id: 'external_script', graphId, ...(published && { definition: true }), event: 'show', inputs: { target: { source: 'component', componentId: target.id } } }];
    const before = structuredClone(project);
    assert.throws(() => removeUiPart(project, pageId, root.id, 'progress'), (failure: Error) => {
      assert.ok(failure.message.includes(componentName(host)) && failure.message.includes(componentName(target)), failure.message);
      assert.match(failure.message, /(?:使用|引用)/);
      return true;
    });
    assert.deepEqual(project, before);
    delete host.scriptBehaviors[0].inputs.target;
    removeUiPart(project, pageId, root.id, 'progress');
    if (useChild) assert.equal(effectiveUiComponents(project.ui).some(component => component.id === target.id), false);
    else assert.equal(current(project, root.id).kind, 'panel');
    if (inherited) assert.equal(effectiveUiComponents({ ...project.ui, activeInstanceId: undefined }).find(component => component.id === target.id)?.kind, 'progress');
  }
});

test('copying a composite and instantiating its prefab retain media while remapping object and variable identities', () => {
  const { project, root } = fixture();
  for (const kind of newParts) addUiPart(project, pageId, root.id, kind, 'amount');
  const original = structuredClone(project.ui.components), assets = structuredClone(project.assets);
  const [copy] = pasteUiSelection(project, captureUiSelection(project, pageId, [root.id]), pageId);
  for (const kind of newParts) {
    const part = installed(project, copy, kind), source = installed(project, root.id, kind);
    assert.notEqual(part.id, source.id); assert.equal(part.assetId, source.assetId); assert.equal(part.parameterId, source.parameterId);
  }
  const prefab = createUiPrefab(project, pageId, [root.id], '通用组合');
  assert.equal(prefab.bindings.find(binding => binding.id === 'amount')?.access, 'readWrite');
  const instanceRoot = instantiateUiPrefab(project, prefab.id, pageId, { amount: 'other' });
  assert.equal(installed(project, instanceRoot, 'parameterControl').parameterId, 'other');
  assert.equal(installed(project, instanceRoot, 'video').assetId, 'video_asset');
  for (const source of original) assert.deepEqual(current(project, source.id), source);
  assert.deepEqual(project.assets, assets); assert.equal(projectSchema.parse(project).schemaVersion, 12);
});
