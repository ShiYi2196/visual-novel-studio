import { mergeBlueprintDebugPacket, type BlueprintDebugSnapshot } from '../core/blueprint-debug';
import type { PreviewOptions, PreviewPhase, PreviewReadingAction, PreviewReadingState, RuntimeEvent } from '../core/bridge';
import type { Diagnostic, Project } from '../core/model';
import { isPreviewEngine } from '../core/preview-engines';
import { previewLocation, previewRunOptions, type PreviewStart } from '../core/preview-origin';
import { previewReadingState, readingActionEnabled } from '../core/preview-reading';
import { createPreviewVariableWatch, observePreviewVariables, togglePreviewVariable, type PreviewVariableWatch } from '../core/preview-variable-watch';

export type PlayOptions = ReturnType<typeof previewRunOptions>;
export interface PlaySessionState {
  revision: number;
  sessionId?: string;
  source: Project;
  project: Project;
  options: PlayOptions;
  open: boolean;
  phase: PreviewPhase;
  message: string;
  firstFramePending: boolean;
  position?: RuntimeEvent;
  variableWatch: PreviewVariableWatch;
  sampleTime?: number;
  debug?: BlueprintDebugSnapshot;
  editRequested?: string;
  restartRequested?: string;
  viewportVisible?: boolean;
  windowObscured?: boolean;
  windowRequest?: { pending: boolean; problem?: string };
  reading?: PreviewReadingState;
}

const startPhase = 'compiling';

export function previewLineStart(project: Project, nodeId?: string, lineId?: string) {
  if (!nodeId || !lineId) return;
  const location = previewLocation(project, { nodeId, lineId });
  if (!location?.line) return;
  const start: PreviewStart = { entryId: location.node.id, lineId: location.line.id, variables: {} };
  return { start, label: location.label };
}

export function previewWaiting(phase: PreviewPhase) {
  return phase === 'compiling' || phase === 'starting';
}

export function previewRunning(phase: PreviewPhase) {
  return phase === 'running' || phase === 'paused';
}

export function previewActive(phase: PreviewPhase) {
  return previewWaiting(phase) || previewRunning(phase);
}

function liveGameScreen(state: PlaySessionState) {
  return state.open && !!state.sessionId && !state.editRequested && previewRunning(state.phase) && !state.firstFramePending
    && (state.options.mode === 'window' || !!state.viewportVisible);
}

export function previewReading(state: PlaySessionState) {
  return liveGameScreen(state) && !state.restartRequested ? state.reading : undefined;
}

export function canControlReading(state: PlaySessionState, action: PreviewReadingAction) {
  const reading = previewReading(state);
  return !!reading && readingActionEnabled(reading, action, { paused: state.phase !== 'running', debugPaused: state.debug?.phase === 'paused' });
}

export function displayedPreviewOptions(state: PlaySessionState, preferences: PreviewOptions) {
  if (previewActive(state.phase)) return state.options;
  return previewRunOptions(preferences, state.open ? state.options : undefined);
}

export function canStartStoryOnly(options: PreviewOptions, diagnostics: Diagnostic[]) {
  return !options.entryId && diagnostics.length > 0 && diagnostics.every(issue => issue.code === 'preview.godot.startup');
}

function idleSession(project: Project, revision: number): PlaySessionState {
  return {
    project, source: project, revision, options: previewRunOptions({}), open: false,
    phase: 'idle', message: '', firstFramePending: false, variableWatch: createPreviewVariableWatch(project, {}),
  };
}

export class PlaySession {
  private state: PlaySessionState;
  private readonly boundIds = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(project: Project) {
    this.state = idleSession(project, 0);
  }

  read = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(next: PlaySessionState) {
    this.state = next;
    for (const listener of this.listeners) listener();
  }

  reset(project: Project) {
    this.publish(idleSession(project, this.state.revision + 1));
  }

  begin(source: Project, project: Project, options: PlayOptions) {
    const revision = this.state.revision + 1;
    this.publish({
      source, project, revision, options, open: true, phase: startPhase,
      message: '正在准备 Godot 试玩和所需素材…', firstFramePending: false, variableWatch: createPreviewVariableWatch(project, options),
    });
    return revision;
  }

  show(open: boolean) {
    this.publish({ ...this.state, open, viewportVisible: open && this.state.viewportVisible,
      windowRequest: open ? this.state.windowRequest : undefined, editRequested: undefined, restartRequested: undefined });
  }

  setWindowRequest(request?: PlaySessionState['windowRequest']) {
    const state = this.state;
    if (state.options.mode !== 'window' || !state.open || !previewRunning(state.phase)) return;
    this.publish({ ...state, windowObscured: false, windowRequest: request });
  }

  toggleVariable = (revision: number, variableId: string) => {
    const state = this.state;
    if (revision !== state.revision || !state.open) return;
    const variableWatch = togglePreviewVariable(state.variableWatch, variableId);
    if (variableWatch !== state.variableWatch) this.publish({ ...state, variableWatch });
  };

  setViewportVisible = (revision: number, visible: boolean) => {
    const state = this.state;
    if (revision !== state.revision || state.options.mode !== 'embedded' || !state.open || !previewActive(state.phase) || !!state.viewportVisible === visible) return;
    this.publish({ ...state, viewportVisible: visible, restartRequested: undefined });
  };

  takeEditRequest(sessionId: string) {
    if (!this.state.open || this.state.sessionId !== sessionId || this.state.editRequested !== sessionId) return false;
    this.publish({ ...this.state, editRequested: undefined });
    return true;
  }

  takeRestartRequest(sessionId: string) {
    const state = this.state;
    if (state.options.mode !== 'embedded' || state.sessionId !== sessionId || state.restartRequested !== sessionId) return false;
    this.publish({ ...state, restartRequested: undefined });
    return liveGameScreen(state);
  }

  ready() {
    if (previewWaiting(this.state.phase)) this.publish({ ...this.state, phase: 'running' });
  }

  fail(message: string) {
    this.publish({ ...this.state, phase: 'failed', message, firstFramePending: false,
      editRequested: undefined, restartRequested: undefined, viewportVisible: false, reading: undefined, windowRequest: undefined });
  }

  beginStop() {
    const previous = this.state;
    this.reset(previous.source);
    return previous;
  }

  restoreAfterStopFailure(previous: PlaySessionState) {
    this.publish({ ...previous, revision: this.state.revision, open: true, viewportVisible: false,
      editRequested: undefined, restartRequested: undefined, windowRequest: undefined });
  }

  receive(event: RuntimeEvent) {
    const state = this.state;
    if (event.engine !== undefined && !isPreviewEngine(event.engine)) return false;
    if (event.reading !== undefined || event.restartRequested !== undefined) {
      if (event.kind !== 'preview' || event.phase !== undefined || event.returnToEditor || (event.mode ?? 'embedded') !== state.options.mode
        || !event.sessionId || event.sessionId !== state.sessionId || !previewActive(state.phase)) return false;
      if (event.reading !== undefined) {
        if (event.restartRequested !== undefined) return false;
        const reading = previewReadingState.safeParse(event.reading);
        if (!reading.success) return false;
        this.publish({ ...state, reading: reading.data });
      } else {
        if (state.options.mode !== 'embedded' || event.restartRequested !== true || !liveGameScreen(state) || state.restartRequested) return false;
        this.publish({ ...state, restartRequested: event.sessionId });
      }
      return true;
    }
    if (event.mode !== undefined && event.mode !== state.options.mode) return false;
    const output = event.kind === 'diagnostics' || event.kind === 'log';
    if (!event.sessionId) return output && !event.engine && !state.sessionId;
    if (!state.sessionId) {
      if (event.kind !== 'preview' || state.phase !== startPhase || event.phase !== startPhase
        || !event.engine || this.boundIds.has(event.sessionId)) return false;
      this.boundIds.add(event.sessionId);
      this.publish({ ...state, sessionId: event.sessionId, message: event.message, firstFramePending: event.firstFramePending ?? true });
      return true;
    }
    if (state.sessionId !== event.sessionId) return false;
    if (output) return true;
    if (!previewActive(state.phase)) return false;
    if (event.kind === 'position') {
      const variableWatch = observePreviewVariables(state.variableWatch, state.project, event);
      this.publish({ ...state, position: event, sampleTime: Date.now(), variableWatch });
    } else if (event.kind === 'blueprintDebug') {
      const packet = event.blueprintDebug;
      if (!packet || packet.sessionId !== state.sessionId || state.options.blueprintDebug === false) return false;
      const debug = mergeBlueprintDebugPacket(state.debug, packet);
      if (debug === state.debug) return false;
      this.publish({ ...state, debug });
    } else if (event.kind === 'exit' || event.phase === 'idle') {
      this.reset(state.source);
    } else if (event.returnToEditor) {
      if (!state.open || !previewRunning(state.phase)) return false;
      this.publish({ ...state, editRequested: event.sessionId, restartRequested: undefined, phase: event.phase === 'paused' ? 'paused' : state.phase });
    } else if (event.phase === 'failed') {
      this.fail(event.message);
    } else {
      if (event.phase === startPhase || event.phase && previewWaiting(event.phase) && previewRunning(state.phase)) return false;
      const windowObscured = event.kind === 'preview' && event.mode === 'window'
        ? event.windowObscured ?? state.windowObscured : state.windowObscured;
      this.publish({ ...state, phase: event.phase ?? state.phase, message: event.message, windowObscured, firstFramePending: event.firstFramePending ?? state.firstFramePending });
    }
    return true;
  }
}
