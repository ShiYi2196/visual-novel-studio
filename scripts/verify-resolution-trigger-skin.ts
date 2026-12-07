import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { PNG } from 'pngjs';
import { makeId, projectSchema, type UiButtonState } from '../src/core/model';
import { uiSkinAsset } from '../src/core/ui';
import { containedPath } from '../src/desktop/project-store';
import { projectFiles, readPlain, sha256 } from './lib/game-template-files';
import { listTemplateChoiceAcceptance } from './lib/list-template-choice-acceptance';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPreviewWindow } from './lib/ui-preview-window';

const template = process.env.VNS_RESOLUTION_TEMPLATE ?? path.join(process.env.APPDATA!, 'visual-novel-studio/templates/builtin-hungry-lamb@current');
const resolutionId = 'hl_settings_resolution';
const source = await readPlain(template, 'project.vns.json');
const project = projectSchema.parse(JSON.parse(source.toString('utf8')));
const resolution = project.ui.components.find(component => component.id === resolutionId)!;
const assetFor = (state: UiButtonState) => project.assets.find(asset => asset.id === uiSkinAsset(resolution.skin, state))!;

async function backgroundBehind(control: Locator) {
  const previous = await control.evaluate(element => {
    const original = element.style.opacity;
    element.style.opacity = '0';
    return original;
  });
  try { return PNG.sync.read(await control.screenshot({ scale: 'css' })); }
  finally { await control.evaluate((element, original) => { element.style.opacity = original; }, previous); }
}

function checkPixels(actual: PNG, behind: PNG, original: PNG, opacity: number) {
  assert.deepEqual([actual.width, actual.height], [behind.width, behind.height]);
  const rgb = (png: PNG, across: number, down: number) => {
    const offset = 4 * (Math.floor(down * png.height) * png.width + Math.floor(across * png.width));
    return [...png.data.subarray(offset, offset + 4)];
  };
  const corners = [[.02, .12], [.98, .12], [.02, .88], [.98, .88]];
  for (const [across, down] of corners) {
    assert.equal(rgb(original, across, down)[3], 0);
    const shown = rgb(actual, across, down), underneath = rgb(behind, across, down);
    assert.ok(shown.every((value, index) => Math.abs(value - underneath[index]) <= 5), `透明角 ${across},${down} 显示 ${shown}，页面底图 ${underneath}`);
  }
  const across = .15, down = .5;
  const fill = rgb(original, across, down), center = rgb(actual, across, down), base = rgb(behind, across, down);
  assert.equal(fill[3], 255);
  assert.ok(center.slice(0, 3).every((value, index) => Math.abs(value - (fill[index] * opacity + base[index] * (1 - opacity))) <= 6), `按钮填充 ${center}，贴图 ${fill}，页面底图 ${base}，透明度 ${opacity}`);
  return { corners: corners.map(([across, down]) => rgb(actual, across, down)), center, fill, opacity };
}

const skinned: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    for (const relative of projectFiles(project)) {
      const destination = containedPath(path.dirname(projectFile), relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, await readPlain(template, relative), { flag: 'wx' });
    }
    return { ...project, id: makeId('project'), name };
  },
  async run(context) {
    const saved = await context.read();
    const originals = new Map<string, PNG>();
    const checkSkin = async (control: Locator, behind: PNG, state: UiButtonState, label: string) => {
      const asset = assetFor(state);
      const savedAsset = saved.assets.find(item => item.id === asset.id)!;
      if (!originals.has(asset.id)) {
        const bytes = await readPlain(template, asset.path);
        assert.equal(sha256(await readPlain(path.dirname(context.projectFile), savedAsset.path)), sha256(bytes));
        originals.set(asset.id, PNG.sync.read(bytes));
      }
      const image = control.locator('.ui-choice-face .ui-component-own-surface > img.ui-skin-image');
      await expect.poll(async () => decodeURIComponent(await image.getAttribute('src') ?? '')).toContain(savedAsset.path.replaceAll('\\', '/'));
      await expect(image).toBeVisible();
      const face = control.locator('.ui-choice-face');
      const layout = await face.evaluate(element => {
        const bounds = element.getBoundingClientRect(), arrow = element.querySelector('.ui-runtime-choice-arrow > *')!.getBoundingClientRect();
        const text = element.querySelector('.ui-preference-caption')!;
        return { offset: arrow.y + arrow.height / 2 - (bounds.y + bounds.height / 2), textFits: text.scrollWidth <= text.clientWidth + 1 };
      });
      assert.ok(Math.abs(layout.offset) <= 1 && layout.textFits, JSON.stringify(layout));
      try {
        await context.capture(label, control, bytes => {
          context.evidence[label] = checkPixels(PNG.sync.read(bytes), behind, originals.get(asset.id)!, state === 'disabled' && !resolution.skin?.disabled ? .45 : 1);
        });
      } catch (error) {
        context.evidence[`${label}-at-capture`] = await control.evaluate(element => ({ hovered: element.matches(':hover'), pressed: element.matches(':active'), skin: element.querySelector<HTMLImageElement>('img.ui-skin-image')?.currentSrc }));
        throw error;
      }
    };
    for (const [theme, name] of [['codexDark', 'dark'], ['codexLight', 'light']] as const) {
      await context.setTheme(theme);
      await context.design('preferences');
      const canvas = context.page.locator(`[data-component-id="${resolutionId}"]`);
      await context.check(`${name} 设计画布按原图绘制`, async () => checkSkin(canvas, await backgroundBehind(canvas), 'idle', `${name}-design`));
      const preview = await openUiPreviewWindow(context.app, context.page);
      const part = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
      const control = part(resolutionId), trigger = control.getByRole('combobox'), popup = control.getByRole('listbox');
      try {
        await expect(control).toBeVisible();
        const behind = await backgroundBehind(control);
        await context.check(`${name} 预演普通、悬停、按下三张贴图与原画一致`, async () => {
          await part('hl_settings_window').click();
          await trigger.click();
          await popup.getByRole('option', { name: '640 × 360', exact: true }).click();
          await expect(trigger).toHaveText('640 × 360');
          await preview.mouse.move(1, 1);
          await checkSkin(control, behind, 'idle', `${name}-idle`);
          await trigger.hover();
          await checkSkin(control, behind, 'hover', `${name}-hover`);
          const title = await part('hl_settings_label_display').boundingBox(), bounds = await control.boundingBox();
          assert.ok(title && bounds);
          const left = Math.max(0, Math.floor(title.x) - 8), top = Math.max(0, Math.floor(title.y) - 8);
          await preview.screenshot({ path: path.join(context.output, `${name}-settings-detail.png`), scale: 'css', clip: { x: left, y: top, width: Math.ceil(bounds.x + bounds.width - left + 14), height: Math.ceil(bounds.y + bounds.height - top + 10) } });
          await preview.mouse.down();
          try { await checkSkin(control, behind, 'pressed', `${name}-pressed`); }
          finally { await preview.mouse.up(); }
          await expect(popup).toBeFocused();
          await preview.keyboard.press('Escape');
          await expect(trigger).toBeFocused();
          assert.ok(await trigger.evaluate(element => element.matches(':focus-visible') && parseFloat(getComputedStyle(element).outlineWidth) > 0));
        });
        await context.check(`${name} 全屏禁用时透出页面背景，窗口模式可重新选择`, async () => {
          await part('hl_settings_fullscreen').click();
          await expect(trigger).toBeDisabled();
          await checkSkin(control, behind, 'disabled', `${name}-disabled`);
          await part('hl_settings_window').click();
          await expect(trigger).toBeEnabled();
          await trigger.press('ArrowDown');
          await expect(popup.getByRole('option', { selected: true })).toHaveText('640 × 360');
          await preview.keyboard.press('Escape');
        });
      } finally { await preview.getByRole('button', { name: '关闭预览', exact: true }).click(); }
    }
    assert.equal(sha256(await readPlain(template, 'project.vns.json')), sha256(source));
  },
};

await runDesktopAcceptance({ label: '分辨率按钮皮肤', artifactFolder: 'resolution-trigger-skin-2026-12-02', modules: { skinned, fallback: listTemplateChoiceAcceptance } });
