import test from 'node:test';
import assert from 'node:assert/strict';
import { createItemTableResource } from '../src/core/content-browser';
import { supportsCanvasPage, type GodotCanvasFrame, type GodotCanvasPageRequest } from '../src/core/godot-canvas';
import { createAuthoringProject, createProject } from '../src/core/model';
import { addUiObjectComponent, addUiObjectStageDisplay, insertUiObject } from '../src/core/ui-objects';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { canvasPageUpdate, compileCanvasPage } from '../src/runtime/godot-canvas-page';
import { canvasQueue } from '../src/renderer/useGodotCanvas';
import { GodotCanvas } from '../src/desktop/godot-canvas';
import { isGodotPlayerFile } from '../src/desktop/godot-player';
import { spineFixtureAssets } from '../scripts/lib/ui-spine-fixture';

const pageId = 'canvas_page';
function fixture() {
  const project = createAuthoringProject();
  project.ui.customPages.push({ id: pageId, name: '画布', components: [], background: '#102030', modal: true });
  const root = insertUiObject(project, pageId, 'text', { text: '原文', x: .2, y: .2, width: .5, height: .2 });
  const page = project.ui.customPages.at(-1)!;
  return { project, root, page };
}

test('画布单页投影复用玩家布局，临时拖动不改作品，改字与撤销只更新一个图层', () => {
  const { project, root, page } = fixture();
  const member = page.components.find(item => item.objectId === root.id)!;
  const compile = () => compileCanvasPage(project, { pageId, changes: [] });
  const initial = compile();
  assert.equal(initial.scene.page.backgroundColor, page.background);
  assert.equal(initial.layers[0].text, '原文');
  const moved = compileCanvasPage(project, { pageId, changes: [{ id: root.id, rect: { x: .35, y: .3, width: .47, height: .22 } }] });
  assert.equal(root.x, .2);
  assert.equal(root.width, .5);
  const position = canvasPageUpdate(moved, initial);
  assert.equal(position.scene, undefined);
  assert.equal(position.layout!.nodes.find(node => node.id === pageId + '/' + root.id)!.values.x, .35);
  member.text = '新的文字';
  const edited = compile();
  for (const [before, after] of [[initial, edited], [edited, initial]]) {
    const patch = canvasPageUpdate(after, before);
    assert.equal(patch.scene, undefined);
    assert.equal(patch.layout, undefined);
    assert.deepEqual(patch.layers.map(layer => layer.id), [member.id]);
    assert.equal(patch.layers[0].text, after.layers[0].text);
  }
  insertUiObject(project, pageId, 'text', { text: '新增' });
  assert.ok(canvasPageUpdate(compile(), edited).scene);
  page.opening = { presentation: 'overlay' };
  page.backgroundId = 'ignored';
  const overlay = compile();
  assert.equal(overlay.scene.page.opening.presentation, 'overlay');
  assert.equal(overlay.media.has('ignored'), false);
  assert.equal(isGodotPlayerFile('tools/canvas.gd'), false);
  assert.equal(isGodotPlayerFile('tools/canvas_story.gd'), false);
});

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('动画姿势、半透明试色和提示占位只覆盖请求帧，回拖还原布局和原文', () => {
  const { project, root, page } = fixture();
  const member = page.components.find(item => item.objectId === root.id)!;
  member.style = { textColor: '#446688' };
  member.binding = 'tooltip';
  const original = structuredClone(page);
  const initial = compileCanvasPage(project, { pageId, changes: [] });
  const sample = compileCanvasPage(project, { pageId, changes: [], preview: {
    motion: { time: .5, poses: [{ componentId: root.id, values: { x: .4, layoutRotation: -15, opacity: .5 } }] },
    colors: [{ id: member.id, property: 'textColor', value: '#f0902080' }], tooltipId: member.id,
  } });
  const transform = sample.layout!.nodes.find(node => node.id === pageId + '/' + root.id)!;
  assert.equal(transform.values.x, .4);
  assert.equal(transform.values.rotation, -15);
  assert.equal(sample.layers[0].style.textColor, '#f0902080');
  assert.equal(sample.layers[0].text, '按钮悬停提示');
  assert.equal(sample.layers[0].binding, undefined);
  assert.deepEqual(page, original);
  assert.deepEqual(compileCanvasPage(project, { pageId, changes: [] }), initial);
});

test('画布读取本页变量初值并投影视频和骨骼控件', () => {
  const { project, page } = fixture();
  const member = page.components.find(item => item.kind === 'text')!;
  project.ui.pageVariables = { [pageId]: [{ id: 'location', name: '地点', type: 'string', initial: '南岸' }] };
  member.propertyControls = { text: { mode: 'follow', stack: {
    version: 1, type: 'string', base: { kind: 'pageState', pageId, variableId: 'location' },
  } } };
  const result = compileCanvasPage(project, { pageId, changes: [] });
  assert.equal(result.scene.page.pageDefaults.location, '南岸');
  assert.ok(result.layers.find(layer => layer.id === member.id)?.bindings?.text);
  project.assets.push(...['one', 'two'].map(id => ({ id, kind: 'video' as const, name: id, path: 'assets/' + id + '.webm' })));
  project.assets.push(structuredClone(spineFixtureAssets[0]));
  const movie = insertUiObject(project, pageId, 'video', { assetId: 'one', loop: false });
  const rig = insertUiObject(project, pageId, 'spine', { assetId: 'rig_a', spine: { animation: 'swing', autoplay: false } });
  const rigMember = page.components.find(item => item.objectId === rig.id)!;
  const movieMember = page.components.find(item => item.objectId === movie.id)!;
  const compile = () => compileCanvasPage(project, { pageId, changes: [] });
  const initial = compile();
  assert.equal(supportsCanvasPage(page.components), true);
  assert.deepEqual([...initial.media], [['one', 'video']]);
  assert.equal(initial.layers.find(layer => layer.id === rigMember.id)?.spine?.animation, 'swing');
  movieMember.assetId = 'two';
  const replaced = compile();
  assert.deepEqual([...replaced.media], [['two', 'video']]);
  assert.ok(canvasPageUpdate(replaced, initial).scene);
});

test('画布只投影本页使用的数据表，展开启用行并保留模板裁剪', () => {
  const { project, page } = fixture();
  const clip = insertUiObject(project, pageId, undefined, { x: .1, y: .1, width: .4, height: .8, layout: { version: 1, clip: true } });
  const row = insertUiObject(project, pageId, undefined, { parentId: clip.id, x: .5, y: .1, width: .8, height: .2 });
  const label = addUiObjectComponent(project, pageId, row.id, 'text', { text: '固定名称', tableFieldId: 'title' })!;
  const icon = addUiObjectComponent(project, pageId, row.id, 'image', { imageMode: 'image', tableFieldId: 'icon' })!;
  const tableId = createItemTableResource(project);
  const unused = createItemTableResource(project);
  row.tableRepeat = { tableId, gap: 8 };
  const [table, other] = project.dataTables!;
  project.assets.push({ id: 'item_icon', kind: 'image', name: '图标', path: 'assets/icon.png' });
  table.rows[0].cells.icon = 'item_icon';
  table.rows[1].enabled = false;
  other.rows[0].cells.icon = 'missing_unused_asset';
  const compile = () => compileCanvasPage(project, { pageId, changes: [] });
  const initial = compile();
  assert.equal(supportsCanvasPage(page.components), true);
  assert.deepEqual(initial.scene.dataTables?.[tableId].order, [table.rows[0].id, table.rows[2].id]);
  assert.equal(initial.scene.dataTables?.[unused], undefined);
  assert.deepEqual([...initial.media], [['item_icon', 'image']]);
  for (const [id, fieldId] of [[label.id, 'title'], [icon.id, 'icon']]) {
    const layer = initial.layers.find(item => item.id === id)!;
    assert.equal(layer.tableRepeat?.tableId, tableId);
    assert.equal(layer.tableRepeat?.fieldId, fieldId);
    assert.equal(layer.tableRepeat?.list, undefined);
    assert.equal(layer.frame.layoutId, undefined);
    assert.ok(layer.frame.clip.width < layer.frame.width);
  }
  table.rows[1].enabled = true;
  assert.deepEqual(canvasPageUpdate(compile(), initial).scene?.dataTables?.[tableId].order, table.rows.map(item => item.id));
  row.tableRepeat.pageSize = 100;
  row.tableRepeat.filterFieldId = 'category';
  const counter = addUiObjectComponent(project, pageId, insertUiObject(project, pageId).id, 'text', {
    tableControl: { ownerId: row.id, role: 'range' },
  });
  const paged = compile();
  const list = paged.layers.find(item => item.id === label.id)!.tableRepeat!.list!;
  assert.deepEqual([list.ownerId, list.filterFieldId, list.pageSize], [row.id, 'category', 4]);
  assert.deepEqual(paged.layers.find(item => item.id === icon.id)!.tableRepeat?.list, list);
  assert.deepEqual(paged.layers.find(item => item.id === counter.id)!.tableControl, counter.tableControl);
  row.tableRepeat.pageSize = 2;
  assert.ok(canvasPageUpdate(compile(), paged).scene);
});

test('常驻画布保留透明底层，关闭的常驻对象及其后代不绘制', () => {
  const { project, root, page } = fixture();
  const compile = () => compileCanvasPage(project, { pageId, changes: [] });
  project.gameRuntime = { id: 'game_runtime', version: 1, name: '常驻', pageId, objects: [] };
  assert.equal(compile().scene.page.opening.presentation, 'overlay');
  assert.equal(compile().layers.length, 1);
  project.gameRuntime.objects.push({ id: 'inactive', name: '停用', uiObjectId: root.id, components: [], enabled: false });
  assert.equal(compile().layers.length, 0);
  assert.equal(page.components[0].active, undefined);
});

test('四种系统重复行均沿用真实记录布局，切换存读档样例和拖动只更新预览', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '雾散了。';
  project.assets.push({ id: 'memory', name: '山谷', kind: 'image', path: 'assets/memory.png' });
  for (const [id, source] of [['ui:choice', 'choices'], ['ui:history', 'history'], ['ui:save', 'saveSlots'], ['ui:gallery', 'galleryEntries']] as const) {
    const area = insertUiObject(project, id, undefined, { x: .1, y: .1, width: .7, height: .7 });
    const row = insertUiObject(project, id, undefined, { parentId: area.id, x: 0, y: 0, width: 1, height: .2 });
    row.repeat = { source, gap: 16 };
    addUiRepeatContent(project, row.id);
    const before = structuredClone(project);
    const initial = compileCanvasPage(project, { pageId: id, changes: [] });
    const group = initial.scene.page.repeats[0];
    assert.equal(group.list.repeat.gap, 16);
    assert.ok(group.list.repeat.layers.some(layer => layer.bindings?.text));
    assert.equal(initial.layers.length, 0);
    const moved = compileCanvasPage(project, { pageId: id, preview: { saveMode: 'load', filled: true },
      changes: [{ id: area.id, rect: { x: .2, y: .1, width: .7, height: .7 } }] });
    assert.equal(moved.scene.page.repeats[0].list.frame.matrix[4], project.width * .2);
    if (source === 'saveSlots') {
      assert.equal(group.records[0].values.saveSlotEmpty, true);
      assert.equal(moved.scene.page.repeats[0].records[0].values.saveSlotEmpty, false);
      assert.equal(moved.scene.page.repeats[0].records[1].enabled, false);
    } else if (source === 'history') assert.equal(group.records[0].values.historyDialogue, '雾散了。');
    else if (source === 'galleryEntries') assert.equal(initial.media.get('memory'), 'image');
    else assert.equal(group.records[0].values.choiceText, '选择这一项');
    assert.deepEqual(project, before);
  }
});

test('系统区域按控制器解析后的类型绘制，存档槽使用作品样例且历史只显示可用的语音按钮', () => {
  const project = createAuthoringProject();
  const node = project.nodes.find(item => item.kind === 'passage')!;
  node.lines[0].text = '新的清晨';
  node.lines[0].voiceId = 'wake';
  project.assets.push({ id: 'wake', name: '唤醒', kind: 'audio', path: 'assets/wake.wav' },
    { id: 'sunrise', name: '日出', kind: 'image', path: 'assets/sunrise.png' });
  const target = project.ui.components.find(item => item.kind === 'choiceList')!;
  target.kind = 'panel';
  const owner = project.ui.components.find(item => item.id === target.objectId)!;
  owner.controller = { version: 1, routes: [{ kind: 'view', view: 'choiceList', targetId: target.id }] };
  const compile = (pageId: string, filled = false) => compileCanvasPage(project, { pageId, changes: [], preview: { filled } });
  assert.equal(compile('ui:choice').scene.page.collections[0].labels?.length, 2);
  assert.ok(compile('ui:history').scene.page.collections[0].records?.some(item => 'voiceId' in item && item.voiceId === 'wake'));
  const empty = compile('ui:save'), filled = compile('ui:save', true);
  assert.ok(!empty.media.has('sunrise'));
  assert.equal(filled.media.get('sunrise'), 'image');
  assert.ok(filled.scene.page.collections[0].records?.every(item => 'summary' in item && item.summary === '新的清晨'));
});

test('对话页与自定义演出显示按控制器连接、选中句和填充方式投影，仅在目标位置显示舞台', () => {
  const { project, page } = fixture();
  const target = insertUiObject(project, pageId, undefined, { x: .2, y: .1, width: .4, height: .5 });
  const display = addUiObjectStageDisplay(project, pageId, target.id);
  const node = project.nodes.find(node => node.kind === 'passage')!;
  node.lines[0].text = '第一句';
  node.lines.push({ id: 'second', text: '第二句', actions: [{ kind: 'pause', seconds: .4 }] });
  assert.equal(compileCanvasPage(project, { pageId: 'ui:say', changes: [] }).scene.page.stage?.lineId, node.lines[0].id);
  const compile = () => compileCanvasPage(project, { pageId, changes: [], preview: { stage: { nodeId: node.id, lineId: 'second' } } });
  assert.deepEqual(compile().scene.page.stage, { id: display.id, targetId: node.id, lineId: 'second', fit: 'contain', time: .4 });
  assert.equal(compile().layers.filter(layer => layer.id === display.id).length, 1);
  delete display.stageDisplay!.source;
  assert.equal(compile().scene.page.stage, undefined);
  assert.ok(supportsCanvasPage(page.components));
  target.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: display.id }] };
  display.stageDisplay!.fit = 'cover';
  assert.equal(compile().scene.page.stage?.fit, 'cover');
});

test('叠加确认框使用设计时样例并在样例变化后更新页面输入', () => {
  const { project } = fixture();
  const compile = (message: string) => compileCanvasPage(project, { pageId: 'ui:messageBox', changes: [], preview: { message } });
  const initial = compile('继续吗？');
  assert.equal(initial.scene.page.inputs.message, '继续吗？');
  assert.equal(initial.layers.find(layer => layer.bindings?.text)?.fitCaption, true);
  assert.equal(canvasPageUpdate(compile('跳转到下一区域吗？'), initial).scene?.page.inputs.message, '跳转到下一区域吗？');
});

function pageFrame(request: GodotCanvasPageRequest, { width, height }: { width: number; height: number }) {
  return { ...request, width, height, processId: 1, pixels: new Uint8Array(width * height * 4), mounted: false, updated: 0 };
}

test('单请求在途，快速切页再返回丢弃旧帧，停止后忽略迟到响应', async () => {
  const { project } = fixture();
  const requests: GodotCanvasPageRequest[] = [], painted: number[] = [];
  const errors: unknown[] = [];
  let finish!: () => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise(resolve => {
    requests.push(request);
    finish = () => resolve(pageFrame(request, project));
  }), frame => painted.push(frame.revision), error => errors.push(error));
  const sample = { pageId, project, changes: [], states: {} };
  queue.push(sample);
  await tick();
  queue.push({ ...sample, pageId: 'other' });
  queue.push(sample);
  queue.push({ ...sample, states: { button: 'hover' } });
  assert.equal(requests.length, 1);
  finish(); await tick();
  assert.deepEqual(painted, []);
  assert.equal(requests[1].project, undefined);
  assert.deepEqual(requests[1].states, { button: 'hover' });
  finish(); await tick();
  assert.deepEqual(painted, [2]);
  queue.push(sample); await tick();
  queue.close(); finish(); await tick();
  assert.deepEqual(painted, [2]);
  assert.deepEqual(errors, []);
});

test('旧页绘制失败时新页会重传工程，同页撤销后也丢弃迟到的修改帧', async () => {
  const { project } = fixture();
  const requests: GodotCanvasPageRequest[] = [], painted: number[] = [], errors: unknown[] = [];
  let finish!: (error?: Error) => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise((resolve, reject) => {
    requests.push(request);
    finish = error => error ? reject(error) : resolve(pageFrame(request, project));
  }), frame => painted.push(frame.revision), error => errors.push(error));
  const sample = { pageId, project, changes: [], states: {} };
  queue.push({ ...sample, pageId: 'other' });
  await tick();
  queue.push(sample);
  finish(new Error('旧页素材缺失'));
  await tick();
  assert.equal(requests[1].project, project);
  finish(); await tick();
  queue.push({ ...sample, project: { ...project, name: '改名' } });
  await tick();
  queue.push(sample);
  finish(); await tick();
  assert.equal(requests[3].project, project);
  finish(); await tick();
  queue.close();
  queue.push({ ...sample, pageId: 'closed' });
  await tick();
  assert.equal(requests.length, 4);
  assert.deepEqual(painted, [2, 4]);
  assert.deepEqual(errors, []);
});

test('时间轴换向时忽略原方向上仍在取样的帧，按最后一个拖动位置绘制', async () => {
  const { project } = fixture();
  const painted: (number | undefined)[] = [];
  let finish!: () => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise(resolve => {
    finish = () => resolve(pageFrame(request, project));
  }), (_, time) => painted.push(time), error => assert.fail(String(error)));
  const seek = (time: number) => queue.push({ pageId, project, changes: [], states: {}, preview: { motion: { time, poses: [] } } });
  seek(0); await tick(); finish(); await tick();
  seek(.8); await tick();
  seek(.5); seek(.25); finish(); await tick();
  assert.deepEqual(painted, [0]);
  finish(); await tick();
  assert.deepEqual(painted, [0, .25]);
  queue.close();
});

test('活动媒体按需请求续帧，优先处理编辑，媒体结束时停止', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { project } = fixture();
  const requests: GodotCanvasPageRequest[] = [], painted: number[] = [];
  let finish!: (animated: boolean) => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise(resolve => {
    requests.push(request);
    finish = animated => resolve({ ...pageFrame(request, project), animated });
  }), frame => painted.push(frame.revision), error => assert.fail(String(error)));
  const sample = { pageId, project, changes: [], states: {} };
  queue.push(sample);
  await tick();
  finish(true);
  await tick();
  context.mock.timers.tick(42);
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].project, undefined);
  queue.push({ ...sample, states: { button: 'pressed' } });
  assert.equal(requests.length, 2);
  finish(true);
  await tick();
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[2].states, { button: 'pressed' });
  finish(false);
  await tick();
  context.mock.timers.tick(1000);
  assert.deepEqual(painted, [1, 2, 3]);
  assert.equal(requests.length, 3);
  queue.close();
});

test('会话、页面或修订号不匹配时不显示回帧，旧会话不能停止新画布', async () => {
  const { project } = fixture();
  for (const invalid of [{ sessionId: 'old' }, { pageId: 'other' }, { revision: 0 }, { width: 1 }, { pixels: new Uint8Array(4) }]) {
    const errors: unknown[] = [], frames: GodotCanvasFrame[] = [];
    const queue = canvasQueue(Promise.resolve('current'), async request => ({ ...pageFrame(request, project), ...invalid }),
      frame => frames.push(frame), error => errors.push(error));
    queue.push({ pageId, project, changes: [], states: {} }); await tick();
    assert.equal(frames.length, 0);
    assert.equal(errors.length, 1);
    queue.close();
  }
  const canvas = new GodotCanvas('', true, () => { throw new Error('工程已切换'); });
  const old = canvas.start(), sessionId = canvas.start();
  const request = { sessionId, revision: 2, project, pageId, changes: [], states: {} };
  await canvas.stop(old);
  for (const preview of [
    { colors: [{ id: 'text', property: 'width', value: '#000000' }] },
    { colors: [{ id: 'text', property: 'textColor', value: 'red' }] },
    { motion: { time: 0, poses: [{ componentId: 'panel', values: { enabled: 1 } }] } },
    { motion: { time: -1, poses: [] } },
  ]) await assert.rejects(canvas.render({ ...request, preview }), { name: 'ZodError' });
  await assert.rejects(canvas.render({ ...request, sessionId: old }), /关闭/);
  await assert.rejects(canvas.render(request), /工程已切换/);
  await assert.rejects(canvas.render({ ...request, revision: 1 }), /过期/);
  await canvas.stop(sessionId);
  await assert.rejects(canvas.render(request), /关闭/);
});
