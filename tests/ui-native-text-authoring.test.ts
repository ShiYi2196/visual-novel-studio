import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema, uiComponentLimit, type UiComponent } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiControllerRouteLimit, type UiController } from '../src/core/ui-controller-schema';
import { confirmationSlot, nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { createUiConfirmationLayout, materializeUiNativeText } from '../src/core/ui-native-text-authoring';

const placement = { x: .12, y: .76, width: .75, height: .08, style: { fontSize: 29 } };
const pendingDialogue = { kind: 'text', binding: 'dialogue' } as const;
const reservedSpeaker = { kind: 'text', binding: 'speaker' } as const;
const reservedTooltip = { kind: 'text', binding: 'tooltip' } as const;

function component(id: string, page: UiComponent['page'], kind: UiComponent['kind'], patch: Partial<UiComponent> = {}): UiComponent {
  return { id, page, kind, text: '', x: .1, y: .1, width: .3, height: .1, ...patch };
}

function controller(id: string, page: UiComponent['page'], slots: Partial<UiController> = {}, patch: Partial<UiComponent> = {}): UiComponent {
  return component(id, page, 'panel', { objectRoot: true, controller: { version: 1, routes: [], ...slots }, ...patch });
}

test('materializing native text saves a plain member and uses a page controller; existing legacy text is not migrated', () => {
  const project = createProject();
  const oldSpeaker = component('legacy_speaker', 'say', 'text', { binding: 'speaker' });
  project.ui.components.push(oldSpeaker);
  const next = mutateProject(project, draft => {
    const created = materializeUiNativeText(draft, 'dialogue', placement);
    assert.deepEqual(materializeUiNativeText(draft, 'dialogue', placement), created);
  });
  const [speaker, root, text, owner] = next.ui.components;
  assert.equal(speaker, oldSpeaker);
  assert.equal(project.ui.components.length, 1);
  assert.equal(next.schemaVersion, 14);
  assert.ok(root.objectRoot);
  assert.equal(root.x, placement.x);
  assert.equal(root.height, placement.height);
  assert.equal(text.binding, undefined);
  assert.equal(text.objectId, root.id);
  assert.equal(text.style?.fontSize, 29);
  assert.equal(text.text, '');
  assert.deepEqual(owner.controller?.routes, [{ ...pendingDialogue, targetId: text.id }]);
  const resolved = resolveUiControllerPage(next, next.ui.components);
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.components.find(item => item.id === text.id)?.binding, 'dialogue');
  assert.equal(projectSchema.parse(next).schemaVersion, 14);
});

test('a single matching reservation is wired on its existing controller without consuming unrelated slots', () => {
  const project = createProject();
  const owner = controller('chosen_owner', 'say', { openSlots: [reservedSpeaker, pendingDialogue, reservedTooltip] });
  const other = controller('another_owner', 'say', { openSlots: [reservedTooltip] });
  project.schemaVersion = 15;
  project.ui.components.push(other, owner);
  const { textId } = materializeUiNativeText(project, 'dialogue', placement);
  const result = project.ui.components.find(item => item.id === owner.id)!.controller!;
  assert.deepEqual(result.routes, [{ ...pendingDialogue, targetId: textId }]);
  assert.deepEqual(result.openSlots, [reservedSpeaker, reservedTooltip]);
  assert.equal(project.ui.components[0], other);
  assert.equal(project.ui.components.filter(item => item.controller).length, 2);
});

test('an unambiguous controller is reused; without an eligible owner a new one is created', () => {
  const project = createProject();
  project.schemaVersion = 15;
  const full = controller('a_full', 'say', { openSlots: Array.from({ length: uiControllerRouteLimit }, () => reservedTooltip) });
  const locked = controller('b_locked', 'say', {}, { editor: { locked: true } });
  const free = controller('c_free', 'say');
  project.ui.components.push(full, locked, free);
  const { textId } = materializeUiNativeText(project, 'dialogue', placement);
  assert.deepEqual(project.ui.components.find(item => item.id === free.id)?.controller?.routes, [{ ...pendingDialogue, targetId: textId }]);
  assert.equal(project.ui.components.find(item => item.id === full.id), full);
  const separate = createProject();
  separate.schemaVersion = 15;
  separate.ui.components.push(full, locked);
  materializeUiNativeText(separate, 'speaker', placement);
  assert.equal(separate.ui.components.filter(item => item.controller).length, 3);
  assert.equal(separate.ui.components[0], full);
  assert.equal(separate.ui.components[1], locked);
});

test('multiple available controllers without a matching reservation require a choice regardless of order', () => {
  const alpha = controller('alpha_owner', 'say', { openSlots: [reservedSpeaker] });
  const beta = controller('beta_owner', 'say', { openSlots: [reservedTooltip] });
  for (const owners of [[alpha, beta], [beta, alpha]]) {
    const project = createProject();
    project.schemaVersion = 15;
    project.ui.components.push(...owners);
    const original = structuredClone(project);
    assert.throws(() => materializeUiNativeText(project, 'dialogue', placement), /多个可用控制器.*当前对白.*待接槽位/);
    assert.deepEqual(project, original);
  }
});

test('duplicate, locked or unresolvable reserved roles do not leave loose objects', () => {
  const variants = [
    { components: [controller('owner', 'say', { openSlots: [pendingDialogue, pendingDialogue] })], error: /多个待接/ },
    { components: [controller('owner', 'say', { openSlots: [pendingDialogue] }, { editor: { locked: true } })], error: /待接槽位不可/ },
    { components: [controller('owner', 'say', { routes: [{ ...pendingDialogue, targetId: 'missing' }] })], error: /已有.*联动/ },
  ];
  for (const variant of variants) {
    const project = createProject();
    project.ui.components = variant.components;
    const original = structuredClone(project);
    assert.throws(() => materializeUiNativeText(project, 'dialogue', placement), variant.error);
    assert.deepEqual(project, original);
  }
});

test('a descendant retaining its own primary dialogue blocks an unsafe inherited insertion', () => {
  const project = createProject();
  const originalText = component('legacy_dialogue', 'say', 'text', { binding: 'dialogue' });
  project.ui.instances = [{ id: 'variant', name: '对白方案', components: [originalText] }];
  const original = structuredClone(project);
  assert.throws(() => materializeUiNativeText(project, 'dialogue', placement), /保留方案“对白方案”/);
  assert.deepEqual(project, original);
  project.ui.activeInstanceId = 'variant';
  assert.deepEqual(materializeUiNativeText(project, 'dialogue', placement), { objectId: originalText.id, textId: originalText.id });
  assert.equal(project.schemaVersion, 1);
});

test('confirmation layout creates direct message and actions while retaining an existing button', () => {
  const project = createProject();
  const oldButton = component('existing_confirm', 'messageBox', 'button', { action: 'confirmYes', text: '继续', nativeSlot: confirmationSlot.confirmYes });
  project.ui.components.push(oldButton);
  const result = createUiConfirmationLayout(project);
  assert.deepEqual(createUiConfirmationLayout(project), result);
  assert.equal(project.ui.components[0], oldButton);
  assert.equal(project.ui.pages?.messageBox?.layout, 'custom');
  assert.equal(project.ui.components.filter(item => item.action === 'confirmYes').length, 1);
  const cancel = project.ui.components.find(item => item.action === 'confirmNo');
  assert.ok(cancel?.objectId && cancel.skin?.hideText);
  assert.equal(cancel.action, 'confirmNo');
  assert.equal(cancel.text, '');
  assert.equal(cancel.nativeSlot, confirmationSlot.confirmNo);
  const cancelParts = project.ui.components.filter(item => item.objectId === cancel.objectId);
  assert.ok(cancelParts.some(item => item.kind === 'text' && item.text === '取消'));
  assert.ok(cancelParts.some(item => item.kind === 'image'));
  for (const name of ['全屏遮罩', '弹窗窗口']) {
    const owner = project.ui.components.find(item => item.objectRoot && item.name === name);
    assert.ok(owner);
    assert.ok(project.ui.components.some(item => item.objectId === owner.id && item.kind === 'image' && item.text === ''));
  }
  assert.equal(project.ui.components.find(item => item.id === result.textId)?.binding, undefined);
  const projected = resolveUiControllerPage(project, effectiveUiComponents(project.ui), 'ui:messageBox');
  assert.deepEqual(projected.problems, []);
  assert.deepEqual(projected.components.find(item => item.id === result.textId)?.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId: 'ui:messageBox', parameterId: 'message' });
  assert.equal(project.ui.components.find(item => item.id === cancel.objectId)?.parentId, result.windowRootId);
  assert.equal(projected.components.find(item => item.id === cancel.id)?.action, 'confirmNo');
  assert.deepEqual(nativeConfirmationSlots(projected.components), { message: false, yes: false, no: false });
  assert.equal(projectSchema.parse(project).schemaVersion, 25);
});

test('confirmation layout preserves an existing routed button without moving its controller', () => {
  const project = createProject();
  project.schemaVersion = 14;
  const button = component('routed_cancel', 'messageBox', 'button', { text: '返回' });
  const existingRoute = { kind: 'action', action: 'confirmNo', targetId: button.id } as const;
  project.ui.components.push(button, controller('confirm_owner', 'messageBox', { routes: [existingRoute] }));
  const result = createUiConfirmationLayout(project);
  assert.equal(project.ui.components[0], button);
  assert.equal(project.ui.components.some(item => item.action === 'confirmNo'), false);
  assert.equal(project.ui.components.some(item => item.action === 'confirmYes'), true);
  const [owner] = project.ui.components.filter(item => item.controller);
  assert.deepEqual(owner.controller!.routes, [existingRoute]);
  assert.equal(project.ui.components.find(item => item.id === result.windowRootId)?.controller, undefined);
  const confirm = project.ui.components.find(item => item.action === 'confirmYes');
  assert.ok(confirm);
  const projected = resolveUiControllerPage(project, project.ui.components, 'ui:messageBox');
  assert.deepEqual(projected.problems, []);
  assert.deepEqual(projected.components.filter(item => item.action === 'confirmNo').map(item => item.id), [button.id]);
  assert.deepEqual(projected.components.filter(item => item.action === 'confirmYes').map(item => item.id), [confirm.id]);
  assert.deepEqual(nativeConfirmationSlots(projected.components), { message: false, yes: false, no: false });
});

test('confirmation layout consumes a legacy reservation without moving other slots or the new button routes', () => {
  const project = createProject();
  const owner = controller('reserved_confirmation', 'messageBox', { openSlots: [{ kind: 'text', binding: 'confirmation' }, reservedTooltip] });
  project.ui.components.push(owner);
  const { windowRootId, textId } = createUiConfirmationLayout(project);
  const reserved = project.ui.components.find(item => item.id === owner.id);
  const window = project.ui.components.find(item => item.id === windowRootId);
  assert.deepEqual(reserved?.controller?.openSlots, [reservedTooltip]);
  assert.deepEqual(reserved?.controller?.routes, []);
  assert.equal(window?.controller, undefined);
  assert.deepEqual(project.ui.components.find(item => item.id === textId)?.propertyControls?.text?.stack?.base, { kind: 'pageInput', pageId: 'ui:messageBox', parameterId: 'message' });
});

test('a fresh confirmation layout routes all three receivers once and suppresses all built-in slots after reopening', () => {
  const project = createProject();
  const first = createUiConfirmationLayout(project), saved = projectSchema.parse(project);
  const routes = saved.ui.components.flatMap(item => item.controller?.routes ?? []);
  assert.equal(routes.length, 0);
  assert.equal(saved.ui.components.some(item => item.controller || item.binding), false);
  assert.deepEqual(saved.ui.components.flatMap(item => item.action ? [item.action] : []).sort(), ['confirmNo', 'confirmYes']);
  assert.deepEqual(createUiConfirmationLayout(saved), first);
  const view = resolveUiControllerPage(saved, saved.ui.components, 'ui:messageBox');
  assert.deepEqual(view.problems, []);
  assert.deepEqual(nativeConfirmationSlots(view.components), { message: false, yes: false, no: false });
});

test('an old confirmation message does not materialize buttons or alter the old layout', () => {
  const project = createProject();
  const legacy = component('legacy_confirmation', 'messageBox', 'text', { binding: 'confirmation' });
  project.ui.components.push(legacy);
  const before = structuredClone(project);
  assert.deepEqual(createUiConfirmationLayout(project), { objectId: legacy.id, textId: legacy.id });
  assert.deepEqual(project, before);
});

test('new title text reads current project name locally and refuses inherited competing titles atomically', () => {
  const project = createProject('作品名称');
  const created = materializeUiNativeText(project, 'title', placement);
  assert.deepEqual(materializeUiNativeText(project, 'title', placement), created);
  assert.equal(project.ui.components.some(item => item.controller), false);
  assert.deepEqual(project.ui.components.find(item => item.id === created.textId)?.propertyControls?.text?.stack?.base, { kind: 'content', binding: 'title' });
  assert.equal(projectSchema.parse(project).schemaVersion, 42);
  const inherited = createProject();
  inherited.ui.instances = [{ id: 'variant', name: '自己的标题', components: [component('title', 'main', 'text', { binding: 'title' })] }];
  const before = structuredClone(inherited);
  assert.throws(() => materializeUiNativeText(inherited, 'title', placement), /保留方案/);
  assert.deepEqual(inherited, before);
});

test('confirmation capacity, invalid system action and descendant template conflicts leave the project unchanged', () => {
  const project = createProject();
  project.ui.components = Array.from({ length: uiComponentLimit - 6 }, (_, index) => component(`existing_${index}`, 'main', 'text'));
  const original = structuredClone(project);
  assert.throws(() => createUiConfirmationLayout(project), /数量|仅剩/);
  assert.deepEqual(project, original);

  const existingSlots: Partial<UiController>[] = [{ routes: [{ kind: 'action', action: 'confirmYes', targetId: 'missing' }] }, { openSlots: [{ kind: 'action', action: 'confirmNo' }] }];
  for (const slots of existingSlots) {
    const conflicted = createProject();
    conflicted.ui.components.push(controller('broken_confirmation', 'messageBox', slots));
    const before = structuredClone(conflicted);
    assert.throws(() => createUiConfirmationLayout(conflicted), /未生效/);
    assert.deepEqual(conflicted, before);
  }

  const descendant = createProject();
  descendant.ui.instances = [{ id: 'variant', name: '标准确认框方案', components: [], pages: { messageBox: { layout: 'native' } } }];
  const before = structuredClone(descendant);
  assert.throws(() => createUiConfirmationLayout(descendant), /保留方案“标准确认框方案”/);
  assert.deepEqual(descendant, before);

  for (const conflict of [component('special_yes', 'messageBox', 'button', { action: 'confirmYes' }), controller('pending_no', 'messageBox', { openSlots: [{ kind: 'action', action: 'confirmNo' }] })]) {
    const inherited = createProject();
    inherited.ui.instances = [{ id: 'local', name: '特殊返回', components: [conflict] }];
    const original = structuredClone(inherited);
    assert.throws(() => createUiConfirmationLayout(inherited), /保留方案“特殊返回”/);
    assert.deepEqual(inherited, original);
  }
});
