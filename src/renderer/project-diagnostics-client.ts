import type { ProjectDiagnosticsRequest, ProjectDiagnosticsResponse } from '../core/editor-diagnostics';
import { errorMessage } from '../core/error-message';
import type { Diagnostic, Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { projectSnapshotUpdate } from '../core/project-snapshot-update';

export interface ProjectDiagnosticsWorker {
  onmessage: ((event: MessageEvent<ProjectDiagnosticsResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(request: ProjectDiagnosticsRequest): void;
  terminate(): void;
}

export interface ProjectDiagnosticsOptions {
  sessionKey?: string | number;
  verifiedText?: boolean;
}

export interface ProjectDiagnosticsState {
  source: Project;
  issues: Diagnostic[];
  initialized: boolean;
  error?: string;
}

export type ProjectDiagnosticsCheck =
  | { kind: 'checked'; issues: Diagnostic[] }
  | { kind: 'cancelled' }
  | { kind: 'error'; error: string };

interface DiagnosticsTarget {
  source: Project;
  revision: number;
  sessionKey: string | number;
  verifiedText: boolean;
}

const debounceMs = 150;
const responseTimeoutMs = 60_000;

export class ProjectDiagnosticsClient {
  private worker?: ProjectDiagnosticsWorker;
  private base?: DiagnosticsTarget;
  private inFlight?: DiagnosticsTarget;
  private latest?: DiagnosticsTarget;
  private awaiting?: { promise: Promise<ProjectDiagnosticsCheck>; finish: (result: ProjectDiagnosticsCheck) => void };
  private timer?: ReturnType<typeof setTimeout>;
  private responseTimer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private attemptedRevision = 0;
  private disposed = false;
  private state: ProjectDiagnosticsState;

  constructor(initial: Project, private readonly createWorker: () => ProjectDiagnosticsWorker,
    private readonly publish: (state: ProjectDiagnosticsState) => void) {
    this.state = { source: initial, issues: [], initialized: false };
  }

  update(source: Project, ready: boolean, { sessionKey = source.id, verifiedText = false }: ProjectDiagnosticsOptions = {}) {
    if (this.disposed) return;
    const previous = this.latest;
    if (!ready) {
      this.finishCheck({ kind: 'cancelled' });
      this.clearTimer();
      this.stopWorker();
      this.latest = undefined;
      if (previous) this.setState({ source, issues: [], initialized: false });
      return;
    }
    if (previous?.source === source && previous.sessionKey === sessionKey && previous.verifiedText === verifiedText) return;
    this.finishCheck({ kind: 'cancelled' });
    this.latest = { source, sessionKey, verifiedText, revision: ++this.revision };
    if (previous && (previous.sessionKey !== sessionKey || previous.source.id !== source.id)) {
      this.stopWorker();
      this.setState({ source, issues: [], initialized: false });
    }
    this.clearTimer();
    this.timer = setTimeout(() => { this.timer = undefined; this.sendLatest(); }, debounceMs);
  }

  checkNow(source: Project, sessionKey: string | number = source.id): Promise<ProjectDiagnosticsCheck> {
    const target = this.latest;
    if (this.disposed || !target || target.source !== source || target.sessionKey !== sessionKey) return Promise.resolve({ kind: 'cancelled' });
    if (this.awaiting) return this.awaiting.promise;
    if (this.attemptedRevision === target.revision && this.inFlight !== target) this.latest = { ...target, revision: ++this.revision };
    let finish!: (result: ProjectDiagnosticsCheck) => void;
    const promise = new Promise<ProjectDiagnosticsCheck>(resolve => { finish = resolve; });
    this.awaiting = { promise, finish };
    if (this.state.initialized || this.state.error) this.setState({ ...this.state, initialized: false, error: undefined });
    this.clearTimer();
    this.sendLatest();
    return promise;
  }

  retry() {
    const target = this.latest;
    if (target && this.state.error) void this.checkNow(target.source, target.sessionKey);
  }

  dispose() {
    this.disposed = true;
    this.finishCheck({ kind: 'cancelled' });
    this.clearTimer();
    this.stopWorker();
    this.latest = undefined;
  }

  private finishCheck(result: ProjectDiagnosticsCheck) {
    const awaiting = this.awaiting;
    this.awaiting = undefined;
    awaiting?.finish(result);
  }

  private setState(state: ProjectDiagnosticsState) {
    this.state = state;
    this.publish(state);
  }

  private clearTimer() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private stopWorker() {
    const worker = this.worker;
    this.worker = undefined;
    this.inFlight = undefined;
    this.base = undefined;
    this.clearResponseTimer();
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  private clearResponseTimer() {
    if (this.responseTimer !== undefined) clearTimeout(this.responseTimer);
    this.responseTimer = undefined;
  }

  private openWorker() {
    const worker = this.createWorker();
    this.worker = worker;
    worker.onmessage = event => {
      if (this.worker === worker) this.receive(event.data);
    };
    worker.onerror = event => {
      if (this.worker !== worker) return;
      event.preventDefault();
      this.fail(this.inFlight ?? this.latest, event.message || '无法加载或运行后台检查。');
    };
    worker.onmessageerror = () => {
      if (this.worker === worker) this.fail(this.inFlight ?? this.latest, '后台检查结果无法读取。');
    };
    return worker;
  }

  private sendLatest() {
    const target = this.latest;
    if (!target || this.timer !== undefined || this.inFlight || this.attemptedRevision === target.revision) return;
    this.attemptedRevision = target.revision;
    try {
      const worker = this.worker ?? this.openWorker();
      const { revision, source, verifiedText } = target;
      const base = this.base;
      const request: ProjectDiagnosticsRequest = base
        ? { kind: 'update', revision, verifiedText, baseRevision: base.revision, update: projectSnapshotUpdate(base.source, source) }
        : { kind: 'reset', revision, verifiedText, project: source };
      this.inFlight = target;
      this.responseTimer = setTimeout(() => this.fail(target, '作品后台检查超时，请重试。'), responseTimeoutMs);
      worker.postMessage(request);
    } catch (error) {
      this.fail(target, errorMessage(error) || '无法启动后台检查。');
    }
  }

  private receive(response: ProjectDiagnosticsResponse) {
    const completed = this.inFlight;
    if (!completed || completed.revision !== response.revision) return;
    if (response.kind === 'error') {
      this.fail(completed, response.error);
      return;
    }
    this.base = completed;
    this.inFlight = undefined;
    this.clearResponseTimer();
    if (completed === this.latest) {
      const issues = sameProjectValue(this.state.issues, response.issues) ? this.state.issues : response.issues;
      this.setState({ source: completed.source, issues, initialized: true });
      this.finishCheck({ kind: 'checked', issues });
    }
    this.sendLatest();
  }

  private fail(target: DiagnosticsTarget | undefined, error: string) {
    this.stopWorker();
    if (target && target === this.latest) {
      this.setState({ ...this.state, error });
      this.finishCheck({ kind: 'error', error });
    } else this.sendLatest();
  }
}
