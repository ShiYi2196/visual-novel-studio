import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, withAuthorWorkflowFormat } from '../../src/core/project-format';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { createUiDesignObject } from './ui-design-controls';
import { uiImageFixturePng } from './ui-image-fixture';

const imageAsset = 'mode_picture';
const hoverAsset = 'mode_picture_hover';
const ownerId = 'image_mode_owner';
const imageId = 'image_mode_legacy';
const pictureModeId = 'image_mode_picture';
const colorModeId = 'image_mode_color';
const baseFill = '#28644f';
const picturePath = 'assets/mode-picture.png';
const hoverPath = 'assets/mode-picture-hover.png';

export function listTemplateImageFixture(name: string) {
  const project = createProject(name);
  project.width = 1280;
  project.height = 720;
  project.assets.push(
    { id: imageAsset, name: '模式验收图片', kind: 'image', category: 'ui', path: picturePath, width: 64, height: 32 },
    { id: hoverAsset, name: '模式验收悬停图片', kind: 'image', category: 'ui', path: hoverPath, width: 64, height: 32 },
  );
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom', background: '#101820' } };
  const root: UiComponent = { id: ownerId, name: '旧版混合图像', page: 'main', kind: 'panel', objectRoot: true, text: '', x: .04, y: .15, width: .26, height: .65 };
  const image: UiComponent = { id: imageId, name: '图像', page: 'main', kind: 'image', text: '', objectId: ownerId, x: 0, y: 0, width: 1, height: 1, assetId: imageAsset,
    style: { background: baseFill, hoverBackground: '#3a8170', imageFit: 'contain', radius: 12 }, skin: { hover: hoverAsset, pressed: imageAsset }, imageEffects: { tint: '#ffffff' } };
  const button: UiComponent = { ...image, id: 'image_mode_click', name: '点击交互', kind: 'button', assetId: undefined, imageEffects: undefined, style: undefined, skin: { hideText: true } };
  project.ui.components = [...project.ui.components.filter(component => component.page !== 'main'), root, image, button];
  requireProjectFormat(project, 13);
  return withAuthorWorkflowFormat(project);
}

export async function prepareListTemplateImageAssets(directory: string) {
  await mkdir(path.join(directory, 'assets'), { recursive: true });
  await Promise.all([
    writeFile(path.join(directory, picturePath), uiImageFixturePng()),
    writeFile(path.join(directory, hoverPath), uiImageFixturePng(true)),
  ]);
}

export const listTemplateImageAcceptance: DesktopAcceptanceModule = {
  fixture: context => listTemplateImageFixture(context.name),
  prepare: context => prepareListTemplateImageAssets(path.dirname(context.projectFile)),
  async run(context) {
    const { page } = context;
    await context.design('main');
    const card = page.locator(`[data-ui-object-component="${imageId}"]`);
    const group = card.getByRole('group', { name: '图像类型', exact: true });
    const picture = group.getByRole('button', { name: '图片', exact: true });
    const color = group.getByRole('button', { name: '自定义色块', exact: true });
    const fill = card.locator('[data-ui-design-field="background"] .ui-design-hex');
    const painted = page.locator(`.ui-canvas:visible [data-component-id="${imageId}"]`);
    const pixels = painted.locator(`svg[data-ui-image-source="${imageAsset}"]:visible`);
    const showCard = async () => {
      await context.selectObject(ownerId);
      const disclosure = card.locator('details.ui-inline-component-card');
      if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
      await expect(group).toBeVisible();
    };
    const initial = await context.read();
    await context.check('新建图像默认图片，旧图片与底色仍合成显示', async () => {
      await createUiDesignObject(page, 'image');
      const modes = page.locator('.ui-inspector').getByRole('group', { name: '图像类型', exact: true });
      await expect(modes.getByRole('button', { name: '图片', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.ui-inspector [data-ui-design-field="background"]')).toHaveCount(0);
      await showCard();
      await expect(picture).toHaveAttribute('aria-pressed', 'true');
      await expect(painted).toHaveCSS('background-color', 'rgb(40, 100, 79)');
      await expect(pixels).toBeVisible();
      await expect(fill).toHaveCount(0);
      await context.capture('image-legacy-and-picture');
    });
    await context.check('色块与图片字段互斥，两个模式均可在深浅199px栏切换', async () => {
      const panel = page.locator('.ui-inspector-shell .inspector-scroll');
      await context.narrowTo199(panel);
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        await color.click();
        await expect(fill).toBeVisible();
        await expect(card.getByRole('combobox', { name: '图片素材', exact: true })).toHaveCount(0);
        await expect(pixels).toHaveCount(0);
        await expect(painted).toHaveCSS('background-color', 'rgb(40, 100, 79)');
        await context.assertNoHorizontalOverflow(`色块 ${theme}`, panel, 199);
        await context.capture(`image-color-${theme}`);
        await picture.click();
        await expect(fill).toHaveCount(0);
        await expect(card.getByRole('combobox', { name: '图片素材', exact: true })).toHaveValue('模式验收图片');
        await expect(painted).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(pixels).toBeVisible();
        await context.assertNoHorizontalOverflow(`图片 ${theme}`, panel, 199);
        await context.capture(`image-picture-${theme}`);
      }
      await context.restoreWidth();
    });
    await context.check('保存重开保留模式和未显示的旧数据', async () => {
      const saved = await context.save();
      const before = initial.ui.components.find(component => component.id === imageId);
      const after = saved.ui.components.find(component => component.id === imageId);
      assert.ok(before && after);
      assert.equal(after.imageMode, 'image');
      assert.equal(after.assetId, before.assetId);
      assert.deepEqual(after.style, before.style);
      assert.deepEqual(after.skin, before.skin);
      assert.deepEqual(after.imageEffects, before.imageEffects);
      assert.ok(saved.schemaVersion > initial.schemaVersion);
      await context.reopen();
      await context.design('main');
      await context.selectObject(ownerId);
      const reopenedCard = context.page.locator(`[data-ui-object-component="${imageId}"]`);
      const disclosure = reopenedCard.locator('details.ui-inline-component-card');
      if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click();
      await expect(reopenedCard.getByRole('group', { name: '图像类型', exact: true }).getByRole('button', { name: '图片', exact: true })).toHaveAttribute('aria-pressed', 'true');
      const reopenedImage = context.page.locator(`.ui-canvas:visible [data-component-id="${imageId}"]`);
      await expect(reopenedImage).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(reopenedImage.locator(`svg[data-ui-image-source="${imageAsset}"]:visible`)).toBeVisible();
      context.evidence.imageMode = { previousFormat: initial.schemaVersion, savedFormat: saved.schemaVersion, imageId };
    });
  },
};

export function listTemplateImageNativeCase(name: string): { project: Project; testcase: { name: string; source: string } } {
  const project = listTemplateImageFixture(name);
  const legacy = project.ui.components.find(component => component.id === imageId)!;
  project.ui.components.push(
    { ...legacy, id: pictureModeId, objectId: undefined, imageMode: 'image', x: .37, y: .15, width: .26, height: .65 },
    { ...legacy, id: colorModeId, objectId: undefined, imageMode: 'color', x: .70, y: .15, width: .26, height: .65 },
  );
  return { project: withAuthorWorkflowFormat(project), testcase: { name: 'image_display_modes', source: `testcase image_display_modes:
    pause until screen "main_menu"
    move pos (8, 8)
    pause until eval vn_ui_get("${imageId}", "imageStatus") == "loaded"
    pause until eval vn_ui_get("${pictureModeId}", "imageStatus") == "loaded"
    assert eval vn_ui_get("${colorModeId}", "imageStatus") == "empty" and vn_ui_get("${colorModeId}", "imageSource") == ""
    assert eval vn_ui_get("${colorModeId}", "image") == "${imageAsset}"
    assert eval vn_ui_get("${pictureModeId}", "background") == "${baseFill}"
    screenshot "image-display-modes.png"
` } };
}

export function inspectListTemplateImageNativeScreenshot(buffer: Buffer) {
  const png = PNG.sync.read(buffer);
  const read = (left: number, top: number) => {
    const offset = (Math.floor(png.height * top) * png.width + Math.floor(png.width * left)) * 4;
    return [...png.data.subarray(offset, offset + 3)];
  };
  const samples = { legacyTop: read(.15, .23), pictureTop: read(.48, .23), colorTop: read(.81, .23), legacyCenter: read(.15, .46), pictureCenter: read(.48, .46), colorCenter: read(.81, .46) };
  const matches = (actual: number[], expected: number[]) => actual.every((channel, index) => Math.abs(channel - expected[index]) <= 5);
  assert.ok(matches(samples.legacyTop, [40, 100, 79]), JSON.stringify(samples));
  assert.ok(matches(samples.pictureTop, [16, 24, 32]), JSON.stringify(samples));
  assert.ok(matches(samples.colorTop, [40, 100, 79]), JSON.stringify(samples));
  assert.ok(matches(samples.legacyCenter, samples.pictureCenter), JSON.stringify(samples));
  assert.ok(matches(samples.colorCenter, [40, 100, 79]), JSON.stringify(samples));
  assert.equal(matches(samples.pictureCenter, samples.colorCenter), false, JSON.stringify(samples));
  return samples;
}
