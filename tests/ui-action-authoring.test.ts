import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { uiActionGroups } from '../src/core/ui-action-authoring';

const button = (page: UiComponent['page'] = 'main'): UiComponent => ({ id: 'button', kind: 'button', page, text: '作者按钮', x: 0, y: 0, width: .2, height: .1 });
const actions = (...args: Parameters<typeof uiActionGroups>) => uiActionGroups(...args).flatMap(group => group.actions);

test('disabled destinations disappear from the choices without changing a saved action', () => {
  const project = createProject(), component = button();
  component.action = 'save';
  project.ui.components = [component];
  project.ui.disabledPages = ['save', 'preferences'];
  const before = JSON.stringify(project), groups = uiActionGroups(project, component);
  const offered = groups.flatMap(group => group.actions);
  assert.equal(offered.includes('save'), false);
  assert.equal(offered.includes('preferences'), false);
  assert.equal(offered.includes('load'), false, '存档和读档共用同一页面');
  assert.equal(offered.includes('history'), true);
  assert.equal(new Set(offered).size, offered.length);
  assert.ok(groups.every(group => group.actions.length));
  assert.equal(component.action, 'save');
  assert.equal(JSON.stringify(project), before);
});

test('confirmation choices stay in message boxes and cannot leak into ordinary pages', () => {
  const project = createProject();
  for (const page of ['main', 'preferences', 'custom', 'messageBox'] as const) {
    const component = button(page), offered = actions(project, component);
    for (const action of ['confirmYes', 'confirmNo'] as const) assert.equal(offered.includes(action), page === 'messageBox', `${page}: ${action}`);
  }
});

test('minigame choices follow their actual custom page and preserve legacy minigame buttons', () => {
  const project = createProject(), component = button('custom');
  project.ui.customPages = [{ id: 'puzzle', name: '谜题', modal: true, components: [component] }, { id: 'other', name: '其他页面', modal: true, components: [] }];
  project.minigames = [{ id: 'game', name: '小游戏', mode: 'blueprint', uiPageId: 'puzzle', blueprintId: 'logic' }];
  assert.ok(actions(project, component).includes('minigameSuccess'));
  assert.equal(actions(project, component, 'other').includes('minigameSuccess'), false);
  project.minigames = [];
  assert.equal(actions(project, component).includes('minigameSuccess'), false);
  component.action = 'minigameFailure';
  const before = JSON.stringify(project);
  assert.deepEqual(actions(project, component).filter(action => action.startsWith('minigame')), ['minigameSuccess', 'minigameFailure', 'minigameCancel']);
  assert.equal(JSON.stringify(project), before);
});
