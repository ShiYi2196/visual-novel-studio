import assert from 'node:assert/strict';
import test from 'node:test';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createProject, projectSchema, type Project, type StoryNode, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { godotFlowReplayStarts, prepareGodotFlowchart } from '../src/runtime/godot-flowchart';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotConfirmations } from '../src/runtime/godot-ui-confirmation';

function fixture() {
  const project = createProject('潮汐');
  const sceneId = project.scenes[0].id;
  const base = (id: string) => ({ id, sceneId, name: '内部名称' + id, x: 0, y: 0 });
  const passage = (id: string, name: string, next: string): StoryNode => ({ ...base(id), kind: 'passage', next,
    flowchart: { visible: true, name }, lines: [{ id: `${id}_line`, text: '保密对白', actions: [] }] });
  project.entryId = 'start';
  project.chapters[0].flowchart = { name: '序章｜来信' };
  project.nodes = [
    { ...base('start'), kind: 'start', next: 'fork' },
    passage('east', '东岸', 'home'), passage('west', '西岸', 'home'), passage('home', '归港', 'fork'),
    { ...base('fork'), kind: 'choice', prompt: '保密提问', choices: [
      { id: 'go_west', text: '保密选项一', target: 'west' }, { id: 'go_east', text: '保密选项二', target: 'east' },
    ] },
  ];
  return { project, base, passage, sceneId };
}

function chart(project: Project) {
  requireProjectFormat(project, pageAndBindingFormat(project));
  const source = projectSchema.parse(project);
  const original = structuredClone(source);
  const result = prepareGodotFlowchart(source);
  assert.deepEqual(source, original);
  assert.ok(result);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  return result.nodes;
}

function control(): UiComponent {
  return { id: 'map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1 };
}

test('原生流程图只导出公开标题，穿过隐藏选择保留分支、汇合和回路', () => {
  const { project, sceneId } = fixture();
  const nodes = chart(project);
  assert.deepEqual(nodes.map(node => node.name), ['序章 来信', '东岸', '西岸', '归港']);
  assert.deepEqual(nodes[0].members, [{ id: 'start', scenes: [sceneId] }]);
  assert.deepEqual(nodes.flatMap(node => node.next.map(edge => `${node.id}>${edge.id}`)).sort(),
    ['east>home', 'home>east', 'home>west', 'start>east', 'start>west', 'west>home']);
  assert.doesNotMatch(JSON.stringify(nodes), /内部名称|保密|fork|go_west|go_east|_line/);
  project.scenes[0].flowchart = { visible: true, name: '海湾' };
  assert.equal(chart(project)[0].name, '海湾');
  project.chapters[0].flowchart = project.scenes[0].flowchart = { visible: false };
  assert.deepEqual(chart(project).map(node => node.id), ['east', 'west', 'home']);
});

test('分支图只将允许直接重玩的公开节点加入剧情编译，分组和仅查看项不作为入口', () => {
  const { project, passage } = fixture();
  const map: UiComponent = { id: 'map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    list: { layout: 'flow', flowContent: { mode: 'custom', custom: {
      entries: [{ nodeId: 'east' }, { nodeId: 'extra', action: 'replay' }, { nodeId: 'read_only', action: 'inspect' }],
      groups: [{ id: 'extra_group', name: '后记', nodeIds: ['extra', 'read_only'] }],
    } } } };
  project.nodes.push(passage('extra', '后记', 'home'), passage('read_only', '仅查看', 'home'), passage('not_listed', '未列出', 'home'));
  project.ui.components = [map,
    { id: 'play', page: 'main', kind: 'button', action: 'start', text: '开始游戏', x: 0, y: .2, width: .2, height: .1 },
    { id: 'open_map', page: 'main', kind: 'button', action: 'flowchart', text: '路线', x: 0, y: 0, width: .2, height: .1 }];
  const compile = () => compileGodotStory(project, { flowStart: 'title' }, 'test');
  const story = compile();
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual([...godotFlowReplayStarts(story.book.flowchart)].sort(), ['east', 'extra']);
  assert.ok(story.book.nodes.extra);
  assert.ok(!story.book.nodes.read_only && !story.book.nodes.not_listed);
  map.list!.lockUnread = true;
  assert.ok(!compile().book.nodes.extra);
  map.list!.lockUnread = false;
  project.ui.components = project.ui.components.filter(item => item.id !== 'open_map');
  addGameFlowStep(project, 'beforeTitle', { kind: 'page', pageId: 'ui:flowchart' });
  const launch = compileGodotStory(project, { flowStart: 'launch' }, 'launch');
  assert.deepEqual(launch.diagnostics, []);
  assert.ok(launch.book.flowchart && launch.book.nodes.extra);
  assert.ok(!launch.book.nodes.read_only && !launch.book.nodes.not_listed);
  assert.ok(!compile().book.nodes.extra);
  project.ui.components = [map];
  assert.ok(!compileGodotStory(project, {}, 'direct').book.nodes.extra);
});

test('重玩使用系统确认页，禁用确认无需加载页面，页面损坏不得偷偷关闭确认', () => {
  const { project } = fixture();
  const list = { layout: 'flow' as const, confirmJump: true };
  project.ui.components = [{ id: 'map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1, list }];
  const prompt = godotConfirmations(project, {}, () => {});
  const options = { requireMedia: () => {}, values: {}, warnings: [] as { severity: 'warning'; message: string; code: string }[], restartPrompt: prompt.restartPrompt };
  const chart = prepareGodotFlowchart(project, options);
  assert.ok(chart && 'page' in chart && chart.confirmJump && chart.confirmation);
  assert.equal(chart.confirmation.input, 'message');
  assert.equal(prompt.pages[chart.confirmation.page].pageId, 'ui:messageBox');
  options.restartPrompt = () => { throw new Error('缺少确认按钮'); };
  const broken = prepareGodotFlowchart(project, options);
  assert.ok(broken && 'page' in broken && broken.confirmJump && !broken.confirmation);
  assert.match(options.warnings.at(-1)!.message, /缺少确认按钮/);
  options.warnings = [];
  list.confirmJump = false;
  const direct = prepareGodotFlowchart(project, options);
  assert.ok(direct && 'page' in direct && !direct.confirmJump && !direct.confirmation);
  assert.deepEqual(options.warnings, []);
});

test('互动仅连接有效热点和启用的超时出口，隐藏的热点名称不进入图中', () => {
  const { project, base } = fixture();
  const interaction: StoryNode = { ...base('fork'), kind: 'interaction', prompt: '', showHints: false, timeoutSeconds: 0, timeout: 'west',
    hotspots: [{ id: 'dock', name: '隐藏码头', x: .2, y: .2, width: .1, height: .1, target: 'east' }] };
  project.nodes[4] = interaction;
  const nodes = chart(project);
  assert.deepEqual(nodes[0].next, [{ id: 'east', from: 'start', to: 'east' }]);
  assert.doesNotMatch(JSON.stringify(nodes), /隐藏码头|dock/);
  interaction.timeoutSeconds = 5;
  assert.deepEqual(chart(project)[0].next.map(edge => edge.id), ['east', 'west']);
});

test('禁用、无可用控件或显隐受条件控制时不回退公开全图', () => {
  const { project } = fixture();
  project.ui.disabledPages = ['flowchart'];
  assert.equal(prepareGodotFlowchart(project), undefined);
  project.ui.disabledPages = [];
  project.ui.pages = { flowchart: { layout: 'custom' } };
  assert.equal(prepareGodotFlowchart(project), undefined);
  const map = control();
  const owner: UiComponent = { ...map, id: 'owner', kind: 'panel', objectRoot: true, visible: false };
  map.objectId = owner.id;
  project.ui.components = [owner, map];
  project.ui.pages = {};
  assert.equal(prepareGodotFlowchart(project), undefined);
  owner.visible = true;
  owner.active = false;
  assert.equal(prepareGodotFlowchart(project), undefined);
  owner.active = true;
  map.disabled = true;
  assert.equal(prepareGodotFlowchart(project), undefined);
  map.disabled = false;
  owner.visibleWhen = { kind: 'compare', variableId: 'seen', operator: 'eq', value: true };
  assert.equal(prepareGodotFlowchart(project), undefined);
  delete owner.visibleWhen;
  map.list = { flowContent: { mode: 'custom', custom: { entries: [] } } };
  assert.equal(prepareGodotFlowchart(project), undefined);
});

test('自定义系统页面按控制器投影，分组连线保留每对真实端点', () => {
  const { project } = fixture();
  project.ui.components = [control()];
  const host: UiComponent = { ...control(), id: 'host', page: 'custom', kind: 'panel', objectRoot: true };
  project.ui.customPages.push({ id: 'atlas', name: '航海日志', modal: true, components: [host] });
  addUiSystemPresenter(project, 'atlas', host.id, 'flowchart', true);
  project.ui.systemPageDefaults = { flowchart: 'atlas' };
  const components = project.ui.customPages[0].components;
  const route = components.flatMap(item => item.controller?.routes ?? []).find(item => item.kind === 'view' && item.view === 'flowchart');
  assert.ok(route);
  const panel = components.find(item => item.id === route.targetId)!;
  assert.equal(panel.kind, 'panel');
  panel.list = { flowContent: { mode: 'custom', custom: {
    entries: [{ nodeId: 'east', name: '甲' }, { nodeId: 'west', name: '乙' }, { nodeId: 'home', name: '终｜靠岸', action: 'replay' }],
    groups: [{ id: 'banks', name: '两岸', nodeIds: ['east', 'west'] }],
  } } };
  const nodes = chart(project);
  assert.deepEqual(nodes.map(node => node.name), ['两岸', '终 靠岸']);
  assert.deepEqual(nodes[0].members, [{ id: 'east' }, { id: 'west' }]);
  assert.deepEqual(nodes[0].next, [{ id: 'home', from: 'east', to: 'home' }, { id: 'home', from: 'west', to: 'home' }]);
  assert.deepEqual(nodes[1].next.map(edge => edge.to).sort(), ['east', 'west']);
  assert.doesNotMatch(JSON.stringify(nodes), /来信|归港|甲|乙|replay/);
  panel.visible = false;
  assert.equal(prepareGodotFlowchart(project), undefined);
  project.ui.disabledPages = ['flowchart'];
  assert.equal(prepareGodotFlowchart(project), undefined);
});

test('共享子剧情的两次调用分别绑定调用点与后继，标题需由正文探索记录解锁', () => {
  const { project, base, passage } = fixture();
  project.nodes = [
    { ...base('start'), kind: 'start', next: 'first' },
    { ...base('first'), kind: 'call', target: 'letter', next: 'east' }, passage('east', '东岸', 'second'),
    { ...base('second'), kind: 'call', target: 'letter', next: 'west' }, passage('west', '西岸', 'finish'),
    passage('letter', '信笺', 'leave'), { ...base('leave'), kind: 'return' }, { ...base('finish'), kind: 'end' },
  ];
  const nodes = chart(project);
  const cards = nodes.filter(node => node.captionId === 'letter');
  assert.deepEqual(cards.map(node => node.members), [[{ id: 'first' }], [{ id: 'second' }]]);
  assert.deepEqual(cards.flatMap(node => node.next), [{ id: 'east', from: 'first', to: 'east' }, { id: 'west', from: 'second', to: 'west' }]);
  assert.deepEqual(nodes.filter(node => node.id === 'letter').map(node => node.next), [[]]);
});
