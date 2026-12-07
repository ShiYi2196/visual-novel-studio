import assert from 'node:assert/strict';
import test from 'node:test';
import { uiChoicePopupRect } from '../src/core/ui-choice-popup';
import { createProject, projectSchema } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createScreens } from '../src/runtime/screens';

test('下拉列表使用控件宽度，保持画布缩放后的行高和留白', () => {
  assert.deepEqual(uiChoicePopupRect({ left: 240, top: 180, width: 179, height: 36 }, 40, 4, { width: 1920, height: 1080 }), { left: 240, top: 216, width: 179, height: 168 });
  assert.deepEqual(uiChoicePopupRect({ left: 120, top: 90, width: 89.5, height: 18 }, 20, 4, { width: 960, height: 540 }, 2), { left: 120, top: 108, width: 89.5, height: 84 });
});

test('下方不足时向上展开，靠右和大名单都不越出窗口', () => {
  const rectangle = uiChoicePopupRect({ left: 970, top: 680, width: 179, height: 36 }, 40, 4, { width: 1024, height: 768 });
  assert.deepEqual(rectangle, { left: 837, top: 512, width: 179, height: 168 });
  const huge = uiChoicePopupRect({ left: -30, top: -10, width: 1300, height: 36 }, 40, 256, { width: 1024, height: 768 });
  assert.deepEqual(huge, { left: 8, top: 8, width: 1008, height: 752 });
});

test('下拉选项可独立使用浅色文字和字号，旧控件沿用原值且不升版', () => {
  const project = createProject();
  project.ui.components = [{ id: 'resolution', page: 'preferences', kind: 'preferenceChoice', text: '分辨率', preference: 'windowSize', x: 0, y: 0, width: .2, height: .05,
    style: { textColor: '#202020', fontSize: 22 }, selector: { options: [{ label: '1280 × 720', value: '1280x720' }] } }];
  const oldFormat = withAuthorWorkflowFormat(project).schemaVersion;
  const selected = structuredClone(project);
  Object.assign(selected.ui.components[0].selector!, { itemTextColor: '#ffffff', itemFontSize: 18 });
  const saved = withAuthorWorkflowFormat(selected);
  assert.equal(saved.schemaVersion, 32);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, oldFormat);
  const reopened = projectSchema.parse(saved);
  assert.equal(reopened.ui.components[0].style?.textColor, '#202020');
  assert.equal(reopened.ui.components[0].selector?.itemTextColor, '#ffffff');
  assert.equal(projectSchema.safeParse({ ...saved, schemaVersion: 31 }).success, false);
  const runtime = createScreens(saved);
  assert.match(runtime, /"itemTextColor": "#ffffff"/);
  assert.match(runtime, /"itemFontSize": 18/);
  assert.match(runtime, /options\.get\("itemTextColor", text_color\)/);
});
