import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProjectSession } from '../src/core/bridge';
import { createProject, type Project } from '../src/core/model';
import { relocatedSavePoint } from '../src/renderer/project-save-point';

const originalHash = '1'.repeat(64), otherHash = '2'.repeat(64);
function session(project: Project, dirty: boolean, sha256?: string): ProjectSession {
  return { project: structuredClone(project), path: 'moved/project.vns.json', recovered: true, recoveredProjectDirty: dirty,
    diskRevision: sha256 ? { sha256, identity: 'destination', modified: 'after-move', bytes: 100, mtimeMs: 1 } : null };
}

test('重新定位到同作品不同正文后，取消界面草稿不能让原正文或旧撤销点变成已保存', () => {
  const base = createProject('原正文'), edited = { ...base, name: '编辑中的作品' };
  const saved = { project: base, sha256: originalHash };
  for (const submitted of [base, edited]) {
    const next = relocatedSavePoint(saved, submitted, session(submitted, true, otherHash));
    assert.equal(next.project, null); assert.equal(next.sha256, otherHash);
    assert.notEqual(submitted, next.project); assert.notEqual(base, next.project);
  }
  assert.notEqual(relocatedSavePoint(saved, base, session(base, true, originalHash)).project, base);
  assert.equal(relocatedSavePoint(saved, edited, session(edited, true)).project, null);
});

test('原文件内容未变时撤销回原保存点仍然干净；UI-only 或并发编辑只认提交时的主工程', () => {
  const base = createProject('原正文'), edited = { ...base, name: '新正文' };
  const saved = { project: base, sha256: originalHash };
  const retained = relocatedSavePoint(saved, edited, session(edited, true, originalHash));
  assert.equal(retained.project, base); assert.notEqual(retained.project, edited);
  const onlyUi = { ...session(base, false, otherHash), uiDraft: { ...base, ui: { ...base.ui, fontSize: 42 } } };
  const adopted = relocatedSavePoint(saved, base, onlyUi);
  assert.equal(adopted.project, base); assert.notEqual(adopted.project, onlyUi.uiDraft); assert.notEqual(adopted.project, edited);
});
