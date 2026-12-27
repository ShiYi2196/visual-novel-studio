import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { uiGameOverEnabled, uiPageHostScreens, uiPageOpenProblem, uiPages } from '../src/core/ui-pages';

const control = (page: UiComponent['page']): UiComponent => ({ id: 'host_' + page.toLowerCase(), page, kind: 'text', text: page, x: .1, y: .1, width: .4, height: .1 });
test('every built-in page has an explicit native host, without making system templates free-openable', () => {
  const p = createProject(); assert.deepEqual(Object.keys(uiPageHostScreens).sort(), uiPages(p).filter(page => page.template).map(page => page.kind).sort());
  for (const page of ['main', 'say', 'choice', 'keyboard', 'chapterTitle', 'messageBox', 'gameOver']) assert.ok(uiPageOpenProblem(p, 'ui:' + page));
  for (const page of uiPages(p).filter(page => page.menuScreen)) { assert.equal(uiPageOpenProblem(p, page.id, true), undefined); assert.ok(uiPageOpenProblem(p, page.id, false)); }
});
test('default and custom confirmation/chapter layouts both attach authored controls and lifecycle exactly once', () => {
  for (const layout of ['native', 'custom'] as const) {
    const p = createProject(); p.ui.components = [control('messageBox'), control('chapterTitle'), control('keyboard')];
    if (layout === 'custom') {
      p.ui.components[0].binding = 'confirmation';
      for (const action of ['confirmYes', 'confirmNo'] as const) p.ui.components.push({ ...control('messageBox'), id: 'host_' + action.toLowerCase(), kind: 'button', action });
    }
    p.ui.pages = { messageBox: { layout }, chapterTitle: { layout } };
 assert.deepEqual(validateProject(p).filter(row => row.severity === 'error'), []);

  }
});
test('the ending host is opt-in and respects effective inherited scheme and disabled pages', () => {
  const p = createProject(); assert.equal(uiGameOverEnabled(p), false);
  p.ui.instances = [{ id: 'host_parent', name: '原方案', components: [control('gameOver')] }, { id: 'host_child', name: '派生方案', baseUiId: 'host_parent', components: [] }];
  assert.equal(uiGameOverEnabled(p), false); p.ui.activeInstanceId = 'host_child'; assert.equal(uiGameOverEnabled(p), true);
  p.ui.disabledPages = ['gameOver']; assert.equal(uiGameOverEnabled(p), false);
});
