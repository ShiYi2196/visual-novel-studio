import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { dataTableProjectFormat, sceneInteractionObjectProjectFormat } from '../src/core/project-format';
import { storyObjectKey } from '../src/core/story-object-schema';
import type { DesktopAcceptanceModule, DesktopAcceptanceTheme } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { moverIds } from './lib/godot-scene-movers-fixture';
import { sailRegion, sceneInteractionFixture } from './lib/scene-interaction-fixture';
import { openStoryMode } from './lib/story-workspace';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';
import { uiFixturePng } from './lib/ui-fixture-image';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const stagePanel = (page: Page) => page.locator('.preview-interaction-stage.editing');

async function checkSail(canvas: Locator, after = -1) {
  await expect(canvas).toBeVisible({ timeout: 25000 });
  await expect.poll(async () => Number(await canvas.getAttribute('data-revision'))).toBeGreaterThan(after);
  const sail = await canvas.evaluate((surface: HTMLCanvasElement) =>
    [...surface.getContext('2d')!.getImageData(574, 194, 1, 1).data.slice(0, 3)]);
  assert.ok(sail.every((value, i) => Math.abs(value - [45, 98, 170][i]) <= 12), '互动舞台斜帆像素不符 ' + sail.join(','));
  return Number(await canvas.getAttribute('data-revision'));
}

async function openStage(page: Page) {
  await openStoryMode(page, 'script');
  await button(page.locator('.script-scroll'), '在舞台编辑 ' + sailRegion.name).click();
  const stage = stagePanel(page);
  await expect(stage).toBeVisible();
  await checkSail(stage.locator('canvas.story-godot-canvas'));
  return stage;
}

async function geometry(stage: Locator, region: Locator) {
  const view = await stage.locator('.interaction-surface').boundingBox();
  const box = await region.boundingBox();
  assert.ok(view && box && view.width && view.height);
  return { x: (box.x - view.x) / view.width, y: (box.y - view.y) / view.height,
    width: box.width / view.width, height: box.height / view.height };
}

function compare(actual: typeof sailRegion | Awaited<ReturnType<typeof geometry>>, expected: Awaited<ReturnType<typeof geometry>>) {
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(actual[key] - expected[key]) < .002, key + ': ' + JSON.stringify({ actual, expected }));
}

function binding(project: Project) {
  const node = project.nodes.find(item => item.kind === 'interaction');
  assert.ok(node);
  assert.equal(node.hotspots.length, 1);
  const [region] = node.hotspots;
  assert.equal(region.id, sailRegion.id);
  return { region, target: { kind: 'scene', sceneId: node.sceneId, entityId: moverIds.sail } as const };
}

function acceptance(theme: DesktopAcceptanceTheme): DesktopAcceptanceModule {
  return {
    fixture: ({ name }) => sceneInteractionFixture(createProject(name)).project,
    async prepare({ projectFile }) {
      const assets = path.join(path.dirname(projectFile), 'assets');
      await mkdir(assets, { recursive: true });
      await writeFile(path.join(assets, 'flag.png'), uiFixturePng(), { flag: 'wx' });
    },
    async run(context) {
      await context.setTheme(theme);
      const initial = await context.read();
      const { region, target } = binding(initial);
      assert.equal(initial.schemaVersion, dataTableProjectFormat);
      assert.equal(region.objectTarget, undefined);
      const stage = await openStage(context.page);
      const hotspot = stage.locator('[data-hotspot-id="' + sailRegion.id + '"]');
      const selector = stage.getByLabel('点击对象', { exact: true });
      const pick = button(stage, '点选对象');
      await context.check('切换无参考演出与自动参考，当前场景实体继续显示', async () => {
        const reference = stage.getByLabel('参考演出', { exact: true });
        const canvas = stage.locator('canvas.story-godot-canvas');
        const initial = Number(await canvas.getAttribute('data-revision'));
        await reference.selectOption('');
        const blank = await checkSail(canvas, initial);
        await reference.selectOption(':automatic');
        await checkSail(canvas, blank);
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
      });
      await context.check('在互动舞台点选斜帆，热区继承父级变换', async () => {
        await expect(hotspot).toHaveAttribute('data-bound', 'false');
        compare(await geometry(stage, hotspot), sailRegion);
        await pick.click();
        const sail = button(stage, '跟随 斜帆');
        await expect(sail).toBeVisible();
        const outline = await geometry(stage, sail);
        const span = 120 / Math.sqrt(2);
        compare(outline, { x: (600 - span / 2) / 1280, y: (220 - span / 2) / 720, width: span / 1280, height: span / 720 });
        await context.capture('01-点选斜帆');
        await sail.click();
        await expect(hotspot).toHaveAttribute('data-bound', 'true');
        await expect(selector).toHaveValue(storyObjectKey(target));
        compare(await geometry(stage, hotspot), outline);
        context.evidence.pick = { target, outline };
      });
      await context.check('解除跟随后恢复手绘矩形，撤销可恢复绑定', async () => {
        await selector.selectOption('');
        await expect(hotspot).toHaveAttribute('data-bound', 'false');
        compare(await geometry(stage, hotspot), sailRegion);
        await button(context.page.locator('.header-actions'), '撤销').click();
        await expect(hotspot).toHaveAttribute('data-bound', 'true');
        await expect(selector).toHaveValue(storyObjectKey(target));
      });
      await context.check('Ctrl+S 后正常关闭并重开，保留格式及场景实体引用', async () => {
        await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'true');
        await context.page.keyboard.press('Control+s');
        await expectWorkbenchSaved(context.page, 30_000);
        const saved = await context.read();
        assert.equal(saved.schemaVersion, sceneInteractionObjectProjectFormat);
        assert.deepEqual(binding(saved).region, { ...region, objectTarget: target });
        await context.reopen();
        const reopened = await openStage(context.page);
        await expect(context.page.locator('html')).toHaveAttribute('data-editor-theme', theme);
        await expect(reopened.getByLabel('点击对象', { exact: true })).toHaveValue(storyObjectKey(target));
        await expect(reopened.locator('[data-hotspot-id="' + sailRegion.id + '"]')).toHaveAttribute('data-bound', 'true');
        assert.deepEqual(binding(await context.read()).region, binding(saved).region);
        await context.capture('02-重开后跟随斜帆');
      });
    },
  };
}

await runDesktopAcceptance({ artifactFolder: 'scene-interaction', label: '场景互动跟随', modules: {
  dark: acceptance('codexDark'), light: acceptance('codexLight'),
} });
