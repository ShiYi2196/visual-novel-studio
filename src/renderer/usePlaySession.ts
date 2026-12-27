import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react';
import type { AiEditorReporter, AiEditorResult } from '../core/ai-editor-commands';
import type { PreviewMode, PreviewReadingRequest, RunResult, StudioBridge } from '../core/bridge';
import { uniqueDiagnostics } from '../core/diagnostic-location';
import { errorMessage } from '../core/error-message';
import type { Diagnostic, Project } from '../core/model';
import { previewInteractionProblem, previewLocation, previewRunOptions, type PreviewStart } from '../core/preview-origin';
import { controlAiPreview } from './ai-preview-control';
import { canControlReading, displayedPreviewOptions, PlaySession, previewActive, previewLineStart, previewReading, previewRunning, previewWaiting } from './PlaySession';
import { usePreviewDebug } from './usePreviewDebug';
import { usePreviewPreferences, type PreviewSettings } from './usePreviewPreferences';

interface PreviewHost {
  studio: StudioBridge;
  getProject: () => Project;
  prepare: (source: Project) => Project | undefined;
  flush: () => void;
  run: (label: string, task: () => Promise<void>, report?: AiEditorReporter) => Promise<void>;
  notify: (message: string) => void;
  handleResult: (result: RunResult, success: string) => void;
  setRuntimeDiagnostics: Dispatch<SetStateAction<Diagnostic[]>>;
  setLog: Dispatch<SetStateAction<string>>;
  setProblemsOpen: Dispatch<SetStateAction<boolean>>;
}

function usePreviewEvents(session: PlaySession, { studio, notify, setLog, setProblemsOpen, setRuntimeDiagnostics }: PreviewHost) {
  useEffect(() => {
    const unsubscribe = studio.onRuntimeEvent(event => {
      if (!session.receive(event)) return;
      if (event.kind === 'preview') {
        if (!event.returnToEditor && (event.phase === 'running' || event.phase === 'paused' || event.phase === 'idle')) notify(event.message);
        return;
      }
      if (event.kind === 'position' || event.kind === 'blueprintDebug') return;
      if (event.kind === 'diagnostics') {
        setRuntimeDiagnostics(previous => uniqueDiagnostics([...previous, ...(event.diagnostics ?? [])]));
        if (!session.read().open) setProblemsOpen(true);
      }
      if (event.message.trim()) setLog(previous => `${previous}\n${event.message}`.trim());
      if (event.kind === 'exit') notify(event.code ? `试玩已结束，退出代码 ${event.code}` : '试玩已结束');
    });
    return () => {
      unsubscribe();
      session.reset(session.read().source);
    };
  }, [session, studio, notify, setLog, setProblemsOpen, setRuntimeDiagnostics]);
}

export function createPreviewControls(session: PlaySession, bridge: Pick<StudioBridge, 'controlPreview' | 'controlPreviewReading' | 'controlBlueprintDebug' | 'setPreviewViewport'>, notify: PreviewHost['notify']) {
  let pendingResume: { revision: number } | undefined;
  type ReadingTicket = { revision: number; action: PreviewReadingRequest['action']; next?: PreviewReadingRequest & { nodeId?: string; lineId?: string } };
  let pendingReading: ReadingTicket | undefined;
  const controlReading = async ({ sessionId, action }: PreviewReadingRequest): Promise<void> => {
    const state = session.read();
    if (!bridge.controlPreviewReading || state.sessionId !== sessionId || !canControlReading(state, action)) return;
    if (pendingReading?.revision === state.revision) {
      if (pendingReading.action !== action) pendingReading.next ??= { sessionId, action, nodeId: state.position?.nodeId, lineId: state.position?.lineId };
      return;
    }
    const ticket: ReadingTicket = { revision: state.revision, action };
    pendingReading = ticket;
    try {
      await bridge.controlPreviewReading({ sessionId, action });
      const current = session.read();
      if (pendingReading === ticket && ticket.next && current.revision === ticket.revision
        && current.position?.nodeId === ticket.next.nodeId && current.position?.lineId === ticket.next.lineId) {
        pendingReading = undefined;
        await controlReading(ticket.next);
      }
    } catch (error) {
      const current = session.read();
      if (pendingReading === ticket && current.revision === ticket.revision && current.sessionId === sessionId
        && previewReading(current) === state.reading && canControlReading(current, action)) {
        notify(`阅读操作失败：${errorMessage(error)}`);
      }
    } finally {
      if (pendingReading === ticket) pendingReading = undefined;
    }
  };
  const stop = async (quiet = false): Promise<AiEditorResult> => {
    pendingResume = undefined;
    pendingReading = undefined;
    const previous = session.beginStop();
    const { revision } = session.read();
    const cancelled = { status: 'cancelled', message: '试玩会话已切换。' } as const;
    try {
      await bridge.controlPreview?.('stop');
      if (session.read().revision !== revision) return cancelled;
      if (!quiet) notify('试玩已停止，已返回编辑');
      return { status: 'completed', message: '试玩已停止。' };
    } catch (error) {
      if (session.read().revision !== revision) return cancelled;
      if (previewActive(previous.phase)) session.restoreAfterStopFailure(previous);
      const message = `停止试玩失败：${errorMessage(error)}`;
      notify(message);
      return { status: 'failed', message };
    }
  };
  const focus = async () => {
    const state = session.read();
    if (!state.open || !previewRunning(state.phase) || state.windowRequest?.pending) return;
    const request = state.options.mode === 'window' ? { pending: true } : undefined;
    if (request) session.setWindowRequest(request);
    let problem: string | undefined;
    try {
      if (request && !bridge.controlPreview) throw new Error('当前环境无法切换游戏窗口。');
      await bridge.controlPreview?.('focus');
    } catch (error) {
      problem = errorMessage(error);
    }
    const current = session.read();
    if (current.revision !== state.revision || !current.open || current.windowRequest !== request) return;
    if (request) session.setWindowRequest(problem ? { pending: false, problem } : undefined);
    if (problem) notify(problem);
    return problem;
  };
  const send = async (command: 'pause' | 'resume') => {
    const { debug } = session.read();
    if (command === 'resume' && debug?.phase === 'paused' && bridge.controlBlueprintDebug) {
      await bridge.controlBlueprintDebug({ sessionId: debug.sessionId, action: 'continue' });
      return;
    }
    await bridge.controlPreview?.(command);
  };
  const control = async (command: 'pause' | 'resume') => {
    const { revision, phase } = session.read();
    if (!previewRunning(phase)) return;
    if (command === 'pause') pendingResume = undefined;
    const resume = command === 'resume' ? { revision } : undefined;
    if (resume) {
      if (pendingResume?.revision === revision) return;
      pendingResume = resume;
      session.show(true);
    }
    try {
      await send(command);
      const current = session.read();
      if (resume && pendingResume === resume && current.revision === revision) await focus();
    } catch (error) {
      if (session.read().revision === revision && (!resume || pendingResume === resume)) {
        notify(errorMessage(error));
      }
    } finally {
      if (resume && pendingResume === resume) pendingResume = undefined;
    }
  };
  const controlAi = (command: 'pause' | 'resume') => {
    const { phase, revision } = session.read();
    return controlAiPreview({
      controlPreview: bridge.controlPreview && (() => session.read().revision === revision ? send(command) : Promise.resolve()),
      onRuntimeEvent: listener => session.subscribe(() => {
        const current = session.read();
        if (current.revision !== revision) listener({ kind: 'preview', phase: 'idle', message: '' });
        else if (current.phase !== phase) listener({ kind: 'preview', phase: current.phase, message: current.message });
      }),
    }, phase, command);
  };
  const back = () => {
    const { phase, open, revision } = session.read();
    if (!open) return;
    if (previewWaiting(phase)) { void stop(); return; }
    const resuming = pendingResume?.revision === revision;
    pendingResume = undefined;
    pendingReading = undefined;
    session.show(false);
    if (phase === 'running' || resuming) void control('pause');
  };
  const pause = () => control(session.read().phase === 'paused' ? 'resume' : 'pause');
  const leaveProject = async () => {
    await bridge.setPreviewViewport?.({ x: 0, y: 0, width: 0, height: 0, visible: false });
    return (await stop(true)).status === 'completed';
  };
  return { back, stop: () => stop(), leaveProject, controlAi, controlReading, pause, focus, resume: () => control('resume') };
}

type LaunchHost = Omit<PreviewHost, 'studio'> & { studio: Pick<StudioBridge, 'preview'> };

export function createPreviewLauncher(session: PlaySession, host: LaunchHost, read: () => PreviewSettings['values']) {
  const { getProject, studio, notify } = host;
  const start = (origin?: PreviewStart, report?: AiEditorReporter, mode?: PreviewMode) => host.run('启动试玩', async () => {
    host.flush();
    const source = getProject();
    const project = host.prepare(source);
    if (!project) { report?.({ status: 'failed', message: '文本存在错误，无法继续试玩。' }); return; }
    const saved = read();
    const selected = previewRunOptions({ ...saved, mode: mode ?? saved.mode }, origin);
    const issue = previewInteractionProblem(project, selected);
    if (issue) {
      notify(issue);
      report?.({ status: 'failed', message: issue });
      return;
    }
    if (selected.lineId && !previewLineStart(project, selected.entryId, selected.lineId)) {
      const message = '这句剧情已修改或删除，请重新选择要试玩的台词。';
      notify(message);
      report?.({ status: 'failed', message });
      return;
    }
    const revision = session.begin(source, project, selected);
    const cancelled = () => report?.({ status: 'cancelled', message: '试玩启动已取消。' });
    host.setRuntimeDiagnostics([]);
    host.setLog('');
    host.setProblemsOpen(false);
    let result: RunResult;
    try { result = await studio.preview(project, selected); }
    catch (error) {
      if (session.read().revision !== revision) return cancelled();
      session.fail(errorMessage(error));
      throw error;
    }
    if (session.read().revision !== revision) return cancelled();
    if (result.cancelled) { session.reset(source); return cancelled(); }
    if (result.ok) {
      session.ready();
      const current = session.read();
      report?.(current.phase === 'failed' ? { status: 'failed', message: current.message } : { status: 'completed', message: '试玩已启动。' });
      return;
    }
    const errors = result.diagnostics.filter(issue => issue.severity === 'error').map(issue => issue.message);
    const message = errors[0] || result.diagnostics[0]?.message || result.log || '试玩未能启动';
    session.fail(message);
    if (session.read().open) {
      host.setRuntimeDiagnostics(result.diagnostics);
      host.setLog(result.log);
      notify('试玩未能启动，可在试玩页查看问题。');
    } else host.handleResult(result, '试玩已启动');
    report?.({ status: 'failed', message: (errors.join('；') || message).slice(0, 6000) });
  }, report);
  const restart = () => {
    const current = session.read();
    if (!current.open && !previewActive(current.phase)) return start();
    return start(current.options, undefined, previewActive(current.phase) ? current.options.mode : undefined);
  };
  const restartEmbedded = () => {
    const current = session.read();
    if (current.open && previewRunning(current.phase) && current.options.mode === 'window') {
      return start(current.options, undefined, 'embedded');
    }
  };
  const storyOnly = () => {
    const { project, options } = session.read();
    return start({ entryId: project.entryId, variables: options.variables });
  };
  return { start, restart, restartEmbedded, storyOnly };
}

export function usePlaySession(host: PreviewHost) {
  const { studio, getProject, notify } = host;
  const [session] = useState(() => new PlaySession(getProject()));
  const state = useSyncExternalStore(session.subscribe, session.read);
  const preferences = usePreviewPreferences();
  const { load, read, update, values } = preferences;
  const settings: PreviewSettings = { values, update };
  const adopt = useCallback((project: Project) => {
    session.reset(project);
    load(project);
  }, [session, load]);
  usePreviewEvents(session, host);
  const { controller, bridge } = usePreviewDebug(session, state, studio, getProject, preferences);
  const controls = useMemo(() => createPreviewControls(session, bridge, notify), [session, bridge, notify]);
  const launcher = createPreviewLauncher(session, host, read);
  const active = previewActive(state.phase);
  const options = displayedPreviewOptions(state, values);
  const shortcut = (key: 'F5' | 'F6', shift: boolean) => {
    if (key === 'F6') { if (!shift) void controls.pause(); }
    else if (shift) { if (previewActive(session.read().phase)) void controls.stop(); }
    else void launcher.restart();
  };
  return {
    ...controls, ...launcher, state, settings, options, active, bridge, controller, adopt, shortcut,
    modified: active && state.source !== getProject(),
    location: state.position && previewLocation(state.project, state.position),
    isCurrent: (sessionId: string) => session.read().sessionId === sessionId,
    toggleVariable: session.toggleVariable,
    setViewportVisible: session.setViewportVisible,
    takeEditRequest: (sessionId: string) => session.takeEditRequest(sessionId),
    takeRestartRequest: (sessionId: string) => session.takeRestartRequest(sessionId),
    observation: { projectId: state.project.id, active: previewRunning(state.phase), receivedAt: state.sampleTime, values: state.position?.variables },
  };
}

export type PlaySessionControls = ReturnType<typeof usePlaySession>;
