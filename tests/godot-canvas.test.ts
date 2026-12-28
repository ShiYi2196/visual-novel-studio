import test from 'node:test';
import assert from 'node:assert/strict';
import { createItemTableResource } from '../src/core/content-browser';
import { supportsCanvasPage, type GodotCanvasFrame, type GodotCanvasPageRequest } from '../src/core/godot-canvas';
import { createAuthoringProject } from '../src/core/model';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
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
  assert.throws(compile, /叠加/);
  assert.equal(isGodotPlayerFile('tools/canvas.gd'), false);
  assert.equal(isGodotPlayerFile('tools/canvas_story.gd'), false);
});

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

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
    assert.equal(layer.frame.layoutId, undefined);
    assert.ok(layer.frame.clip.width < layer.frame.width);
  }
  table.rows[1].enabled = true;
  assert.deepEqual(canvasPageUpdate(compile(), initial).scene?.dataTables?.[tableId].order, table.rows.map(item => item.id));
});

test('系统重复列表、舞台显示和常驻画布仍回退到设计画布', () => {
  const { project, root, page } = fixture();
  const compile = () => compileCanvasPage(project, { pageId, changes: [] });
  for (const extra of [{ repeat: { source: 'history' as const } }, { stageDisplay: { version: 1 as const, source: 'story' as const, fit: 'contain' as const } }]) {
    const components = page.components.map(item => item === root ? { ...item, ...extra } : item);
    assert.equal(supportsCanvasPage(components), false);
  }
  project.gameRuntime = { id: 'game_runtime', version: 1, name: '常驻', pageId, objects: [] };
  assert.throws(compile, /设计画布/);
});

test('单请求在途，快速切页再返回丢弃旧帧，停止后忽略迟到响应', async () => {
  const { project } = fixture();
  const requests: GodotCanvasPageRequest[] = [], painted: number[] = [];
  const errors: unknown[] = [];
  let finish!: () => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise(resolve => {
    requests.push(request);
    finish = () => resolve({ ...request, width: 1, height: 1, processId: 1, pixels: new Uint8Array(4), mounted: false, updated: 0 });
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

test('活动媒体按需请求续帧，优先处理编辑，媒体结束时停止', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { project } = fixture();
  const requests: GodotCanvasPageRequest[] = [], painted: number[] = [];
  let finish!: (animated: boolean) => void;
  const queue = canvasQueue(Promise.resolve('current'), request => new Promise(resolve => {
    requests.push(request);
    finish = animated => resolve({ ...request, width: 1, height: 1, processId: 1, pixels: new Uint8Array(4), mounted: false, updated: 0, animated });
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
  for (const invalid of [{ sessionId: 'old' }, { pageId: 'other' }, { revision: 0 }]) {
    const errors: unknown[] = [], frames: GodotCanvasFrame[] = [];
    const queue = canvasQueue(Promise.resolve('current'), async request => ({ ...request, ...invalid, width: 1, height: 1,
      processId: 1, pixels: new Uint8Array(4), mounted: false, updated: 0 }), frame => frames.push(frame), error => errors.push(error));
    queue.push({ pageId, project, changes: [], states: {} }); await tick();
    assert.equal(frames.length, 0);
    assert.equal(errors.length, 1);
    queue.close();
  }
  const canvas = new GodotCanvas('', true, () => { throw new Error('工程已切换'); });
  const old = canvas.start(), sessionId = canvas.start();
  const request = { sessionId, revision: 2, project, pageId, changes: [], states: {} };
  await canvas.stop(old);
  await assert.rejects(canvas.render({ ...request, sessionId: old }), /关闭/);
  await assert.rejects(canvas.render(request), /工程已切换/);
  await assert.rejects(canvas.render({ ...request, revision: 1 }), /过期/);
  await canvas.stop(sessionId);
  await assert.rejects(canvas.render(request), /关闭/);
});
