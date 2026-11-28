import assert from 'node:assert/strict';
import type { Project } from '../../src/core/model';
import { addUiObjectComponent, addUiObjectStageDisplay, insertUiObject } from '../../src/core/ui-objects';
import { uiHasSystemRepeat } from '../../src/core/ui-repeat';
import type { ActivityFixture } from './confirmation-activity-fixture';

export function addConfirmationReferenceFixture(project: Project, activity: ActivityFixture) {
  const frame = insertUiObject(project, 'ui:say', undefined, { name: '演出小窗', x: .06, y: .08, width: .32, height: .38 });
  const display = addUiObjectStageDisplay(project, 'ui:say', frame.id);
  const controller = insertUiObject(project, 'ui:say', undefined, { name: '参考演出控制' });
  controller.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: display.id }] };
  frame.visible = false;
  const area = insertUiObject(project, 'ui:save', undefined, { name: '仅写档的列表', saveMode: 'save', x: .10, y: .20, width: .70, height: .66 });
  const row = insertUiObject(project, 'ui:save', undefined, { name: '写档行', parentId: area.id, x: 0, y: 0, width: 1, height: .2 });
  row.repeat = { source: 'saveSlots', pageSize: 3 };
  addUiObjectComponent(project, 'ui:save', row.id, 'button', { name: '写入此槽', recordAction: 'activate' });
  assert.ok(uiHasSystemRepeat(project.ui.components, 'saveSlots', 'save'));
  assert.ok(!uiHasSystemRepeat(project.ui.components, 'saveSlots', 'load'));
  const indicator = insertUiObject(project, activity.page.id, 'text', { name: '验票灯', text: '验票灯', parentId: activity.child.id, x: .05, y: .08, width: .4, height: .3 });
  activity.idleOwner.propertyControls = { active: { mode: 'follow', parameterId: 'remembered' } };
  return { frame, display, area, row, indicator };
}
