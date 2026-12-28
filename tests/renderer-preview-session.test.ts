import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createBlueprintDebugFixture } from '../scripts/lib/blueprint-debug-fixture';
import type { PreviewMode, PreviewOptions, PreviewReadingRequest, PreviewReadingState, RuntimeEvent } from '../src/core/bridge';
import { createProject, type Diagnostic } from '../src/core/model';
import { previewModes } from '../src/core/preview-engines';
import { previewRunOptions } from '../src/core/preview-origin';
import { canControlReading, displayedPreviewOptions, PlaySession, previewReading } from '../src/renderer/PlaySession';
import { PreviewReadingControls, readingShortcut } from '../src/renderer/PreviewReadingControls';
import { createPreviewControls, createPreviewLauncher } from '../src/renderer/usePlaySession';
import { parsePreviewPreferences } from '../src/renderer/usePreviewPreferences';
import { PreviewDebugCommands } from '../src/renderer/usePreviewDebug';

function phase(sessionId: string, phase: RuntimeEvent['phase']): RuntimeEvent {
  return { kind: 'preview', sessionId, engine: 'godot', phase, message: phase ?? '' };
}

function packet(sessionId: string, revision: number, acknowledgement: number): RuntimeEvent {
  return { kind: 'blueprintDebug', message: '', sessionId, blueprintDebug: {
    version: 1, sessionId, generation: 0, revision, acknowledgement, phase: 'paused', reason: 'breakpoint',
    entries: [], dropped: 0, invocations: 0, breakpoints: [],
  } };
}

function startedSession(mode?: PreviewMode) {
  const project = createProject();
  const session = new PlaySession(project);
  const begin = (sessionId: string) => {
    session.begin(project, project, previewRunOptions({ engine: 'godot', mode }));
    session.receive(phase(sessionId, 'compiling'));
    session.receive(phase(sessionId, 'starting'));
    session.receive({ ...phase(sessionId, 'running'), firstFramePending: false });
  };
  begin('first');
  return { project, session, begin };
}

function readingEvent(sessionId: string, overrides: Partial<PreviewReadingState> = {}): RuntimeEvent {
  return { kind: 'preview', sessionId, engine: 'godot', mode: 'embedded', message: '', reading: {
    mode: '', canAuto: true, canSkip: false, canSave: true, canLoad: false, canBack: false, clean: false, reviewing: false, ...overrides,
  } };
}

function restartEvent(sessionId: string): RuntimeEvent {
  return { kind: 'preview', sessionId, engine: 'godot', mode: 'embedded', message: '', restartRequested: true };
}

test('两种显示方式均只绑定本次 Godot 启动事件，首帧前暂停不会被启动成功覆盖', () => {
  const project = createProject();
  const session = new PlaySession(project);
  for (const mode of previewModes) {
    const sessionId = mode + '-session';
    const compiling = { ...phase(sessionId, 'compiling'), mode };
    assert.equal(session.receive(compiling), false);
    session.begin(project, project, previewRunOptions({ mode }));
    assert.equal(session.read().phase, 'compiling');
    assert.match(session.read().message, /Godot/);
    assert.equal(session.receive(phase('old', 'running')), false);
    assert.equal(session.receive({ ...compiling, engine: undefined }), false);
    assert.equal(session.receive({ ...compiling, engine: 'renpy' } as unknown as RuntimeEvent), false);
    assert.equal(session.receive({ ...compiling, mode: mode === 'window' ? 'embedded' : 'window' }), false);
    assert.equal(session.receive(compiling), true);
    assert.equal(session.receive(phase('replacement', 'compiling')), false);
    session.receive({ ...phase(sessionId, 'paused'), firstFramePending: true });
    session.ready();
    assert.equal(session.read().phase, 'paused');
    assert.equal(session.read().firstFramePending, true);
    assert.equal(session.receive(compiling), false);
    session.receive({ ...phase(sessionId, 'running'), firstFramePending: false });
    assert.equal(session.read().firstFramePending, false);
    session.receive(phase(sessionId, 'idle'));
    assert.equal(session.read().open, false);
    assert.equal(session.read().sessionId, undefined);
  }
});

test('重跑与重开同一作品均隔离旧启动、位置、诊断、调试包和返回编辑请求', () => {
  const { session, project } = startedSession();
  session.receive({ kind: 'position', sessionId: 'first', nodeId: project.entryId, message: '' });
  assert.ok(session.read().sampleTime);
  session.receive(packet('first', 1, 0));
  session.receive({ ...phase('first', 'paused'), returnToEditor: true });
  assert.equal(session.read().editRequested, 'first');
  const previous = session.read();
  session.reset(project);
  session.begin(project, project, previous.options);
  assert.ok(session.read().revision > previous.revision);
  assert.equal(session.receive(phase('first', 'compiling')), false);
  assert.equal(session.receive(phase('second', 'compiling')), true);
  session.receive(phase('second', 'paused'));
  const current = session.read();
  assert.equal(current.position, undefined);
  assert.equal(current.sampleTime, undefined);
  assert.equal(current.debug, undefined);
  assert.equal(current.editRequested, undefined);
  assert.equal(session.takeEditRequest('first'), false);
  assert.equal(session.receive({ ...packet('first', 2, 0), sessionId: 'second' }), false);
  assert.equal(session.receive({ kind: 'position', sessionId: 'first', message: '' }), false);
  assert.equal(session.receive({ kind: 'diagnostics', sessionId: 'first', message: '旧错误' }), false);
  assert.equal(session.receive({ ...phase('first', 'paused'), returnToEditor: true }), false);
  assert.equal(session.receive(phase('first', 'idle')), false);
  assert.equal(session.read(), current);
  assert.equal(session.receive({ kind: 'preview', sessionId: 'second', returnToEditor: true, message: '' }), true);
  assert.equal(session.takeEditRequest('second'), true);
  assert.equal(session.takeEditRequest('second'), false);
  session.fail('启动失败');
  assert.equal(session.receive(phase('second', 'running')), false);
  assert.equal(session.receive({ kind: 'diagnostics', sessionId: 'second', message: '错误详情' }), true);
  assert.equal(session.read().phase, 'failed');
});

test('启动失败后可调整重试窗口，保留临时标题起点和原始启动参数', () => {
  const project = createProject();
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, JSON.stringify({ mode: 'window', entryId: project.entryId }));
  const original = previewRunOptions(preferences, { flowStart: 'title' });
  session.begin(project, project, original);
  session.fail('缺少素材');
  const retry = () => displayedPreviewOptions(session.read(), preferences);
  assert.equal(retry().mode, 'window');
  preferences.mode = 'embedded';
  assert.equal(retry().engine, 'godot');
  assert.equal(retry().mode, 'embedded');
  assert.equal(retry().flowStart, 'title');
  assert.equal(retry().entryId, undefined);
  assert.equal(session.read().options, original);
  assert.equal(original.mode, 'window');
  session.show(false);
  assert.equal(retry().entryId, project.entryId);
  assert.equal(retry().flowStart, undefined);
});

test('启动器重跑本句读取最新内容，失效行不启动，停止后 F5 使用本机起点', async () => {
  let project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines.push({ id: 'current', text: '当前句', actions: [] });
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, JSON.stringify({ engine: 'godot', entryId: project.entryId, mode: 'embedded' }));
  const sent: PreviewOptions[] = [], notices: string[] = [];
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async (snapshot, options) => {
      assert.equal(snapshot, project);
      sent.push(options!);
      return { ok: true, log: '', diagnostics: [] };
    } },
    run: async (label, task) => { assert.equal(label, '启动试玩'); await task(); },
    getProject: () => project, prepare: source => source, flush: () => {}, notify: message => notices.push(message),
    setRuntimeDiagnostics: () => {}, setLog: () => {}, setProblemsOpen: () => {}, handleResult: () => assert.fail('不应收到运行错误'),
  }, () => preferences);
  await launcher.start({ entryId: passage.id, lineId: 'current', variables: {} });
  session.show(false);
  project = structuredClone(project);
  const updated = project.nodes.find(node => node.kind === 'passage')!;
  updated.lines.reverse();
  updated.lines[0].text = '修改后';
  preferences.blueprintDebug = false;
  await launcher.restart();
  assert.equal(sent[1].entryId, passage.id);
  assert.equal(sent[1].lineId, 'current');
  assert.equal(sent[1].blueprintDebug, false);
  assert.equal(sent[1].mode, 'embedded');
  assert.equal(preferences.mode, 'embedded');
  project = structuredClone(project);
  project.nodes.find(node => node.kind === 'passage')!.lines.shift();
  await launcher.restart();
  assert.equal(sent.length, 2);
  assert.match(notices.at(-1)!, /重新选择/);
  session.beginStop();
  await launcher.restart();
  assert.equal(sent[2].entryId, preferences.entryId);
  assert.equal(sent[2].lineId, undefined);
});

test('窗口被遮挡时可临时改在编辑器内重开，F5 保留本次模式，下一次试玩仍使用独立窗口', async () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, JSON.stringify({ engine: 'godot', mode: 'window' }));
  const origin = { entryId: passage.id, lineId: passage.lines[0].id, variables: { score: 4 } };
  const sent: PreviewOptions[] = [];
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async (_snapshot, options) => { sent.push(options!); return { ok: true, diagnostics: [], log: '' }; } },
    run: async (_label, task) => task(), getProject: () => project, prepare: source => source, flush: () => {},
    notify: () => {}, setRuntimeDiagnostics: () => {}, setLog: () => {}, setProblemsOpen: () => {}, handleResult: () => {},
  }, () => preferences);
  await launcher.start(origin);
  await launcher.restartEmbedded();
  await launcher.restart();
  await launcher.start();
  assert.deepEqual(sent.map(item => item.mode), ['window', 'embedded', 'embedded', 'window']);
  assert.deepEqual(sent[1], { ...sent[0], mode: 'embedded' });
  assert.deepEqual(sent[2], sent[1]);
  assert.equal(preferences.mode, 'window');
});

test('从本句启动失败保留定位诊断，切换窗口重试仍使用原句、测试值和最新断点', async () => {
  const { project, rootGraph, rootFirst } = createBlueprintDebugFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, JSON.stringify({ engine: 'godot', mode: 'embedded' }));
  const origin = { entryId: passage.id, lineId: passage.lines[0].id, variables: { payload: 4 } };
  const issue: Diagnostic = { severity: 'error', code: 'preview.godot.story', message: '台词素材缺失', nodeId: passage.id, lineId: origin.lineId };
  const diagnostics: Diagnostic[][] = [];
  const sent: PreviewOptions[] = [];
  const reports: string[] = [];
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async (_snapshot, options) => {
      sent.push(options!);
      if (sent.length === 1) return { ok: false, diagnostics: [issue], log: '启动失败' };
      return { ok: true, diagnostics: [], log: '' };
    } },
    run: async (_label, task) => task(), getProject: () => project, prepare: source => source, flush: () => {},
    notify: () => {}, setLog: () => {}, setProblemsOpen: open => assert.equal(open, false),
    setRuntimeDiagnostics: issues => { if (Array.isArray(issues)) diagnostics.push(issues); },
    handleResult: () => assert.fail('试玩页应保留失败位置'),
  }, () => preferences);
  await launcher.start(origin, result => reports.push(result.message));
  assert.equal(session.read().phase, 'failed');
  assert.equal(session.read().message, issue.message);
  assert.deepEqual(reports, [issue.message]);
  assert.deepEqual(diagnostics, [[], [issue]]);
  assert.deepEqual(sent, [previewRunOptions(preferences, origin)]);
  preferences.mode = 'window';
  preferences.blueprintBreakpoints = [{ graphId: rootGraph.id, nodeId: rootFirst.id }];
  await launcher.restart();
  assert.deepEqual(sent[1], { ...sent[0], mode: 'window', blueprintBreakpoints: preferences.blueprintBreakpoints });
  assert.equal(sent[1].lineId, origin.lineId);
  assert.deepEqual(sent[1].variables, origin.variables);
  assert.deepEqual(diagnostics.at(-1), []);
  assert.equal(session.read().phase, 'running');
  assert.equal(session.read().options.engine, 'godot');
});

test('标题受限时保留失败原因，可直接从本次作品的剧情入口试玩，下一次仍按偏好启动', async () => {
  const project = createProject();
  project.variables.push({ id: 'score', name: '积分', type: 'number', initial: 1, persistent: false });
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, JSON.stringify({ engine: 'renpy', mode: 'window' }));
  const sent: PreviewOptions[] = [];
  const issue: Diagnostic = { severity: 'error', code: 'preview.godot.startup', message: '标题缺少开始游戏按钮' };
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async (_snapshot, options) => {
      sent.push(options!);
      if (sent.length === 1) return { ok: false, diagnostics: [issue], log: '' };
      return { ok: true, diagnostics: [], log: '' };
    } },
    run: async (_label, task) => task(), getProject: () => project, prepare: source => source, flush: () => {},
    notify: () => {}, setRuntimeDiagnostics: () => {}, setLog: () => {}, setProblemsOpen: () => {}, handleResult: () => {},
  }, () => preferences);
  await launcher.start({ flowStart: 'title', variables: { score: 0 } });
  assert.equal(session.read().phase, 'failed');
  assert.equal(session.read().message, issue.message);
  assert.equal(sent.length, 1);
  await launcher.storyOnly();
  assert.deepEqual(sent[1], { ...sent[0], engine: 'godot', mode: 'window', entryId: project.entryId, flowStart: undefined });
  assert.deepEqual(sent[1].variables, { score: 0 });
  await launcher.start();
  assert.equal(sent[2].entryId, undefined);
  assert.deepEqual(sent[2].variables, {});
});

test('取消后迟到的启动失败只向旧调用者报告取消，不覆盖新会话和诊断', async () => {
  const project = createProject();
  const session = new PlaySession(project);
  const preferences = parsePreviewPreferences(project, null);
  const reports: string[] = [];
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async () => ({ ok: false, diagnostics: [], log: '旧失败' }) },
    run: async (_label, task) => task(), getProject: () => project, prepare: source => source, flush: () => {},
    notify: () => assert.fail('不应显示旧通知'), handleResult: () => assert.fail('不应覆盖当前诊断'),
    setRuntimeDiagnostics: () => {}, setLog: () => {}, setProblemsOpen: () => {},
  }, () => preferences);
  const pending = launcher.start(undefined, result => reports.push(result.status));
  session.beginStop();
  session.begin(project, project, previewRunOptions({ engine: 'godot' }));
  session.receive(phase('next', 'compiling'));
  await pending;
  assert.deepEqual(reports, ['cancelled']);
  assert.equal(session.read().sessionId, 'next');
  assert.equal(session.read().phase, 'compiling');
});

test('调试面板和画布共用回执屏障，确认早到或晚到都不会重复发命令', async () => {
  const { session } = startedSession();
  session.receive(packet('first', 1, 0));
  let sent = 0;
  const commands = new PreviewDebugCommands(session, async () => ({ revision: ++sent }), () => {});
  const request = { sessionId: 'first', action: 'pause' as const };
  const pending = commands.request(request);
  assert.equal(commands.waiting(session.read()), true);
  await assert.rejects(commands.request(request), /等待游戏确认/);
  await pending;
  assert.equal(sent, 1);
  assert.equal(commands.waiting(session.read()), true);
  session.receive(packet('first', 2, 1));
  assert.equal(commands.waiting(session.read()), false);
  const early = commands.request(request);
  session.receive(packet('first', 3, 2));
  assert.equal(commands.waiting(session.read()), true);
  await early;
  assert.equal(commands.waiting(session.read()), false);
  assert.equal(session.receive(packet('first', 2, 0)), false);
  assert.equal(commands.waiting(session.read()), false);
});

test('上一轮调试回执不能清掉新命令，发送失败可重试', async () => {
  const { session, begin } = startedSession();
  session.receive(packet('first', 1, 0));
  let attempts = 0;
  const commands = new PreviewDebugCommands(session, async () => {
    attempts++;
    if (attempts === 3) throw new Error('发送失败');
    return { revision: attempts };
  }, () => {});
  const old = commands.request({ sessionId: 'first', action: 'continue' });
  begin('second');
  session.receive(packet('second', 1, 0));
  const request = { sessionId: 'second', action: 'clear' as const };
  const current = commands.request(request);
  await assert.rejects(old, /调试会话已变化/);
  await current;
  assert.ok(commands.waiting(session.read()));
  session.receive(packet('second', 2, 2));
  await assert.rejects(commands.request(request), /发送失败/);
  assert.equal(commands.waiting(session.read()), false);
  assert.deepEqual(await commands.request(request), { revision: 4 });
});

test('AI 等待本轮运行状态，重启取消旧确认，停止失败保留原会话', async () => {
  const { session, begin } = startedSession();
  const sent: string[] = [];
  const controls = createPreviewControls(session, { controlPreview: async command => {
    sent.push(command);
    if (command === 'stop') throw new Error('窗口忙');
  } }, () => {});
  const old = controls.controlAi('pause');
  await Promise.resolve();
  assert.deepEqual(sent, ['pause']);
  begin('second');
  assert.equal((await old).status, 'cancelled');
  const pending = controls.controlAi('pause');
  await Promise.resolve();
  session.receive(phase('first', 'paused'));
  assert.equal(session.read().phase, 'running');
  session.receive(phase('second', 'paused'));
  assert.equal((await pending).status, 'completed');
  controls.back();
  assert.equal(session.read().open, false);
  assert.equal((await controls.stop()).status, 'failed');
  assert.equal(session.read().sessionId, 'second');
  assert.equal(session.read().open, true);
  assert.equal(session.read().phase, 'paused');
});

test('独立窗口被遮挡的提示跟随本次会话，暂停时保留，显示成功或重开后清除', () => {
  const { session, begin } = startedSession('window');
  const obscured = { ...phase('first', 'running'), mode: 'window' as const, windowObscured: true };
  session.receive(obscured);
  session.receive(phase('first', 'paused'));
  session.receive({ kind: 'position', sessionId: 'first', message: '', nodeId: 'opening' });
  assert.equal(session.read().windowObscured, true);
  session.receive({ ...obscured, phase: 'paused', windowObscured: false });
  assert.equal(session.read().phase, 'paused');
  assert.equal(session.read().windowObscured, false);
  session.receive(obscured);
  begin('second');
  assert.equal(session.receive(obscured), false);
  assert.equal(session.read().windowObscured, undefined);
  const embedded = startedSession('embedded').session;
  embedded.receive(obscured);
  assert.equal(embedded.read().windowObscured, undefined);
});

test('显示独立游戏窗口保留暂停状态，显示失败提供原因，旧窗口响应不打扰新会话', async () => {
  const { session, begin } = startedSession('window');
  session.receive(phase('first', 'paused'));
  const sent: string[] = [], notifications: string[] = [];
  const controls = createPreviewControls(session, { controlPreview: async command => {
    sent.push(command);
    if (sent.length === 2) throw new Error('请按 Alt+Tab 选择试玩窗口。');
    if (sent.length === 3) { begin('next'); throw new Error('已停止'); }
  } }, text => notifications.push(text));
  assert.equal(await controls.focus(), undefined);
  assert.equal(session.read().phase, 'paused');
  assert.equal(await controls.focus(), '请按 Alt+Tab 选择试玩窗口。');
  assert.equal(session.read().phase, 'paused');
  assert.equal(await controls.focus(), undefined);
  assert.equal(session.read().sessionId, 'next');
  assert.deepEqual(sent, ['focus', 'focus', 'focus']);
  assert.deepEqual(notifications, ['请按 Alt+Tab 选择试玩窗口。']);
});

test('继续试玩与显示独立窗口共用进行中的请求，成功后清除上次失败提示', async () => {
  const { session } = startedSession('window');
  session.receive(phase('first', 'paused'));
  const sent: string[] = [], notifications: string[] = [];
  let finish!: () => void;
  const controls = createPreviewControls(session, { controlPreview: async command => {
    sent.push(command);
    if (command === 'resume') session.receive(phase('first', 'running'));
    else if (sent.length === 1) throw new Error('画面被挡住了');
    else await new Promise<void>(resolve => { finish = resolve; });
  } }, text => notifications.push(text));
  await controls.focus();
  assert.deepEqual(session.read().windowRequest, { pending: false, problem: '画面被挡住了' });
  const resuming = controls.resume();
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(session.read().windowRequest, { pending: true });
  await controls.focus();
  assert.deepEqual(sent, ['focus', 'resume', 'focus']);
  finish();
  await resuming;
  assert.equal(session.read().windowRequest, undefined);
  assert.equal(session.read().phase, 'running');
  assert.deepEqual(notifications, ['画面被挡住了']);
});

test('返回编辑后再打开同一会话，迟到的窗口失败不覆盖本次显示结果', async () => {
  const { session } = startedSession('window');
  session.receive(phase('first', 'paused'));
  let fail!: (error: Error) => void;
  const controls = createPreviewControls(session, { controlPreview: async command => {
    if (command === 'focus' && !fail) await new Promise<void>((_resolve, reject) => { fail = reject; });
  } }, message => assert.fail(message));
  const before = controls.focus();
  controls.back();
  session.show(true);
  assert.equal(session.read().windowRequest, undefined);
  await controls.focus();
  fail(new Error('旧窗口失败'));
  assert.equal(await before, undefined);
  assert.equal(session.read().windowRequest, undefined);
});

test('返回编辑暂停并保留位置，停止期间切换会话不恢复旧窗口', async () => {
  const { session, begin } = startedSession();
  const sent: string[] = [];
  const controls = createPreviewControls(session, { controlPreview: async command => {
    sent.push(command);
    if (command === 'stop') throw new Error('旧窗口已关闭');
  } }, () => {});
  session.receive({ kind: 'position', sessionId: 'first', lineId: 'selected', message: '' });
  controls.back();
  assert.equal(session.read().open, false);
  assert.equal(session.read().position?.lineId, 'selected');
  session.receive(phase('first', 'paused'));
  await controls.resume();
  assert.deepEqual(sent, ['pause', 'resume', 'focus']);
  const stop = controls.stop();
  begin('second');
  assert.equal((await stop).status, 'cancelled');
  assert.equal(session.read().sessionId, 'second');
  assert.equal(session.read().phase, 'running');
});

test('断点继续只发送一次，迟到的回执不能覆盖后来的手动暂停', async () => {
  const { session } = startedSession('window');
  session.receive(phase('first', 'paused'));
  session.receive(packet('first', 1, 0));
  const sent: string[] = [];
  let acknowledge!: () => void;
  const controls = createPreviewControls(session, {
    controlPreview: async command => { sent.push(command); },
    controlBlueprintDebug: async request => {
      sent.push(request.action);
      await new Promise<void>(resolve => { acknowledge = resolve; });
      return { revision: 1 };
    },
  }, () => {});
  const resume = controls.resume();
  session.receive(phase('first', 'running'));
  await controls.pause();
  session.receive(phase('first', 'paused'));
  acknowledge();
  await resume;
  assert.deepEqual(sent, ['continue', 'pause']);
  assert.equal(session.read().phase, 'paused');
});

test('等待断点继续回执时返回编辑，不再恢复游戏或抢回焦点', async () => {
  const { session } = startedSession();
  session.receive(phase('first', 'paused'));
  session.receive(packet('first', 1, 0));
  const sent: string[] = [];
  const controls = createPreviewControls(session, {
    controlPreview: async command => { sent.push(command); },
    controlBlueprintDebug: async request => { sent.push(request.action); return { revision: 1 }; },
  }, () => {});
  const resume = controls.resume();
  controls.back();
  await resume;
  assert.deepEqual(sent, ['continue', 'pause']);
  assert.equal(session.read().open, false);
});

test('内嵌阅读状态可先于首帧到达，不能抢绑启动、修改阶段或覆盖状态消息', () => {
  const project = createProject();
  const session = new PlaySession(project);
  const revision = session.begin(project, project, previewRunOptions({ engine: 'godot', mode: 'embedded' }));
  session.setViewportVisible(revision, true);
  const early = readingEvent('first', { mode: 'auto' });
  assert.equal(session.receive(early), false);
  assert.equal(session.receive({ ...early, phase: 'compiling' }), false);
  assert.equal(session.receive(phase('first', 'compiling')), true);
  session.receive(phase('first', 'starting'));
  assert.equal(session.receive(early), true);
  assert.equal(session.read().message, 'starting');
  assert.equal(session.read().phase, 'starting');
  assert.equal(previewReading(session.read()), undefined);
  assert.equal(session.receive(restartEvent('first')), false);
  session.ready();
  assert.equal(session.read().firstFramePending, true);
  assert.equal(canControlReading(session.read(), 'clean'), false);
  assert.equal(session.receive(restartEvent('first')), false);
  session.receive({ ...phase('first', 'running'), firstFramePending: false });
  assert.equal(previewReading(session.read())?.mode, 'auto');
  const render = () => renderToStaticMarkup(createElement(PreviewReadingControls, { state: session.read(), onRequest: async () => {} }));
  for (const menu of ['title', 'slots'] as const) {
    assert.equal(session.receive(readingEvent('first', { menu, canSlots: true, canLoad: true })), true);
    assert.equal(canControlReading(session.read(), 'slots'), true);
    assert.equal(canControlReading(session.read(), 'load'), menu === 'title');
    assert.deepEqual([...render().matchAll(/data-action="(\w+)"/g)].map(match => match[1]), menu === 'title' ? ['load', 'slots'] : ['slots']);
    assert.match(render(), menu === 'title' ? /读快存/ : /关闭存读档/);
    for (const action of ['history', 'clean', 'save', 'auto'] as const) assert.equal(canControlReading(session.read(), action), false);
  }
  assert.ok(session.receive(readingEvent('first', { menu: 'title', canSlots: true, canLoad: false })));
  assert.doesNotMatch(render(), /读快存/);
  assert.ok(session.receive(readingEvent('first', { menu: 'confirmation', canSlots: true, canLoad: true, canBack: true })));
  assert.match(render(), /请在游戏画面中确认或取消/);
  assert.doesNotMatch(render(), /<button|Esc/);
  for (const action of ['slots', 'load', 'history', 'back', 'auto', 'skip', 'save', 'clean'] as const) assert.equal(canControlReading(session.read(), action), false);
  assert.ok(session.receive(readingEvent('first', { menu: 'uiWait', canSlots: true, canLoad: true, canBack: true, canSave: true })));
  assert.match(render(), /按钮操作等待中.*Esc 取消/);
  assert.doesNotMatch(render(), /<button|Esc 返回/);
  for (const canSkip of [true, false]) {
    assert.ok(session.receive(readingEvent('first', { menu: 'startup', canSkip, canSlots: false })));
    assert.match(render(), canSkip ? /空格跳过当前步骤/ : /启动流程播放中/);
    assert.doesNotMatch(render(), /<button|Esc/);
    for (const action of ['slots', 'load', 'history', 'back', 'auto', 'skip', 'save', 'clean'] as const) assert.equal(canControlReading(session.read(), action), false);
    assert.ok(session.receive(readingEvent('first', { menu: 'startupPage', canSkip, canSlots: false })));
    assert.match(render(), canSkip ? /空格跳过当前页面/ : /开场页面/);
    assert.doesNotMatch(render(), /<button|点击游戏画面|Esc/);
    for (const action of ['slots', 'load', 'history', 'back', 'auto', 'skip', 'save', 'clean'] as const) assert.equal(canControlReading(session.read(), action), false);
  }
  for (const action of ['slots', 'load', 'history', 'back', 'auto', 'skip', 'save', 'clean'] as const) assert.equal(canControlReading(session.read(), action), false);
  for (const [menu, label] of [['gallery', '图片收藏'], ['preferences', '游戏设置'], ['flowchart', '剧情流程图'], ['ending', '游戏结束']] as const) {
    assert.ok(session.receive(readingEvent('first', { menu, canSlots: true, canLoad: true, canBack: true, canSkip: true })));
    const controls = render();
    assert.ok(controls.includes(label) && controls.includes('Esc'));
    assert.doesNotMatch(controls, /<button/);
    for (const action of ['slots', 'load', 'history', 'back', 'auto', 'skip', 'save', 'clean'] as const) {
      assert.equal(canControlReading(session.read(), action), false, `${menu}/${action}`);
    }
  }
  const current = session.read();
  const invalid: RuntimeEvent[] = [
    { ...early, reading: { ...early.reading!, menu: 'unknown' } as unknown as PreviewReadingState },
    { ...early, sessionId: 'unknown' }, { ...early, engine: 'renpy' } as unknown as RuntimeEvent, { ...early, mode: 'window' }, { ...early, kind: 'position' },
    { ...early, phase: 'idle' }, { ...early, restartRequested: true }, { ...early, returnToEditor: true },
    { ...early, reading: { ...early.reading!, canSave: 'yes' } as unknown as PreviewReadingState },
    { ...early, reading: { ...early.reading!, unexpected: true } as PreviewReadingState },
    { ...early, reading: { ...early.reading!, mode: 'invalid' } as unknown as PreviewReadingState },
    { ...restartEvent('first'), restartRequested: false }, { ...restartEvent('first'), phase: 'paused' },
  ];
  for (const event of invalid) assert.equal(session.receive(event), false);
  assert.equal(session.read(), current);
  session.fail('试玩失败');
  assert.equal(session.read().reading, undefined);
  assert.equal(session.receive(early), false);
  assert.equal(session.receive(restartEvent('first')), false);
});

test('独立窗口只接收本会话的阅读状态，首帧后可用编辑器按钮，快捷键由游戏窗口处理', async () => {
  const project = createProject();
  const session = new PlaySession(project);
  const sent: PreviewReadingRequest[] = [];
  const controls = createPreviewControls(session, { controlPreviewReading: async request => { sent.push(request); } }, () => {});
  const send = (action: PreviewReadingRequest['action']) => controls.controlReading({ sessionId: 'first', action });
  const render = () => renderToStaticMarkup(createElement(PreviewReadingControls, { state: session.read(), onRequest: controls.controlReading }));
  const reading: RuntimeEvent = { ...readingEvent('first', { canSlots: true, canBack: true, canLoad: true, canSkip: true }), mode: 'window' };
  session.begin(project, project, previewRunOptions({ mode: 'window' }));
  assert.equal(session.receive(reading), false);
  session.receive(phase('first', 'compiling'));
  assert.equal(session.receive(reading), true);
  session.ready();
  assert.equal(render(), '');
  await send('clean');
  assert.equal(sent.length, 0);
  session.receive({ ...phase('first', 'running'), mode: 'window', firstFramePending: false });
  const current = session.read();
  assert.equal(current.viewportVisible, undefined);
  assert.equal(session.receive(readingEvent('first')), false);
  assert.equal(session.receive({ ...reading, mode: undefined }), false);
  assert.equal(session.receive({ ...reading, sessionId: 'old' }), false);
  assert.equal(session.receive({ ...reading, restartRequested: true }), false);
  for (const mode of previewModes) {
    assert.equal(session.receive({ ...restartEvent('first'), mode }), false);
  }
  assert.equal(session.takeRestartRequest('first'), false);
  assert.equal(session.read(), current);
  const html = render();
  assert.match(html, /aria-label="阅读控制"/);
  assert.doesNotMatch(html, /aria-keyshortcuts|<kbd/);
  const actions = ['back', 'history', 'auto', 'skip', 'save', 'load', 'slots', 'clean'] as const;
  assert.deepEqual([...html.matchAll(/data-action="(\w+)"/g)].map(match => match[1]), actions);
  await controls.controlReading({ sessionId: 'old', action: 'clean' });
  for (const action of actions) await send(action);
  assert.deepEqual(sent, actions.map(action => ({ sessionId: 'first', action })));
  session.receive({ ...reading, reading: { ...reading.reading!, clean: true } });
  assert.match(render(), /aria-label="纯净模式"[^>]*aria-pressed="true"/);
  session.receive(phase('first', 'paused'));
  await send('save');
  session.receive(phase('first', 'running'));
  session.receive(packet('first', 1, 0));
  await send('load');
  await send('clean');
  controls.back();
  await send('clean');
  assert.equal(render(), '');
  assert.deepEqual(sent.map(request => request.action), [...actions, 'clean']);
  session.receive(phase('first', 'idle'));
  assert.equal(session.receive(reading), false);
});

test('阅读控制沿用当前会话能力，回包前不切换，暂停或断点仅允许纯净模式', async () => {
  const { session } = startedSession('embedded');
  const sent: PreviewReadingRequest[] = [];
  const controls = createPreviewControls(session, { controlPreviewReading: async request => { sent.push(request); } }, () => {});
  const send = (action: PreviewReadingRequest['action']) => controls.controlReading({ sessionId: 'first', action });
  const render = () => renderToStaticMarkup(createElement(PreviewReadingControls, { state: session.read(), onRequest: controls.controlReading }));
  session.receive(readingEvent('first'));
  assert.equal(render(), '');
  await send('auto');
  session.setViewportVisible(session.read().revision, true);
  const initial = render();
  assert.match(initial, /aria-label="阅读控制"/);
  assert.equal(initial.match(/<button /g)?.length, 7);
  assert.match(initial, /aria-label="回退"[^>]*aria-keyshortcuts="Backspace"[^>]*disabled/);
  assert.match(initial, /aria-label="自动"[^>]*aria-pressed="false"/);
  for (const action of ['back', 'load', 'skip'] as const) await send(action);
  await controls.controlReading({ sessionId: 'old', action: 'auto' });
  await send('unknown' as PreviewReadingRequest['action']);
  await send('auto');
  assert.deepEqual(sent, [{ sessionId: 'first', action: 'auto' }]);
  assert.equal(render(), initial);
  const enabled = { canBack: true, canLoad: true, canSkip: true };
  session.receive(readingEvent('first', { ...enabled, mode: 'auto' }));
  assert.match(render(), /aria-label="自动"[^>]*aria-pressed="true"/);
  await send('skip');
  session.receive(readingEvent('first', { ...enabled, mode: 'skip' }));
  assert.match(render(), /aria-label="快进"[^>]*aria-pressed="true"/);
  assert.match(render(), /aria-label="自动"[^>]*aria-pressed="false"/);
  for (const action of ['back', 'save', 'load'] as const) await send(action);
  session.receive(phase('first', 'paused'));
  for (const action of ['back', 'load', 'save', 'auto', 'skip', 'clean'] as const) await send(action);
  assert.equal(render().match(/disabled=""/g)?.length, 6);
  session.receive(phase('first', 'running'));
  session.receive(packet('first', 1, 0));
  for (const action of ['back', 'load', 'save', 'auto', 'skip', 'clean'] as const) await send(action);
  session.receive(readingEvent('first', { ...enabled, clean: true }));
  assert.match(render(), /aria-label="纯净模式"[^>]*aria-pressed="true"/);
  assert.deepEqual(sent.map(request => request.action), ['auto', 'skip', 'back', 'save', 'load', 'clean', 'clean']);
  controls.back();
  await send('clean');
  assert.equal(sent.length, 7);
  assert.equal(render(), '');
});

test('连续快存和回退按确认顺序执行，重复操作、失败和过期请求不会多退一步', async () => {
  for (const result of ['ok', 'failed', 'switched', 'paused', 'advanced'] as const) {
    const { session, begin } = startedSession('embedded');
    session.setViewportVisible(session.read().revision, true);
    session.receive(readingEvent('first', { canBack: true, canLoad: true }));
    const sent: string[] = [], notices: string[] = [];
    let confirm!: () => void;
    const saved = new Promise<void>(resolve => { confirm = resolve; });
    const controls = createPreviewControls(session, { controlPreviewReading: async request => {
      sent.push(request.action);
      if (request.action === 'save') {
        await saved;
        if (result === 'failed') throw new Error('快存失败');
      }
    } }, message => notices.push(message));
    const send = (action: PreviewReadingRequest['action']) => controls.controlReading({ sessionId: 'first', action });
    const pending = send('save');
    await send('save');
    await send('back');
    await send('back');
    assert.deepEqual(sent, ['save']);
    if (result === 'switched') begin('second');
    if (result === 'paused') session.receive(phase('first', 'paused'));
    if (result === 'advanced') {
      const passage = session.read().project.nodes.find(node => node.kind === 'passage')!;
      assert.ok(session.receive({ kind: 'position', message: '', sessionId: 'first', engine: 'godot', mode: 'embedded', nodeId: passage.id, lineId: passage.lines[0].id }));
    }
    confirm();
    await pending;
    assert.deepEqual(sent, result === 'ok' ? ['save', 'back'] : ['save']);
    assert.equal(notices.length, result === 'failed' ? 1 : 0);
  }
});

test('阅读请求隔离跨会话迟到的错误，失败后可直接重试并等游戏回包', async () => {
  const { session, begin } = startedSession('embedded');
  const notices: string[] = [], sent: PreviewReadingRequest[] = [];
  const rejectors: ((error: Error) => void)[] = [];
  const controls = createPreviewControls(session, { controlPreviewReading: request => {
    sent.push(request);
    return new Promise<void>((_resolve, reject) => rejectors.push(reject));
  } }, message => notices.push(message));
  const send = (sessionId: string) => controls.controlReading({ sessionId, action: 'auto' });
  const first = session.read().revision;
  session.setViewportVisible(first, true);
  session.receive(readingEvent('first'));
  const old = send('first');
  await send('first');
  begin('second');
  session.setViewportVisible(session.read().revision, true);
  session.receive(readingEvent('second'));
  session.setViewportVisible(first, false);
  const current = send('second');
  rejectors[0](new Error('旧失败'));
  await old;
  assert.deepEqual(notices, []);
  await send('second');
  assert.equal(sent.length, 2);
  rejectors[1](new Error('请重试'));
  await current;
  assert.match(notices[0], /请重试/);
  const retry = send('second');
  assert.equal(sent.length, 3);
  session.receive(readingEvent('second', { mode: 'auto' }));
  rejectors[2](new Error('过期失败'));
  await retry;
  assert.equal(notices.length, 1);
  assert.equal(previewReading(session.read())?.mode, 'auto');
  const beforeBack = send('second');
  controls.back();
  await controls.resume();
  session.setViewportVisible(session.read().revision, true);
  const resumed = send('second');
  assert.equal(sent.length, 5);
  rejectors[3](new Error('返回编辑前的错误'));
  await beforeBack;
  assert.equal(notices.length, 1);
  rejectors[4](new Error('恢复后的错误'));
  await resumed;
  assert.match(notices[1], /恢复后的错误/);
});

test('画面被遮挡、返回编辑和会话切换都会丢弃原生 F5，恢复后只消费当前请求一次', () => {
  const { session, begin } = startedSession('embedded');
  const first = session.read().revision;
  const restart = restartEvent('first');
  assert.equal(session.receive(restart), false);
  session.setViewportVisible(first, true);
  assert.equal(session.receive(restart), true);
  assert.equal(session.receive(restart), false);
  session.setViewportVisible(first, false);
  session.setViewportVisible(first, true);
  assert.equal(session.takeRestartRequest('first'), false);
  assert.equal(session.receive(restart), true);
  session.show(false);
  assert.equal(session.takeRestartRequest('first'), false);
  assert.equal(session.receive(restart), false);
  session.show(true);
  session.setViewportVisible(first, true);
  assert.equal(session.receive(restart), true);
  begin('second');
  session.setViewportVisible(session.read().revision, true);
  assert.equal(session.receive(restart), false);
  assert.equal(session.receive(readingEvent('first')), false);
  session.receive(phase('second', 'paused'));
  assert.equal(session.receive(restartEvent('second')), true);
  assert.equal(session.takeRestartRequest('first'), false);
  assert.equal(session.takeRestartRequest('second'), true);
  assert.equal(session.takeRestartRequest('second'), false);
});

test('原生 F5 从本次台词起点及测试变量重跑，读取最新编辑内容而非旧快照', async () => {
  const source = createProject();
  const passage = source.nodes.find(node => node.kind === 'passage')!;
  const origin = { entryId: passage.id, lineId: passage.lines[0].id, variables: { score: 5 } };
  const preferences = parsePreviewPreferences(source, JSON.stringify({ engine: 'godot', mode: 'embedded' }));
  const session = new PlaySession(source);
  const revision = session.begin(source, source, previewRunOptions(preferences, origin));
  session.receive(phase('first', 'compiling'));
  session.receive({ ...phase('first', 'running'), firstFramePending: false });
  session.setViewportVisible(revision, true);
  session.receive(readingEvent('first', { canLoad: true }));
  const updated = structuredClone(source);
  updated.nodes.find(node => node.kind === 'passage')!.lines[0].text = '最新对白';
  const sent: PreviewOptions[] = [];
  const launcher = createPreviewLauncher(session, {
    studio: { preview: async (snapshot, options) => {
      assert.equal(snapshot, updated);
      sent.push(options!);
      return { ok: true, diagnostics: [], log: '' };
    } },
    run: async (_label, task) => task(), getProject: () => updated, prepare: source => source, flush: () => {},
    notify: () => {}, setRuntimeDiagnostics: () => {}, setLog: () => {}, setProblemsOpen: () => {}, handleResult: () => {},
  }, () => preferences);
  assert.equal(session.receive(restartEvent('first')), true);
  const requested = session.read().restartRequested;
  if (requested && session.takeRestartRequest(requested)) await launcher.restart();
  assert.deepEqual(sent, [previewRunOptions(preferences, origin)]);
  assert.equal(session.read().project, updated);
  assert.equal(session.read().reading, undefined);
  assert.equal(session.receive(restartEvent('first')), false);
});

test('回顾中只允许关闭回顾，手动暂停及断点不会被回顾请求解除', () => {
  const { session } = startedSession('embedded');
  session.setViewportVisible(session.read().revision, true);
  session.receive(readingEvent('first', { canLoad: true }));
  assert.equal(canControlReading(session.read(), 'history'), true);
  session.receive(phase('first', 'paused'));
  assert.equal(canControlReading(session.read(), 'history'), false);
  session.receive(readingEvent('first', { reviewing: true, canLoad: true }));
  assert.equal(canControlReading(session.read(), 'history'), true);
  for (const action of ['back', 'load', 'save', 'auto', 'skip', 'clean'] as const) assert.equal(canControlReading(session.read(), action), false);
  const html = renderToStaticMarkup(createElement(PreviewReadingControls, { state: session.read(), onRequest: async () => {} }));
  assert.match(html, /aria-label="回顾"[^>]*aria-pressed="true"/);
  assert.equal(html.match(/disabled=""/g)?.length, 6);
  session.receive(packet('first', 1, 0));
  assert.equal(canControlReading(session.read(), 'history'), false);
});

test('阅读快捷键匹配游戏原键位，不接管组合键、长按或输入法事件', () => {
  const keyEvent = { key: 'a', keyCode: 65, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, repeat: false, defaultPrevented: false };
  for (const [key, action] of Object.entries({ Backspace: 'back', l: 'history', a: 'auto', S: 'skip', F2: 'save', F3: 'load', F4: 'slots', F8: 'clean' })) {
    assert.equal(readingShortcut({ ...keyEvent, key }), action);
  }
  const escape = { ...keyEvent, key: 'Escape', keyCode: 27 };
  assert.equal(readingShortcut(escape), undefined);
  assert.equal(readingShortcut(escape, true), 'history');
  assert.equal(readingShortcut({ ...escape, isComposing: true }, true), undefined);
  assert.equal(readingShortcut({ ...escape, shiftKey: true }, true), undefined);
  for (const overrides of [{ key: 'F5' }, { key: 'F6' }, { key: 's', ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true },
    { repeat: true }, { keyCode: 229 }, { isComposing: true }, { defaultPrevented: true }]) {
    assert.equal(readingShortcut({ ...keyEvent, ...overrides }), undefined);
  }
});
