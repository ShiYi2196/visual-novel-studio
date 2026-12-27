import type { ProjectDiskRevision, ProjectSession } from '../core/bridge';
import { relocateProjectAssets, type AssetRelocation } from '../core/asset-relocation';
import type { ExtensionEditGuard, ExtensionEditOptions } from '../core/extension-edit-guard';
import type { Project } from '../core/model';
import { parseRecoveryProjectData } from '../core/project-draft-schema';
import { requireProjectFormat, withAuthorWorkflowFormat, withStoredTextFormat } from '../core/project-format';
import { sameProjectValue, shareProjectBranches, singleProjectChange } from '../core/project-history';
import { mutateProject } from '../core/project-mutation';
import { currentScriptText } from '../core/script-text';
import { assertProjectUiObjects } from '../core/ui-authored-objects';
import { withUiEditFormat } from './project-history-format';
import { relocatedSavePoint, type ProjectSavePoint } from './project-save-point';

type HistoryScope = 'export';
export type CommitOptions = { separate?: boolean; scope?: HistoryScope; storyEdit?: 'performance' } & ExtensionEditOptions;
type Entry = { project: Project; scope?: HistoryScope };
type Edit = (draft: Project, before: Project) => void;
type Gesture = { before: Project; past: Entry[]; future: Entry[]; label?: string };

export class ProjectEditHistory {
  private past: Entry[] = [];
  private future: Entry[] = [];
  private last?: { label: string; time: number; field?: string; scope?: HistoryScope };
  private gesture?: Gesture;
  private savePoint: ProjectSavePoint;
  revision = 0;

  constructor(public project: Project, public extensionEditGuard: ExtensionEditGuard, private changed: () => void) {
    this.savePoint = { project };
  }

  get dirty() { return this.project !== this.savePoint.project; }
  get hasSavePoint() { return this.savePoint.project !== null; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  undoRestoresEditorPage(id: string) {
    if (this.project.editorPages?.some(page => page.id === id)) return;
    return this.past.at(-1)?.project.editorPages?.find(page => page.id === id);
  }
  getProject = () => this.project;
  isDirty = () => this.dirty;

  private publish(next: Project) {
    this.project = next;
    this.revision++;
    this.changed();
    return next;
  }

  readonly numericEdit = {
    begin: () => {
      this.gesture ??= { before: this.project, past: [...this.past], future: [...this.future] };
    },
    finish: (cancel = false) => {
      const gesture = this.gesture;
      this.gesture = undefined;
      if (!gesture || gesture.label === undefined) return;
      this.last = undefined;
      if (cancel || sameProjectValue(gesture.before, this.project)) {
        this.past = gesture.past;
        this.future = gesture.future;
        this.publish(gesture.before);
      }
    },
  };

  checkpoint = () => { this.numericEdit.finish(); this.last = undefined; };

  private record(label: string, next: Project, field?: string, options?: CommitOptions, gesture?: Gesture) {
    const now = Date.now();
    const split = gesture ? gesture.label === undefined : options?.separate || !this.last || this.last.label !== label
      || this.last.scope !== options?.scope || this.last.field !== field || now - this.last.time > 700;
    if (split) {
      this.past.push({ project: this.project, scope: options?.scope });
      if (this.past.length > 100) this.past.shift();
    }
    if (gesture) gesture.label = label;
    this.last = options?.separate ? undefined : { label, field, time: now, scope: options?.scope };
    this.future = [];
    return this.publish(next);
  }

  private accept(label: string, prepared: Project, options?: CommitOptions, ui = false) {
    const before = this.project;
    const shared = shareProjectBranches(before, prepared);
    assertProjectUiObjects(shared, before);
    const next = ui ? withUiEditFormat(before, shared) : withAuthorWorkflowFormat(shared, before);
    if (next === before || sameProjectValue(before, next)) return before;
    if (!options?.bypassExtensionEditGuard && !this.extensionEditGuard.allow(before, next)) return false;
    return this.record(label, next, singleProjectChange(before, next), options, ui ? this.gesture : undefined);
  }

  commitPrepared = (label: string, prepare: (before: Project) => Project | undefined, options?: CommitOptions) => {
    this.numericEdit.finish();
    const prepared = prepare(this.project);
    return prepared ? this.accept(label, prepared, options) : this.project;
  };

  commit = (label: string, edit: Edit, options?: CommitOptions) =>
    this.commitPrepared(label, before => mutateProject(before, edit), options);

  commitUi = (label: string, edit: Edit, options?: CommitOptions) => {
    if (options?.separate || this.gesture?.label !== undefined && this.gesture.label !== label) this.numericEdit.finish();
    return this.accept(label, mutateProject(this.project, edit), options, true);
  };

  commitText = (label: string, content: string) => {
    this.numericEdit.finish();
    if (this.project.scriptText?.content === content) return this.project;
    return this.record(label, withStoredTextFormat({ ...this.project, scriptText: currentScriptText(content, this.project.scriptText?.sourceName) }), 'scriptText.content');
  };

  private step(direction: 'undo' | 'redo', scope?: HistoryScope) {
    this.checkpoint();
    const from = direction === 'undo' ? this.past : this.future;
    const to = direction === 'undo' ? this.future : this.past;
    const entry = from.at(-1);
    if (!entry || scope && entry.scope !== scope) return;
    from.pop();
    to.push({ project: this.project, scope: entry.scope });
    this.publish(entry.project);
  }

  undo = (scope?: HistoryScope) => this.step('undo', scope);
  redo = (scope?: HistoryScope) => this.step('redo', scope);

  reset = (next: Project, saved = true, disk?: ProjectDiskRevision | null) => {
    this.extensionEditGuard.reset();
    this.gesture = undefined;
    this.last = undefined;
    this.past = []; this.future = [];
    this.revision = 0;
    this.project = next;
    this.savePoint = { project: saved ? next : null, sha256: disk?.sha256 };
    this.changed();
  };

  adoptSession = (session: ProjectSession) => {
    let working = session.project, previous = session.recoveryUndo, notice = session.compatibilityNotice;
    if (previous && previous.project.id !== working.id) {
      previous = undefined;
      notice = [notice, '恢复前的版本属于其他作品，不可撤销到该版本。'].filter(Boolean).join('\n');
    }
    if (previous) {
      this.reset(previous.project, !!session.path && !previous.dirty, session.diskRevision);
      working = shareProjectBranches(previous.project, working);
      if (!sameProjectValue(working, previous.project)) this.record('恢复未保存的修改', working, undefined, { separate: true });
    } else this.reset(working, !!session.path && (!session.recovered || session.recoveredProjectDirty === false), session.diskRevision);
    return { project: this.project, notice };
  };

  markSaved = (snapshot: Project, disk?: ProjectDiskRevision | null) => {
    this.savePoint = { project: snapshot, sha256: disk?.sha256 };
    this.changed();
  };

  acceptRelocation = (submitted: Project, session: ProjectSession) => {
    this.savePoint = relocatedSavePoint(this.savePoint, submitted, session);
    this.changed();
  };

  acceptAssetRelocations = (snapshot: Project, relocations: AssetRelocation[] = [], minimumFormat?: Project['schemaVersion']) => {
    const cache = new Map<Project, Project>();
    const remap = (value: Project) => {
      const cached = cache.get(value);
      if (cached) return cached;
      let next = relocateProjectAssets(value, relocations);
      if (minimumFormat !== undefined && next.schemaVersion < minimumFormat) { next = { ...next }; requireProjectFormat(next, minimumFormat); }
      cache.set(value, next);
      return next;
    };
    const remapEntry = (entry: Entry) => ({ ...entry, project: remap(entry.project) });
    this.past = this.past.map(remapEntry); this.future = this.future.map(remapEntry);
    if (this.gesture) this.gesture = { ...this.gesture, before: remap(this.gesture.before), past: this.gesture.past.map(remapEntry), future: this.gesture.future.map(remapEntry) };
    const current = remap(this.project);
    if (current !== this.project) this.publish(current);
    return remap(snapshot);
  };
}
