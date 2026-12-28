import assert from 'node:assert/strict';
import test from 'node:test';
import { supportsCanvasPage } from '../src/core/godot-canvas';
import { createAuthoringProject, type Project } from '../src/core/model';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { createOptionalUiPanel, optionalUiPanels } from '../src/core/ui-optional-panels';
import { canvasPageUpdate, compileCanvasPage } from '../src/runtime/godot-canvas-page';
import { prepareGodotFlowchart } from '../src/runtime/godot-flowchart';
import { compileGodotStory } from '../src/runtime/godot-story';

function sample(project: Project, pageId: string) {
  const { components } = uiPageControllerProjection(project, pageId);
  assert.equal(supportsCanvasPage(components, pageId), true, pageId);
  const result = compileCanvasPage(project, { pageId, changes: [] });
  assert.equal(result.scene.page.opening.presentation, 'overlay', pageId);
  assert.ok(result.layers.length || result.scene.page.collections.length || result.scene.page.repeats.length, pageId);
  return result;
}

test('新作品的十二个内置页均提供作者对象，标题和结尾保留按钮及原生参考层', () => {
  const project = createAuthoringProject('海边的约定');
  const before = structuredClone(project);
  const pages = new Map(Object.keys(project.ui.pages!).map(role => [role, sample(project, 'ui:' + role)]));
  assert.equal(pages.size, 12);
  const title = pages.get('main')!;
  assert.equal(title.layers.find(layer => layer.binding === 'title')?.text, project.name);
  assert.ok(title.layers.some(layer => layer.text === '开始游戏' && layer.actionOwner));
  assert.equal(title.layers.filter(layer => layer.button).length, 6);
  const ending = pages.get('gameOver')!;
  assert.deepEqual(ending.layers.filter(layer => layer.kind === 'text').map(layer => layer.text), ['游戏结束', '重新开始', '返回标题']);
  assert.equal(ending.layers.filter(layer => layer.button).length, 2);
  assert.equal(supportsCanvasPage([], 'ui:main'), false);
  assert.equal(supportsCanvasPage(project.ui.components.filter(item => item.objectRoot), 'ui:main'), false);
  assert.equal(supportsCanvasPage([{ ...project.ui.components[0], objectRoot: undefined, kind: 'keyboard' }], 'ui:keyboard'), false);
  assert.deepEqual(project, before);
  project.name = '改名后';
  const changed = sample(project, 'ui:main');
  assert.equal(changed.layers.find(layer => layer.binding === 'title')?.text, project.name);
  assert.equal(canvasPageUpdate(changed, title).scene?.name, project.name);
});

test('设置样本与正式玩家共用滑条、选项及贴图，初值为零和 false 时仍按绑定展示', () => {
  const project = createAuthoringProject();
  const speed = project.ui.components.find(item => item.text === '文字速度' && item.kind === 'preference')!;
  const resolution = project.ui.components.find(item => item.text === '窗口分辨率' && item.kind === 'preferenceChoice')!;
  const initial = sample(project, 'ui:preferences');
  const player = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: true }, 'canvas-system').book.preferencesPage!;
  const controls = initial.scene.page.controls;
  assert.equal(Object.keys(controls).length, 12);
  assert.equal(Object.values(controls).filter(item => 'slider' in item).length, 8);
  assert.equal(Object.values(controls).filter(item => 'options' in item).length, 4);
  for (const [id, { identity, parameterId, ...appearance }] of Object.entries(player.controls)) {
    const { value, ...actual } = controls[id];
    assert.deepEqual(actual, appearance);
    assert.equal(value, project.variables.find(item => item.id === parameterId)!.initial);
  }
  assert.equal(Object.values(controls).find(item => item.caption === '全屏显示')?.value, false);
  const menu = controls[resolution.id];
  assert.ok('options' in menu && menu.options.some(option => option.value === menu.value && option.label === '1280 × 720'));
  speed.slider = { ...speed.slider, trackId: 'track', fillId: 'fill', thumb: { idle: 'normal', hover: 'hover' } };
  resolution.selector = { ...resolution.selector!, arrowId: 'arrow', popupBackgroundId: 'paper', itemSkin: { idle: 'row' } };
  project.variables.find(item => item.id === speed.parameterId)!.initial = 0;
  const edited = sample(project, 'ui:preferences');
  const slot = edited.scene.page.controls[speed.id];
  assert.ok('travel' in slot && slot.travel.instant && slot.value === 0);
  for (const id of ['track', 'fill', 'normal', 'hover', 'arrow', 'paper', 'row']) assert.equal(edited.media.get(id), 'image', id);
  assert.equal(canvasPageUpdate(edited, initial).scene?.page.controls[speed.id].value, 0);
  assert.equal(canvasPageUpdate(initial, edited).scene?.page.controls[speed.id].value, controls[speed.id].value);
});

test('滑条和剧情图随所属对象平移及缩放，平移不重新挂载，尺寸改变后按真实像素重排', () => {
  const project = createAuthoringProject();
  const before = structuredClone(project);
  for (const kind of ['preference', 'flowchart'] as const) {
    const member = project.ui.components.find(item => item.kind === kind)!;
    const root = project.ui.components.find(item => item.id === member.objectId)!;
    const pageId = 'ui:' + member.page;
    const initial = sample(project, pageId);
    const move = (width: number) => compileCanvasPage(project, { pageId, changes: [{ id: root.id,
      rect: { x: root.x + .025, y: root.y, width, height: root.height } }] });
    const moved = canvasPageUpdate(move(root.width), initial);
    assert.equal(moved.scene, undefined);
    assert.ok(moved.layout);
    const resized = move(root.width / 2);
    assert.ok(canvasPageUpdate(resized, initial).scene);
    const frame = resized.layers.find(layer => layer.id === member.id)!.frame;
    assert.equal(frame.width, initial.layers.find(layer => layer.id === member.id)!.frame.width / 2);
    if (kind === 'flowchart') assert.equal(resized.scene.page.flows[0].graph.views[0].width, frame.width);
  }
  assert.deepEqual(project, before);
});

test('玩家目录按工程条目、节点外观和分页布局取样，分支图与正式玩家共用连线和视口', () => {
  const project = createAuthoringProject();
  const chart = project.ui.components.find(item => item.kind === 'flowchart')!;
  const compile = () => sample(project, 'ui:flowchart');
  const basic = compile();
  const directory = basic.scene.page.flows[0];
  assert.equal(directory.id, chart.id);
  assert.ok('directory' in directory.graph);
  assert.equal(directory.graph.views[0].nodes[0].name, project.chapters[0].name);
  assert.equal(directory.graph.views[0].nodes[0].id, project.entryId);
  const ending = project.nodes.find(item => item.kind === 'end')!;
  ending.flowchart = { visible: true, name: '归港' };
  project.chapters[0].flowchart = { name: '序章｜出航' };
  chart.list = { ...chart.list, columns: 1, rows: 1, flowPaginationStyle: 'numbers', pageSkin: { idle: 'page' } };
  chart.skin = { idle: 'chapter' };
  const paged = compile();
  const graph = paged.scene.page.flows[0].graph;
  assert.ok('directory' in graph);
  assert.equal(graph.pagination?.pages, 2);
  assert.equal(graph.views[0].nodes.length, 1);
  assert.deepEqual(graph.views[0].nodes[0].parts, ['序章', '出航']);
  assert.equal(paged.media.get('page'), 'image');
  assert.equal(paged.media.get('chapter'), 'image');
  assert.ok(canvasPageUpdate(paged, basic).scene);
  assert.equal(paged.layers.find(item => item.id === chart.id)?.assetId, undefined);
  const editing = compileCanvasPage(project, { pageId: 'ui:flowchart', changes: [], preview: { editingFlowId: chart.id } });
  assert.deepEqual(editing.layers, paged.layers);
  assert.deepEqual(editing.scene.page.flows, []);
  assert.equal(editing.media.has('chapter'), false);
  assert.equal(editing.layers.find(item => item.id === chart.id)?.style.background, undefined);
  assert.deepEqual(canvasPageUpdate(paged, editing).scene?.page.flows, paged.scene.page.flows);
  delete chart.skin;
  chart.list = { layout: 'flow', flowDirection: 'vertical', showProgress: true };
  const branch = compile().scene.page.flows[0].graph;
  const player = prepareGodotFlowchart(project, { values: {}, requireMedia() {}, warnings: [] });
  assert.ok(player && 'page' in player && player.page);
  const layer = player.page.layers.find(item => 'graph' in item);
  assert.ok(layer && 'graph' in layer && layer.graph);
  assert.deepEqual(branch, layer.graph);
  assert.equal(branch.views[0].edges.length, 1);
  chart.list = { layout: 'grid', flowContent: { mode: 'custom', custom: { entries: [{ nodeId: ending.id, name: '尾声' }] } } };
  assert.equal(compile().scene.page.flows[0].graph.views[0].nodes[0].name, '尾声');
  chart.list.flowContent!.custom!.entries = [];
  assert.equal(compile().layers.find(layer => layer.id === chart.id)?.text, '暂无条目');
});

test('可选页使用各自的暂停按钮、制作人员、角色音量和章节，支持旧版组合暂停菜单', () => {
  const project = createAuthoringProject();
  for (const role of optionalUiPanels) {
    const pageId = createOptionalUiPanel(project, role);
    const { scene, layers } = sample(project, pageId);
    if (role === 'staff') assert.ok(layers.some(layer => layer.kind === 'staffRoll' && layer.text === '策划与制作'));
    if (role === 'pause') assert.ok(layers.some(layer => layer.text === '继续游戏'));
    if (role === 'voiceSettings') assert.ok(Object.values(scene.page.controls).some(item => item.caption === '旁白' && 'slider' in item));
    if (role === 'chapterSelect') assert.ok(scene.page.collections[0].chapters?.entries.length);
  }
  project.ui.components = [{ id: 'menu', kind: 'pauseMenu', page: 'pause', text: '', x: .1, y: .1, width: .8, height: .8 }];
  const menu = sample(project, 'ui:pause');
  assert.ok(menu.layers.some(layer => layer.id === 'menu' && layer.kind === 'panel'));
  assert.ok(menu.layers.some(layer => layer.kind === 'button' && layer.text === '继续游戏'));
});
