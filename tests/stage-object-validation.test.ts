import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import type { UiBehaviorDefinitionV2, UiScriptBehavior, UiScriptInput } from '../src/core/behavior-script-schema';
import { defaultShowCharacter } from '../src/core/character-presets';
import { componentFieldPinType } from '../src/core/component-v2-contract';
import type { ComponentEvent, ComponentField } from '../src/core/component-v2-schema';
import { createProject, type BlueprintGraph, type CustomUiPage, type MinigameDefinition, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import type { StageObjectMount } from '../src/core/stage-object-schema';
import { stageObjectProblems } from '../src/core/stage-object-validation';
import { validatePlaybackProject, validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = createProject('舞台组件诊断');
  project.schemaVersion = 23;
  project.assets = [{ id: 'hero_art', name: '角色图', kind: 'image', path: 'assets/hero.png' },
    { id: 'chime', name: '提示音', kind: 'audio', path: 'assets/chime.ogg' }];
  project.characters = [{ id: 'hero', name: '旅人', color: '#ffffff', expressions: [{ id: 'idle', name: '默认', assetId: 'hero_art' }] }];
  const visual = { ...createVisualObject('solid'), instanceId: 'marker', name: '路标' };
  project.scenes[0].entryActions = [defaultShowCharacter({ characterId: 'hero', expressionId: 'idle' }), visual];
  project.variables = [
    { id: 'score', name: '得分', type: 'number', initial: 0, persistent: false },
    { id: 'label', name: '名称', type: 'string', initial: '', persistent: false },
    { id: 'icon', name: '图标', type: 'asset', assetKind: 'image', initial: 'hero_art', persistent: false },
    { id: 'speaker', name: '说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
    { id: 'row_text', name: '本行文字', type: 'string', initial: '', persistent: false, source: 'historyDialogue' },
  ];
  const graph = createBlueprintGraph('function', '舞台计数器');
  graph.id = 'stage_component';
  const entry = graph.nodes[0];
  const definition: UiBehaviorDefinitionV2 = { version: 2, fields: {} };
  graph.componentDefinition = definition;
  const events = (...kinds: ComponentEvent['event'][]) => {
    graph.nodes = kinds.map((_kind, index) => ({ ...structuredClone(entry), id: `entry_${index}` }));
    definition.events = kinds.map((event, index) => ({ id: `event_${index}`, event, entryNodeId: `entry_${index}`,
      ...(event === 'timer' ? { intervalSeconds: 1 } : {}), ...(event === 'message' ? { message: 'signal' } : {}) }));
    if (kinds.includes('message')) {
      definition.messages = [{ name: 'signal', payloadType: 'number' }];
      definition.capabilities = { ...definition.capabilities, receives: ['signal'] };
    }
  };
  events('show');
  const runner = createBlueprintGraph('minigame', '独立试点逻辑');
  runner.id = 'stage_runner';
  project.blueprints = [graph, runner];
  const root: UiComponent = { id: 'window', name: '信息栏', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .1, y: .1, width: .4, height: .2 };
  const caption: UiComponent = { id: 'caption', page: 'custom', kind: 'text', objectId: root.id, text: '等待', x: 0, y: 0, width: 1, height: 1 };
  const image: UiComponent = { ...caption, id: 'image', kind: 'image', text: '' };
  const page: CustomUiPage = { id: 'stage_page', name: '试点页', modal: true, components: [root, caption, image] };
  project.ui.customPages = [page, { id: 'other_page', name: '其他页', modal: true, components: [{ ...caption, id: 'foreign', objectId: undefined }] }];
  const behavior: UiScriptBehavior = { id: 'stage_mount', graphId: graph.id, name: '旅人计数', version: 2, definition: true, event: 'show', inputs: {} };
  const mount: StageObjectMount = { target: { kind: 'actor', characterId: 'hero' }, components: [behavior] };
  const game: MinigameDefinition = { id: 'pilot', name: '拾取试点', mode: 'blueprint', blueprintId: runner.id, uiPageId: page.id, stageObjects: [mount] };
  project.minigames = [game];
  const field = (id: string, value: ComponentField, input?: UiScriptInput, required = false) => {
    definition.fields![id] = value;
    graph.exposedInputs.push({ id, name: id, direction: 'input', dataType: componentFieldPinType(value), required });
    if (input) behavior.inputs[id] = input;
  };
  const problems = () => stageObjectProblems(project);
  const messages = () => problems().map(problem => problem.message).join('\n');
  return { project, graph, definition, runner, page, root, caption, image, game, mount, behavior, field, events, problems, messages };
}

test('one stage mount accepts all declared show hide click timer and message events without a fake UI host', () => {
  const { project, page, behavior, mount, game, events, problems } = fixture();
  events('show', 'hide', 'click', 'timer', 'message');
  behavior.event = 'textCommitted';
  mount.hotspot = { x: -.1, y: -.2, width: .2, height: .3 };
  page.components = [];
  game.stageObjects!.push({ ...structuredClone(mount), target: { kind: 'visual', instanceId: 'marker' }, components: [{ ...structuredClone(behavior), id: 'visual_mount' }] });
  const before = structuredClone(project);
  assert.deepEqual(problems(), []);
  assert.deepEqual(project, before);
});

test('unused or empty stage scopes leave legacy minigames unchanged', () => {
  const { project, game, runner } = fixture();
  runner.kind = 'ui';
  delete game.stageObjects;
  assert.deepEqual(stageObjectProblems(project), []);
  game.stageObjects = [];
  assert.deepEqual(stageObjectProblems(project), []);
});

test('missing actor numbered instance and visual targets produce contextual stage diagnostics', () => {
  const targets: StageObjectMount['target'][] = [{ kind: 'actor', characterId: 'missing' },
    { kind: 'actor', characterId: 'hero', instanceId: '2' }, { kind: 'visual', instanceId: 'missing' }];
  for (const target of targets) {
    const { mount, problems, page } = fixture();
    mount.target = target;
    const diagnostics = problems();
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].code, 'stage.object.target');
    assert.match(diagnostics[0].message, /小游戏“拾取试点”.*舞台对象.*已不存在/);
    assert.deepEqual(diagnostics[0].ui, { page: 'custom', customPageId: page.id });
    assert.match(diagnostics[0].help!, /独立小游戏/);
  }
});

test('named actor identity cannot resolve to a different character sharing the instance name', () => {
  const { project, mount, problems } = fixture();
  project.characters.push({ ...structuredClone(project.characters[0]), id: 'other', name: '同名实例的另一角色' });
  project.scenes[0].entryActions = [defaultShowCharacter({ characterId: 'other', expressionId: 'idle', instanceId: 'shared' })];
  mount.target = { kind: 'actor', characterId: 'hero', instanceId: 'shared' };
  assert.ok(problems().some(problem => problem.code === 'stage.object.target'));
});

test('only independent minigame runners and their existing custom pages can host stage components', () => {
  for (const scenario of ['missing_page', 'missing_graph', 'story_graph', 'page_graph', 'timeline_graph'] as const) {
    const { game, runner, problems } = fixture();
    if (scenario === 'missing_page') game.uiPageId = 'missing';
    if (scenario === 'missing_graph') game.blueprintId = 'missing';
    if (scenario === 'story_graph') runner.kind = 'function';
    if (scenario === 'page_graph') runner.uiPageId = game.uiPageId;
    if (scenario === 'timeline_graph') runner.timelineComponent = true;
    assert.ok(problems().some(problem => problem.code === 'stage.object.scope'), scenario);
  }
  const { project, game, problems } = fixture();
  game.mode = 'script';
  delete game.blueprintId;
  project.assets.push({ id: 'minigame_script', name: '小游戏', kind: 'script', path: 'assets/pilot.rpy' });
  game.script = { assetId: 'minigame_script', entry: 'pilot_entry', args: {} };
  assert.ok(problems().some(problem => problem.code === 'stage.object.scope' && /Godot.*Ren’Py/.test(problem.message)));
  game.script.assetId = 'hero_art';
  assert.ok(problems().some(problem => problem.code === 'stage.object.scope'));
});

test('missing ordinary legacy and page-owned graphs cannot be mounted as stage components', () => {
  for (const scenario of ['missing', 'ordinary', 'legacy', 'page_owned'] as const) {
    const { graph, behavior, problems } = fixture();
    if (scenario === 'missing') behavior.graphId = 'missing';
    if (scenario === 'ordinary') delete graph.componentDefinition;
    if (scenario === 'legacy') graph.componentDefinition = { version: 1 } as unknown as NonNullable<BlueprintGraph['componentDefinition']>;
    if (scenario === 'page_owned') graph.uiPageId = 'stage_page';
    assert.ok(problems().some(problem => problem.code === 'stage.component.definition' && /第二版自定义组件/.test(problem.message)), scenario);
  }
});

test('mount schema rejects builtin old and duplicate instances as authored errors', () => {
  for (const scenario of ['builtin', 'legacy', 'duplicate_target', 'duplicate_instance'] as const) {
    const { game, mount, behavior, messages, problems } = fixture();
    if (scenario === 'builtin') {
      behavior.graphId = '';
      delete behavior.definition;
      behavior.builtin = { type: 'cornerBadge', version: 1, fields: {} };
    }
    if (scenario === 'legacy') delete behavior.version;
    if (scenario === 'duplicate_target') game.stageObjects!.push(structuredClone(mount));
    if (scenario === 'duplicate_instance') mount.components.push(structuredClone(behavior));
    assert.ok(problems().some(problem => problem.code === 'stage.component.schema'), scenario);
    assert.match(messages(), /拾取试点/);
  }
});

test('component definition diagnostics cover invalid metadata event entries and private state', () => {
  const { definition, events, messages } = fixture();
  events('timer');
  definition.events![0].intervalSeconds = 0;
  assert.match(messages(), /组件定义配置无效.*intervalSeconds/);
  definition.events![0].intervalSeconds = 1;
  definition.events![0].entryNodeId = 'missing_entry';
  assert.match(messages(), /本定义内的事件开始节点/);
  definition.events![0].entryNodeId = 'entry_0';
  definition.state = [{ id: 'remaining', name: '剩余秒数', type: 'number', initial: '错误' }];
  assert.match(messages(), /初始值与声明类型不一致/);
});

test('stage events never fall back to the legacy selected event and click needs its own hotspot', () => {
  const { definition, behavior, mount, events, problems, messages } = fixture();
  behavior.event = 'show';
  definition.events = [];
  assert.match(messages(), /需要在定义中声明/);
  events('show', 'click');
  assert.ok(problems().some(problem => problem.code === 'stage.component.hotspot'));
  mount.hotspot = { x: 0, y: 0, width: .2, height: .2 };
  assert.deepEqual(problems(), []);
  events('show', 'valueChanged', 'textCommitted');
  assert.equal(problems().filter(problem => problem.code === 'stage.component.event').length, 2);
});

test('stage mounts reject UI event redirection and controller routes with repair guidance', () => {
  const { behavior, definition, field, problems, messages } = fixture();
  behavior.sourceId = 'caption';
  assert.match(messages(), /不能改绑界面控件/);
  delete behavior.sourceId;
  behavior.eventSources = { event_0: 'caption' };
  assert.ok(problems().some(problem => problem.code === 'stage.component.schema'));
  delete behavior.eventSources;
  field('target', { type: 'component', targetKind: 'text' }, { source: 'component', componentId: 'caption' });
  definition.routes = { target: { kind: 'pageInput', pageId: 'stage_page', parameterId: 'title', property: 'text' } };
  assert.ok(problems().some(problem => problem.code === 'stage.component.definition' && /界面控制器联动/.test(problem.message)));
});

test('explicit same-page objects components and typed lists are valid without a stage UI surrogate', () => {
  const { definition, field, problems } = fixture();
  field('root', { type: 'object' }, { source: 'object', objectId: 'window' }, true);
  field('caption', { type: 'component', targetKind: 'text' }, { source: 'component', componentId: 'caption' }, true);
  field('roots', { type: 'list', itemType: 'object' }, { source: 'list', itemType: 'object', values: ['window'] });
  field('captions', { type: 'list', itemType: 'component', targetKind: 'text' }, { source: 'list', itemType: 'component', values: ['caption'] });
  definition.capabilities = { objects: [{ fieldId: 'caption', access: 'write' }, { fieldId: 'roots', access: 'read' }] };
  assert.deepEqual(problems(), []);
});

test('UI field references reject cross-page wrong-kind repeated and stage-self targets', () => {
  const cases: { field: ComponentField; input: UiScriptInput; message: RegExp }[] = [
    { field: { type: 'component' }, input: { source: 'component', componentId: 'foreign' }, message: /此小游戏绑定的自定义页面/ },
    { field: { type: 'component' }, input: { source: 'component', componentId: 'window' }, message: /需要对象上的组件/ },
    { field: { type: 'object' }, input: { source: 'object', objectId: 'caption' }, message: /需要对象根/ },
    { field: { type: 'component', targetKind: 'text' }, input: { source: 'component', componentId: 'image' }, message: /目标组件类型不匹配/ },
    { field: { type: 'component' }, input: { source: 'self' }, message: /自身.*舞台对象.*获取当前舞台对象/ },
    { field: { type: 'list', itemType: 'component' }, input: { source: 'list', itemType: 'component', values: ['caption', 'foreign'] }, message: /第 2 项.*自定义页面/ },
  ];
  for (const entry of cases) {
    const { field, messages } = fixture();
    field('target', entry.field, entry.input, true);
    assert.match(messages(), entry.message);
  }
  const { field, caption, messages } = fixture();
  caption.repeat = { source: 'history' };
  field('target', { type: 'component' }, { source: 'component', componentId: 'caption' });
  assert.match(messages(), /不能位于重复记录行/);
});

test('defaults support enum color lists transforms and optional empty refs while required values stay mandatory', () => {
  const { field, graph, problems, messages } = fixture();
  field('choice', { type: 'enum', options: [{ value: 'first', label: '第一项' }], defaultValue: 'first' });
  field('color', { type: 'color', defaultValue: '#123456' });
  field('motion', { type: 'uiTransform', defaultValue: { scaleX: .8, x: .5 } });
  field('numbers', { type: 'list', itemType: 'number', defaultValue: [1, 2], maxItems: 2 });
  field('optional_icon', { type: 'asset', defaultValue: '' });
  field('optional_count', { type: 'number' });
  assert.deepEqual(problems(), []);
  graph.exposedInputs.find(pin => pin.id === 'optional_count')!.required = true;
  assert.match(messages(), /字段“optional_count”：缺少必填值/);
});

test('explicit literals retain range enum color list and transform validation failures', () => {
  const cases: { field: ComponentField; input: UiScriptInput; message: RegExp }[] = [
    { field: { type: 'number', min: 0, max: 5 }, input: { source: 'constant', value: 6 }, message: /不能大于 5/ },
    { field: { type: 'enum', options: [{ value: 'first', label: '第一项' }] }, input: { source: 'constant', value: 'other' }, message: /不在已声明的选项/ },
    { field: { type: 'color' }, input: { source: 'constant', value: 'red' }, message: /#RRGGBB/ },
    { field: { type: 'list', itemType: 'number', maxItems: 1 }, input: { source: 'list', itemType: 'number', values: [1, 2] }, message: /列表最多 1 项/ },
    { field: { type: 'list', itemType: 'number' }, input: { source: 'constant', value: [1, 'bad'] }, message: /第 2 项.*需要数值/ },
    { field: { type: 'uiTransform' }, input: { source: 'constant', value: 'bad' }, message: /需要界面变换/ },
  ];
  for (const entry of cases) {
    const { field, messages } = fixture();
    field('authored', entry.field, entry.input);
    assert.match(messages(), entry.message);
  }
});

test('resource values require explicit sources and every asset list entry resolves with the declared kind', () => {
  const { field, behavior, definition, problems, messages } = fixture();
  field('icon', { type: 'asset', assetKind: 'image' }, { source: 'asset', assetId: 'hero_art' }, true);
  field('icons', { type: 'list', itemType: 'asset', assetKind: 'image' }, { source: 'list', itemType: 'asset', values: ['hero_art'] });
  assert.deepEqual(problems(), []);
  behavior.inputs.icon = { source: 'constant', value: 'hero_art' };
  behavior.inputs.icons = { source: 'constant', value: ['hero_art'] };
  assert.equal(problems().filter(problem => /不能写成普通常量/.test(problem.message)).length, 2);
  behavior.inputs.icon = { source: 'asset', assetId: 'chime' };
  behavior.inputs.icons = { source: 'list', itemType: 'asset', values: ['hero_art', 'missing'] };
  assert.match(messages(), /字段“icon”：素材不存在或类型不匹配/);
  assert.match(messages(), /字段“icons”：第 2 项.*素材不存在/);
  delete behavior.inputs.icon;
  definition.fields!.icon.defaultValue = 'missing';
  assert.match(messages(), /字段“icon”：素材不存在/);
});

test('variable refs enforce declared types explicit write permission and non-row readable data', () => {
  const { field, definition, behavior, problems, messages } = fixture();
  field('score', { type: 'variable', variableType: 'number', access: 'readWrite' }, { source: 'variable', variableId: 'score', access: 'readWrite' }, true);
  field('speaker', { type: 'variable', variableType: 'string', access: 'read' }, { source: 'variable', variableId: 'speaker' });
  field('scores', { type: 'list', itemType: 'variable', variableType: 'number', access: 'readWrite' }, { source: 'list', itemType: 'variable', values: ['score'], access: 'readWrite' });
  definition.capabilities = { variables: [{ fieldId: 'score', access: 'readWrite' }, { fieldId: 'speaker', access: 'read' }, { fieldId: 'scores', access: 'readWrite' }] };
  assert.deepEqual(problems(), []);
  behavior.inputs.score = { source: 'variable', variableId: 'score', access: 'read' };
  behavior.inputs.scores = { source: 'list', itemType: 'variable', values: ['score'] };
  assert.match(messages(), /需要明确允许修改变量/);
  assert.match(messages(), /列表项类型或读写权限/);
  behavior.inputs.score = { source: 'variable', variableId: 'label', access: 'readWrite' };
  behavior.inputs.speaker = { source: 'variable', variableId: 'row_text' };
  assert.match(messages(), /作品变量不存在或类型不匹配/);
  assert.match(messages(), /不能读取本行数据/);
  definition.fields!.speaker.access = 'readWrite';
  behavior.inputs.speaker = { source: 'variable', variableId: 'speaker', access: 'readWrite' };
  assert.match(messages(), /引擎提供的数据只能读取/);
});

test('parameter sources use compatible non-row values and cannot stand in for variable references', () => {
  const { field, behavior, definition, problems, messages } = fixture();
  field('count', { type: 'number' }, { source: 'parameter', parameterId: 'score' }, true);
  field('speaker', { type: 'string' }, { source: 'parameter', parameterId: 'speaker' });
  field('picture', { type: 'asset', assetKind: 'image' }, { source: 'parameter', parameterId: 'icon' });
  assert.deepEqual(problems(), []);
  behavior.inputs.count = { source: 'parameter', parameterId: 'label' };
  behavior.inputs.speaker = { source: 'parameter', parameterId: 'row_text' };
  definition.fields!.picture.assetKind = 'audio';
  assert.match(messages(), /字段“count”.*类型不符/);
  assert.match(messages(), /字段“speaker”.*本行数据/);
  assert.match(messages(), /素材参数的素材类型/);
  field('variable_ref', { type: 'variable' }, { source: 'parameter', parameterId: 'label' });
  assert.match(messages(), /不能只传变量的当前值/);
});

test('page inputs must come from the minigame page with compatible types', () => {
  const { project, field, behavior, problems, messages } = fixture();
  const contract = { version: 1, inputs: [{ id: 'title', name: '标题', direction: 'input' as const, dataType: 'string' as const, required: false }], outputs: [] };
  project.ui.pageInterfaces = { stage_page: contract, other_page: structuredClone(contract) };
  field('title', { type: 'string' }, { source: 'pageInput', pageId: 'stage_page', parameterId: 'title' });
  assert.deepEqual(problems(), []);
  behavior.inputs.title = { source: 'pageInput', pageId: 'other_page', parameterId: 'title' };
  assert.match(messages(), /页面输入必须来自此小游戏的页面/);
  behavior.inputs.title = { source: 'pageInput', pageId: 'stage_page', parameterId: 'missing' };
  assert.match(messages(), /页面输入必须来自此小游戏的页面/);
  behavior.inputs.title = { source: 'pageInput', pageId: 'stage_page', parameterId: 'title' };
  field('count', { type: 'number' }, { source: 'pageInput', pageId: 'stage_page', parameterId: 'title' });
  field('reference', { type: 'variable' }, { source: 'pageInput', pageId: 'stage_page', parameterId: 'title' });
  assert.match(messages(), /字段“count”.*类型一致/);
  assert.match(messages(), /作品变量引用必须直接选择变量/);
});

test('required timer payloads are checked for every declared event while optional fields use fallback', () => {
  const { field, graph, events, mount, problems, messages } = fixture();
  events('show', 'hide', 'click', 'timer', 'message');
  mount.hotspot = { x: 0, y: 0, width: .2, height: .2 };
  field('ticks', { type: 'number', defaultValue: 0 }, { source: 'count' });
  field('elapsed', { type: 'number' }, { source: 'elapsed' });
  field('previous', { type: 'string', defaultValue: '尚无变化' }, { source: 'previous' });
  field('payload', { type: 'number', defaultValue: 0 }, { source: 'message' });
  field('alias', { type: 'number', defaultValue: 0 }, { source: 'value' });
  assert.deepEqual(problems(), []);
  graph.exposedInputs.find(pin => pin.id === 'ticks')!.required = true;
  assert.equal(problems().filter(problem => /字段“ticks”/.test(problem.message)).length, 4);
  assert.match(messages(), /event_0.*页面显示/);
  assert.match(messages(), /event_4.*收到消息/);
  events('timer');
  assert.deepEqual(problems(), []);
});

test('required message payload types and value aliases follow each subscribed declaration', () => {
  const { field, definition, events, graph, problems, messages } = fixture();
  events('message');
  field('payload', { type: 'number', defaultValue: 0 }, { source: 'message' }, true);
  field('alias', { type: 'number', defaultValue: 0 }, { source: 'value' }, true);
  assert.deepEqual(problems(), []);
  definition.messages!.push({ name: 'text_signal', payloadType: 'string' });
  definition.capabilities!.receives!.push('text_signal');
  definition.events!.push({ ...definition.events![0], id: 'text_event', message: 'text_signal' });
  assert.equal(problems().filter(problem => problem.code === 'stage.component.input').length, 2);
  assert.match(messages(), /text_event/);
  graph.exposedInputs.forEach(pin => { pin.required = false; });
  assert.deepEqual(problems(), []);
});

test('optional incompatible event inputs still validate nonempty referenced defaults', () => {
  const { field, definition, events, problems, messages } = fixture();
  events('show', 'timer');
  field('icon', { type: 'asset', defaultValue: 'missing' }, { source: 'count' });
  assert.match(messages(), /素材不存在或类型不匹配/);
  definition.fields!.icon.defaultValue = '';
  assert.deepEqual(problems(), []);
});

test('unknown inputs and mismatched explicit source kinds stay visible even on disabled mounts', () => {
  const { field, behavior, messages } = fixture();
  behavior.enabled = false;
  behavior.inputs.removed = { source: 'constant', value: 1 };
  field('count', { type: 'number' }, { source: 'asset', assetId: 'hero_art' });
  assert.match(messages(), /字段“removed”已不存在/);
  assert.match(messages(), /字段“count”.*来源的引用类型/);
});

test('capability declarations reject non-callable graph targets and invalid field permissions', () => {
  const { project, definition, field, problems, messages } = fixture();
  const called = createBlueprintGraph('function', '可调用函数');
  called.id = 'called';
  project.blueprints.push(called);
  definition.capabilities = { functions: ['called'] };
  assert.deepEqual(problems(), []);
  definition.capabilities.functions = ['missing'];
  assert.match(messages(), /能力声明中的函数“missing”/);
  definition.capabilities.functions = ['called'];
  called.uiPageId = 'stage_page';
  assert.match(messages(), /不是可调用的独立普通函数/);
  delete called.uiPageId;
  called.componentDefinition = { version: 2, fields: {} };
  assert.match(messages(), /不是可调用的独立普通函数/);
  delete called.componentDefinition;
  field('score', { type: 'variable', access: 'read' }, { source: 'variable', variableId: 'score' });
  definition.capabilities.variables = [{ fieldId: 'score', access: 'readWrite' }];
  assert.match(messages(), /未允许修改/);
});

test('restricted script component function capabilities use the existing synchronous signature validator', () => {
  const { project, graph, definition, problems, messages } = fixture();
  graph.script = { language: 'vns-ts', version: 2, source: 'function onShow(): void {}' };
  graph.nodes = [];
  definition.events = [{ id: 'shown', event: 'show', scriptFunction: 'onShow' }];
  const called = createBlueprintGraph('function', '单返回值函数');
  called.id = 'called';
  project.blueprints.push(called);
  definition.capabilities = { functions: ['called'] };
  assert.deepEqual(problems(), []);
  called.exposedOutputs = ['first', 'second'].map(id => ({ id, name: id, direction: 'output', dataType: 'number', required: false }));
  assert.match(messages(), /至多一个返回值/);
});

test('stage diagnostics accept pending rich fields in Immer drafts without mutating the inputs', () => {
  const { project, field } = fixture();
  field('values', { type: 'list', itemType: 'number' }, { source: 'constant', value: [1, 2] });
  field('motion', { type: 'uiTransform' }, { source: 'constant', value: { x: .2 } });
  const next = mutateProject(project, draft => {
    const inputs = draft.minigames[0].stageObjects![0].components[0].inputs;
    const values = inputs.values, motion = inputs.motion;
    assert.ok(values.source === 'constant' && Array.isArray(values.value));
    assert.ok(motion.source === 'constant' && typeof motion.value === 'object' && !Array.isArray(motion.value));
    values.value.push(3);
    motion.value.x = .8;
    assert.deepEqual(stageObjectProblems(draft), []);
  });
  assert.deepEqual(stageObjectProblems(next), []);
  assert.deepEqual(project.minigames[0].stageObjects![0].components[0].inputs.values, { source: 'constant', value: [1, 2] });
});

test('authoring and playback unified validation report the same stage field issue with page location', () => {
  const { project, field, page } = fixture();
  field('target', { type: 'component' }, { source: 'component', componentId: 'foreign' }, true);
  const before = structuredClone(project);
  const direct = stageObjectProblems(project);
  assert.equal(direct.length, 1);
  for (const validate of [validateProject, validatePlaybackProject]) {
    const diagnostics = validate(project).filter(problem => problem.code?.startsWith('stage.'));
    assert.deepEqual(diagnostics, direct);
    assert.deepEqual(diagnostics[0].ui, { page: 'custom', customPageId: page.id });
    assert.match(diagnostics[0].message, /小游戏“拾取试点”.*舞台对象“旅人”.*组件“旅人计数”.*字段“target”/);
  }
  assert.deepEqual(project, before);
});

test('stage trigger sources cannot become UI object component or plain-string field references', () => {
  for (const type of ['object', 'component', 'string'] as const) {
    const { field, messages } = fixture();
    field('trigger', { type }, { source: 'source' });
    assert.match(messages(), /触发对象.*舞台对象.*获取当前舞台对象/);
  }
});

test('stage message names exist only in message events and respect optional fallback and field kinds', () => {
  const { field, graph, definition, events, problems, messages } = fixture();
  events('show', 'timer', 'message');
  field('channel', { type: 'string', defaultValue: '等待' }, { source: 'messageName' });
  assert.deepEqual(problems(), []);
  graph.exposedInputs[0].required = true;
  assert.equal(problems().filter(problem => problem.code === 'stage.component.input').length, 2);
  assert.match(messages(), /只有收到消息事件提供/);
  events('message');
  delete definition.messages![0].payloadType;
  assert.deepEqual(problems(), []);
  definition.fields!.channel = { type: 'enum', options: [{ value: 'other', label: '其他' }] };
  assert.match(messages(), /不在已声明的选项/);
  definition.fields!.channel = { type: 'variable' };
  assert.match(messages(), /消息名称是文字.*作品变量引用/);
});
