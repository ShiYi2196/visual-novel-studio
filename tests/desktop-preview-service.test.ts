import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintDebugFixture } from '../scripts/lib/blueprint-debug-fixture';
import type { PreviewCommand, PreviewOptions, PreviewViewport, RunResult } from '../src/core/bridge';
import { createProject, newNode, projectSchema, type Project } from '../src/core/model';
import { checkedPreviewOptions, PreviewService, type PreviewAdapter } from '../src/desktop/preview-service';

const success: RunResult = { ok: true, diagnostics: [], log: '已启动' };
const failure: RunResult = { ok: false, diagnostics: [{ severity: 'error', message: '启动失败' }], log: '启动失败' };
const cancelled: RunResult = { ok: false, cancelled: true, diagnostics: [], log: '' };

test('点击互动起点绑定当前互动和有效的前段，不能混入台词起点', () => {
  const project = createProject(), passage = project.nodes.find(node => node.kind === 'passage')!;
  const interaction = newNode('interaction', passage.sceneId);
  project.nodes.push(interaction);
  passage.next = interaction.id;
  const request = { engine: 'godot', entryId: passage.id, interactionId: interaction.id };
  assert.deepEqual(checkedPreviewOptions(project, request), { ...request, mode: 'embedded' });
  assert.deepEqual(checkedPreviewOptions(project, { ...request, mode: 'window' }), { ...request, mode: 'window' });
  for (const invalid of [{ lineId: passage.lines[0].id }, { interactionId: passage.id }, { entryId: project.entryId }, { interactionId: 'deleted' }]) {
    assert.throws(() => checkedPreviewOptions(project, { ...request, ...invalid }), /重新选择/);
  }
});

function gate() {
  let enter!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const released = new Promise<void>(resolve => { release = resolve; });
  return { entered, release, wait: () => { enter(); return released; } };
}

class PreviewStub implements PreviewAdapter {
  resets = 0;
  onClear?: () => Promise<void>;
  clearRestartData() { this.resets++; return this.onClear?.(); }
  readonly restarts: boolean[] = [];
  readonly starts: PreviewOptions[] = [];
  readonly stops: boolean[] = [];
  readonly commands: PreviewCommand[] = [];
  readonly debugRequests: unknown[] = [];
  onStart?: () => Promise<RunResult>;
  onStop?: () => Promise<void>;

  async start(_project: Project, options: PreviewOptions) {
    this.starts.push(options);
    return this.onStart?.() ?? success;
  }

  async stop(notify: boolean, restarting = false) {
    this.restarts.push(restarting);
    this.stops.push(notify);
    await this.onStop?.();
  }

  control(command: PreviewCommand) { this.commands.push(command); }

  async debugControl(request: unknown) {
    this.debugRequests.push(request);
    return { revision: this.debugRequests.length };
  }
}

function fixture(project = createProject('试玩服务')) {
  const godot = new PreviewStub();
  const service = new PreviewService(godot);
  const start = (options: unknown = {}, assertAvailable: () => Promise<void> = async () => undefined) => service.start(project, options, assertAvailable);
  return { project, godot, service, start };
}

test('连续重启保留试玩缓存，显式停止、工作区检查或启动失败后清空', async () => {
  const { start, service, godot } = fixture();
  await start();
  await start({ mode: 'window' });
  assert.equal(godot.resets, 0);
  assert.deepEqual(godot.restarts, [true]);
  await service.stop(false);
  assert.deepEqual(godot.restarts, [true, false]);
  assert.equal(godot.resets, 1);
  await start();
  await assert.rejects(start({}, async () => { throw new Error('作品已切换'); }), /作品已切换/);
  assert.equal(godot.resets, 2);
  godot.onStart = async () => failure;
  assert.equal(await start(), failure);
  assert.equal(godot.resets, 3);
  assert.deepEqual(godot.restarts, [true, false, true, false]);
});

test('F5 等待工作区确认期间停止，下一次启动等待旧试玩副本释放完毕', async () => {
  const { start, service, godot } = fixture();
  const checking = gate(), removing = gate();
  await start();
  const replacing = start({}, checking.wait);
  await checking.entered;
  godot.onClear = removing.wait;
  const stop = service.stop(false);
  await removing.entered;
  const latest = start();
  checking.release();
  assert.deepEqual(await replacing, cancelled);
  assert.equal(godot.starts.length, 1);
  assert.equal(godot.resets, 1);
  removing.release();
  await stop;
  assert.equal(await latest, success);
  assert.equal(godot.starts.length, 2);
});

test('切换期间的并发启动共享旧会话清理，仅最新请求能检查工作区和启动', async () => {
  const { start, service, godot } = fixture();
  const cleanup = gate(), checked: string[] = [];
  await start();
  godot.onStop = cleanup.wait;
  const superseded = start({ mode: 'embedded', flowStart: 'title' }, async () => { checked.push('embedded'); });
  await cleanup.entered;
  const latest = start({ engine: 'godot', mode: 'window' }, async () => { checked.push('window'); });
  await service.control('pause');
  await assert.rejects(service.debugControl({ action: 'pause' }), /没有可控制/);
  assert.deepEqual(godot.stops, [false]);
  assert.deepEqual(godot.commands, []);
  assert.deepEqual(checked, []);
  assert.equal(godot.starts.length, 1);
  cleanup.release();
  assert.deepEqual(await superseded, cancelled);
  assert.equal(await latest, success);
  assert.deepEqual(checked, ['window']);
  assert.deepEqual(godot.starts, [
    { engine: 'godot', mode: 'embedded', flowStart: 'launch' },
    { engine: 'godot', mode: 'window', flowStart: 'launch' },
  ]);
  await service.control('focus');
  assert.deepEqual(godot.commands, ['focus']);
});

test('显式停止只通知当前适配器一次，重复停止等待同一轮清理并撤销待启动请求', async () => {
  const { start, service, godot } = fixture();
  const cleanup = gate();
  await start({ engine: 'godot' });
  godot.onStop = cleanup.wait;
  const firstStop = service.control('stop');
  await cleanup.entered;
  let checked = false, stopped = false;
  const pending = start({}, async () => { checked = true; });
  const secondStop = service.stop(false).then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false);
  assert.deepEqual(godot.stops, [true]);
  cleanup.release();
  await Promise.all([firstStop, secondStop]);
  assert.deepEqual(await pending, cancelled);
  assert.equal(checked, false);
  assert.equal(godot.starts.length, 1);
  assert.deepEqual(godot.commands, []);
  assert.equal(await start(), success);
  assert.equal(godot.starts.length, 2);
});

test('工作区检查等待期间停止或切换窗口，过期的检查成功和异常都返回取消', async () => {
  for (const action of ['stop', 'switch']) {
    const { start, service, godot } = fixture();
    const checking = gate();
    const stale = start({}, async () => {
      await checking.wait();
      if (action === 'switch') throw new Error('旧工程已切换');
    });
    await checking.entered;
    if (action === 'stop') await service.stop();
    else assert.equal(await start({ mode: 'window' }), success);
    checking.release();
    assert.deepEqual(await stale, cancelled);
    assert.deepEqual(godot.starts.map(options => options.mode), action === 'switch' ? ['window'] : []);
    await service.control('resume');
    assert.deepEqual(godot.commands, action === 'switch' ? ['resume'] : []);
    assert.deepEqual(godot.stops, []);
  }
});

test('启动期间显式停止立即解除控制，旧启动完成后仍返回取消', async () => {
  const { start, service, godot } = fixture();
  const launch = gate(), cleanup = gate();
  godot.onStart = async () => { await launch.wait(); return success; };
  godot.onStop = cleanup.wait;
  const pending = start({ engine: 'godot' });
  await launch.entered;
  const stopping = service.control('stop');
  await cleanup.entered;
  await service.control('focus');
  await assert.rejects(service.debugControl({}), /没有可控制/);
  cleanup.release();
  await stopping;
  launch.release();
  assert.deepEqual(await pending, cancelled);
  assert.deepEqual(godot.stops, [true]);
  assert.deepEqual(godot.commands, []);
  assert.deepEqual(godot.debugRequests, []);
});

test('同一 Godot 适配器上旧启动迟到的成功、失败与异常都不能覆盖或清理新会话', async () => {
  for (const outcome of ['success', 'failure', 'throw']) {
    const { start, service, godot } = fixture();
    const launch = gate();
    godot.onStart = async () => {
      await launch.wait();
      if (outcome === 'throw') throw new Error('旧会话启动异常');
      return outcome === 'failure' ? failure : success;
    };
    const stale = start();
    await launch.entered;
    godot.onStart = undefined;
    const mode = outcome === 'failure' ? 'embedded' : 'window';
    assert.equal(await start({ mode }), success);
    launch.release();
    assert.deepEqual(await stale, cancelled);
    await service.control('pause');
    assert.deepEqual(godot.starts.map(options => options.mode), ['embedded', mode]);
    assert.deepEqual(godot.commands, ['pause']);
    assert.deepEqual(godot.stops, [false]);
  }
});

test('工作区拒绝时不启动，适配器失败或抛错时等待静默清理并保留原结果', async () => {
  const { start, service, godot } = fixture();
  await assert.rejects(start({}, async () => { throw new Error('工程不可用'); }), /工程不可用/);
  assert.equal(godot.starts.length, 0);
  assert.deepEqual(godot.stops, []);
  for (const outcome of ['failure', 'throw']) {
    const cleanup = gate();
    godot.onStart = async () => {
      if (outcome === 'throw') throw new Error('启动异常');
      return failure;
    };
    godot.onStop = cleanup.wait;
    let settled = false;
    const pending = start().finally(() => { settled = true; });
    await cleanup.entered;
    await assert.rejects(service.debugControl({}), /没有可控制/);
    assert.equal(settled, false);
    cleanup.release();
    if (outcome === 'throw') await assert.rejects(pending, /启动异常/);
    else assert.equal(await pending, failure);
  }
  assert.deepEqual(godot.stops, [false, false]);
  godot.onStart = undefined;
  assert.equal(await start(), success);
});

test('切换时清理异常传回调用方，不启动新会话或继续给旧会话发送命令', async () => {
  const { start, service, godot } = fixture();
  await start({ mode: 'window' });
  godot.onStop = async () => { throw new Error('关闭窗口失败'); };
  let checked = false;
  await assert.rejects(start({ engine: 'godot' }, async () => { checked = true; }), /关闭窗口失败/);
  assert.equal(checked, false);
  assert.deepEqual(godot.starts.map(options => options.mode), ['window']);
  assert.deepEqual(godot.stops, [false]);
  await service.control('focus');
  assert.deepEqual(godot.commands, []);
  await assert.rejects(service.debugControl({}), /没有可控制/);
  godot.onStop = undefined;
  assert.equal(await start({ engine: 'godot' }), success);
  assert.deepEqual(godot.stops, [false, false]);
  assert.deepEqual(godot.starts.map(options => options.mode), ['window', 'embedded']);
});

test('启动失败后清理异常可见且可重试，失效的剧情起点不打断已有会话', async () => {
  const { start, godot } = fixture();
  await start();
  await assert.rejects(start({ engine: 'godot', entryId: 'removed' }), /剧情起点已不存在/);
  assert.deepEqual(godot.stops, []);
  godot.onStart = async () => {
    godot.onStop = async () => { throw new Error('清理失败'); };
    return failure;
  };
  await assert.rejects(start({ engine: 'godot' }), /清理失败/);
  assert.deepEqual(godot.stops, [false, false]);
  godot.onStart = undefined;
  godot.onStop = undefined;
  assert.equal(await start(), success);
  assert.deepEqual(godot.stops, [false, false, false]);
});

test('省略引擎和显示方式时默认 Godot 内嵌，切换窗口时保留指定的启动流程', async () => {
  const { start, godot } = fixture();
  await start();
  await start({ mode: 'window', flowStart: 'title' });
  await start({ engine: 'godot', flowStart: 'title' });
  await start({ engine: 'godot', mode: 'embedded' });
  assert.deepEqual(godot.starts, [
    { engine: 'godot', mode: 'embedded', flowStart: 'launch' },
    { engine: 'godot', mode: 'window', flowStart: 'title' },
    { engine: 'godot', mode: 'embedded', flowStart: 'title' },
    { engine: 'godot', mode: 'embedded', flowStart: 'launch' },
  ]);
  assert.deepEqual(godot.stops, [false, false, false]);
});

test('启动前传递视口和弹窗遮挡，刷新只发给当前会话，遮挡等待异步写入', async () => {
  const { service, start, godot } = fixture();
  const adapter: PreviewAdapter = godot;
  const refreshed: number[] = [], blocked: boolean[] = [];
  const updates: PreviewViewport[] = [];
  const writing = gate();
  adapter.updateViewport = viewport => { updates.push(viewport); };
  adapter.refreshViewport = () => { refreshed.push(godot.starts.length); };
  adapter.setDialogBlocked = async value => {
    blocked.push(value);
    if (value) await writing.wait();
  };
  const visible = { x: 12, y: 30, width: 800, height: 450, visible: true };
  const hidden = { ...visible, visible: false };
  await service.setDialogBlocked(false);
  service.updateViewport({ ...visible, width: NaN });
  service.updateViewport(visible);
  service.refreshViewport();
  await start();
  service.refreshViewport();
  await start({ engine: 'godot', mode: 'embedded' });
  service.refreshViewport();
  service.updateViewport(hidden);
  let settled = false;
  const blocking = service.setDialogBlocked(true).then(() => { settled = true; });
  await writing.entered;
  assert.equal(settled, false);
  writing.release();
  await blocking;
  await service.setDialogBlocked(false);
  await service.stop();
  service.refreshViewport();
  assert.deepEqual(updates, [visible, hidden]);
  assert.deepEqual(refreshed, [1, 2]);
  assert.deepEqual(blocked, [false, true, false]);
});

test('旧引擎和无效选项在停止之前拒绝，保留运行中的会话和等待检查的启动请求', async () => {
  const { start, service, godot } = fixture();
  await start({ engine: 'godot' });
  let checks = 0;
  for (const engine of ['renpy', 'engine2d', 'unknown', 'constructor', '__proto__', '', null, 0]) {
    await assert.rejects(start({ engine }, async () => { checks++; }), /仅支持 Godot/);
  }
  for (const invalid of [
    null, { mode: 'fullscreen' }, { unexpected: true },
    { blueprintDebug: 'true' }, { entryId: '' }, { lineId: '行'.repeat(241) }, { variables: { score: Infinity } },
    { variables: { title: '台'.repeat(32769) } }, { variables: { state: {} } },
  ]) await assert.rejects(start(invalid, async () => { checks++; }), /选项无效/);
  assert.equal(checks, 0);
  assert.deepEqual(godot.stops, []);
  await service.control('resume');
  assert.deepEqual(godot.commands, ['resume']);
  const workspace = gate();
  const pending = start({}, workspace.wait);
  await workspace.entered;
  await assert.rejects(start({ engine: 'renpy' }), /仅支持 Godot/);
  workspace.release();
  assert.equal(await pending, success);
  assert.equal(godot.starts.length, 2);
  assert.deepEqual(godot.stops, [false]);
});

test('阅读操作仅交给当前适配器，拒绝错类型、额外参数和其他控制命令', async () => {
  const { service, start, godot } = fixture();
  const received: unknown[] = [];
  const player: PreviewAdapter = godot;
  player.readingControl = async request => { received.push(request); };
  const request = { sessionId: '503b2fdf-8351-4138-b6f2-d1bb9ddc7a23', action: 'auto' };
  await assert.rejects(service.readingControl(request), /不支持阅读/);
  await start({ engine: 'godot', mode: 'embedded' });
  for (const invalid of [null, [], { ...request, sessionId: '' }, { ...request, action: 'stop' }, { ...request, revision: 2 }]) {
    await assert.rejects(service.readingControl(invalid), /无效的阅读/);
  }
  for (const action of ['auto', 'skip', 'back', 'clean', 'save', 'load', 'history']) await service.readingControl({ ...request, action });
  assert.equal(received.length, 7);
  assert.deepEqual(received[0], request);
  assert.deepEqual(godot.commands, []);
  await service.stop();
  await assert.rejects(service.readingControl(request), /不支持阅读/);
  await start({ mode: 'window' });
  const slots = { ...request, action: 'slots' };
  await service.readingControl(slots);
  assert.deepEqual(received.at(-1), slots);
  player.readingControl = undefined;
  await assert.rejects(service.readingControl(request), /不支持阅读/);
  assert.equal(received.length, 8);
});

test('两种窗口模式保留调试应答与错误，停止后拒绝调试', async () => {
  const { start, service, godot } = fixture();
  const pause = { sessionId: 'embedded-session', action: 'pause' };
  const step = { sessionId: 'window-session', action: 'stepInto' };
  await assert.rejects(service.debugControl(pause), /没有可控制/);
  await start({ blueprintDebug: true });
  await service.control('pause');
  await assert.rejects(service.control('restart' as PreviewCommand), /无效的试玩命令/);
  assert.deepEqual(await service.debugControl(pause), { revision: 1 });
  await start({ engine: 'godot', mode: 'window', blueprintDebug: true });
  await service.control('focus');
  await service.control('resume');
  assert.deepEqual(await service.debugControl(step), { revision: 2 });
  assert.deepEqual(await service.debugControl(step), { revision: 3 });
  godot.debugControl = async () => { throw new Error('调试会话已变化'); };
  await assert.rejects(service.debugControl(pause), /调试会话已变化/);
  await service.control('stop');
  await assert.rejects(service.debugControl(step), /没有可控制/);
  assert.deepEqual(godot.commands, ['pause', 'focus', 'resume']);
  assert.deepEqual(godot.debugRequests, [pause, step, step]);
  assert.deepEqual(godot.stops, [false, true]);
});

test('启动前按图校验执行断点，拒绝数据节点和失效引用，等待节点断点去重后不受外部修改影响', async () => {
  const { project, rootGraph, rootFirst, lazyRandom, worker, workerDelay } = createBlueprintDebugFixture();
  const { start, godot } = fixture(project);
  const entry = { graphId: rootGraph.id, nodeId: rootFirst.id };
  const delay = { graphId: worker.id, nodeId: workerDelay.id };
  await start();
  await assert.rejects(start({ blueprintBreakpoints: [{ ...entry, nodeId: lazyRandom.id }] }), /数据节点/);
  await assert.rejects(start({ blueprintBreakpoints: [{ ...entry, nodeId: workerDelay.id }] }), /不存在/);
  await assert.rejects(start({ blueprintBreakpoints: [{ ...entry, graphId: 'removed' }] }), /不存在/);
  await assert.rejects(start({ blueprintBreakpoints: [{ ...entry, extra: true }] }), /选项无效/);
  await assert.rejects(start({ blueprintBreakpoints: Array.from({ length: 513 }, () => entry) }), /选项无效/);
  assert.deepEqual(godot.stops, []);
  const workspace = gate();
  const options = {
    engine: 'godot', blueprintDebug: true, blueprintBreakpoints: [{ ...entry }, { ...delay }, { ...entry }],
    variables: { payload: 0, cancelled: false, reason: '' },
  };
  const pending = start(options, workspace.wait);
  await workspace.entered;
  assert.equal(options.blueprintBreakpoints.length, 3);
  options.blueprintBreakpoints[0].nodeId = 'removed';
  options.variables.payload = 10;
  workspace.release();
  assert.equal(await pending, success);
  assert.equal(godot.starts.length, 2);
  assert.deepEqual(godot.starts[1].blueprintBreakpoints, [entry, delay]);
  assert.equal(godot.starts[1].blueprintDebug, true);
  assert.deepEqual(godot.starts[1].variables, { payload: 0, cancelled: false, reason: '' });
});

test('Godot 默认从启动流程进入，标题和指定剧情起点互斥，本句须属于指定段落', async () => {
  const source = createProject('台词起点');
  const passage = source.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  source.nodes.push({ ...passage, id: 'other_passage', name: '另一段', lines: [{ ...passage.lines[0], id: 'other_line' }] });
  passage.next = 'other_passage';
  const project = projectSchema.parse(source);
  const { start, godot } = fixture(project);
  const origin = { engine: 'godot', entryId: passage.id, lineId: passage.lines[0].id };
  await start();
  await assert.rejects(start({ ...origin, engine: 'renpy' }), /仅支持 Godot/);
  for (const entryId of [undefined, project.entryId, 'other_passage', 'removed']) {
    await assert.rejects(start({ ...origin, entryId }), /台词已不存在/);
  }
  await assert.rejects(start({ ...origin, lineId: 'removed' }), /台词已不存在/);
  assert.equal(checkedPreviewOptions(project, { engine: 'godot' }).flowStart, 'launch');
  assert.equal(checkedPreviewOptions(project, { engine: 'godot', entryId: passage.id }).flowStart, undefined);
  for (const flowStart of ['launch', 'title', 'newGame']) {
    assert.equal(checkedPreviewOptions(project, { engine: 'godot', flowStart }).flowStart, flowStart);
    await assert.rejects(start({ ...origin, flowStart }), /不能同时使用/);
  }
  assert.deepEqual(godot.stops, []);
  assert.equal(godot.starts.length, 1);
  assert.deepEqual(checkedPreviewOptions(project, origin), { ...origin, mode: 'embedded' });
  assert.equal(await start(origin), success);
  assert.deepEqual(godot.starts[1], { ...origin, mode: 'embedded' });
  assert.deepEqual(godot.stops, [false]);
});
