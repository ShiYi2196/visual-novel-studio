import test from 'node:test';
import assert from 'node:assert/strict';
import { createItemTableResource } from '../src/core/content-browser';
import { supportsCanvasPage, type GodotCanvasFrame, type GodotCanvasRequest } from '../src/core/godot-canvas';
import { createAuthoringProject } from '../src/core/model';
import { insertUiObject } from '../src/core/ui-objects';
import { canvasPageUpdate, compileCanvasPage } from '../src/runtime/godot-canvas-page';
import { canvasQueue } from '../src/renderer/useGodotCanvas';
import { GodotCanvas } from '../src/desktop/godot-canvas';
import { isGodotPlayerFile } from '../src/desktop/godot-player';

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
});

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test('画布读取本页变量初值，视频和骨骼页面保留原设计入口', () => {
  const { project, page } = fixture();
  const member = page.components.find(item => item.kind === 'text')!;
  project.ui.pageVariables = { [pageId]: [{ id: 'location', name: '地点', type: 'string', initial: '南岸' }] };
  member.propertyControls = { text: { mode: 'follow', stack: {
    version: 1, type: 'string', base: { kind: 'pageState', pageId, variableId: 'location' },
  } } };
  const result = compileCanvasPage(project, { pageId, changes: [] });
  assert.equal(result.scene.page.pageDefaults.location, '南岸');
  assert.ok(result.layers.find(layer => layer.id === member.id)?.bindings?.text);
  for (const kind of ['video', 'spine'] as const) {
    member.kind = kind;
    assert.equal(supportsCanvasPage(page.components), false);
    assert.throws(() => compileCanvasPage(project, { pageId, changes: [] }), /设计画布/);
  }
});

test('数据表重复行页面沿用设计画布', () => {
  const { project, root, page } = fixture();
  assert.equal(supportsCanvasPage(page.components), true);
  root.tableRepeat = { tableId: createItemTableResource(project) };
  assert.equal(supportsCanvasPage(page.components), false);
  assert.throws(() => compileCanvasPage(project, { pageId, changes: [] }), /设计画布/);
});

test('单请求在途，快速切页再返回丢弃旧帧，停止后忽略迟到响应', async () => {
  const { project } = fixture();
  const requests: GodotCanvasRequest[] = [], painted: number[] = [];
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
  await assert.rejects(canvas.render({ ...request, sessionId: old }), /过期/);
  await assert.rejects(canvas.render(request), /工程已切换/);
  await assert.rejects(canvas.render({ ...request, revision: 1 }), /过期/);
  await canvas.stop(sessionId);
  await assert.rejects(canvas.render(request), /关闭/);
});
