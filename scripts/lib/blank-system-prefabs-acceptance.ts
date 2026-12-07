import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createAuthoringProject, type Project, type UiComponent } from '../../src/core/model';
import { resolveUiControllerPage } from '../../src/core/ui-controller-routes';
import { builtinUiPages, uiQuickButtons } from '../../src/core/ui-page-catalog';
import { systemPrefabSourceId } from '../../src/core/ui-system-prefabs';
import { createUiDesignObject, openUiPrefabLibrary } from './ui-design-controls';

export const blankSystemPrefabsFixture = () => createAuthoringProject('空白系统界面验收');

export function inspectBlankSystemPrefabs(project: Project) {
  const pages = Object.keys(builtinUiPages) as (keyof typeof builtinUiPages)[];
  const components = (page: UiComponent['page']) => project.ui.components.filter(component => component.page === page);
  for (const page of pages) {
    assert.equal(project.ui.pages?.[page]?.layout, 'custom', page);
    assert.ok(components(page).some(component => component.objectRoot), page);
    assert.ok(components(page).every(component => (component.objectRoot || component.objectId) && !component.assetId && !component.nativeSlot));
    assert.equal(project.ui.pages?.[page]?.dialogMotion, undefined);
    assert.deepEqual(resolveUiControllerPage(project, components(page), 'ui:' + page).problems, [], page);
  }
  assert.equal(project.assets.length, 0); assert.equal(project.ui.pages?.say?.showQuickMenu, false);
  const instance = project.ui.prefabInstances?.find(instance => instance.prefabId === systemPrefabSourceId('quickMenu'));
  assert.ok(instance && project.ui.prefabs?.some(prefab => prefab.id === instance.prefabId));
  const menu = components('say').filter(component => component.parentId === instance.rootId);
  assert.deepEqual(menu.map(root => components('say').find(component => component.objectId === root.id && component.kind === 'button')?.action), uiQuickButtons.map(([action]) => action));
  const count = project.ui.components.filter(component => component.objectRoot).length;
  return { pages: pages.length, objects: count, components: project.ui.components.length - count, sources: project.ui.prefabs!.length,
    instances: project.ui.prefabInstances!.length, quickMenuRootId: instance.rootId, quickMenuObjects: menu.map(root => root.id) };
}

export async function verifyBlankSystemPrefabsEditor(page: Page, save: () => Promise<Project>, shot: (name: string) => Promise<void>) {
  const source = await save(), summary = inspectBlankSystemPrefabs(source);
  const choose = page.getByLabel('设计页面', { exact: true }), canvas = page.locator('.ui-canvas:visible');
  const button = (label: string) => page.getByRole('button', { name: label, exact: true });
  const library = page.getByRole('dialog', { name: '预制体库', exact: true });
  const open = async (id: string) => { await openUiPrefabLibrary(page); await library.locator(`[data-system-prefab-id="${id}"]`).click(); };
  for (const screen of ['main', 'say', 'save', 'preferences', 'messageBox'] as const) {
    await choose.selectOption(screen);
    const part = source.ui.components.find(component => component.page === screen && component.objectId && component.kind === 'button'); assert.ok(part);
    await expect(canvas.locator(`[data-component-id="${part.id}"]`)).toHaveCount(1);
    await shot(`blank-prefab-${screen}`);
  }
  await choose.selectOption('say');
  const subject = await createUiDesignObject(page, 'empty');
  await open('save'); await expect(library.getByRole('button', { name: '放入选中对象', exact: true })).toBeDisabled();
  const name = library.getByRole('textbox', { name: '新预制体名称', exact: true });
  await name.focus(); await name.dispatchEvent('compositionstart'); await page.keyboard.press('Escape'); await expect(library).toBeVisible();
  await name.dispatchEvent('compositionend', { data: '字' });
  for (const key of ['Control+s', 'F5', 'F6']) { await page.keyboard.press(key); await expect(name).toBeFocused(); }
  await library.locator('[data-system-prefab-id="navigationButton"]').click();
  await expect(library.getByRole('button', { name: '放入选中对象', exact: true })).toBeEnabled(); await shot('blank-prefab-library');
  await library.getByRole('button', { name: '放入选中对象', exact: true }).click(); await expect(library).toHaveCount(0);
  const placed = await save(), added = placed.ui.components.find(component => component.parentId === subject && component.objectRoot);
  assert.ok(added && placed.ui.prefabInstances?.some(instance => instance.rootId === added.id));
  assert.ok(placed.ui.components.some(component => component.objectId === added.id && component.kind === 'button' && component.action === 'preferences'));
  return { ...summary, selectedParent: subject, placedRoot: added.id };
}

export function blankSystemPrefabsRuntimeCase(project: Project) {
  inspectBlankSystemPrefabs(project);
  const buttonId = (page: UiComponent['page'], action: UiComponent['action']) => {
    const rows = resolveUiControllerPage(project, project.ui.components.filter(component => component.page === page), `ui:${page}`).components;
    const item = rows.find(component => component.kind === 'button' && component.action === action); assert.ok(item, `${page}:${action}`);
    return 'vn_component_' + item.id;
  };
  const line = project.nodes.find(node => node.kind === 'passage')?.lines[0]; assert.ok(line);
  const start = buttonId('main', 'start'), quit = buttonId('main', 'quit'), no = buttonId('messageBox', 'confirmNo');
  const save = buttonId('say', 'save'), back = buttonId('save', 'return');
  return { name: 'blank_system_prefabs', source: `testcase blank_system_prefabs:
    pause until screen "main_menu"
    assert eval renpy.get_widget("main_menu", "vn_main_start") is None
    assert eval renpy.get_widget("main_menu", "${start}") is not None
    screenshot "blank-native-title.png"
    click id "${quit}" pos (.5, .5)
    pause until screen "confirm"
    assert eval renpy.get_widget("confirm", "${no}") is not None
    screenshot "blank-native-confirm.png"
    click id "${no}" pos (.5, .5)
    pause until eval renpy.get_screen("confirm") is None
    click id "${start}" pos (.5, .5)
    pause until eval vn_current_line == "${line.id}" and renpy.get_screen("say") is not None
    assert eval renpy.get_widget("say", "what") is not None and renpy.get_widget("say", "${save}") is not None
    screenshot "blank-native-dialogue.png"
    click id "${save}" pos (.5, .5)
    pause until screen "save"
    assert eval renpy.get_widget("save", "vn_file_slot_1") is not None and renpy.get_widget("save", "vn_game_menu_return") is None
    screenshot "blank-native-save.png"
    click id "vn_file_page_2" pos (.5, .5)
    pause until eval str(FileCurrentPage()) == "2"
    click id "vn_file_slot_1" pos (.5, .5)
    pause until eval renpy.can_load("2-1")
    assert eval renpy.can_load("2-1")
    click id "${back}" pos (.5, .5)
    pause until screen "say"
    assert eval vn_current_line == "${line.id}"
` };
}
