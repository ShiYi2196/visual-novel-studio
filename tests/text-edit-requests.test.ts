import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { applyTextDocumentEdit, textDocument } from '../src/core/text-document';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { TextEditRequests, type TextEditRequestSnapshot } from '../src/renderer/text-edit-requests';

function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(complete => { resolve = complete; });
  return { promise, resolve };
}

function fixture() {
  const project = createProject('异步剪贴板');
  project.scriptText = currentScriptText('@对白标记：line_clipboard\n旁白：原来的台词。');
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const source = project.scriptText.content;
  const projection = textDocument(source);
  const snapshot: TextEditRequestSnapshot = { projectId: project.id, project, source, projection, scope: 'all', mode: 'text' };
  const requests = new TextEditRequests(snapshot);
  requests.activate();
  const sync = () => requests.update({ ...snapshot, projectId: history.project.id, project: history.project,
    source: history.project.scriptText!.content, projection: textDocument(history.project.scriptText!.content) });
  const edit = async (result: Promise<string>, start: number, end: number) => {
    const request = requests.begin();
    const text = await result;
    const status = requests.finish(request);
    if (status !== 'current') return status;
    const next = applyTextDocumentEdit(projection, { start, end, text });
    assert.equal(next.revealFolds, undefined);
    history.checkpoint();
    history.commitText('插入文本指令', next.source);
    history.checkpoint();
    sync();
    return status;
  };
  return { history, snapshot, projection, requests, sync, edit };
}

test('延迟粘贴在同一文档中保留内部标记，并且只需要一次撤销', async () => {
  const { history, snapshot, projection, requests, edit } = fixture();
  const clipboard = deferred<string>();
  const pending = edit(clipboard.promise, projection.text.length, projection.text.length);
  requests.update({ ...snapshot });
  clipboard.resolve('补充。');
  assert.equal(await pending, 'current');
  assert.equal(history.project.scriptText!.content, snapshot.source + '补充。');
  assert.equal(history.canUndo, true);
  history.undo();
  assert.equal(history.project.scriptText!.content, snapshot.source);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project.scriptText!.content, snapshot.source + '补充。');
});

test('延迟剪切在剪贴板写入完成之后才移除选区，一次撤销恢复原文', async () => {
  const { history, snapshot, projection, edit } = fixture();
  const written = deferred<string>();
  const selected = '原来的';
  const start = projection.text.indexOf(selected);
  const pending = edit(written.promise, start, start + selected.length);
  assert.equal(history.project.scriptText!.content, snapshot.source);
  assert.equal(history.canUndo, false);
  written.resolve('');
  assert.equal(await pending, 'current');
  assert.equal(history.project.scriptText!.content, snapshot.source.replace(selected, ''));
  history.undo();
  assert.equal(history.project.scriptText!.content, snapshot.source);
  assert.equal(history.canUndo, false);
});

test('剪贴板等待期间的新编辑不会被旧全文覆盖', async () => {
  for (const replacement of ['', '过期粘贴']) {
    const { history, snapshot, projection, sync, edit } = fixture();
    const clipboard = deferred<string>();
    const pending = edit(clipboard.promise, 0, projection.text.length);
    history.commitText('文本剧本', snapshot.source + '\n旁白：刚刚补充的内容。');
    sync();
    const updated = history.project;
    clipboard.resolve(replacement);
    assert.equal(await pending, 'changed');
    assert.equal(history.project, updated);
    history.undo();
    assert.equal(history.project, snapshot.project);
    assert.equal(history.canUndo, false);
  }
});

test('编辑后又撤销回完全相同的原文，旧剪贴板请求仍然失效', async () => {
  const { history, snapshot, requests, edit } = fixture();
  const clipboard = deferred<string>();
  const pending = edit(clipboard.promise, 0, 0);
  requests.invalidate();
  history.commitText('文本剧本', snapshot.source + '新内容');
  requests.invalidate();
  history.undo();
  requests.update(snapshot);
  assert.equal(history.project, snapshot.project);
  clipboard.resolve('旧结果');
  assert.equal(await pending, 'changed');
  assert.equal(history.project, snapshot.project);
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, true);
});

test('章节、折叠投影或编辑模式改变，即使全文相同也拒绝旧区间', () => {
  for (const patch of [{ scope: 'chapter:other' }, { projection: {} }, { mode: 'module' as const }]) {
    const { requests, snapshot } = fixture();
    const request = requests.begin();
    requests.update({ ...snapshot, ...patch });
    requests.update(snapshot);
    assert.equal(requests.finish(request), 'changed');
  }
});

test('相同工程ID的新工程状态和新工程ID都不能接收旧文本请求', () => {
  for (const patch of [{ project: {} }, { projectId: 'other-project' }, { source: '旁白：外部替换。' }]) {
    const { requests, snapshot } = fixture();
    const request = requests.begin();
    requests.update({ ...snapshot, ...patch });
    assert.equal(requests.finish(request), 'changed');
  }
});

test('输入尚未提交到React时可以立即使请求失效，覆盖IME与原生粘贴', () => {
  const { requests, snapshot } = fixture();
  const request = requests.begin();
  requests.invalidate();
  requests.update(snapshot);
  assert.equal(requests.finish(request), 'changed');
  assert.equal(requests.finish(request), 'superseded');
});

test('卸载时旧请求静默失效，重新挂载也不会恢复旧请求', () => {
  const { requests } = fixture();
  const pending = requests.begin();
  requests.deactivate();
  assert.equal(requests.finish(pending), 'inactive');
  requests.activate();
  assert.equal(requests.finish(pending), 'superseded');
  assert.equal(requests.finish(requests.begin()), 'current');
});

test('后发剪贴板请求优先，旧请求晚返回不能重复提交或通知', async () => {
  const { history, snapshot, projection, edit } = fixture();
  const first = deferred<string>(), second = deferred<string>();
  const obsolete = edit(first.promise, 0, projection.text.length);
  const current = edit(second.promise, projection.text.length, projection.text.length);
  second.resolve('最新结果');
  assert.equal(await current, 'current');
  const updated = history.project;
  first.resolve('旧结果');
  assert.equal(await obsolete, 'superseded');
  assert.equal(history.project, updated);
  assert.equal(history.project.scriptText!.content, snapshot.source + '最新结果');
  history.undo();
  assert.equal(history.project, snapshot.project);
  assert.equal(history.canUndo, false);
});
