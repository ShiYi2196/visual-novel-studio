import { useCallback, useMemo, useReducer } from 'react';
import { blueprintDebugBreakpointProblem } from '../core/blueprint-debug';
import type { StudioBridge } from '../core/bridge';
import { errorMessage } from '../core/error-message';
import type { Project } from '../core/model';
import type { BlueprintDebugController } from './BlueprintDebugContext';
import { previewActive, type PlaySession, type PlaySessionState } from './PlaySession';
import type { usePreviewPreferences } from './usePreviewPreferences';

type DebugControl = NonNullable<StudioBridge['controlBlueprintDebug']>;
type DebugTicket = { sessionId: string; revision: number; receipt?: number };

function liveSnapshot(state: PlaySessionState) {
  return previewActive(state.phase) && state.debug?.sessionId === state.sessionId ? state.debug : undefined;
}

export class PreviewDebugCommands {
  private pending?: DebugTicket;

  constructor(private readonly session: PlaySession, private readonly send: DebugControl, private readonly changed: () => void) {}

  waiting(state: PlaySessionState) {
    const snapshot = liveSnapshot(state), ticket = this.pending;
    return !!snapshot && ticket?.sessionId === snapshot.sessionId && ticket.revision === state.revision
      && (ticket.receipt === undefined || snapshot.acknowledgement < ticket.receipt);
  }

  request: DebugControl = async request => {
    const state = this.session.read();
    if (liveSnapshot(state)?.sessionId !== request.sessionId) throw new Error('调试会话已变化，请重新选择当前试玩。');
    if (this.waiting(state)) throw new Error('等待游戏确认上一条调试命令，请稍后再试。');
    const ticket: DebugTicket = { sessionId: request.sessionId, revision: state.revision };
    this.pending = ticket;
    this.changed();
    try {
      const receipt = await this.send(request);
      const current = this.session.read();
      if (current.revision !== ticket.revision || liveSnapshot(current)?.sessionId !== ticket.sessionId) {
        throw new Error('调试会话已变化，未将旧命令结果应用到当前试玩。');
      }
      ticket.receipt = receipt.revision;
      return receipt;
    } finally {
      if (this.pending === ticket) {
        if (ticket.receipt === undefined) this.pending = undefined;
        if (this.session.read().revision === ticket.revision) this.changed();
      }
    }
  };
}

export function usePreviewDebug(session: PlaySession, state: PlaySessionState, studio: StudioBridge, getProject: () => Project, preferences: ReturnType<typeof usePreviewPreferences>) {
  const [, changed] = useReducer((revision: number) => revision + 1, 0);
  const commands = useMemo(() => studio.controlBlueprintDebug && new PreviewDebugCommands(session, studio.controlBlueprintDebug, changed), [session, studio]);
  const bridge = useMemo(() => ({ ...studio, controlBlueprintDebug: commands?.request }), [studio, commands]);
  const { read, update, values: { blueprintDebug: enabled, blueprintBreakpoints: points } } = preferences;
  const toggleBreakpoint = useCallback<BlueprintDebugController['toggleBreakpoint']>(async (graphId, nodeId) => {
    const project = getProject(), before = session.read(), point = { graphId, nodeId };
    const saved = read().blueprintBreakpoints;
    const existing = saved.some(item => item.graphId === graphId && item.nodeId === nodeId);
    if (!existing) {
      const problem = blueprintDebugBreakpointProblem(project, point);
      if (problem) return { ok: false, message: problem };
    }
    const next = existing ? saved.filter(item => item.graphId !== graphId || item.nodeId !== nodeId) : [...saved, point];
    if (next.length > 512) return { ok: false, message: '最多保留 512 个断点。' };
    const sessionId = commands && before.project.id === project.id ? liveSnapshot(before)?.sessionId : undefined;
    try {
      if (sessionId && commands) await commands.request({ sessionId, action: 'breakpoints', breakpoints: next });
      const current = session.read();
      if (current.revision !== before.revision || project.id !== getProject().id || sessionId && liveSnapshot(current)?.sessionId !== sessionId) {
        return { ok: false, message: '工程或调试会话已切换，未改写当前本机断点设置。' };
      }
      update({ blueprintBreakpoints: next });
      return { ok: true, message: sessionId ? '断点已同步到本次试玩，并保存到本机试玩设置。' : '断点已保存到本机试玩设置，下次重新运行生效。' };
    } catch (error) { return { ok: false, message: errorMessage(error) }; }
  }, [session, getProject, commands, read, update]);
  const live = !!commands && !!liveSnapshot(state) && state.project.id === getProject().id;
  const waiting = live && !!commands?.waiting(state);
  const controller = useMemo<BlueprintDebugController>(() => ({
    enabled, live, waiting, compiledProject: state.project, snapshot: state.debug, points, toggleBreakpoint,
  }), [enabled, live, waiting, state.project, state.debug, points, toggleBreakpoint]);
  return { bridge, controller };
}
