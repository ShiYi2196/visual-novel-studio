import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { ensureGameRuntimeUiPage } from '../src/core/game-runtime-ui';
import { createAuthoringProject, createProject, nodeSchema } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { editManagedUiList } from '../src/core/ui-managed-list-authoring';
import { addUiObjectStageDisplay, insertUiObject } from '../src/core/ui-objects';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { writeTestTone } from './lib/test-tone';
import { setUiCanvasPreview } from './lib/ui-design-controls';

const overlay = 'island_overlay';
const backgrounds = { coast: [24, 64, 122], forest: [18, 91, 65] };
let stageId: string, hudId: string;

async function scene({ name, projectFile }: DesktopAcceptanceFixture, defaults: boolean) {
  const project = defaults ? createAuthoringProject(name) : createProject(name);
  const directory = path.dirname(projectFile);
  await fs.mkdir(path.join(directory, 'assets'));
  for (const [id, rgb] of Object.entries(backgrounds)) {
    const png = new PNG({ width: 160, height: 90 });
    for (let i = 0; i < png.data.length; i += 4) png.data.set([...rgb, 255], i);
    const file = 'assets/' + id + '.png';
    await fs.writeFile(path.join(directory, file), PNG.sync.write(png), { flag: 'wx' });
    project.assets.push({ id, name: id === 'coast' ? '潮汐港湾' : '林间小径', kind: 'image', path: file, width: png.width, height: png.height });
  }
  project.entryId = 'shore';
  await writeTestTone(path.join(directory, 'assets', 'tone.wav'), 1);
  project.assets.push({ id: 'tone', kind: 'audio', name: '起航提示音', path: 'assets/tone.wav' });
  project.nodes = [
    { id: 'shore', name: '远航', kind: 'passage', next: 'route', lines: [
      { id: 'coast_line', text: '海面逐渐平静。', actions: [{ kind: 'background', assetId: 'coast', transition: 'none' }] },
      { id: 'harbor_line', text: '靠近港口时，船灯亮了起来。', voiceId: 'tone', actions: [] },
      { id: 'forest_line', text: '一条通往森林的小径出现在眼前。', actions: [] },
    ] },
    { id: 'route', name: '岔路', kind: 'choice', prompt: '从哪里出发？', choices: [
      { id: 'sea', text: '沿着海岸走', target: 'finish' }, { id: 'woods', text: '穿过树林', target: 'finish' },
    ] },
    { id: 'finish', name: '结束', kind: 'end' },
  ].map((node, index) => nodeSchema.parse({ ...node, sceneId: project.scenes[0].id, x: 260 * index, y: 120 }));
  return project;
}

async function repeatFixture(input: DesktopAcceptanceFixture) {
  const project = await scene(input, false);
  project.ui.pages = { history: { layout: 'custom' }, choice: { layout: 'custom' }, save: { layout: 'custom' }, gallery: { layout: 'custom' } };
  for (const [id, source] of [['ui:choice', 'choices'], ['ui:history', 'history'], ['ui:save', 'saveSlots'], ['ui:gallery', 'galleryEntries']] as const) {
    const area = insertUiObject(project, id, undefined, { name: '列表区域', x: .1, y: .1, width: .8, height: .8 });
    const row = insertUiObject(project, id, undefined, { name: '单行模板', parentId: area.id, x: 0, y: 0, width: 1, height: .2 });
    row.repeat = { source, gap: 12 };
    addUiRepeatContent(project, row.id);
  }
  return withAuthorWorkflowFormat(project);
}

async function layersFixture(input: DesktopAcceptanceFixture) {
  const project = await scene(input, true);
  for (const page of ['gallery', 'musicRoom']) {
    const host = project.ui.components.find(item => item.page === page && item.scriptBehaviors?.some(script => script.builtin?.list))!;
    const mount = host.scriptBehaviors!.find(script => script.builtin?.list)!;
    editManagedUiList(project, 'ui:' + page, host.id, mount.id, list => {
      list.items = page === 'musicRoom' ? [{ id: 'morning', assetId: 'tone' }]
        : Object.keys(backgrounds).map(id => ({ id, variants: [id] }));
    });
  }
  project.ui.customPages.push({ id: overlay, name: '航线预览', modal: true, opening: { presentation: 'overlay' }, components: [] });
  const stage = insertUiObject(project, overlay, undefined, { name: '演出窗口', x: .2, y: .15, width: .4, height: .55 });
  stageId = stage.id;
  addUiObjectStageDisplay(project, overlay, stageId);
  insertUiObject(project, overlay, 'text', { name: '目的地', text: '潮汐港湾', x: .22, y: .72, width: .34, height: .12,
    style: { fontSize: 42, textColor: '#ffe28f' } });
  hudId = ensureGameRuntimeUiPage(project).id;
  insertUiObject(project, hudId, 'image', { name: '半透明底板', imageMode: 'color', x: .62, y: .05, width: .35, height: .16,
    style: { background: '#508fcc', opacity: .5 } });
  insertUiObject(project, hudId, 'text', { name: '目的地', text: '航向 · 潮汐港湾', x: .64, y: .08, width: .32, height: .1,
    style: { fontSize: 32, textColor: '#ffc055' } });
  return withAuthorWorkflowFormat(project);
}

async function collectionFixture(input: DesktopAcceptanceFixture) {
  const project = await scene(input, false);
  project.ui.pages = { gallery: { layout: 'custom' }, musicRoom: { layout: 'custom' }, voiceCollection: { layout: 'custom' }, chapterSelect: { layout: 'custom' } };
  for (const [page, kind] of [['gallery', 'galleryGrid'], ['musicRoom', 'musicTrackList'],
    ['voiceCollection', 'voiceCollection'], ['chapterSelect', 'chapterList']] as const) {
    insertUiObject(project, 'ui:' + page, kind, { x: .1, y: .1, width: .8, height: .8,
      list: kind === 'musicTrackList' ? { assetIds: ['tone'] } : undefined });
  }
  return withAuthorWorkflowFormat(project);
}

function canvas(context: DesktopAcceptanceContext) {
  const { page, evidence } = context;
  const surface = page.locator('canvas.ui-godot-canvas');
  const toggle = page.getByRole('button', { name: 'Godot 画布', exact: true });
  const choice = page.getByLabel('设计页面', { exact: true });
  async function show(id: string, initial = false) {
    if (initial) await context.design(id);
    else await choice.selectOption(id.startsWith('ui:') ? id.slice(3) : id);
    await expect(toggle).toBeVisible();
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    try {
      await expect(surface).toHaveAttribute('data-page-id', id, { timeout: 25000 });
      await expect(surface).toBeVisible();
    } catch (error) { throw new Error(String(await toggle.getAttribute('title')) + ' · ' + String(error)); }
  }
  const pixels = () => surface.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const color = (x: number, y: number) => {
      const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
      return [...data.slice(i, i + 4)];
    };
    const rows = [0, 0, 0];
    let visible = 0, light = 0, coastline = width, trees = 0, yellow = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 50) continue;
      const row = Math.floor((Math.floor(i / 4 / width) - height * .1) / (height * .16 + 12));
      if (row >= 0 && row < rows.length) rows[row]++;
      visible++;
      if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) light++;
      if (data[i] === 24 && data[i + 1] === 64 && data[i + 2] === 122) coastline = Math.min(coastline, i / 4 % width);
      if (data[i] === 18 && data[i + 1] === 91 && data[i + 2] === 65) trees++;
      if (data[i] > 225 && data[i + 1] > 160 && data[i + 2] < 130) yellow++;
    }
    return { rows, visible, light, coastline, trees, yellow, corner: color(.01, .01), stage: color(.4, .45), edge: color(.4, .17), hud: color(.63, .1) };
  });
  async function record(name: string) {
    const result = await pixels();
    evidence[name] = result;
    await context.capture(name);
    return result;
  }
  return { show, pixels, record, surface, toggle };
}

await runDesktopAcceptance({ artifactFolder: 'godot-canvas-surfaces', label: '引擎页面', modules: {
  repeat: { fixture: repeatFixture, async run(context) {
    const { check, page } = context;
    const { show, record, pixels } = canvas(context);
    await check('存读档重复行按画布预览切换内容并保留多行', async () => {
      await show('ui:save', true);
      const empty = await record('01-empty');
      assert.ok(empty.rows.every(value => value > 100));
      await setUiCanvasPreview(page, '存档预览内容', 'filled');
      await expect.poll(async () => (await pixels()).visible).toBeGreaterThan(empty.visible + 1000);
      await setUiCanvasPreview(page, '存读档预览页面', 'load');
      await record('02-load');
    });
    await check('历史、选项与画廊从作品生成多行，画廊按行取两张原始缩略图', async () => {
      await show('ui:history');
      assert.ok((await record('03-history')).rows.every(value => value > 100));
      await show('ui:choice');
      assert.ok((await record('04-choices')).rows.slice(0, 2).every(value => value > 100));
      await context.setTheme('codexLight');
      await show('ui:gallery');
      const result = await record('05-gallery');
      assert.ok(result.coastline < 400 && result.trees > 1000);
    });
  } },
  layers: { fixture: layersFixture, async run(context) {
    const { check, page } = context;
    const { show, record, pixels, surface, toggle } = canvas(context);
    await check('叠加页演出窗口透明留边、拖动与撤销', async () => {
      await show(overlay, true);
      await page.getByLabel('底层参考画面', { exact: true }).selectOption('transparent');
      const before = await record('01-overlay');
      assert.equal(before.corner[3], 0);
      assert.equal(before.edge[3], 0);
      assert.deepEqual(before.stage, [...backgrounds.coast, 255]);
      await context.selectObject(stageId);
      const box = (await page.locator('[data-transform-id="' + stageId + '"] .ui-transform-handles').boundingBox())!;
      const x = box.x + box.width / 3, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 40, y + 5, { steps: 4 });
      await expect.poll(async () => (await pixels()).coastline).toBeGreaterThan(before.coastline + 20);
      await page.mouse.up();
      await record('02-moved');
      await page.getByRole('button', { name: '撤销', exact: true }).click();
      await expect.poll(pixels).toEqual(before);
    });
    await check('默认对话和确认框使用剧本背景及长短示例文案', async () => {
      await show('ui:say');
      assert.deepEqual((await record('03-dialogue')).stage, [...backgrounds.coast, 255]);
      await show('ui:messageBox');
      const short = await pixels();
      await page.getByLabel('样例文案', { exact: true }).selectOption('long');
      await expect.poll(async () => (await pixels()).light).not.toBe(short.light);
      await record('04-confirm');
    });
    await check('内置列表、托管画廊和音乐室使用同一 Godot 画布，能切回设计视图', async () => {
      for (const id of ['choice', 'save', 'history', 'gallery', 'musicRoom']) {
        await show('ui:' + id);
        const sample = await record('05-' + id);
        assert.ok(sample.visible > 1000);
        if (id === 'gallery') assert.ok(sample.trees > 1000);
        if (id === 'save') {
          await setUiCanvasPreview(page, '存档预览内容', 'filled');
          await expect.poll(async () => (await pixels()).coastline).toBeLessThan(450);
          await record('05-save-filled');
        }
      }
      await toggle.click();
      await expect(surface).toHaveCount(0);
      await context.setTheme('codexLight');
      await show(hudId);
      const hud = await record('06-hud');
      assert.equal(hud.corner[3], 0);
      assert.ok(hud.yellow > 100);
      assert.ok(Math.abs(hud.hud[3] - 128) <= 1);
      assert.ok([80, 143, 204].every((channel, index) => Math.abs(hud.hud[index] - channel) <= 3));
      const saved = await context.save();
      assert.equal(saved.ui.customPages.find(item => item.id === overlay)?.components.find(item => item.id === stageId)?.x, .2);
      assert.ok(!JSON.stringify(saved).includes('请确认已保存需要保留的内容'));
    });
    await check('重开工程后再次使用演出画布', async () => {
      await context.reopen();
      const reopened = canvas(context);
      await reopened.show(overlay, true);
      const result = await reopened.record('07-reopened');
      assert.deepEqual(result.stage, [...backgrounds.coast, 255]);
      assert.equal(result.corner[3], 0);
    });
  } },
  collections: { fixture: collectionFixture, async run(context) {
    const { show, record } = canvas(context);
    await context.check('原生画廊、音乐、语音和章节列表均显示来自工程的条目', async () => {
      for (const id of ['gallery', 'musicRoom', 'voiceCollection', 'chapterSelect']) {
        await show('ui:' + id, id === 'gallery');
        const sample = await record('01-' + id);
        if (id === 'gallery') assert.ok(sample.trees > 1000);
        else assert.ok(sample.light > 100);
      }
      const canvasRoot = context.page.locator('[data-ui-collection-canvas]');
      const item = canvasRoot.locator('[data-collection-part="item"]').first();
      await item.dblclick();
      await expect(canvasRoot).toHaveAttribute('data-ui-editing-part', 'item');
      await expect(context.page.locator('canvas.ui-godot-canvas')).toHaveCount(0);
      await context.capture('02-part');
    });
  } },
} });
