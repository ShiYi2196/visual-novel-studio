import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { confirmationMessageParameter, defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { previewConfirmationParts } from '../src/core/ui-preview-confirmation';

function fixture() {
  const project = createProject('确认框宿主');
  const layout = (pageId: string, prefix: string) => buildUiConfirmationLayout({ pageId, makeId: role => prefix + role, colors: project.ui });
  const original = layout(defaultConfirmationPageId, 'base_'), custom = layout('ticket', 'ticket_');
  project.ui.components = original.components;
  const decorative: UiComponent = { kind: 'panel', objectRoot: true, id: 'stamp', page: 'custom', parentId: 'ticket_no', text: '', x: .2, y: .2, width: .5, height: .5 };
  const group: UiComponent = { kind: 'panel', objectRoot: true, id: 'ticket_group', page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1 };
  for (const part of custom.components) if ([custom.maskRootId, custom.windowRootId].includes(part.id)) part.parentId = group.id;
  custom.components.push(decorative, group);
  custom.components.find(component => component.id === 'ticket_no_text')!.propertyControls = {
    text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: 'ticket', parameterId: 'cancel_text' }, modifiers: [] } },
  };
  project.ui.customPages = [{ id: 'ticket', name: '购票确认', modal: true, opening: { presentation: 'overlay', wait: true, input: 'block' }, components: custom.components, cancellation: { escape: true, backdrop: true },
    dialogMotion: { preset: 'scale', duration: .4, windowId: custom.windowRootId } }];
  project.ui.pageInterfaces = { ticket: { version: 1, inputs: [confirmationMessageParameter(), { id: 'cancel_text', direction: 'input', dataType: 'string', name: '取消按钮文字', required: false, defaultValue: '取消' }], outputs: [] } };
  return project;
}

test('预演区分全屏分组和真实遮罩；单按钮、输入穿透和过期实例不触发通用取消', () => {
  const project = fixture();
  const page = project.ui.customPages[0];
  const projection = projectUiControllersForPlayback(project);
  const parts = previewConfirmationParts(projection, projection.ui.customPages[0].components, page.id);
  assert.equal(parts.windowId, 'ticket_window');
  assert.equal(parts.backdropAction, false);
  assert.ok(parts.backdropContentIds.includes('ticket_window') && parts.backdropContentIds.includes('ticket_no_click'));
  assert.ok(!parts.backdropContentIds.includes('ticket_group') && !parts.backdropContentIds.includes('ticket_mask'));

  const preview = (events: UiPreviewEvent[] = [], confirmationCanCancel?: boolean) => previewUiLogic(project, page.components, page.id, {}, events, { pageInputs: { message: '确认吗？' }, confirmationCanCancel });
  const instance = preview().layers[0].instance;
  const backdrop = { kind: 'confirmBackdrop', requestId: instance } as const;
  assert.equal(preview().layers[0].backdropCancel, true);
  assert.equal(preview([{ ...backdrop, requestId: instance + 1 }]).closed, false);
  assert.equal(preview([backdrop]).closed, true);
  assert.equal(preview([{ kind: 'key', key: 'K_ESCAPE' }]).closed, true);
  assert.equal(preview([{ kind: 'cancelPage', pageId: page.id }]).closed, true);
  assert.equal(preview([backdrop, { kind: 'key', key: 'K_ESCAPE' }, { kind: 'confirm', requestId: instance, value: false }], false).closed, false);

  page.opening = { ...page.opening, input: 'none' };
  assert.equal(preview().layers[0].backdropCancel, false);
  assert.equal(preview([backdrop]).closed, false);
  page.opening = { ...page.opening, input: 'controls' };
  assert.equal(preview([backdrop]).closed, false);
  page.opening = { ...page.opening, presentation: 'page', input: 'block', closeOnEscape: false };
  assert.equal(preview([{ kind: 'key', key: 'K_ESCAPE' }]).closed, false);
  page.opening = { ...page.opening, presentation: 'overlay' };
  page.components.push({ id: 'ticket_mask_click', page: 'custom', kind: 'button', objectId: 'ticket_mask', text: '', x: 0, y: 0, width: 1, height: 1, action: 'confirmNo' });
  assert.equal(preview().layers[0].backdropCancel, false);
  assert.equal(preview([backdrop]).closed, false);
});
