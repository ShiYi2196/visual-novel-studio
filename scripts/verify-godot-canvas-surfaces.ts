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
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { uiGodotCanvas } from './lib/ui-godot-canvas';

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
  for (const node of project.nodes) node.flowchart = { visible: true };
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
  const { surface, expectPage } = uiGodotCanvas(page);
  const choice = page.getByLabel('设计页面', { exact: true });
  const revision = async () => Number(await surface.getAttribute('data-revision'));
  const shown = new Set<string>();
  async function show(id: string, initial = false) {
    if (initial) await context.design(id);
    else await choice.selectOption(id.startsWith('ui:') ? id.slice(3) : id);
    await expectPage(id);
    if (id.startsWith('ui:')) shown.add(id.slice(3));
  }
  // 只查目标控件内的字形和强调色，避免页面背景、返回按钮或 DOM 预览掩盖缺帧。
  async function labels(name: string, areas: Record<string, [x: number, y: number, width: number, height: number]>) {
    const counts = await surface.evaluate((canvas: HTMLCanvasElement, boxes) => {
      const context = canvas.getContext('2d')!;
      const { width, height } = canvas;
      return Object.fromEntries(Object.entries(boxes).map(([label, [x, y, w, h]]) => {
        const { data } = context.getImageData(x * width, y * height, w * width, h * height);
        let light = 0, accent = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 150) continue;
          if (data[i] > 165 && data[i + 1] > 165 && data[i + 2] > 165) light++;
          if (data[i] === 27 && data[i + 1] === 138 && data[i + 2] === 120) accent++;
        }
        return [label, { light, accent }];
      }));
    }, areas);
    evidence[name + '-labels'] = counts;
    for (const [label, value] of Object.entries(counts)) assert.ok(value.light > 30, name + ' 未绘制' + label);
    return counts;
  }
  const pixels = () => surface.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const color = (x: number, y: number) => {
      const i = (Math.floor(y * height) * width + Math.floor(x * width)) * 4;
      return [...data.slice(i, i + 4)];
    };
    const rows = [0, 0, 0];
    let visible = 0, light = 0, lightY = 0, coastline = width, trees = 0, yellow = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 50) continue;
      const row = Math.floor((Math.floor(i / 4 / width) - height * .1) / (height * .16 + 12));
      if (row >= 0 && row < rows.length) rows[row]++;
      visible++;
      if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) {
        light++;
        lightY += Math.floor(i / 4 / width);
      }
      if (data[i] === 24 && data[i + 1] === 64 && data[i + 2] === 122) coastline = Math.min(coastline, i / 4 % width);
      if (data[i] === 18 && data[i + 1] === 91 && data[i + 2] === 65) trees++;
      if (data[i] > 225 && data[i + 1] > 160 && data[i + 2] < 130) yellow++;
    }
    return { rows, visible, light, lightY: lightY / Math.max(1, light), coastline, trees, yellow,
      corner: color(.01, .01), stage: color(.4, .45), edge: color(.4, .17), hud: color(.63, .1) };
  });
  async function record(name: string) {
    const result = await pixels();
    evidence[name] = result;
    await context.capture(name);
    return result;
  }
  return { show, shown, expectPage, pixels, labels, record, surface, revision };
}

await runDesktopAcceptance({ artifactFolder: 'godot-canvas-surfaces', label: '引擎页面', modules: {
  repeat: { fixture: repeatFixture, async run(context) {
    const { check, page } = context;
    const { show, record, pixels, revision } = canvas(context);
    await check('存读档重复行按画布预览切换内容并保留多行', async () => {
      await show('ui:save', true);
      const empty = await record('01-empty');
      assert.ok(empty.rows.every(value => value > 100));
      await setUiCanvasPreview(page, '存档预览内容', 'filled');
      await expect.poll(async () => (await pixels()).visible).toBeGreaterThan(empty.visible + 1000);
      const filled = await revision();
      await setUiCanvasPreview(page, '存读档预览页面', 'load');
      await expect.poll(revision).toBeGreaterThan(filled);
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
    const { show, shown, record, pixels, surface, labels } = canvas(context);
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
      await labels('say', { 对白正文: [.068, .739, .864, .165] });
      await show('ui:messageBox');
      const short = await pixels();
      await page.getByLabel('样例文案', { exact: true }).selectOption('long');
      await expect.poll(async () => (await pixels()).light).not.toBe(short.light);
      await record('04-confirm');
    });
    await check('标题、设置、游戏结束和剧情图均绘制实际控件与内容', async () => {
      await show('ui:main');
      await record('05-main');
      const main = await labels('main', {
        作品名称: [.09, .15, .8, .15], 开始游戏: [.09, .37, .254, .107], 退出游戏: [.366, .662, .254, .107],
      });
      assert.ok(main.作品名称.light > 500 && main.开始游戏.accent > 1000);
      await show('ui:preferences');
      await record('05-preferences');
      const settings = await labels('preferences', {
        文字速度读数: [.279, .16, .2, .036], 总音量: [.515, .265, .42, .038], 滑块: [.515, .304, .312, .048],
        音量百分比: [.83, .304, .105, .048], 全屏选项: [.24, .615, .21, .064], 分辨率选项: [.695, .705, .21, .064],
      });
      assert.ok(settings.滑块.accent > 100);
      await show('ui:gameOver');
      await record('05-gameOver');
      const ending = await labels('gameOver', {
        结束提示: [.34, .28, .4, .13], 重新开始: [.24, .55, .24, .09], 返回标题: [.52, .55, .24, .09],
      });
      assert.ok(ending.结束提示.light > 500 && ending.重新开始.accent > 1000);
      await show('ui:flowchart');
      await record('05-flowchart');
      // 默认目录每行 50 px、间隔 12 px。跳过页眉和右侧滚动条。
      await labels('flowchart', {
        远航: [.06, .17, .83, .069], 岔路: [.06, .256, .83, .069], 结束: [.06, .342, .83, .069],
      });
    });
    await check('双击剧情图成员选择真实节点，逐层退出后原进程恢复静态目录', async () => {
      const chart = (await context.read()).ui.components.find(item => item.page === 'flowchart' && item.kind === 'flowchart');
      assert.ok(chart?.objectId);
      const member = page.locator('.ui-canvas [data-component-id="' + chart.id + '"]');
      const route = member.locator('[data-flow-node="route"]');
      const viewport = page.getByLabel('界面设计画布', { exact: true });
      const pid = await surface.getAttribute('data-process-id');
      const before = await pixels();
      await expect(route).toHaveCount(0);
      const box = (await member.boundingBox())!;
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
      await expect(route).toHaveAttribute('aria-label', '编辑节点：岔路');
      await expect.poll(async () => (await pixels()).light).toBeLessThan(before.light - 90);
      await route.click();
      await expect(route).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-ui-flow-tools="node"]')).toContainText('岔路');
      await expect(surface).toBeVisible();
      await expect(surface).toHaveAttribute('data-process-id', pid!);
      await context.capture('05-flowchart-node');
      await viewport.press('Escape');
      await expect(route).toHaveAttribute('aria-pressed', 'false');
      await viewport.press('Escape');
      await expect(route).toHaveCount(0);
      await expect(page.locator('[data-hierarchy-id="' + chart.objectId + '"]')).toHaveAttribute('aria-selected', 'true');
      await expect(surface).toBeVisible();
      await expect(surface).toHaveAttribute('data-process-id', pid!);
      await expect.poll(pixels).toEqual(before);
      await context.capture('05-flowchart-restored');
    });
    await check('所有带组件的内置页都能预览，切到常驻层后保留透明颜色', async () => {
      const pid = await surface.getAttribute('data-process-id');
      for (const id of ['choice', 'save', 'history', 'gallery', 'musicRoom', 'voiceCollection']) {
        await show('ui:' + id);
        const sample = await record('05-' + id);
        assert.ok(sample.visible > 1000);
        if (id === 'choice') await labels(id, { 沿着海岸走: [.23, .19, .54, .11], 穿过树林: [.23, .315, .54, .11] });
        if (id === 'history') await labels(id, { 对白记录: [.06, .17, .82, .25] });
        if (id === 'gallery') assert.ok(sample.coastline < 450 && sample.trees > 1000);
        if (id === 'musicRoom') await labels(id, { 曲目名称: [.06, .17, .65, .12] });
        if (id === 'voiceCollection') await labels(id, { 收藏语音: [.06, .17, .74, .07] });
        if (id === 'save') {
          await setUiCanvasPreview(page, '存档预览内容', 'filled');
          await expect.poll(async () => (await pixels()).coastline).toBeLessThan(450);
          await record('05-save-filled');
        }
      }
      const builtins = new Set((await context.read()).ui.components.map(item => item.page));
      assert.equal(builtins.size, 12);
      assert.deepEqual(shown, builtins);
      await expect(surface).toHaveAttribute('data-process-id', pid!);
      await context.setTheme('codexLight');
      await show(hudId);
      await expect(page.locator('[data-game-runtime-editor]')).toHaveAttribute('data-runtime-page', hudId);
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
    const { show, record, expectPage, pixels, surface, revision } = canvas(context);
    await context.check('原生画廊、音乐、语音和章节列表均显示来自工程的条目', async () => {
      for (const id of ['gallery', 'musicRoom', 'voiceCollection', 'chapterSelect']) {
        await show('ui:' + id, id === 'gallery');
        const sample = await record('01-' + id);
        if (id === 'gallery') assert.ok(sample.trees > 1000);
        else assert.ok(sample.light > 100);
      }
    });
    await context.check('双击章节条目后保持 Godot 画布，修改条目高度并返回整个控件', async () => {
      const { page } = context;
      const canvasRoot = page.locator('[data-ui-collection-canvas]');
      const pid = await surface.getAttribute('data-process-id');
      const before = await pixels();
      const item = canvasRoot.locator('[data-collection-part="item"]').first();
      await item.scrollIntoViewIfNeeded();
      const box = (await item.boundingBox())!;
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
      await expect(canvasRoot).toHaveAttribute('data-ui-editing-part', 'item');
      await expect(item).toHaveAttribute('data-collection-selected', 'true');
      await expect(item).toHaveCSS('outline-style', 'solid');
      assert.ok(await item.evaluate(element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })), '条目选框被隐藏');
      await expectPage('ui:chapterSelect');
      await expect(surface).toHaveAttribute('data-process-id', pid!);
      const group = page.locator('[data-ui-inspector-view="part"] [data-ui-inspector-group="part-layout"]');
      await openDisclosureAncestors(group);
      if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
      const height = group.getByLabel('条目高度', { exact: true });
      const start = await revision();
      await height.fill('120');
      await height.press('Tab');
      await expect.poll(revision).toBeGreaterThan(start);
      // 章节名称垂直居中，行高从 56 变为 120 时字形应向下移动约 32 px。
      await expect.poll(async () => (await pixels()).lightY).toBeGreaterThan(before.lightY + 25);
      await expect(canvasRoot).toHaveAttribute('data-ui-editing-part', 'item');
      await expect(surface).toBeVisible();
      const edited = await record('02-part');
      await page.getByRole('button', { name: '画布返回整个控件', exact: true }).click();
      await expect(canvasRoot).not.toHaveAttribute('data-ui-editing-part', /.+/);
      await expect(item).not.toHaveAttribute('data-collection-selected', 'true');
      await expectPage('ui:chapterSelect');
      await expect(surface).toHaveAttribute('data-process-id', pid!);
      await expect.poll(pixels).toEqual(edited);
      const saved = await context.save();
      const list = saved.ui.components.find(component => component.kind === 'chapterList')!;
      assert.equal(list.list?.itemHeight, 120);
      await expect(canvasRoot.locator('[data-transform-id="' + list.objectId + '"]')).toBeVisible();
      await context.capture('03-whole');
    });
  } },
} });
