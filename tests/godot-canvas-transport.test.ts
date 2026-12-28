import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { Socket } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import type { GodotCanvasStamp, GodotCanvasStoryRequest, GodotCanvasStoryStamp } from '../src/core/godot-canvas';
import { createProject } from '../src/core/model';
import { GodotCanvas } from '../src/desktop/godot-canvas';
import { GodotCanvasStoryError, readCanvasFrame } from '../src/desktop/godot-canvas-process';
import { CanvasStoryMedia } from '../src/desktop/godot-canvas-story';
import { createGodotPlayer } from '../src/desktop/godot-player';

function reply(socket: Socket, header: object, pixels?: number[]) {
  const json = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(json.length);
  socket.push(Buffer.concat([length, json, Buffer.from(pixels ?? [])]));
}

test('剧情错误帧不读取像素，后续帧沿用连接并按请求返回时间，页面续帧保留动画状态', async context => {
  const socket = new Socket();
  context.after(() => socket.destroy());
  const wireId = randomUUID();
  const stamp: GodotCanvasStoryStamp = { sessionId: randomUUID(), revision: 1, kind: 'story', targetId: 'join', lineId: 'line', time: .5 };
  const read = (request: GodotCanvasStamp) => readCanvasFrame(socket, wireId, request, 1, 1, 52, AbortSignal.timeout(1000));
  reply(socket, { ...stamp, sessionId: wireId, error: '剧情分支不可达' });
  reply(socket, { ...stamp, sessionId: wireId, revision: 2, reachedNode: 'join', reachedLine: 'line', time: .500001,
    width: 1, height: 1, mounted: true, updated: 3 }, [1, 2, 3, 4]);
  reply(socket, { sessionId: wireId, revision: 3, pageId: 'page', width: 1, height: 1, animated: true }, [5, 6, 7, 8]);
  await assert.rejects(read(stamp), new GodotCanvasStoryError('剧情分支不可达'));
  const frame = await read({ ...stamp, revision: 2 });
  assert.ok(frame.kind === 'story');
  assert.equal(frame.time, stamp.time);
  assert.equal(frame.sessionId, stamp.sessionId);
  assert.equal(frame.lineId, stamp.lineId);
  assert.deepEqual([...frame.pixels], [1, 2, 3, 4]);
  const page = await read({ sessionId: stamp.sessionId, revision: 3, pageId: 'page' });
  assert.equal(page.animated, true);
  assert.deepEqual([...page.pixels], [5, 6, 7, 8]);
  reply(socket, { sessionId: wireId, revision: 4, pageId: 'ui:say', error: '演出显示取样失败' });
  reply(socket, { sessionId: wireId, revision: 5, pageId: 'ui:save', width: 1, height: 1 }, [9, 10, 11, 12]);
  await assert.rejects(read({ sessionId: stamp.sessionId, revision: 4, pageId: 'ui:say' }), new GodotCanvasStoryError('演出显示取样失败'));
  const next = await read({ sessionId: stamp.sessionId, revision: 5, pageId: 'ui:save' });
  assert.deepEqual([...next.pixels], [9, 10, 11, 12]);
});

test('帧头核验实际到达点和时间，过期错误不得冒充当前请求的正常失败', async context => {
  const socket = new Socket();
  context.after(() => socket.destroy());
  const wireId = randomUUID();
  const stamp: GodotCanvasStoryStamp = { sessionId: randomUUID(), revision: 1, kind: 'story', targetId: 'join', lineId: 'line', time: 1 };
  const header = { ...stamp, sessionId: wireId, reachedNode: 'join', reachedLine: 'line', width: 1, height: 1 };
  for (const patch of [{ reachedNode: 'other' }, { reachedLine: 'other' }, { time: .1 }, { width: 2 },
    { sessionId: stamp.sessionId, error: '旧会话' }, { revision: 0, error: '过期' }, { lineId: 'other', error: '旧台词' }]) {
    reply(socket, { ...header, ...patch });
    await assert.rejects(readCanvasFrame(socket, wireId, stamp, 1, 1, 52, AbortSignal.timeout(1000)), error => {
      assert.ok(error instanceof Error && !(error instanceof GodotCanvasStoryError));
      assert.match(error.message, /到达|不匹配|过期/);
      return true;
    });
  }
  const node = { ...stamp, lineId: undefined };
  reply(socket, { ...header, lineId: undefined, reachedLine: undefined }, [0, 0, 0, 255]);
  const frame = await readCanvasFrame(socket, wireId, node, 1, 1, 52, AbortSignal.timeout(1000));
  assert.ok(frame.kind === 'story' && frame.lineId === undefined);
});

test('并行画布独立校验修订号和在途帧，关闭子会话与切换工程只取消对应请求', async () => {
  const project = createProject();
  const release: (() => void)[] = [];
  const canvas = new GodotCanvas('', true, () => ({ directory: '', assertCurrent() {},
    assertAvailable: () => new Promise(resolve => release.push(resolve)) }));
  const parent = canvas.start();
  const child = canvas.start();
  const request: GodotCanvasStoryRequest = { sessionId: parent, revision: 1, kind: 'story', targetId: 'join', time: .125,
    routeChoices: { 'menu:0': 'east', 'room:12': 'hotspot:door' }, completed: true, transitionAt: .1,
    visibility: { hud: false, interface: true, hiddenActors: ['friend', 'actor-number:friend:2', 'instance:clone'],
      hiddenVisualObjects: ['lamp'] }, project };
  const page = { sessionId: child, revision: 1, pageId: 'page', changes: [], states: {}, project };
  const drawing = assert.rejects(canvas.render(request), { name: 'AbortError' });
  const nested = assert.rejects(canvas.render(page), { name: 'AbortError' });
  assert.equal(release.length, 2);
  await assert.rejects(canvas.render(request), /已过期/);
  await assert.rejects(canvas.render({ ...request, revision: 2 }), /上一帧/);
  const closing = canvas.stop(child);
  await assert.rejects(canvas.render(page), /关闭/);
  release[1]();
  await Promise.all([nested, closing]);
  await assert.rejects(canvas.render({ ...request, revision: 2 }), /上一帧/);
  const all = canvas.stop();
  release[0]();
  await Promise.all([drawing, all]);
  await assert.rejects(canvas.render(request), /关闭/);
});

test('剧情画布按作者动作截断，保留场景入场，拖帧和切分支共用剧本，断开的节点独立起步', async () => {
  const project = createProject();
  const scene = project.scenes[0];
  scene.entryActions = [{ kind: 'hideInterface' }];
  project.effects.push({ id: 'effect', name: '开场', commands: [], actions: [{ kind: 'showInterface' }, { kind: 'pause', seconds: .1 }] });
  const base = { sceneId: scene.id, x: 0, y: 0 };
  project.entryId = 'start';
  project.nodes = [
    { ...base, id: 'start', name: '开始', kind: 'start', next: 'menu' },
    { ...base, id: 'menu', name: '选择', kind: 'choice', prompt: '方向', choices: [
      { id: 'west', text: '西', target: 'join' }, { id: 'east', text: '东', target: 'bridge' },
    ] },
    { ...base, id: 'bridge', name: '桥', kind: 'jump', target: 'join' },
    { ...base, id: 'join', name: '汇合', kind: 'passage', next: 'end', lines: [
      { id: 'line', text: '你好', actions: [{ kind: 'effect', effectId: 'effect' }, { kind: 'hideInterface' }] },
    ] },
    { ...base, id: 'island', name: '孤岛', kind: 'passage', next: 'end', lines: [{ id: 'alone', text: '独白', actions: [] }] },
    { ...base, id: 'inspect', name: '互动', kind: 'interaction', prompt: '', showHints: false, timeoutSeconds: 0,
      hotspots: [{ id: 'button', name: '按钮', x: .1, y: .2, width: .3, height: .4, target: 'end' }] },
    { ...base, id: 'end', name: '结束', kind: 'end' },
  ];
  const snapshot = structuredClone(project);
  const host = await createGodotPlayer();
  const media = new CanvasStoryMedia('');
  const workspace = { directory: host.root, assertCurrent() {} };
  const signal = new AbortController().signal;
  const submitted: { book: string; route: object; visibility?: object; transitionAt?: number; completed?: boolean }[] = [];
  const process = { host, async draw(stamp: GodotCanvasStamp, packet: object, width: number, height: number) {
    submitted.push(packet as typeof submitted[number]);
    return { ...stamp, width, height, processId: 9, pixels: new Uint8Array(width * height * 4), mounted: true, updated: 0 };
  } };
  const request: GodotCanvasStoryRequest = { kind: 'story', sessionId: randomUUID(), revision: 1, targetId: 'join', lineId: 'line',
    time: 0, completed: true, transitionAt: .2, visibility: { actors: false, hiddenVisualObjects: ['lamp'] },
    routeChoices: { 'menu:0': 'east' }, actionCount: 1 };
  try {
    await media.draw(process, workspace, project, request, signal);
    const first = submitted[0];
    assert.ok(path.isAbsolute(first.book));
    assert.deepEqual(first.route, { nodes: ['start', 'menu', 'bridge', 'join'], decisions: request.routeChoices, cueExits: {} });
    assert.deepEqual(first.visibility, request.visibility);
    assert.equal(first.completed, true);
    assert.equal(first.transitionAt, .2);
    const book = JSON.parse(await fs.readFile(first.book, 'utf8'));
    assert.equal(book.entryId, 'start');
    assert.equal(book.lineId, undefined);
    assert.deepEqual(book.scenes[scene.id], scene.entryActions);
    assert.deepEqual(book.nodes.join.lines[0].actions, project.effects[0].actions);
    await media.draw(process, workspace, project, { ...request, time: .2, revision: 2 }, signal);
    await media.draw(process, workspace, project, { ...request, revision: 3, routeChoices: { 'menu:0': 'west' } }, signal);
    assert.equal(submitted[1].book, first.book);
    assert.equal(submitted[2].book, first.book);
    assert.deepEqual(submitted[2].route, { nodes: ['start', 'menu', 'join'], decisions: { 'menu:0': 'west' }, cueExits: {} });
    await media.draw(process, workspace, project, { ...request, revision: 4, actionCount: 0 }, signal);
    assert.notEqual(submitted[3].book, first.book);
    assert.deepEqual(JSON.parse(await fs.readFile(submitted[3].book, 'utf8')).nodes.join.lines[0].actions, []);
    await assert.rejects(fs.stat(first.book), { code: 'ENOENT' });
    await media.draw(process, workspace, project, { ...request, revision: 5, targetId: 'island', lineId: 'alone' }, signal);
    assert.deepEqual(submitted[4].route, { nodes: ['island'], decisions: {}, cueExits: {} });
    assert.equal(JSON.parse(await fs.readFile(submitted[4].book, 'utf8')).entryId, 'island');
    await assert.rejects(media.draw(process, workspace, project, { ...request, revision: 6, lineId: 'alone' }, signal), /不匹配/);
    const manual = { ...request, revision: 7, targetId: 'inspect', lineId: undefined, referenceId: 'island' };
    await media.draw(process, workspace, project, manual, signal);
    assert.deepEqual(submitted[5].route, { nodes: ['island', 'inspect'], decisions: {}, cueExits: {}, reference: true });
    assert.equal(JSON.parse(await fs.readFile(submitted[5].book, 'utf8')).nodes.island.next, 'inspect');
    await media.draw(process, workspace, project, { ...manual, revision: 8, referenceId: '' }, signal);
    assert.deepEqual(submitted[6].route, { nodes: ['inspect'], decisions: {}, cueExits: {}, reference: true });
    await assert.rejects(media.draw(process, workspace, project, { ...manual, revision: 9, targetId: 'join' }, signal), /互动节点/);
    await assert.rejects(media.draw(process, workspace, project, { ...manual, revision: 10, referenceId: 'end' }, signal), /参考演出段落/);
    assert.deepEqual(project, snapshot);
    await media.dispose();
    assert.deepEqual(await fs.readdir(host.root), []);
  } finally {
    await host.dispose();
  }
});
