import assert from 'node:assert/strict';
import test from 'node:test';
import { uniqueDiagnostics } from '../src/core/diagnostic-location';
import { createProjectDiagnosticsResponder, editorDiagnostics, type ProjectDiagnosticsResponse } from '../src/core/editor-diagnostics';
import { createProject, type Project } from '../src/core/model';
import { projectSnapshotUpdate } from '../src/core/project-snapshot-update';
import { currentScriptText } from '../src/core/script-text';
import { createTextScriptReader } from '../src/core/text-script-cache';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';

function synchronousIssues(project: Project) {
  const parsed = project.scriptText && applyTextScript(project, project.scriptText.content, project.scriptText.sourceName);
  const draft = parsed && (parsed.issues.some(issue => issue.severity === 'error') || projectToText(parsed.project) !== projectToText(project)) ? parsed : undefined;
  return uniqueDiagnostics([...(draft?.issues ?? []), ...validateProject(draft?.project ?? project)]);
}

function assertChecked(response: ProjectDiagnosticsResponse, revision: number, project: Project) {
  assert.deepEqual(response, { kind: 'checked', revision, issues: synchronousIssues(project) });
}

test('worker diagnostics match the synchronous check for structured projects and text drafts in both directions', () => {
  const base = applyTextScript(createProject(), '#章节: 一\n#小章节: 一节\n#段落: 第一段\n旁白：旧正文。').project;
  const committed = { ...base, scriptText: currentScriptText(projectToText(base), '剧本.txt') };
  const invalid = { ...committed, entryId: 'missing_entry', scriptText: undefined };
  const draft = { ...committed, scriptText: currentScriptText(committed.scriptText.content + '\n@不存在的指令：错误', '剧本.txt') };
  const repaired = { ...committed, scriptText: currentScriptText(committed.scriptText.content.replace('旧正文。', '新正文。'), '剧本.txt') };
  const worker = createProjectDiagnosticsResponder(), prior = structuredClone(committed);
  assertChecked(worker({ kind: 'reset', revision: 1, verifiedText: false, project: structuredClone(invalid) }), 1, invalid);
  assert.ok(synchronousIssues(invalid).some(issue => issue.code === 'missing-entry'));
  for (const [index, [before, next]] of [[invalid, committed], [committed, draft], [draft, repaired], [repaired, committed]].entries()) {
    const revision = index + 2;
    const update = structuredClone(projectSnapshotUpdate(before, next));
    assertChecked(worker({ kind: 'update', baseRevision: revision - 1, revision, verifiedText: false, update }), revision, next);
  }
  assert.ok(synchronousIssues(draft).some(issue => issue.sourceLine && issue.message.includes('不存在的指令')));
  assert.deepEqual(committed, prior);
});

test('a verified structured snapshot uses the original fast path without reading text', () => {
  const project = createProject();
  project.scriptText = currentScriptText('@坏指令：这里只测试跳过');
  const read = createTextScriptReader(() => { throw new Error('不应读取已确认的文本'); });
  assert.deepEqual(editorDiagnostics(project, read, true), uniqueDiagnostics(validateProject(project)));
});

test('a missing dialogue speaker remains visible even when generated text falls back to narration', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].speakerId = 'deleted_character';
  const issue = editorDiagnostics(project).find(item => item.message === '对白角色不存在。');
  assert.ok(issue);
  assert.equal(issue.nodeId, passage.id);
  assert.equal(issue.lineId, passage.lines[0].id);
  const projected = applyTextScript(project, projectToText(project));
  assert.equal(projected.project.nodes.find(node => node.id === passage.id && node.kind === 'passage')?.kind, 'passage');
  assert.equal(validateProject(projected.project).some(item => item.message === '对白角色不存在。'), false);
  const worker = createProjectDiagnosticsResponder();
  assertChecked(worker({ kind: 'reset', revision: 1, verifiedText: false, project: structuredClone(project) }), 1, project);
});

test('bad base revisions and validation failures produce errors and require a fresh snapshot', () => {
  const base = createProject(), worker = createProjectDiagnosticsResponder();
  assert.equal(worker({ kind: 'update', revision: 2, baseRevision: 1, verifiedText: false, update: undefined }).kind, 'error');
  assertChecked(worker({ kind: 'reset', revision: 3, verifiedText: false, project: base }), 3, base);
  const malformed = { ...base, nodes: null } as unknown as Project;
  const failure = worker({ kind: 'update', revision: 4, baseRevision: 3, verifiedText: false, update: projectSnapshotUpdate(base, malformed) });
  assert.equal(failure.kind, 'error');
  assert.equal(worker({ kind: 'update', revision: 5, baseRevision: 3, verifiedText: false, update: undefined }).kind, 'error');
  assertChecked(worker({ kind: 'reset', revision: 6, verifiedText: false, project: base }), 6, base);
});
