import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { planAihongConfirmationTemplate } from '../scripts/upgrade-aihong-confirmation-template';
import { packageContents, selfContainedPage } from '../src/core/extension-package';
import { createConfirmationPage } from '../src/core/game-flow';
import { createAuthoringProject, createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { uiConfirmationProjectFormat } from '../src/core/project-format';
import { baseConfirmationInterface, defaultConfirmationPageId } from '../src/core/ui-confirmation-schema';
import { uiControllerPageInputs } from '../src/core/ui-controller-page-ports';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { nativeConfirmationSlots } from '../src/core/ui-native-confirmation';
import { builtinUiPages } from '../src/core/ui-page-catalog';
import { uiPageInterface } from '../src/core/ui-page-interface';
import { uiPageOpeningDefaults } from '../src/core/ui-page-opening';
import { packageSource } from './helpers/extension-packages';

function confirmationTree(project: Project, pageId = defaultConfirmationPageId) {
  const components = pageId === defaultConfirmationPageId ? project.ui.components.filter(component => component.page === 'messageBox')
    : project.ui.customPages.find(page => page.id === pageId)!.components;
  const root = (name: string) => {
    const component = components.find(item => item.objectRoot && item.name === name);
    assert.ok(component, name);
    return component;
  };
  const mask = root('全屏遮罩'), window = root('弹窗窗口');
  const message = root('提示文字'), confirm = root('确定按钮'), cancel = root('取消按钮');
  assert.deepEqual(components.filter(component => component.objectRoot && !component.parentId).map(component => component.id).sort(), [mask.id, window.id].sort());
  assert.deepEqual(components.filter(component => component.controller).map(component => component.id), [window.id]);
  assert.deepEqual([mask.x, mask.y, mask.width, mask.height], [0, 0, 1, 1]);
  assert.ok(components.some(component => component.kind === 'image' && component.objectId === mask.id && component.style?.background?.length === 9));
  assert.deepEqual([window.layout?.anchorX, window.layout?.anchorY, window.layout?.pivotX, window.layout?.pivotY], [.5, .5, .5, .5]);
  assert.ok(window.width > 0 && window.height > 0);
  for (const child of [message, confirm, cancel]) assert.equal(child.parentId, window.id);
  const rawText = components.find(component => component.objectId === message.id && component.kind === 'text');
  assert.ok(rawText && !rawText.binding);
  const projected = resolveUiControllerPage(project, components, pageId);
  assert.deepEqual(projected.problems, []);
  assert.equal(uiControllerPageInputs(projected.components.find(component => component.id === rawText.id))?.text?.parameterId, 'message');
  for (const [button, action] of [[confirm, 'confirmYes'], [cancel, 'confirmNo']] as const) {
    assert.ok(components.some(component => component.objectId === button.id && component.kind === 'image'));
    assert.equal(projected.components.find(component => component.objectId === button.id && component.kind === 'button')?.action, action);
  }
  return { components, window, message };
}

const template = async (slug: 'aihong' | 'studio-martial-growth') => projectSchema.parse(JSON.parse(await readFile(new URL(`../resources/templates/${slug}/project.vns.json`, import.meta.url), 'utf8')));

test('空白作者作品直接保存确认框对象树；旧工程仍读出原格式和系统契约', () => {
  const project = projectSchema.parse(createAuthoringProject('新作品'));
  const { components, window } = confirmationTree(project);
  assert.ok(components.some(component => component.kind === 'image' && component.objectId === window.id));
  assert.equal(project.ui.pages?.messageBox?.dialogMotion, undefined);
  assert.equal(project.schemaVersion, uiConfirmationProjectFormat);
  assert.deepEqual(uiPageInterface(project, defaultConfirmationPageId), baseConfirmationInterface());
  const old = projectSchema.parse(createProject());
  assert.equal(old.schemaVersion, 1);
  assert.equal(old.ui.pageInterfaces, undefined);
  assert.deepEqual(old.ui.components, []);
  assert.deepEqual(nativeConfirmationSlots(old.ui.components), { message: true, yes: true, no: true });
  assert.deepEqual(uiPageInterface(old, defaultConfirmationPageId), baseConfirmationInterface());
});

test('新增确认框模板为阻挡底层的透明等待弹窗，控制器挂在窗口', () => {
  const project = createProject();
  const created = createConfirmationPage(project, '  购买道具  ');
  assert.equal(created.page.dialogMotion, undefined);
  assert.equal(created.page.name, '购买道具');
  assert.equal(created.page.background, undefined);
  assert.deepEqual(uiPageOpeningDefaults(project, created.page.id), {
    presentation: 'overlay', wait: true, input: 'block', lifetime: 'owner', closeOnEscape: true, autoClose: 0,
  });
  const saved = projectSchema.parse(project), { components, window } = confirmationTree(saved, created.page.id);
  assert.equal(created.windowRootId, window.id);
  for (const button of components.filter(component => component.kind === 'button')) {
    assert.ok(components.some(component => component.kind === 'text' && component.objectId === button.objectId));
    assert.equal(button.nativeSlot, undefined);
  }
  assert.deepEqual(uiPageInterface(saved, created.page.id)?.inputs, baseConfirmationInterface().inputs);
  assert.equal(saved.schemaVersion, uiConfirmationProjectFormat);
});

test('确认页扩展保留内置契约与透明覆盖层，不将工程主题背景写进页面', () => {
  const project = createAuthoringProject();
  project.ui.background = '#b7531e';
  delete project.ui.pageInterfaces;
  assert.equal(builtinUiPages.messageBox.overStage, true);
  const content = selfContainedPage(project, undefined, 'messageBox');
  assert.equal(content.settings.background, undefined);
  assert.equal(content.settings.backgroundOpacity, undefined);
  assert.deepEqual(content.pageInterface, baseConfirmationInterface());
  assert.equal(selfContainedPage(project, undefined, 'main').settings.background, '#b7531e');
  const source = packageSource('studio.test-confirmation', '1.0.0', project, [{ kind: 'page', id: 'confirmation', name: '确认页', slot: 'messageBox' }]);
  assert.deepEqual(packageContents(source).problems, []);
  const legacy = createProject();
  legacy.ui.pages = { messageBox: { layout: 'custom', background: '#282828', backgroundOpacity: .4 } };
  const authored = selfContainedPage(legacy, undefined, 'messageBox');
  assert.equal(authored.settings.background, '#282828');
  assert.equal(authored.settings.backgroundOpacity, .4);
  assert.equal(authored.pageInterface, undefined);
});

test('松风与哀鸿的随附确认页有可编辑窗口，哀鸿继续引用原作遮罩上的提示底图', async () => {
  for (const slug of ['studio-martial-growth', 'aihong'] as const) {
    const project = await template(slug), { window, components } = confirmationTree(project);
    assert.equal(project.ui.pages?.messageBox?.dialogMotion?.windowId, window.id);
    if (slug === 'aihong') {
      const surface = components.find(component => component.assetId === 'ai_ui_6a64387e34b99232');
      assert.ok(surface);
      assert.equal(surface.objectId, 'ai_confirm_header');
      assert.ok(surface.imageEffects?.cropWidth && surface.imageEffects.cropWidth < .4);
      assert.equal(components.find(component => component.id === surface.objectId)?.parentId, window.id);
      assert.equal(components.some(component => component.id === 'studio_ui_messagebox_owner'), false);
    }
  }
});

test('本机哀鸿确认迁移只改匹配的旧确认页，保留素材、作品身份和其余内容', async () => {
  const bundled = await template('aihong'), old = structuredClone(bundled);
  old.id = 'project_62ba201cdffb42cf9e6e7de05c21647f';
  old.schemaVersion = 21;
  old.ui.pages!.messageBox = { layout: 'custom', backgroundOpacity: 0 };
  delete old.ui.pageInterfaces;
  old.ui.components = old.ui.components.filter(component => !['ai_confirm_window', 'ai_confirm_header', 'ai_confirm_mask_image'].includes(component.id));
  const component = (id: string) => old.ui.components.find(item => item.id === id)!;
  delete component('ai_confirm_panel_owner').layer;
  component('ai_confirm_panel').objectId = 'ai_confirm_panel_owner';
  delete component('ai_confirm_panel').imageEffects;
  const positions = [
    ['ai_confirm_message_owner', 0.29870138367017113, 0.37817902741608794, 0.38716119130452475, 0.06155565049913195],
    ['ai_confirm_yes_owner', 0.32665677070617677, 0.5009259259259259, 0.15520833333333334, 0.06111111111111111],
    ['ai_confirm_no_owner', 0.5026984373728435, 0.5009259259259259, 0.15520833333333334, 0.06111111111111111],
  ] as const;
  for (const [id, x, y, width, height] of positions) {
    const root: UiComponent = component(id);
    delete root.parentId;
    Object.assign(root, { x, y, width, height });
  }
  component('ai_confirm_message_owner').controller = { version: 1, routes: [{ kind: 'text', targetId: 'ai_confirm_message', binding: 'confirmation' }] };
  component('ai_confirm_yes').action = 'confirmYes';
  component('ai_confirm_no').action = 'confirmNo';
  const untouched = structuredClone(old), updated = planAihongConfirmationTemplate(old, bundled)!;
  assert.deepEqual(old, untouched);
  assert.equal(updated.id, old.id);
  assert.deepEqual(updated.nodes, old.nodes);
  assert.deepEqual(updated.assets, old.assets);
  assert.deepEqual(updated.ui.components.filter(item => item.page !== 'messageBox'), old.ui.components.filter(item => item.page !== 'messageBox'));
  confirmationTree(projectSchema.parse(updated));
  assert.equal(planAihongConfirmationTemplate(updated, bundled), undefined);
  component('ai_confirm_yes_owner').x += .02;
  assert.throws(() => planAihongConfirmationTemplate(old, bundled), /布局坐标/);
});
