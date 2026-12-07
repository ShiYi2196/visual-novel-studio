import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type UiComponent } from '../../src/core/model';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openUiPreviewWindow } from './ui-preview-window';

const ids = { choice: 'visual_resolution', window: 'visual_window', fullscreen: 'visual_fullscreen', open: 'visual_open_preferences' };
const choiceLabel = '窗口分辨率';
const choices = [{ label: '640 × 360', value: '640x360' }, { label: '960 × 540', value: '960x540' }, { label: '1280 × 720', value: '1280x720' }];
const skins = {
  panel: { id: 'visual_choice_panel', color: [247, 216, 147] },
  idle: { id: 'visual_choice_idle', color: [255, 247, 224] },
  hover: { id: 'visual_choice_hover', color: [204, 223, 247] },
  selected: { id: 'visual_choice_selected', color: [166, 224, 184] },
  pressed: { id: 'visual_choice_pressed', color: [239, 186, 143] },
} as const;
const assetPath = (id: string) => `assets/${id}.png`;
const displaySelected = '#4e8c63';
const displayIdle = '#38434c';

export function listTemplateChoiceFixture(name: string) {
  const project = createProject(name);
  project.playerDefaults = { fullscreen: false, windowSize: '640x360' };
  project.ui.pages = { main: { layout: 'custom' }, preferences: { layout: 'custom', background: '#26313a' } };
  project.assets.push(...Object.values(skins).map(({ id }) => ({ id, kind: 'image' as const, category: 'ui' as const, name: id, path: assetPath(id), width: 64, height: 24 })));
  const screen: UiComponent = { id: ids.choice, kind: 'preferenceChoice', page: 'preferences', preference: 'windowSize', text: choiceLabel,
    x: .73, y: .916, width: .24, height: .062, style: { textColor: '#232721', hoverTextColor: '#232721', selectedTextColor: '#232721', fontSize: 24, background: '#fff4d8' },
    selector: { options: choices.map(choice => ({ ...choice })), itemHeight: 48, popupBackgroundId: skins.panel.id,
      itemSkin: { idle: skins.idle.id, hover: skins.hover.id, selected: skins.selected.id, pressed: skins.pressed.id, fit: 'stretch' } } };
  const mode: UiComponent = { id: ids.window, kind: 'button', page: 'preferences', text: '窗口', action: 'window',
    x: .18, y: .2, width: .18, height: .075, style: { background: displayIdle, selectedBackground: displaySelected, textColor: '#ffffff', fontSize: 24 } };
  project.ui.components.push(screen, mode, { ...mode, style: { ...mode.style }, id: ids.fullscreen, text: '全屏', action: 'fullscreen', x: .42 },
    { ...mode, style: { ...mode.style }, id: ids.open, page: 'main', action: 'preferences', text: '设置', x: .38, y: .36, width: .24 });
  return project;
}

export async function prepareListTemplateChoiceAssets(directory: string) {
  await mkdir(path.join(directory, 'assets'), { recursive: true });
  for (const [name, { id, color }] of Object.entries(skins)) {
    const png = new PNG({ width: 64, height: 24 });
    for (let top = 0; top < png.height; top++) for (let left = 0; left < png.width; left++) {
      const offset = (top * png.width + left) * 4;
      png.data.set([...color, name === 'panel' || left >= 6 && left < 58 && top >= 2 && top < 22 ? 255 : 0], offset);
    }
    await writeFile(path.join(directory, assetPath(id)), PNG.sync.write(png));
  }
}

export function inspectListTemplateChoicePopup(buffer: Buffer) {
  const png = PNG.sync.read(buffer);
  const counts = { panel: 0, idle: 0, selected: 0, darkText: 0 };
  for (let offset = 0; offset < png.data.length; offset += 4) {
    const channels = png.data.subarray(offset, offset + 3);
    for (const key of ['panel', 'idle', 'selected'] as const) if (channels.every((value, index) => Math.abs(value - skins[key].color[index]) <= 5)) counts[key]++;
    if (channels.every(value => value < 67)) counts.darkText++;
  }
  for (const key of ['panel', 'idle', 'selected', 'darkText'] as const) assert.ok(counts[key] > 16, `${key} ${JSON.stringify(counts)}`);
  return counts;
}

export const listTemplateChoiceAcceptance: DesktopAcceptanceModule = {
  fixture: context => listTemplateChoiceFixture(context.name),
  prepare: context => prepareListTemplateChoiceAssets(path.dirname(context.projectFile)),
  async run(context) {
    const { page, app } = context;
    await context.design('preferences');
    const savedBefore = await readFile(context.projectFile);
    const groups: Record<string, unknown> = {};
    context.evidence.choicePreview = groups;
    for (const theme of ['codexDark', 'codexLight'] as const) {
      await context.check(`独立预演 ${theme} 使用作者下拉贴图，键盘选择与回退不关闭设置页`, async () => {
        await context.setTheme(theme);
        const preview = await openUiPreviewWindow(app, page);
        await app.evaluate(({ BrowserWindow }) => {
          const window = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('#ui-preview'));
          if (!window) throw new Error('独立预演窗口未打开。');
          if (window.isMaximized()) window.unmaximize();
          window.setContentSize(1060, 620);
        });
        await expect(preview.locator('html')).toHaveAttribute('data-editor-theme', theme);
        const errors: string[] = [];
        preview.on('pageerror', error => errors.push(error.message));
        const trigger = preview.getByRole('combobox', { name: choiceLabel, exact: true });
        const popup = preview.getByRole('listbox', { name: choiceLabel + '选项', exact: true });
        const option = (index: number) => popup.getByRole('option', { name: choices[index].label, exact: true });
        const state = async (index: number) => {
          const id = await option(index).getAttribute('id');
          assert.ok(id);
          await expect(popup).toHaveAttribute('aria-activedescendant', id);
        };
        await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
        await expect(trigger).toHaveText(choices[0].label);
        await trigger.click();
        await expect(popup).toBeFocused();
        await state(0);
        await expect(option(0)).toHaveAttribute('aria-selected', 'true');
        await expect(popup.locator('.ui-runtime-choice-panel-image img:visible')).toHaveAttribute('src', /visual_choice_panel\.png/);
        await expect(option(0).locator('img:visible')).toHaveAttribute('src', /visual_choice_selected\.png/);
        await expect(option(1).locator('img:visible')).toHaveAttribute('src', /visual_choice_idle\.png/);
        await expect(option(0)).toHaveCSS('color', 'rgb(35, 39, 33)');
        const anchor = await trigger.boundingBox(), bounds = await popup.boundingBox();
        assert.ok(anchor && bounds);
        const viewport = await preview.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        assert.ok(Math.abs(bounds.width - anchor.width) <= 2, JSON.stringify({ anchor, bounds, viewport }));
        assert.ok(bounds.x >= 7 && bounds.y >= 7 && bounds.x + bounds.width <= viewport.width - 7 && bounds.y + bounds.height <= viewport.height - 7, JSON.stringify({ bounds, viewport }));
        assert.ok(bounds.y + bounds.height <= anchor.y + 2, `靠底下拉应向上打开 ${JSON.stringify({ anchor, bounds, viewport })}`);
        const textFits = await option(0).locator(':scope > span:last-child').evaluate(element => element.scrollWidth <= element.clientWidth + 1);
        assert.ok(textFits, '窗口分辨率文案被裁切');
        let pixels: ReturnType<typeof inspectListTemplateChoicePopup> | undefined;
        await context.capture(`choice-popup-${theme}`, popup, png => { pixels = inspectListTemplateChoicePopup(png); });
        await preview.keyboard.press('End'); await state(2);
        await preview.keyboard.press('Home'); await state(0);
        await preview.keyboard.press('Escape');
        await expect(popup).toBeHidden();
        await expect(trigger).toBeFocused();
        await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
        await expect(trigger).toHaveText(choices[0].label);
        await trigger.press('ArrowDown'); await expect(popup).toBeVisible();
        await option(1).click(); await expect(trigger).toHaveText(choices[1].label);
        await expect(popup).toBeHidden();
        const window = preview.locator(`[data-preview-component="${ids.window}"]`), fullscreen = preview.locator(`[data-preview-component="${ids.fullscreen}"]`);
        await expect(window).toHaveCSS('background-color', 'rgb(78, 140, 99)');
        await context.capture(`choice-window-selected-${theme}`, preview);
        await fullscreen.click(); await preview.mouse.move(1, 1);
        await expect(fullscreen).toHaveCSS('background-color', 'rgb(78, 140, 99)');
        await expect(window).toHaveCSS('background-color', 'rgb(56, 67, 76)');
        await expect(trigger).toBeDisabled();
        await context.capture(`choice-fullscreen-selected-${theme}`, preview);
        await window.click(); await preview.mouse.move(1, 1);
        await expect(trigger).toBeEnabled();
        await expect(trigger).toHaveText(choices[1].label);
        await expect(window).toHaveCSS('background-color', 'rgb(78, 140, 99)');
        await preview.getByRole('button', { name: '恢复测试值', exact: true }).click();
        await expect(trigger).toHaveText(choices[0].label);
        await expect(window).toHaveCSS('background-color', 'rgb(78, 140, 99)');
        await expect(fullscreen).toHaveCSS('background-color', 'rgb(56, 67, 76)');
        assert.deepEqual(await readFile(context.projectFile), savedBefore);
        assert.deepEqual(errors, []);
        groups[theme] = { viewport, anchor, bounds, textFits, pixels };
        await preview.getByRole('button', { name: '关闭预览', exact: true }).click();
        await expect.poll(() => preview.isClosed()).toBe(true);
      });
    }
  },
};

export function listTemplateChoiceNativeCase(name: string) {
  const testcase = { name: 'authored_resolution_dropdown', source: `testcase authored_resolution_dropdown:
    pause until screen "main_menu"
    click id "vn_component_${ids.open}" pos (.5, .5)
    pause until screen "preferences"
    assert eval vn_preference_get("fullscreen") is False
    assert eval vn_preference_get("windowSize") == "640x360"
    assert eval renpy.get_widget("preferences", "vn_component_${ids.window}").is_selected()
    screenshot "choice-native-window-selected"
    click id "vn_component_${ids.choice}_choice" pos (.5, .5)
    pause until screen "vn_preference_popup"
    assert eval renpy.get_screen("vn_preference_popup").scope["popup_width"] == round(config.screen_width * .24)
    assert eval renpy.get_screen("vn_preference_popup").scope["popup_y"] + renpy.get_screen("vn_preference_popup").scope["popup_height"] <= round(config.screen_height * .916) + 1
    assert eval renpy.get_widget("vn_preference_popup", "vn_preference_option_0").is_selected()
    $ qa_trace("choice-popup", width=renpy.get_screen("vn_preference_popup").scope["popup_width"], y=renpy.get_screen("vn_preference_popup").scope["popup_y"], height=renpy.get_screen("vn_preference_popup").scope["popup_height"], size=renpy.get_physical_size())
    screenshot "choice-native-popup"
    keysym "K_ESCAPE"
    assert not screen "vn_preference_popup"
    assert screen "preferences"
    assert eval vn_preference_get("windowSize") == "640x360"
    click id "vn_component_${ids.choice}_choice" pos (.5, .5)
    assert screen "vn_preference_popup"
    assert eval renpy.get_widget("vn_preference_popup", "vn_preference_option_1").is_sensitive()
    click id "vn_preference_option_1" pos (.5, .5)
    pause until eval renpy.get_physical_size() == (960, 540)
    assert eval vn_preference_get("windowSize") == "960x540"
    assert not screen "vn_preference_popup"
    $ qa_trace("choice-selected", size=renpy.get_physical_size(), value=vn_preference_get("windowSize"))
    click id "vn_component_${ids.fullscreen}" pos (.5, .5)
    pause until eval vn_preference_get("fullscreen") is True
    assert eval renpy.get_widget("preferences", "vn_component_${ids.fullscreen}").is_selected()
    assert eval not renpy.get_widget("preferences", "vn_component_${ids.choice}_choice").is_sensitive()
    screenshot "choice-native-fullscreen-selected"
    click id "vn_component_${ids.window}" pos (.5, .5)
    pause until eval vn_preference_get("fullscreen") is False
    assert eval renpy.get_widget("preferences", "vn_component_${ids.window}").is_selected()
    assert eval renpy.get_widget("preferences", "vn_component_${ids.choice}_choice").is_sensitive()
    pause until eval renpy.get_physical_size() == (960, 540)
    assert eval vn_preference_get("windowSize") == "960x540"
` };
  return { project: listTemplateChoiceFixture(name), testcase };
}
