import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import type { UiController } from '../src/core/ui-controller-schema';
import { mergeUiDraft } from '../src/core/ui-draft';
import { describeUiControllerConflict, isUiControllerConflict, uiDraftConflictMessage, uiDraftConflictTitle } from '../src/renderer/ui-draft-merge-review';

function fixture(withController = true) {
  const base = createProject('控制器冲突');
  const item = (id: string, name: string, kind: UiComponent['kind'], more = {}): UiComponent => ({
    id, name, kind, page: 'main', x: .1, y: .1, width: .2, height: .2, text: '', ...more,
  });
  base.ui.components = [item('layout', '标题内容', 'panel', { objectRoot: true }),
    item('first', '标题文字', 'text', { objectId: 'layout' }), item('second', '标题文字', 'text', { objectId: 'layout' }),
    item('third', '备用文字', 'text')];
  base.ui.instances = [{ id: 'edition', name: '节日', components: [item('controller_owner', '标题逻辑', 'panel', { objectRoot: true })] }];
  base.ui.flowStyles = [{ id: 'flow_title', name: '流程标题', style: { captionParts: [{ fontSize: 24 }] } }];
  const setController = (project: typeof base, controller: UiController | undefined) => { project.ui.instances![0].components[0].controller = controller; };
  if (withController) setController(base, { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'first' }] });
  return { base, current: structuredClone(base), draft: structuredClone(base), setController };
}

test('review distinguishes mixed controller and caption conflicts and names each blocked action', () => {
  const { base, current, draft, setController } = fixture();
  setController(current, { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'second' }] });
  setController(draft, { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'third' }, { kind: 'action', action: 'start', targetId: 'missing' }] });
  current.ui.flowStyles![0].style!.captionParts![0].fontSize = 32;
  draft.ui.flowStyles![0].style!.captionParts![0].fontSize = 40;
  const { conflicts, project } = mergeUiDraft(current, { base, value: draft });
  const controller = conflicts.find(isUiControllerConflict)!, caption = conflicts.find(conflict => !isUiControllerConflict(conflict))!;
  assert.equal(conflicts.length, 2);
  assert.equal(uiDraftConflictTitle([caption]), '界面文字分段冲突');
  assert.equal(uiDraftConflictTitle([controller]), '页面控制器冲突');
  assert.equal(uiDraftConflictTitle(conflicts), '页面控制器与界面文字分段冲突');
  for (const action of ['保存', '关闭窗口', '试玩', '导出'] as const) {
    assert.equal(uiDraftConflictMessage(conflicts, action), `有页面控制器与界面文字分段冲突。请核对双方修改并应用选择，再${action}。`);
  }
  const review = describeUiControllerConflict(controller, { base, current, draft });
  assert.match(review.title, /方案“节日”.*对象“标题逻辑”.*控制器联动列表/);
  assert.deepEqual(review.sides.map(side => side.name), ['基础版本', '工程当前', '界面草稿']);
  assert.equal(review.sides[0].routes[0].target, '标题内容 / 标题文字（first）');
  assert.equal(review.sides[1].routes[0].target, '标题内容 / 标题文字（second）');
  assert.equal(review.sides[1].state, '改换 1 项目标 · 控制器已启用');
  assert.equal(review.sides[2].state, '新增 1 项联动、改换 1 项目标 · 控制器已启用');
  assert.equal(review.sides[2].routes[1].target, '目标已不存在（missing）');
  assert.deepEqual(project.ui.instances![0].components[0].controller, current.ui.instances![0].components[0].controller);
  for (const side of ['current', 'draft'] as const) {
    const chosen = mergeUiDraft(current, { base, value: draft }, { [controller.key]: side, [caption.key]: 'current' });
    assert.equal(chosen.conflicts.length, 0);
    assert.deepEqual(chosen.project.ui.instances![0].components[0].controller, ({ current, draft })[side].ui.instances![0].components[0].controller);
    assert.equal(chosen.project.ui.flowStyles![0].style!.captionParts![0].fontSize, 32);
  }
});

test('review distinguishes absence, adding an empty controller, and removing an installed controller', () => {
  const { base, current, draft, setController } = fixture(false);
  setController(current, { version: 1, routes: [] });
  setController(draft, { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'first' }] });
  const describe = () => {
    const { conflicts } = mergeUiDraft(current, { base, value: draft });
    assert.equal(conflicts.length, 1);
    assert.ok(isUiControllerConflict(conflicts[0]));
    return describeUiControllerConflict(conflicts[0], { base, current, draft });
  };
  const added = describe();
  assert.match(added.title, /控制器组件的增删冲突/);
  assert.deepEqual(added.empty.slice(0, 2), ['没有页面控制器', '未配置联动']);
  assert.equal(added.sides[1].state, '新增控制器 · 控制器已启用');
  assert.equal(added.draftChoice, '采用界面草稿控制器');
  setController(base, { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'second' }] });
  setController(current, undefined);
  assert.equal(describe().sides[1].state, '移除控制器');
});

test('review names public page parameters and recognizes connections, disconnections and removals', () => {
  const { base, current, draft, setController } = fixture();
  const edit = 'ui:main';
  for (const project of [base, current, draft]) project.ui.pageInterfaces = { [edit]: {
    version: 1,
    inputs: [{ id: 'label', name: '章节提示', direction: 'input', dataType: 'string', required: false }],
    outputs: [{ id: 'result', name: '读者反馈', direction: 'output', dataType: 'string', required: false }],
  } };
  const title = { kind: 'text', binding: 'title' } as const;
  const input = { kind: 'pageInput', pageId: edit, parameterId: 'label', property: 'text' } as const;
  const output = { kind: 'pageOutput', pageId: edit, parameterId: 'result' } as const;
  setController(base, { version: 1, routes: [{ ...input, targetId: 'first' }, { ...title, targetId: 'second' }], openSlots: [output] });
  setController(current, { version: 1, routes: [{ ...input, targetId: 'first' }, { ...output, targetId: 'third' }] });
  setController(draft, { version: 1, routes: [{ ...title, targetId: 'second' }], openSlots: [output, input] });
  const conflict = mergeUiDraft(current, { base, value: draft }).conflicts.find(isUiControllerConflict)!;
  assert.ok(conflict);
  const review = describeUiControllerConflict(conflict, { base, current, draft });
  assert.equal(review.sides[1].state, '移除 1 项联动、连接 1 项联动 · 控制器已启用');
  assert.equal(review.sides[2].state, '断开 1 项联动 · 控制器已启用');
  assert.match(review.sides[0].routes[0].source, /页面输入 · .*章节提示（文字）/);
  assert.match(review.sides[1].routes[1].source, /页面返回 · .*读者反馈/);
  assert.equal(review.sides[0].routes[2].target, '未连接');
  assert.equal(review.sides[2].routes[2].target, '未连接');
});

test('review distinguishes a concurrent unlock from changes to the controller itself', () => {
  const { base, current, draft, setController } = fixture();
  for (const project of [base, current, draft]) project.ui.instances![0].components[0].editor = { locked: project !== draft };
  setController(current, undefined);
  const { conflicts } = mergeUiDraft(current, { base, value: draft });
  assert.equal(conflicts.length, 1);
  const review = describeUiControllerConflict(conflicts[0], { base, current, draft });
  assert.match(review.title, /控制器与对象锁定状态的冲突/);
  assert.deepEqual(review.sides.map(side => side.state), ['双方修改前的版本 · 控制器已启用 · 对象已锁定', '移除控制器 · 对象已锁定', '控制器已启用 · 对象未锁定']);
  assert.equal(review.draftChoice, '采用界面草稿控制器与锁定状态');
});

test('activity-only changes are visible when the other side deletes the controller or locks its owner', () => {
  for (const change of ['remove', 'lock']) {
    const { base, current, draft, setController } = fixture();
    draft.ui.instances![0].components[0].controller!.enabled = false;
    if (change === 'remove') setController(current, undefined); else current.ui.instances![0].components[0].editor = { locked: true };
    const result = mergeUiDraft(current, { base, value: draft });
    assert.equal(result.conflicts.length, 1); const conflict = result.conflicts[0];
    const review = describeUiControllerConflict(conflict, { base, current, draft });
    assert.match(review.sides[0].state, /控制器已启用/); assert.match(review.sides[2].state, /控制器已停用/);
    assert.doesNotMatch(review.sides[2].state, /一致|控制器未变/);
    assert.match(review.sides[1].state, change === 'remove' ? /移除控制器/ : /控制器已启用.*对象已锁定/);
    for (const choice of ['draft', 'current'] as const) {
      const resolved = mergeUiDraft(current, { base, value: draft }, { [conflict.key]: choice });
      assert.deepEqual(resolved.conflicts, []);
      const selected = (choice === 'draft' ? draft : current).ui.instances![0].components[0];
      assert.deepEqual(resolved.project.ui.instances![0].components[0].controller, selected.controller);
      assert.deepEqual(resolved.project.ui.instances![0].components[0].editor, selected.editor);
    }
  }
});

test('disputed connections with independent activity show the same merged activity for either wiring choice', () => {
  const { base, current, draft } = fixture();
  for (const [project, id] of [[current, 'second'], [draft, 'third']] as const) project.ui.instances![0].components[0].controller!.routes[0].targetId = id;
  draft.ui.instances![0].components[0].controller!.enabled = false;
  const [conflict] = mergeUiDraft(current, { base, value: draft }).conflicts;
  const review = describeUiControllerConflict(conflict, { base, current, draft });
  assert.deepEqual(review.sides.map(side => side.state), ['双方修改前的版本 · 控制器已启用', '改换 1 项目标 · 控制器已启用', '改换 1 项目标 · 控制器已停用']);
  for (const label of [review.currentChoice, review.draftChoice]) assert.match(label, /联动（合并后控制器停用）/);
});
