import { uniqueDiagnostics } from './diagnostic-location';
import { errorMessage } from './error-message';
import type { Diagnostic, Project } from './model';
import { applyProjectSnapshotUpdate, type ProjectSnapshotUpdate } from './project-snapshot-update';
import { createTextScriptReader, type TextScriptReader } from './text-script-cache';
import { applyTextScript, projectToText } from './text-script';
import { validateProject } from './validate';

export type ProjectDiagnosticsRequest = { revision: number; verifiedText: boolean } & (
  | { kind: 'reset'; project: Project }
  | { kind: 'update'; baseRevision: number; update: ProjectSnapshotUpdate | undefined }
);

export type ProjectDiagnosticsResponse =
  | { kind: 'checked'; revision: number; issues: Diagnostic[] }
  | { kind: 'error'; revision: number; error: string };

export function editorDiagnostics(project: Project, read: TextScriptReader = applyTextScript, verifiedText = false): Diagnostic[] {
  if (project.scriptText && !verifiedText) {
    const parsed = read(project, project.scriptText.content, project.scriptText.sourceName);
    if (parsed.issues.some(issue => issue.severity === 'error') || projectToText(parsed.project) !== projectToText(project)) {
      return uniqueDiagnostics([...parsed.issues, ...validateProject(parsed.project)]);
    }
  }
  return uniqueDiagnostics(validateProject(project));
}

export function createProjectDiagnosticsResponder(): (request: ProjectDiagnosticsRequest) => ProjectDiagnosticsResponse {
  let base: { project: Project; revision: number } | undefined;
  let read = createTextScriptReader();
  return request => {
    const { revision } = request;
    try {
      let project: Project;
      if (request.kind === 'reset') {
        read = createTextScriptReader();
        project = request.project;
      } else {
        if (!base || base.revision !== request.baseRevision || request.baseRevision >= revision) throw new Error('后台检查的工程版本不同步。');
        project = applyProjectSnapshotUpdate(base.project, request.update);
      }
      const issues = editorDiagnostics(project, read, request.verifiedText);
      base = { project, revision };
      return { kind: 'checked', revision, issues };
    } catch (error) {
      base = undefined;
      read = createTextScriptReader();
      return { kind: 'error', revision, error: errorMessage(error) || '后台检查未能完成。' };
    }
  };
}
