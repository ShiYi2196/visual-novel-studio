import assert from 'node:assert/strict';
import test from 'node:test';
import type { GodotCanvasStoryFrame, GodotCanvasStoryRequest } from '../src/core/godot-canvas';
import { initialPreviewStage } from '../src/core/line-preview';
import { createAuthoringProject } from '../src/core/model';
import { createVisualObject } from '../src/core/visual-object';
import { storyCanvasQueue, storyCanvasVisibility, type StorySample } from '../src/renderer/useGodotStoryCanvas';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture() {
  const project = { ...createAuthoringProject(), width: 2, height: 1 };
  const sample: StorySample = { project, targetId: 'passage', lineId: 'a', time: 1, routeChoices: {}, playing: false, completed: false };
  const requests: GodotCanvasStoryRequest[] = [], painted: number[] = [], errors: unknown[] = [];
  let visible = false;
  let finish!: (change?: Partial<GodotCanvasStoryFrame>) => void, reject!: (reason: unknown) => void;
  const queue = storyCanvasQueue(Promise.resolve('session'), request => new Promise((resolve, fail) => {
    requests.push(request);
    reject = fail;
    finish = change => resolve({ ...request, width: 2, height: 1, processId: 1, updated: 0,
      mounted: true, pixels: new Uint8Array(8), ...change });
  }), frame => { painted.push(frame.revision); visible = true; }, error => errors.push(error), () => { visible = false; });
  return { queue, sample, requests, painted, errors, visible: () => visible,
    finish: (change?: Partial<GodotCanvasStoryFrame>) => finish(change), fail: () => reject(new Error('取帧失败')) };
}

test('剧情画布按最新定位绘制，切句、切分支及编辑后撤销都不能复用旧帧', async () => {
  const { queue, sample, requests, painted, errors, visible, finish } = fixture();
  queue.push(sample);
  await tick(); finish(); await tick();
  assert.ok(visible());
  for (const change of [{ lineId: 'b' }, { routeChoices: { 'choice:0': 'left' } }, { project: { ...sample.project } },
    { actionCount: 0 }, { completed: true }, { transitionAt: 1 }, { visibility: { hud: false } }]) {
    queue.push({ ...sample, ...change });
    assert.equal(visible(), false);
    await tick();
    const count = requests.length;
    queue.push({ ...sample, time: .2 });
    queue.push(sample);
    assert.equal(requests.length, count);
    finish(); await tick();
    assert.equal(visible(), false);
    assert.equal(requests.length, count + 1);
    assert.equal(requests.at(-1)?.time, 1);
    assert.equal(requests.at(-1)?.project, 'project' in change ? sample.project : undefined);
    finish(); await tick();
    assert.equal(painted.at(-1), count + 1);
    assert.ok(visible());
  }
  assert.deepEqual(errors, []);
  queue.close();
});

test('同向拖动合并请求且持续显示画布，反向后丢弃迟到的正向帧', async () => {
  const { queue, sample, requests, painted, visible, finish } = fixture();
  const seek = (time: number) => queue.push({ ...sample, time });
  seek(0); await tick(); finish(); await tick();
  seek(.1); await tick(); seek(.2); seek(.3);
  assert.ok(visible());
  finish(); await tick();
  assert.deepEqual(painted, [1, 2]);
  seek(.2); seek(.1);
  assert.ok(visible());
  assert.deepEqual(painted, [1, 2, 4]);
  finish(); await tick();
  assert.deepEqual(requests.map(request => request.time), [0, .1, .3]);
  assert.deepEqual(painted, [1, 2, 4]);
  seek(.4); await tick();
  assert.equal(requests.at(-1)?.revision, 5);
  finish(); await tick();
  assert.deepEqual(painted, [1, 2, 4, 5]);
  queue.close();
});

test('反复定位只复用当前目标最近八帧，跨编辑和分支重新采样', async () => {
  const { queue, sample, requests, painted, finish } = fixture();
  for (let time = 0; time < 9; time++) {
    queue.push({ ...sample, time }); await tick(); finish(); await tick();
  }
  queue.push({ ...sample, time: 1 });
  assert.equal(requests.length, 9);
  assert.equal(painted.at(-1), 10);
  for (const next of [{ ...sample, time: 0 }, { ...sample, project: { ...sample.project } },
    { ...sample, routeChoices: { 'choice:0': 'right' } }]) {
    const before: number = requests.length;
    queue.push(next); await tick();
    assert.equal(requests.length, before + 1);
    finish(); await tick();
  }
  queue.close();
});

test('拖动同一时刻只传临时姿势，取消丢弃迟到回包，松手切换到已提交的工程', async () => {
  const { queue, sample, requests, painted, visible, finish } = fixture();
  const owner = {};
  const pose = { kind: 'actor', id: 'actor-number:hero:2', x: .3, y: .7 } as const;
  queue.push(sample); await tick(); finish(); await tick();
  queue.preview(owner, pose); await tick();
  assert.deepEqual(requests[1].draft, pose);
  assert.equal(requests[1].project, undefined);
  queue.preview(owner, { ...pose, x: .4 });
  queue.preview(owner, { ...pose, x: .5 });
  finish(); await tick();
  assert.equal(requests[2].draft?.x, .5);
  queue.preview({}, undefined);
  queue.preview(owner, undefined);
  finish(); await tick();
  assert.equal(requests[3].draft, undefined);
  assert.deepEqual(painted, [1, 2]);
  finish(); await tick();
  queue.preview(owner, pose); await tick();
  queue.preview(owner, undefined);
  const edited = { ...sample, project: { ...sample.project } };
  queue.push(edited);
  assert.ok(visible());
  finish(); await tick();
  assert.equal(requests[5].project, edited.project);
  assert.equal(requests[5].draft, undefined);
  finish(); await tick();
  assert.deepEqual(painted, [1, 2, 4, 6]);
  queue.close();
});

test('同向继续拖帧会丢弃上一时刻尚未返回的临时姿态', async () => {
  const { queue, sample, requests, painted, finish } = fixture();
  queue.push({ ...sample, time: 0 }); await tick(); finish(); await tick();
  queue.push(sample); await tick(); finish(); await tick();
  queue.preview({}, { kind: 'actor', id: 'hero', x: .3, y: .5 }); await tick();
  queue.push({ ...sample, time: 2 });
  finish(); await tick();
  assert.deepEqual(painted, [1, 2]);
  assert.equal(requests.at(-1)?.draft, undefined);
  finish(); await tick();
  assert.deepEqual(painted, [1, 2, 4]);
  queue.close();
});

test('同一互动节点切换无参考、手选和自动路线时不显示上一份回包', async () => {
  const { queue, sample, requests, painted, finish } = fixture();
  const automatic = { ...sample, targetId: 'inspect', lineId: undefined };
  queue.push({ ...automatic, referenceId: '' }); await tick();
  queue.push({ ...automatic, referenceId: 'coast' }); finish(); await tick();
  queue.push(automatic); finish(); await tick();
  finish(); await tick();
  assert.deepEqual(requests.map(request => request.referenceId), ['', 'coast', undefined]);
  assert.deepEqual(painted, [3]);
  queue.close();
});

test('连续播放允许在途帧显示，回绕、暂停和关闭淘汰迟到的回包', async () => {
  const { queue, sample, requests, painted, errors, visible, finish } = fixture();
  const play = (time: number) => queue.push({ ...sample, time, playing: true });
  play(1); await tick(); play(2); play(3);
  finish(); await tick();
  assert.ok(visible());
  assert.deepEqual(requests.map(request => request.time), [1, 3]);
  play(.5);
  assert.equal(visible(), false);
  finish(); await tick();
  queue.push({ ...sample, time: .5 });
  finish(); await tick();
  assert.deepEqual(painted, [1]);
  finish(); await tick();
  assert.deepEqual(painted, [1, 4]);
  queue.push(sample); await tick(); queue.close(); finish(); await tick();
  assert.deepEqual(painted, [1, 4]);
  assert.deepEqual(errors, []);
});

test('过期请求失败后重发工程，当前请求的身份、尺寸或像素错误触发降级', async () => {
  for (const change of [{ sessionId: 'other' }, { revision: 0 }, { targetId: 'other' }, { lineId: 'b' },
    { time: .5 }, { width: 1, height: 2 }, { pixels: new Uint8Array(7) }]) {
    const { queue, sample, requests, painted, errors, finish, fail } = fixture();
    queue.push(sample); await tick();
    queue.push({ ...sample, targetId: 'choice', lineId: undefined });
    fail(); await tick();
    assert.equal(requests[1].project, sample.project);
    assert.equal(requests[1].lineId, undefined);
    finish(change); await tick();
    assert.deepEqual(painted, []);
    assert.equal(errors.length, 1);
    queue.close();
  }
});

test('独奏和隐藏保留角色实例、组合成员与转场前画面的对象标识', () => {
  const state = initialPreviewStage(), previous = initialPreviewStage();
  const actor = { kind: 'show', characterId: 'hero', expressionId: 'idle', x: 0, y: 1, scale: 1, layer: 0,
    transition: 'none', opacity: 1, rotation: 0 } as const;
  state.actors.set('hero', actor);
  state.actors.set('actor-number:hero:2', { ...actor, instanceId: '2' });
  const group = createVisualObject('group'), child = createVisualObject('solid'), old = createVisualObject('image');
  group.children = [child];
  state.visuals.set(group.instanceId, { object: group, elapsed: 1 });
  previous.visuals.set(old.instanceId, { object: old, elapsed: 1 });
  const result = storyCanvasVisibility({ selected: () => false, select: () => {}, move: () => {},
    actorVisible: (_, id) => id !== '2', visible: (root, id) => root === group.instanceId && id !== child.instanceId,
    isolate: true, backgroundVisible: false }, state, previous);
  assert.deepEqual(result, { hiddenActors: ['actor-number:hero:2'], hiddenVisualObjects: [child.instanceId, old.instanceId].sort(),
    background: false, hud: false, interface: false });
});
