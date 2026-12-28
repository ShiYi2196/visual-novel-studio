import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { RuntimeEvent } from '../src/core/bridge';
import { addGameDataParameter } from '../src/core/game-data';
import { createProject, makeId, projectSchema, type Project } from '../src/core/model';
import { addParameter, addStoryParameter, gameParametersId } from '../src/core/parameter-sets';
import { blueprintInputBindingsProjectFormat, sceneBehaviorProjectFormat, sceneWorldProjectFormat } from '../src/core/project-format';
import { bindSceneTrigger } from '../src/core/scene-trigger-blueprints';
import {
  addSceneObject, addScenePrefab, defaultSceneTraits, resolveSceneObjects, sceneWorldLimits, type ResolvedSceneEntity,
} from '../src/core/scene-world';
import { storyObjectKey } from '../src/core/story-object-schema';
import { validateProject } from '../src/core/validate';
import { createEmbeddedGameCapture } from './lib/godot-embedded-acceptance';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { workbenchSaveState } from './lib/ui-design-controls';
import { uiFixturePng } from './lib/ui-fixture-image';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const objectRow = (scope: Locator, name: string) => scope.getByRole('treeitem', { name, exact: true });
const field = (scope: Locator, name: string) => scope.getByLabel(name, { exact: true });
const world = (page: Page) => page.getByRole('dialog', { name: '场景布置', exact: true });
const sceneName = '灯塔码头';

async function fixture({ projectFile, name }: DesktopAcceptanceFixture) {
  const project = createProject(name);
  project.schemaVersion = blueprintInputBindingsProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  const directory = path.join(path.dirname(projectFile), 'assets');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'harbor.png'), uiFixturePng(), { flag: 'wx' });
  const assetId = makeId('asset');
  project.assets.push({ id: assetId, kind: 'image', category: 'scene', name: '港口底图', path: 'assets/harbor.png', width: 8, height: 8 });
  addStoryParameter(project, '已到码头', 'boolean');
  addStoryParameter(project, '金币', 'number');
  addParameter(project, gameParametersId, 'boolean');
  addGameDataParameter(project, 'hasSpeaker');
  const first = project.nodes.find(node => node.kind === 'passage');
  const end = project.nodes.find(node => node.kind === 'end');
  assert.ok(first && end);
  first.lines[0].text = '沿着小路走向海边。';
  const sceneId = makeId('scene');
  project.scenes.push({ id: sceneId, name: sceneName, chapterId: project.chapters[0].id });
  first.next = makeId();
  end.sceneId = sceneId;
  end.x = 925;
  project.nodes.splice(project.nodes.indexOf(end), 0, {
    id: first.next, kind: 'passage', name: '靠岸', sceneId, x: 625, y: 120, next: end.id,
    lines: [
      { id: makeId('line'), text: '灯塔亮了。', actions: [{ kind: 'background', assetId, transition: 'none' }] },
      { id: makeId('line'), text: '码头上多了一道石墙。', actions: [] },
    ],
  });
  return projectSchema.parse(project);
}

async function openFromLine(page: Page, lineId: string) {
  await openStoryMode(page, 'script');
  const expand = button(page, '展开剧情目录');
  if (await expand.isVisible()) await expand.click();
  await page.locator('.story-directory .scene-row').getByTitle(sceneName, { exact: true }).click();
  await page.locator('#line-' + lineId + ' .dialogue-input').click();
  const quick = page.getByRole('region', { name: '本句快捷操作', exact: true });
  const entry = button(quick, '场景布置');
  await expect(entry).toBeEnabled();
  await entry.click();
  const dialog = world(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.dialog-header')).toContainText(sceneName);
  const { image } = await canvasFrame(dialog);
  assert.match(pixel(image, 8, 320), /^28..aa$/);
  await expect(dialog.locator('.scene-world-canvas img')).toHaveCount(0);
  return dialog;
}

async function canvasFrame(scope: Locator) {
  const canvas = scope.locator('canvas.story-godot-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const data = await canvas.evaluate((element: HTMLCanvasElement) => ({
    png: element.toDataURL().split(',')[1], pid: Number(element.dataset.processId), revision: Number(element.dataset.revision),
  }));
  assert.ok(data.pid > 0 && data.revision > 0);
  return { canvas, pid: data.pid, revision: data.revision, image: PNG.sync.read(Buffer.from(data.png, 'base64')) };
}

function pixel(image: PNG, x: number, y: number) {
  const offset = (Math.floor(y) * image.width + Math.floor(x)) * 4;
  return image.data.subarray(offset, offset + 3).toString('hex');
}

async function edit(scope: Locator, name: string, value: string | number) {
  const input = field(scope, name);
  await input.fill(String(value));
  await input.blur();
  await expect(input).toHaveValue(String(value));
}

async function addObject(dialog: Locator, name: string) {
  await button(dialog, '添加对象').click();
  await edit(dialog, '对象名称', name);
  await expect(objectRow(dialog, name)).toHaveAttribute('aria-selected', 'true');
}

async function saveWorld(context: DesktopAcceptanceContext) {
  await button(world(context.page), '关闭场景布置').press('Control+s');
  await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false', { timeout: 30_000 });
  await expect(workbenchSaveState(context.page)).toHaveText('已保存');
  return context.read();
}

async function box(target: Locator) {
  const bounds = await target.boundingBox();
  assert.ok(bounds && bounds.width > 0 && bounds.height > 0, '控件未实际显示');
  return bounds;
}

type Pose = Pick<ResolvedSceneEntity, 'worldX' | 'worldY' | 'width' | 'height' | 'worldRotation' | 'worldScale'>;

async function checkPose(surface: Locator, tile: Locator, project: Project, pose: Pose) {
  const stage = await box(surface);
  const actual = await box(tile);
  const radians = pose.worldRotation * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const width = pose.width * pose.worldScale * stage.width / project.width;
  const height = pose.height * pose.worldScale * stage.height / project.height;
  const axis = await tile.evaluate(element => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { horizontal: matrix.a, vertical: matrix.b };
  });
  expect(axis.horizontal).toBeCloseTo(cosine, 5);
  expect(axis.vertical).toBeCloseTo(sine, 5);
  expect(actual.x + actual.width / 2).toBeCloseTo(stage.x + pose.worldX * stage.width / project.width, 0);
  expect(actual.y + actual.height / 2).toBeCloseTo(stage.y + pose.worldY * stage.height / project.height, 0);
  expect(actual.width).toBeCloseTo(Math.abs(width * cosine) + Math.abs(height * sine), 0);
  expect(actual.height).toBeCloseTo(Math.abs(width * sine) + Math.abs(height * cosine), 0);
}

async function dragPlayer(page: Page, initial: Project) {
  const dialog = world(page);
  const player = button(dialog, '移动巡逻员');
  const child = button(dialog, '移动提灯');
  const canvas = await box(dialog.locator('.scene-world-canvas'));
  const start = await box(player);
  const before = await box(child);
  const startX = Math.round(start.x + start.width / 2);
  const startY = Math.round(start.y + start.height / 2);
  const dx = 63, dy = 29;
  const movedX = 250 + Math.round(dx * initial.width / canvas.width);
  const movedY = 245 + Math.round(dy * initial.height / canvas.height);
  const original = await canvasFrame(dialog);
  const lantern = pixel(original.image, 358, 223);
  for (const cancel of [true, false]) {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    try {
      await page.mouse.move(startX + dx, startY + dy, { steps: 6 });
      await expect.poll(async () => Math.abs((await box(child)).x - before.x - dx)).toBeLessThan(1);
      await expect.poll(async () => {
        const { image, pid } = await canvasFrame(dialog);
        return [pid, pixel(image, movedX, movedY), pixel(image, movedX + 108, movedY - 22)];
      }).toEqual([original.pid, 'f7b74e', lantern]);
      if (cancel) await page.keyboard.press('Escape');
    } finally {
      await page.mouse.up();
    }
    await expect(field(dialog, '横坐标 X')).toHaveValue(String(cancel ? 250 : movedX));
    await expect(field(dialog, '纵坐标 Y')).toHaveValue(String(cancel ? 245 : movedY));
    if (cancel) await expect.poll(async () => pixel((await canvasFrame(dialog)).image, 250, 245)).toBe('f7b74e');
  }
  const shortcut = button(dialog, '关闭场景布置');
  await shortcut.press('Control+z');
  await expect(field(dialog, '横坐标 X')).toHaveValue('250');
  await expect.poll(async () => Math.abs((await box(child)).x - before.x)).toBeLessThan(.1);
  await shortcut.press('Control+y');
  await expect(field(dialog, '横坐标 X')).toHaveValue(String(movedX));
  await expect.poll(async () => Math.abs((await box(child)).y - before.y - dy)).toBeLessThan(1);
}

async function checkSceneFrame(context: DesktopAcceptanceContext, saved: Project, name: string) {
  const scene = saved.scenes.find(item => item.name === sceneName)!;
  const objects = resolveSceneObjects(saved, scene).sort((first, second) => first.layer - second.layer);
  const stage = world(context.page).locator('.scene-world-canvas');
  const { image, pid, revision } = await canvasFrame(stage);
  assert.deepEqual([image.width, image.height], [saved.width, saved.height]);
  await expect(stage.locator('.scene-world-background')).toHaveCount(0);
  const tiles = stage.locator('[data-scene-canvas-object]');
  await expect(tiles).toHaveCount(objects.length);
  const colors: Record<string, string> = {};
  for (const [index, object] of objects.entries()) {
    const tile = tiles.nth(index);
    await checkPose(stage, tile, saved, object);
    await expect(tile).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const color = pixel(image, object.worldX, object.worldY);
    colors[object.name] = color;
    if (object.assetId) {
      await expect(tile.locator('img')).toHaveCount(0);
      // 同一张渐变图在这里以对象中心取样，与画布右下角的背景颜色不同。
      assert.ok(/^4[345]6[123]aa$/.test(color), '对象图片中心取色异常 #' + color);
    } else assert.equal(color, object.color.slice(1).toLowerCase(), object.name + ' 中心颜色');
  }
  const background = pixel(image, 8, 320);
  assert.match(background, /^28..aa$/);
  context.evidence[name] = { pid, revision, background, colors };
  return image;
}

async function checkStoryPreview(context: DesktopAcceptanceContext, saved: Project, design: PNG) {
  const scene = saved.scenes.find(item => item.name === sceneName)!;
  const player = resolveSceneObjects(saved, scene).find(item => item.name === '巡逻员')!;
  const { canvas, image, pid, revision } = await canvasFrame(context.page.locator('.story-preview-content:visible').first());
  // 剧情舞台额外绘制对白框和可选的屏幕摇杆，分别核对游戏控件和布置区域。
  const rows = Math.floor(saved.height * .65);
  const joystick = scene.movement?.pointer === 'always';
  if (joystick) assert.notEqual(pixel(image, 112, 385), pixel(design, 112, 385), '试玩摇杆应只在剧情舞台显示');
  let comparedPixels = 0;
  for (let y = 0; y < rows; y++) {
    const left = joystick && y >= 300 ? 200 : 0;
    const start = (y * saved.width + left) * 4;
    const end = (y + 1) * saved.width * 4;
    assert.ok(image.data.subarray(start, end).equals(design.data.subarray(start, end)), '场景布置与剧情舞台第 ' + y + ' 行不一致');
    comparedPixels += saved.width - left;
  }
  context.evidence.story = { pid, revision, comparedPixels, joystick };
  const stage = await box(canvas);
  const viewport = await context.page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  await context.capture('04-剧情预览', context.page, png => {
    const image = PNG.sync.read(png);
    const pixelX = Math.floor((stage.x + stage.width * player.worldX / saved.width) * image.width / viewport.width);
    const pixelY = Math.floor((stage.y + stage.height * player.worldY / saved.height) * image.height / viewport.height);
    const index = (pixelY * image.width + pixelX) * 4;
    const rgb = [...image.data.subarray(index, index + 3)];
    assert.ok(rgb.length === 3 && rgb.every((value, channel) => Math.abs(value - [247, 183, 78][channel]) < 5), '剧情预览中的玩家色块被遮挡');
  });
}

async function checkNarrow(context: DesktopAcceptanceContext, dialog: Locator) {
  const handle = await context.app.browserWindow(context.page);
  try {
    const minimum = await handle.evaluate(window => window.getMinimumSize());
    try {
      await handle.evaluate(window => window.setMinimumSize(480, 540));
      await context.setWindowWidth(600);
      const target = field(dialog, '触发开关');
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport({ ratio: .95 });
      await target.hover({ trial: true });
      await context.assertPopoverFits('窄窗场景布置', dialog.locator('.scene-world-dialog'));
      const panels = dialog.locator('.scene-world-inspector, .scene-world-list');
      await expect(panels).toHaveCount(3);
      await expect.poll(() => panels.evaluateAll(items => items.every(item => item.scrollWidth <= item.clientWidth + 1))).toBe(true);
      assert.ok((await box(target)).width > 160);
      await context.capture('06-浅色窄窗');
    } finally {
      await context.setWindowWidth(1440);
      await handle.evaluate((window, size) => window.setMinimumSize(size[0], size[1]), minimum);
    }
  } finally {
    await handle.dispose();
  }
}

async function withSceneWatch(context: DesktopAcceptanceContext, lineId: string, inspect: (data: {
  watch: Locator; frame: RuntimeEvent; saved: Project; movers: ResolvedSceneEntity[];
}) => Promise<void>) {
  const { page } = context;
  const saved = await context.read();
  const scene = saved.scenes.find(item => item.name === sceneName)!;
  const movers = resolveSceneObjects(saved, scene).filter(object => object.speed > 0);
  const positions = movers.map(object => ({ id: object.id, x: object.worldX, y: object.worldY }));
  const first = positions[0];
  assert.ok(first);
  let frame: RuntimeEvent | undefined;
  let snapshot: RuntimeEvent['sceneWorld'];
  await page.exposeFunction('observeSceneFrame', (event: RuntimeEvent) => {
    if (event.kind === 'preview' && event.mode === 'embedded' && event.windowId && event.visible) frame = event;
    if (event.kind === 'position' && event.sceneWorld?.sceneId === scene.id && event.sceneWorld.playerId) snapshot ??= event.sceneWorld;
  });
  await page.evaluate(() => {
    const observer = window as unknown as { observeSceneFrame: (event: RuntimeEvent) => void };
    window.studio!.onRuntimeEvent(event => observer.observeSceneFrame(event));
  });
  await page.locator('#line-' + lineId + ' .dialogue-input').click();
  await button(page, '从本句').click();
  const workspace = page.locator('.play-workspace');
  await expect(workspace).toHaveAttribute('data-preview-state', /^(running|failed)$/, { timeout: 40000 });
  assert.equal(await workspace.getAttribute('data-preview-state'), 'running', await workspace.innerText());
  try {
    const toggle = button(workspace, '运行状态');
    if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click();
    const watch = workspace.getByRole('region', { name: '场景对象监视器' });
    await watch.getByRole('button', { name: /场景对象/ }).click({ timeout: 15000 });
    await expect.poll(() => snapshot, { timeout: 15000 }).toStrictEqual({
      sceneId: scene.id, playerId: first.id, x: first.x, y: first.y,
      ...(positions.length > 1 && { movers: positions }),
    });
    await expect.poll(() => !!frame, { timeout: 15000 }).toBe(true);
    await inspect({ watch, frame: frame!, saved, movers });
  } finally {
    await button(workspace, '停止试玩（Shift+F5）').click();
  }
}

const acceptance: DesktopAcceptanceModule = {
  fixture,
  expectedConsoleErrors: [{ urlPrefix: 'studio-asset://project/assets%2Fharbor.png?',
    message: /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/ }],
  async run(context) {
    const { page } = context;
    const initial = await context.read();
    assert.deepEqual(validateProject(initial).filter(issue => issue.severity === 'error'), []);
    const scene = initial.scenes.find(item => item.name === sceneName)!;
    const passage = initial.nodes.find(node => node.kind === 'passage' && node.sceneId === scene.id);
    assert.ok(passage?.kind === 'passage');
    const flag = initial.variables.find(variable => variable.name === '已到码头')!;
    const dialog = world(page);
    const tree = dialog.getByRole('tree', { name: '场景对象树', exact: true });
    const close = button(dialog, '关闭场景布置');
    let enterBlueprintId = '';
    await context.check('从第二个场景的本句打开，布置父子对象并拖动、取消、撤销和重做', async () => {
      await context.setTheme('codexDark');
      await openFromLine(page, passage.lines[1].id);
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'false');
      await addObject(dialog, '巡逻员');
      await edit(dialog, '横坐标 X', 250);
      await edit(dialog, '纵坐标 Y', 245);
      await edit(dialog, '对象颜色值', '#f7b74e');
      await edit(dialog, '图层', 2);
      await button(dialog, '添加子对象').click();
      await edit(dialog, '对象名称', '提灯');
      await edit(dialog, '横坐标 X', 108);
      await edit(dialog, '纵坐标 Y', -22);
      await edit(dialog, '宽度', 48);
      await edit(dialog, '高度', 64);
      await edit(dialog, '图层', -1);
      await expect(field(dialog, '移动速度')).toHaveCount(0);
      await expect(dialog.locator('[data-scene-canvas-object]').first()).toHaveAttribute('aria-label', '移动提灯');
      const before = await canvasFrame(dialog);
      assert.equal(pixel(before.image, 250, 245), 'f7b74e');
      await dragPlayer(page, initial);
      const moved = await canvasFrame(dialog);
      assert.equal(moved.pid, before.pid);
      assert.ok(moved.revision > before.revision);
      assert.notEqual(pixel(moved.image, 250, 245), 'f7b74e');
      context.evidence.drag = { pid: moved.pid, before: before.revision, after: moved.revision };
      const player = objectRow(tree, '巡逻员');
      const rootId = await player.getAttribute('data-scene-tree-object');
      assert.ok(rootId);
      await player.press('ArrowLeft');
      await expect(objectRow(tree, '提灯')).toHaveCount(0);
      await player.press('ArrowRight');
      await player.press('ArrowDown');
      await expect(objectRow(tree, '提灯')).toBeFocused();
      await expect(objectRow(tree, '提灯')).toHaveAttribute('aria-level', '2');
      const child = button(dialog, '移动提灯');
      const childBounds = await box(child);
      await field(dialog, '父对象').selectOption('');
      await expect.poll(async () => Math.abs((await box(child)).x - childBounds.x)).toBeLessThan(.1);
      await field(dialog, '父对象').selectOption(rootId);
      await expect(field(dialog, '横坐标 X')).toHaveValue('108');
      await player.click();
      await expect(field(dialog, '父对象').locator('option')).toHaveCount(1);
      await edit(dialog, '移动速度', 240);
      await expect(field(dialog, '碰撞方式')).toHaveCount(0);
      const playerX = Number(await field(dialog, '横坐标 X').inputValue());
      await edit(dialog, '横坐标 X', 0);
      await expect(dialog.getByRole('alert')).toContainText('超出画布');
      await edit(dialog, '横坐标 X', playerX);
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await objectRow(tree, '提灯').click();
      await expect(field(dialog, '碰撞方式')).toHaveCount(0);
      await expect(field(dialog, '移动速度')).toHaveCount(0);
      await context.capture('01-深色父子对象');
    });
    await context.check('隔离素材暂时离线时继续编辑，恢复后可重试 Godot 并撤销', async () => {
      const file = path.join(path.dirname(context.projectFile), 'assets', 'harbor.png');
      const held = file + '.held';
      const retry = button(dialog, '重试 Godot');
      await canvasFrame(dialog);
      const backgroundStatus = () => dialog.locator('.scene-world-background').evaluate(async (image: HTMLImageElement) =>
        (await fetch(image.src, { cache: 'no-store' })).status);
      await fs.rename(file, held);
      try {
        await edit(dialog, '宽度', 52);
        await expect(retry).toBeVisible({ timeout: 15_000 });
        await expect(dialog.locator('.scene-world-background')).toBeVisible();
        assert.equal(await backgroundStatus(), 404);
        await expect(button(dialog, '移动巡逻员')).toHaveCSS('background-color', 'rgb(247, 183, 78)');
        await context.capture('01a-离线编辑');
      } finally {
        await fs.rename(held, file);
      }
      assert.equal(await backgroundStatus(), 200);
      await retry.click();
      await canvasFrame(dialog);
      await expect(dialog.locator('.scene-world-canvas img')).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await close.press('Control+z');
      await expect(field(dialog, '宽度')).toHaveValue('48');
      await canvasFrame(dialog);
    });
    await context.check('仅可移动根对象显示控制，按键互换、手柄、屏幕摇杆与恢复默认均可撤销', async () => {
      const settings = dialog.locator('details.scene-movement');
      await expect(settings).toHaveCount(0);
      await objectRow(tree, '巡逻员').click();
      await expect(settings).not.toHaveAttribute('open');
      await settings.locator('summary').click();
      await field(dialog, '键盘').selectOption('custom');
      await field(dialog, '向左').selectOption('D');
      await expect(field(dialog, '向右')).toHaveValue('A');
      await field(dialog, '向下').selectOption('K');
      await field(dialog, '屏幕摇杆').selectOption('always');
      await field(dialog, '手柄左摇杆和方向键').uncheck();
      await button(dialog, '恢复默认控制').click();
      await expect(field(dialog, '键盘')).toHaveValue('wasd');
      await expect(field(dialog, '向左')).toHaveCount(0);
      await expect(field(dialog, '手柄左摇杆和方向键')).toBeChecked();
      await page.keyboard.press('Control+z');
      await expect(field(dialog, '键盘')).toHaveValue('custom');
      await expect(field(dialog, '向下')).toHaveValue('K');
      await expect(field(dialog, '屏幕摇杆')).toHaveValue('always');
      await expect(field(dialog, '手柄左摇杆和方向键')).not.toBeChecked();
      await settings.scrollIntoViewIfNeeded();
      await context.capture('01b-移动控制');
      const single = await saveWorld(context);
      assert.equal(single.schemaVersion, sceneWorldProjectFormat);
    });
    await context.check('实体重叠提示可修复，预制体源同步、覆盖、还原和解除可撤销', async () => {
      await objectRow(tree, '巡逻员').click();
      const playerX = await field(dialog, '横坐标 X').inputValue();
      const playerY = await field(dialog, '纵坐标 Y').inputValue();
      await addObject(dialog, '石墙');
      await expect(field(dialog, '移动速度')).toBeEnabled();
      await edit(dialog, '横坐标 X', playerX);
      await edit(dialog, '纵坐标 Y', playerY);
      await field(dialog, '碰撞方式').selectOption('solid');
      await expect(field(dialog, '移动速度')).toHaveCount(0);
      await expect(field(dialog, '碰撞形状')).toHaveValue('box');
      await expect(dialog.getByRole('alert')).toContainText('重叠');
      await edit(dialog, '横坐标 X', 720);
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await button(dialog, '创建预制体').click();
      await button(dialog, '实例化石墙').click();
      await edit(dialog, '对象名称', '短墙');
      await edit(dialog, '横坐标 X', 980);
      await edit(dialog, '宽度', 130);
      await button(dialog, '编辑源').click();
      await edit(dialog, '宽度', 172);
      await edit(dialog, '对象颜色值', '#b4c0ca');
      await expect(button(dialog, '删除预制体')).toBeDisabled();
      const { image } = await canvasFrame(dialog);
      assert.equal(pixel(image, 720 + 80, Number(playerY)), 'b4c0ca');
      assert.equal(pixel(image, 980 + 60, initial.height / 2), 'b4c0ca');
      assert.notEqual(pixel(image, 980 + 80, initial.height / 2), 'b4c0ca');
      await context.capture('02-编辑预制体源');
      await button(dialog, '返回对象').click();
      await expect(field(dialog, '宽度')).toHaveValue('130');
      await expect(field(dialog, '对象颜色值')).toHaveValue('#b4c0ca');
      await button(dialog, '还原覆盖').click();
      await expect(field(dialog, '宽度')).toHaveValue('172');
      await button(dialog, '解除关联').click();
      await expect(button(dialog, '创建预制体')).toBeVisible();
      await close.press('Control+z');
      await expect(button(dialog, '编辑源')).toBeVisible();
      await close.press('Control+y');
      await expect(button(dialog, '创建预制体')).toBeVisible();
    });
    await context.check('图片、触发开关筛选与原子新建，排除重复目标、设置和只读变量', async () => {
      await addObject(dialog, '入口');
      await edit(dialog, '横坐标 X', 920);
      await edit(dialog, '纵坐标 Y', 525);
      await edit(dialog, '宽度', 192);
      await button(dialog, '浏览对象图片').click();
      const browser = page.getByRole('dialog', { name: '对象图片资源浏览器', exact: true });
      await expect(browser).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(browser).toHaveCount(0);
      await expect(dialog).toBeVisible();
      await button(dialog, '浏览对象图片').click();
      await button(browser, '预览资源 港口底图').click();
      await button(browser, '使用所选资源').click();
      await expect(browser).toHaveCount(0);
      await expect.poll(async () => pixel((await canvasFrame(dialog)).image, 920, 525)).toMatch(/^4[345]6[123]aa$/);
      await expect(button(dialog, '移动入口').locator('img')).toHaveCount(0);
      await expect(field(dialog, '对象颜色值')).toHaveCount(0);
      await field(dialog, '碰撞方式').selectOption('trigger');
      const switches = field(dialog, '触发开关');
      await expect(field(dialog, '进入时执行')).toHaveCount(0);
      await expect(switches.locator('optgroup option')).toHaveText(['已到码头']);
      await switches.selectOption(flag.id);
      await addObject(dialog, '备用区域');
      await field(dialog, '碰撞方式').selectOption('trigger');
      await expect(switches.locator('optgroup option')).toHaveCount(0);
      await switches.selectOption(':new');
      await expect(switches.locator('optgroup option')).toHaveText(['进入备用区域']);
      await close.press('Control+z');
      await expect(field(dialog, '碰撞方式')).toHaveValue('none');
      await button(dialog, '删除对象').click();
      await objectRow(tree, '入口').click();
      await expect(switches).toHaveValue(flag.id);
      await edit(dialog, '旋转', -30);
      await edit(dialog, '缩放', 125);
      await field(dialog, '碰撞形状').selectOption('circle');
      const canvas = dialog.locator('.scene-world-canvas');
      const image = button(dialog, '移动入口');
      const circle = canvas.locator('[data-scene-collider][data-shape=circle]');
      const pose = { worldX: 920, worldY: 525, width: 192, height: 100, worldScale: 1.25, worldRotation: -30 };
      await checkPose(canvas, image, initial, pose);
      await checkPose(canvas, circle, initial, { ...pose, width: 100, worldRotation: 0 });
      await expect(circle).toHaveCSS('border-radius', '50%');
      await expect(image).toHaveCSS('border-radius', '0px');
      // 沿旋转后的图片横轴向左取 96 px，位于碰撞圆外但仍在图片内，检查渐变图没有被裁圆。
      await expect.poll(async () => pixel((await canvasFrame(dialog)).image, 837, 573)).toMatch(/^2[9ab]6[123]aa$/);
      await switches.scrollIntoViewIfNeeded();
      await context.assertNoHorizontalOverflow('深色场景布置', dialog.locator('.scene-world-dialog'));
      await context.capture('03-深色图片与触发器');
    });
    await context.check('一键记录进入次数，撤销、重做和切换碰撞方式时保留正确的触发绑定', async () => {
      const enter = field(dialog, '进入时执行');
      await button(dialog, '记录进入次数').click();
      await expect(enter).toHaveValue(/.+/);
      enterBlueprintId = await enter.inputValue();
      await close.press('Control+z');
      await expect(enter.locator('option[value="' + enterBlueprintId + '"]')).toHaveCount(0);
      await expect(button(dialog, '记录进入次数')).toBeEnabled();
      await close.press('Control+y');
      await expect(enter).toHaveValue(enterBlueprintId);
      await field(dialog, '碰撞方式').selectOption('none');
      await expect(enter).toHaveCount(0);
      await expect(field(dialog, '触发开关')).toHaveCount(0);
      await close.press('Control+z');
      await expect(field(dialog, '触发开关')).toHaveValue(flag.id);
      await expect(enter).toHaveValue(enterBlueprintId);
      await expect(button(dialog, '编辑进入蓝图')).toBeEnabled();
      await enter.scrollIntoViewIfNeeded();
      await context.capture('03a-进入计数蓝图');
    });
    await context.check('预制体源绑定离开事件，实例单独停用和还原进入事件', async () => {
      const enter = field(dialog, '进入时执行');
      const leave = field(dialog, '离开时执行');
      await button(dialog, '创建预制体').click();
      await button(dialog, '编辑源').click();
      await expect(enter).toHaveValue(enterBlueprintId);
      await leave.selectOption(enterBlueprintId);
      await button(dialog, '返回对象').click();
      await expect(leave).toHaveValue(enterBlueprintId);
      await enter.selectOption('');
      await expect(enter).toHaveValue('');
      await expect(leave).toHaveValue(enterBlueprintId);
      await expect(dialog.locator('.scene-world-binding')).toContainText('已覆盖 进入蓝图');
      await button(dialog, '沿用预制体').click();
      await expect(enter).toHaveValue(enterBlueprintId);
      await expect(leave).toHaveValue(enterBlueprintId);
      await expect(button(dialog, '还原覆盖')).toBeDisabled();
      await close.press('Control+z');
      await expect(enter).toHaveValue('');
      await close.press('Control+z');
      await expect(enter).toHaveValue(enterBlueprintId);
      await close.press('Control+z');
      await expect(leave).toHaveValue('');
      await close.press('Control+z');
      await expect(button(dialog, '创建预制体')).toBeEnabled();
      await expect(enter).toHaveValue(enterBlueprintId);
    });
    await context.check('从尚未保存的场景对象跳到在场组件，挂载计时器并拦截误删', async () => {
      const entityId = await objectRow(tree, '入口').getAttribute('data-scene-tree-object');
      assert.ok(entityId);
      await button(dialog, '在「在场组件」中挂载蓝图').click();
      await expect(dialog).toHaveCount(0);
      const components = page.getByRole('dialog', { name: '在场组件', exact: true });
      const chosen = components.locator('[data-story-target][aria-pressed=true]');
      await expect(chosen).toHaveAttribute('data-story-target', storyObjectKey({ kind: 'scene', sceneId: scene.id, entityId }));
      await button(components, '新建在场计时器').click();
      await expect(components.getByRole('article', { name: '在场计时器', exact: true })).toBeVisible();
      await context.capture('03b-布置对象挂载在场组件');
      await button(components, '关闭在场组件').click();
      await button(page.getByRole('region', { name: '本句快捷操作' }), '场景布置').click();
      await objectRow(tree, '入口').click();
      await button(dialog, '删除对象').click();
      await expect(dialog.getByRole('alert')).toContainText('在场组件');
      await expect(objectRow(tree, '入口')).toHaveAttribute('aria-selected', 'true');
      await objectRow(tree, '石墙').click();
      await expect(dialog.getByRole('alert')).toHaveCount(0);
    });
    await context.check('在弹窗内保存，读盘核对层级、引用和场景边界，返回剧情检查真实画面', async () => {
      await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
      await expect(page.locator('.project-title')).toHaveAttribute('title', context.projectFile);
      const saved = await saveWorld(context);
      const design = await checkSceneFrame(context, saved, 'design');
      await close.click();
      await expect(dialog).toHaveCount(0);
      assert.equal(saved.schemaVersion, sceneBehaviorProjectFormat);
      assert.deepEqual(saved.nodes, initial.nodes);
      assert.deepEqual(saved.variables.slice(0, initial.variables.length), initial.variables);
      assert.equal(saved.variables.length, initial.variables.length + 2);
      const counter = saved.variables.find(variable => variable.name === '进入次数');
      assert.ok(counter && counter.type === 'number' && counter.initial === 0);
      assert.equal(saved.variables.at(-1)?.type, 'number');
      assert.deepEqual(saved.scenes.filter(item => item.id !== scene.id), initial.scenes.filter(item => item.id !== scene.id));
      assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
      const objects = resolveSceneObjects(saved, saved.scenes.find(item => item.id === scene.id)!);
      assert.equal(objects.length, 5);
      const [player, lamp, wall, copy, entrance] = objects;
      assert.equal(player.speed, 240);
      assert.deepEqual(saved.scenes.find(item => item.id === scene.id)?.movement,
        { keyboard: 'custom', keys: ['D', 'A', 'W', 'K'], gamepad: false, pointer: 'always' });
      assert.equal(lamp.parentId, player.id);
      assert.equal(lamp.worldX, player.worldX + 108);
      assert.equal(lamp.worldY, player.worldY - 22);
      assert.equal(wall.collision, 'solid');
      assert.ok(wall.prefabId && wall.prefabId === saved.scenePrefabs?.[0].id);
      assert.equal(copy.prefabId, undefined);
      assert.equal(copy.width, 172);
      assert.equal(entrance.triggerVariableId, flag.id);
      assert.equal(entrance.assetId, initial.assets[0].id);
      assert.equal(entrance.shape, 'circle');
      assert.equal(entrance.rotation, -30);
      assert.equal(entrance.scale, 1.25);
      assert.equal(entrance.enterBlueprintId, enterBlueprintId);
      const countGraph = saved.blueprints.find(graph => graph.id === enterBlueprintId);
      assert.ok(countGraph);
      assert.equal(countGraph.exposedInputs[0]?.defaultValue, 1);
      assert.ok(countGraph.nodes.some(node => node.type === 'math' && node.properties.operation === 'add'));
      for (const type of ['getVariable', 'setVariable']) {
        assert.ok(countGraph.nodes.some(node => node.type === type && node.properties.variableId === counter.id));
      }
      assert.equal(saved.storyObjects?.length, 1);
      assert.deepEqual(saved.storyObjects?.[0].target, { kind: 'scene', sceneId: scene.id, entityId: entrance.id });
      const timers = saved.blueprints.filter(graph => graph.id !== enterBlueprintId);
      assert.equal(timers.length, 1);
      assert.equal(saved.storyObjects?.[0].components[0].graphId, timers[0].id);
      await checkStoryPreview(context, saved, design);
    });
    await context.check('重开后同场景另一句显示已保存对象，浅色和窄窗可编辑', async () => {
      await context.reopen();
      await context.setTheme('codexLight');
      const reopened = await openFromLine(context.page, passage.lines[0].id);
      await checkSceneFrame(context, await context.read(), 'reopened');
      await expect(reopened.locator('[data-scene-tree-object]')).toHaveCount(5);
      await objectRow(reopened, '巡逻员').click();
      await expect(reopened.locator('details.scene-movement summary')).toContainText('D 向左、A 向右、W 向上、K 向下 · 屏幕摇杆');
      await objectRow(reopened, '石墙').click();
      await expect(field(reopened, '宽度')).toHaveValue('172');
      await expect(button(reopened, '还原覆盖')).toBeDisabled();
      await context.capture('05-浅色实例');
      await objectRow(reopened, '入口').click();
      await expect(field(reopened, '触发开关')).toHaveValue(flag.id);
      await expect(field(reopened, '进入时执行')).toHaveValue(enterBlueprintId);
      await expect(field(reopened, '碰撞形状')).toHaveValue('circle');
      await expect(field(reopened, '缩放')).toHaveValue('125');
      await expect(field(reopened, '旋转')).toHaveValue('-30');
      await checkNarrow(context, reopened);
      await button(reopened, '关闭场景布置').click();
      await expect(workbenchSaveState(context.page)).toHaveAttribute('data-unsaved', 'false');
    });
    await context.check('从本句启动后监视器显示玩家坐标、触发状态和本场景实际控制方式', async () => {
      await withSceneWatch(context, passage.lines[0].id, async ({ watch, frame, saved, movers }) => {
        await expect(watch).toContainText('5 个对象 · 1 个触发区');
        await expect(watch).toContainText('D 向左、A 向右、W 向上、K 向下 · 屏幕摇杆');
        await expect(watch).toContainText(/入口 · 已到码头：\s*否/);
        const [player] = movers;
        assert.equal(player.name, '巡逻员');
        await expect(watch).toContainText('巡逻员 · 横向 ' + Math.round(player.worldX) + ' px · 纵向 ' + Math.round(player.worldY) + ' px');
        await context.capture('06-场景运行状态', watch);
        const native = await context.app.browserWindow(context.page);
        try {
          const mainId = await native.evaluate(window => window.id);
          const mainPid = await context.app.evaluate(() => process.pid);
          const capture = await createEmbeddedGameCapture(context.root, context.fixtureDirectory, context.app, mainId, mainPid);
          const editor = await native.evaluate(async window => (await window.webContents.capturePage()).toPNG().toString('base64'));
          const bytes = await capture(Buffer.from(editor, 'base64'), frame, image => {
            const scale = Math.min(image.width / saved.width, image.height / saved.height);
            const column = Math.round(image.width / 2 + (player.worldX - saved.width / 2) * scale);
            const row = Math.round(image.height / 2 + (player.worldY - saved.height / 2) * scale);
            const offset = (row * image.width + column) * 4;
            const actual = image.data.subarray(offset, offset + 3);
            assert.ok([247, 183, 78].every((color, index) => Math.abs(actual[index] - color) <= 5),
              '内嵌画面在监视器报告的位置没有显示巡逻员，实际颜色 #' + actual.toString('hex'));
          });
          const screenshot = '06-试玩监视器.png';
          await fs.writeFile(path.join(context.output, screenshot), bytes, { flag: 'wx' });
          context.evidence.game = { screenshot, player: { x: player.worldX, y: player.worldY } };
        } finally {
          await native.dispose();
        }
      });
    });
    await context.check('从触发区打开实际计数蓝图，再从调用位置返回同一个对象', async () => {
      const page = context.page;
      const reopened = await openFromLine(page, passage.lines[0].id);
      await objectRow(reopened, '入口').click();
      await button(reopened, '编辑进入蓝图').click();
      const canvas = page.getByLabel('蓝图节点画布', { exact: true });
      await expect(canvas).toHaveAttribute('data-graph-id', enterBlueprintId, { timeout: 20000 });
      await button(page.getByRole('complementary', { name: '蓝图属性' }), '输入与输出').click();
      const usage = page.getByRole('region', { name: '模块调用位置' }).getByRole('button', { name: /灯塔码头.*入口.*进入触发区/ });
      await usage.scrollIntoViewIfNeeded();
      await context.capture('07-触发蓝图调用位置');
      await usage.click();
      await expect(objectRow(reopened, '入口')).toHaveAttribute('aria-selected', 'true');
      await expect(field(reopened, '进入时执行')).toHaveValue(enterBlueprintId);
      await button(reopened, '关闭场景布置').click();
    });
  },
};

const components: DesktopAcceptanceModule = {
  async fixture(input) {
    let project = await fixture(input);
    const sceneId = project.scenes.find(scene => scene.name === sceneName)!.id;
    const triggerVariableId = project.variables.find(variable => variable.name === '已到码头')!.id;
    const prefabId = makeId('sceneprefab');
    project = addScenePrefab(project, { id: prefabId, name: '客船', traits: { ...defaultSceneTraits(), width: 88, height: 56 } });
    project = addSceneObject(project, sceneId, { id: 'boat', name: '海风号', prefabId, x: 290, y: 180, overrides: { width: 120 } });
    project = addSceneObject(project, sceneId, { id: 'watch', name: '守望号', prefabId, x: 540, y: 180, overrides: { color: '#BD5365' } });
    project = addSceneObject(project, sceneId, { id: 'daybreak', name: '晨曦号', prefabId, x: 800, y: 180 });
    project = addSceneObject(project, project.scenes[0].id, { id: 'remote', name: '远洋号', prefabId, x: 150, y: 150 });
    project = addSceneObject(project, sceneId, { id: 'sample', name: '样船', x: 1050, y: 180,
      overrides: { color: '#FFB850', layer: 4, width: 82, height: 66, rotation: 15, speed: 132, control: 'ijkl' } });
    project = addSceneObject(project, sceneId, { id: 'beacon', name: '灯塔', x: 1050, y: 390,
      overrides: { color: '#1C9682', collision: 'trigger', shape: 'circle', triggerVariableId } });
    project = addSceneObject(project, sceneId, { id: 'station', name: '驿站', x: 290, y: 180,
      overrides: { color: '#1C9682', width: 150, height: 150 } });
    return bindSceneTrigger(project, { sceneId, objectId: 'beacon' }, 'enterBlueprintId', undefined, { counter: true });
  },
  async run(context) {
    const { page } = context;
    const initial = await context.read();
    const scene = initial.scenes.find(item => item.name === sceneName)!;
    const passage = initial.nodes.find(node => node.kind === 'passage' && node.sceneId === scene.id);
    assert.ok(passage?.kind === 'passage');
    const lineId = passage.lines[0].id;
    const dialog = world(page);
    const close = button(dialog, '关闭场景布置');
    const tools = dialog.getByRole('group', { name: '复用组件' });
    const choose = (name: string) => objectRow(dialog, name).click();
    const copy = async (from: string, kind: string, to: string) => {
      await choose(from);
      await field(tools, '组件类型').selectOption(kind);
      await button(tools, '复制').click();
      await choose(to);
      await expect(field(tools, '组件类型')).toHaveValue(kind);
      await expect(tools).toContainText('已复制「' + from + '」');
    };
    await context.check('复制外观、单步撤销和重做，回写源只影响同组的未覆盖属性', async () => {
      await context.setTheme('codexDark');
      await openFromLine(page, lineId);
      await copy('样船', 'appearance', '海风号');
      await button(tools, '粘贴').click();
      await expect(field(dialog, '对象颜色值')).toHaveValue(/#ffb850/i);
      await expect(field(dialog, '图层')).toHaveValue('4');
      await expect(field(dialog, '宽度')).toHaveValue('120');
      await close.press('Control+z');
      await expect(field(dialog, '图层')).toHaveValue('0');
      await close.press('Control+y');
      await expect(field(dialog, '图层')).toHaveValue('4');
      await context.assertNoHorizontalOverflow('深色组件操作', tools);
      await context.capture('01-外观覆盖');
      await button(tools, '应用到源').click();
      await expect(button(tools, '应用到源')).toBeDisabled();
      await close.press('Control+z');
      await expect(button(tools, '应用到源')).toBeEnabled();
      await close.press('Control+y');
      await choose('守望号');
      await expect(field(dialog, '图层')).toHaveValue('4');
      await expect(field(dialog, '对象颜色值')).toHaveValue(/#bd5365/i);
      await choose('晨曦号');
      await expect(field(dialog, '对象颜色值')).toHaveValue(/#ffb850/i);
      await expect(field(dialog, '宽度')).toHaveValue('88');
    });
    await context.check('移动分组回写所有实例，单独还原尺寸与变换，拒绝给移动对象粘贴触发器', async () => {
      await copy('样船', 'movement', '海风号');
      await button(tools, '粘贴').click();
      await expect(field(dialog, '控制分组')).toHaveValue('ijkl');
      await button(tools, '应用到源').click();
      await copy('样船', 'transform', '海风号');
      await button(tools, '粘贴').click();
      await expect(field(dialog, '宽度')).toHaveValue('82');
      await expect(field(dialog, '旋转')).toHaveValue('15');
      await button(tools, '还原组件').click();
      await expect(field(dialog, '宽度')).toHaveValue('88');
      await expect(field(dialog, '旋转')).toHaveValue('0');
      await expect(field(dialog, '控制分组')).toHaveValue('ijkl');
      await copy('灯塔', 'collision', '海风号');
      await button(tools, '粘贴').click();
      await expect(dialog.getByRole('alert')).toContainText('碰撞方式');
      await expect(field(dialog, '移动速度')).toHaveValue('132');
    });
    await context.check('触发器复用同一进入蓝图，原子新建开关，撤销、重做和 Ctrl+S 保存', async () => {
      await choose('驿站');
      await expect(field(tools, '粘贴时绑定')).toHaveValue(':new');
      await button(tools, '粘贴').click();
      await expect(field(dialog, '碰撞形状')).toHaveValue('circle');
      await close.press('Control+z');
      await expect(field(dialog, '碰撞方式')).toHaveValue('none');
      await close.press('Control+y');
      await expect(field(dialog, '进入时执行')).toHaveValue(initial.blueprints.at(-1)!.id);
      await tools.scrollIntoViewIfNeeded();
      await context.capture('02-复制触发器');
      const saved = await saveWorld(context);
      assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
      assert.equal(saved.variables.length, initial.variables.length + 1);
      assert.equal(saved.variables.at(-1)!.name, '进入驿站');
      const remote = resolveSceneObjects(saved, saved.scenes[0])[0];
      assert.deepEqual([remote.id, remote.color, remote.control, remote.speed], ['remote', '#FFB850', 'ijkl', 132]);
      const stored = saved.scenes.find(item => item.id === scene.id)!;
      assert.deepEqual(stored.objects!.map(item => [item.id, item.prefabId, item.x, item.y]), scene.objects!.map(item => [item.id, item.prefabId, item.x, item.y]));
      assert.deepEqual(stored.objects![0].overrides, {});
      assert.deepEqual(stored.objects![1].overrides, { color: '#BD5365' });
      assert.deepEqual(saved.nodes, initial.nodes);
      await close.click();
    });
    await context.check('重启后检查浅色主题、覆盖和绑定', async () => {
      await context.reopen();
      await context.setTheme('codexLight');
      const reopened = await openFromLine(context.page, lineId);
      await objectRow(reopened, '守望号').click();
      await expect(field(reopened, '控制分组')).toHaveValue('ijkl');
      const actions = reopened.getByRole('group', { name: '复用组件' });
      await expect(button(actions, '还原组件')).toBeEnabled();
      await actions.scrollIntoViewIfNeeded();
      await context.assertNoHorizontalOverflow('浅色组件操作', actions);
      await context.capture('03-浅色重开');
      await objectRow(reopened, '驿站').click();
      await expect(field(reopened, '进入时执行')).toHaveValue(initial.blueprints.at(-1)!.id);
      await button(reopened, '关闭场景布置').click();
    });
    await context.check('内嵌 Godot 上报四个移动对象，重叠触发器单独开启', async () => {
      await withSceneWatch(context, lineId, async ({ watch, movers }) => {
        assert.equal(movers.length, 4);
        await expect(watch).toContainText('6 个对象 · 2 个触发区');
        await expect(watch).toContainText(/灯塔 · 已到码头：\s*否/);
        await expect(watch).toContainText(/驿站 · 进入驿站：\s*是/);
        await expect(watch).toContainText('海风号 · 横向 290 px · 纵向 180 px · IJKL');
        await context.capture('04-运行时分组和触发', watch);
      });
    });
  },
};

async function formationFixture(input: DesktopAcceptanceFixture) {
  let project = await fixture(input);
  const sceneId = project.scenes.find(scene => scene.name === sceneName)!.id;
  const prefabId = makeId('sceneprefab');
  project = addScenePrefab(project, {
    id: prefabId, name: '巡航艇',
    traits: { ...defaultSceneTraits(), width: 44, height: 24, speed: 180, control: 'arrows' },
  });
  for (let index = 0; index < sceneWorldLimits.movers - 1; index++) {
    project = addSceneObject(project, sceneId, {
      id: makeId('sceneobject'), prefabId, name: '巡航艇 ' + (index + 1), x: 80 * (index + 1), y: 50,
    });
  }
  return projectSchema.parse(project);
}

async function adjustGrip(page: Page, grip: '旋转' | '等比缩放', action: 'apply' | 'cancel', live: () => Promise<void>) {
  const dialog = world(page);
  const player = await box(button(dialog, '移动巡逻员'));
  const handle = await box(button(dialog, grip + '巡逻员'));
  const centerX = player.x + player.width / 2;
  const centerY = player.y + player.height / 2;
  const offsetX = handle.x + handle.width / 2 - centerX;
  const offsetY = handle.y + handle.height / 2 - centerY;
  await page.mouse.move(centerX + offsetX, centerY + offsetY);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  try {
    const rotate = grip === '旋转';
    await page.mouse.move(centerX + (rotate ? offsetY : offsetX / 2), centerY + (rotate ? -offsetX : offsetY / 2), { steps: 8 });
    await live();
    if (action === 'cancel') await page.keyboard.press('Escape');
  } finally {
    await page.mouse.up();
    await page.keyboard.up('Shift');
  }
}

async function moveTransformedChild(page: Page, project: Project) {
  const dialog = world(page);
  const canvas = dialog.locator('.scene-world-canvas');
  const surface = await box(canvas);
  const child = button(dialog, '移动提灯');
  const before = await box(child);
  const startX = Math.round(before.x + before.width / 2);
  const startY = Math.round(before.y + before.height / 2);
  const dx = 36, dy = 19;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  try {
    await page.mouse.move(startX + dx, startY + dy, { steps: 6 });
    await expect.poll(async () => Math.abs((await box(child)).x - before.x - dx)).toBeLessThan(1);
  } finally {
    await page.mouse.up();
  }
  await expect(field(dialog, '横坐标 X')).toHaveValue(String(100 + Math.round(dy * project.height / surface.height) / 2));
  await expect(field(dialog, '纵坐标 Y')).toHaveValue(String(-40 - Math.round(dx * project.width / surface.width) / 2));
  await expect.poll(async () => Math.abs((await box(child)).y - before.y - dy)).toBeLessThan(1);
  await button(dialog, '关闭场景布置').press('Control+z');
  await expect(field(dialog, '横坐标 X')).toHaveValue('100');
  await child.press('Shift+ArrowRight');
  await child.press('ArrowDown');
  await expect(field(dialog, '横坐标 X')).toHaveValue('100.5');
  await expect(field(dialog, '纵坐标 Y')).toHaveValue('-45');
  const targetPosition = { x: surface.width * .52, y: surface.height * .45 };
  await objectRow(dialog, '提灯').dragTo(canvas, { targetPosition });
  await expect.poll(async () => {
    const placed = await box(child);
    const distanceX = placed.x + placed.width / 2 - surface.x - targetPosition.x;
    const distanceY = placed.y + placed.height / 2 - surface.y - targetPosition.y;
    return Math.max(Math.abs(distanceX), Math.abs(distanceY));
  }).toBeLessThan(2);
  await edit(dialog, '横坐标 X', 100);
  await edit(dialog, '纵坐标 Y', -40);
}

const transforms: DesktopAcceptanceModule = {
  fixture: formationFixture,
  async run(context) {
    const { page } = context;
    const project = await context.read();
    const scene = project.scenes.find(item => item.name === sceneName)!;
    const passage = project.nodes.find(node => node.kind === 'passage' && node.sceneId === scene.id);
    assert.ok(passage?.kind === 'passage');
    const dialog = world(page);
    const canvas = dialog.locator('.scene-world-canvas');
    const control = field(dialog, '控制分组');
    const shape = field(dialog, '碰撞形状');
    const childPose = { worldX: 430, worldY: 415, width: 48, height: 64, worldRotation: 30, worldScale: 1.5 };
    await context.check('旋转与缩放围绕中心叠加，圆形碰撞取短边并保留完整色块', async () => {
      await context.setTheme('codexDark');
      await openFromLine(page, passage.lines[1].id);
      await addObject(dialog, '巡逻员');
      await expect(field(dialog, '旋转')).toHaveValue('0');
      await expect(field(dialog, '缩放')).toHaveValue('100');
      await edit(dialog, '横坐标 X', 350);
      await edit(dialog, '纵坐标 Y', 215);
      await edit(dialog, '宽度', 130);
      await edit(dialog, '高度', 70);
      await edit(dialog, '旋转', 90);
      await edit(dialog, '缩放', 200);
      await edit(dialog, '对象颜色值', '#f7b74e');
      await edit(dialog, '移动速度', 240);
      await expect(control).toHaveValue('scene');
      await control.selectOption('wasd');
      await expect(dialog.locator('details.scene-movement')).toHaveCount(0);
      await shape.selectOption('circle');
      const player = button(dialog, '移动巡逻员');
      const rootPose = { worldX: 350, worldY: 215, width: 130, height: 70, worldRotation: 90, worldScale: 2 };
      await checkPose(canvas, player, project, rootPose);
      await expect(player).toHaveCSS('border-radius', '0px');
      await checkPose(canvas, canvas.locator('[data-shape=circle]'), project, { ...rootPose, width: 70, worldRotation: 0 });
      await button(dialog, '添加子对象').click();
      await edit(dialog, '对象名称', '提灯');
      await edit(dialog, '横坐标 X', 100);
      await edit(dialog, '纵坐标 Y', -40);
      await edit(dialog, '宽度', 48);
      await edit(dialog, '高度', 64);
      await edit(dialog, '旋转', -60);
      await edit(dialog, '缩放', 75);
      await expect(field(dialog, '碰撞方式')).toHaveCount(0);
      await expect(control).toHaveCount(0);
      await checkPose(canvas, button(dialog, '移动提灯'), project, childPose);
      await checkPose(canvas, canvas.locator('.scene-world-outline'), project, childPose);
      const frame = await canvasFrame(dialog);
      assert.equal(pixel(frame.image, 430, 415), '4c8dff');
      assert.equal(pixel(frame.image, 350, 336), 'f7b74e');
      assert.notEqual(pixel(frame.image, 460, 215), 'f7b74e');
      await context.capture('01-父子变换与圆形碰撞');
    });
    await context.check('画布手柄实时变换子树和碰撞轮廓，取消不写入，单次拖动可一步撤销', async () => {
      await objectRow(dialog, '巡逻员').click();
      const child = button(dialog, '移动提灯');
      const undo = () => button(dialog, '关闭场景布置').press('Control+z');
      const original = await canvasFrame(dialog);
      const checkLantern = async (x: number, y: number) => {
        await expect.poll(async () => {
          const { pid, image } = await canvasFrame(dialog);
          return [pid, pixel(image, x, y), pixel(image, 430, 415) === '4c8dff'];
        }).toEqual([original.pid, '4c8dff', false]);
      };
      const rotate = async () => {
        await expect(dialog.locator('.scene-world-caption')).toContainText('旋转 0°');
        await checkLantern(550, 135);
        await checkPose(canvas, child, project, { ...childPose, worldX: 550, worldY: 135, worldRotation: -60 });
      };
      await adjustGrip(page, '旋转', 'cancel', rotate);
      await expect(field(dialog, '旋转')).toHaveValue('90');
      await checkPose(canvas, child, project, childPose);
      await expect.poll(async () => (await canvasFrame(dialog)).image.data.equals(original.image.data)).toBe(true);
      await adjustGrip(page, '旋转', 'apply', rotate);
      await expect(field(dialog, '旋转')).toHaveValue('0');
      const rotated = await canvasFrame(dialog);
      assert.equal(pixel(rotated.image, 550, 135), '4c8dff');
      assert.notEqual(pixel(rotated.image, 430, 415), '4c8dff');
      await undo();
      await expect(field(dialog, '旋转')).toHaveValue('90');
      await adjustGrip(page, '等比缩放', 'apply', async () => {
        await expect(dialog.locator('.scene-world-caption')).toContainText('缩放 100%');
        await checkLantern(390, 315);
        await checkPose(canvas, child, project, { ...childPose, worldX: 390, worldY: 315, worldScale: .75 });
        await checkPose(canvas, canvas.locator('[data-shape=circle]'), project,
          { width: 70, height: 70, worldX: 350, worldY: 215, worldRotation: 0, worldScale: 1 });
        await context.capture('01a-画布手柄预览');
      });
      await expect(field(dialog, '缩放')).toHaveValue('100');
      const scaled = await canvasFrame(dialog);
      assert.equal(pixel(scaled.image, 390, 315), '4c8dff');
      assert.notEqual(pixel(scaled.image, 430, 415), '4c8dff');
      await undo();
      await expect(field(dialog, '缩放')).toHaveValue('200');
      await button(dialog, '旋转巡逻员').press('Shift+ArrowLeft');
      await expect(field(dialog, '旋转')).toHaveValue('75');
      await undo();
      await button(dialog, '等比缩放巡逻员').press('ArrowRight');
      await expect(field(dialog, '缩放')).toHaveValue('201');
      await undo();
      await objectRow(dialog, '提灯').click();
      await checkPose(canvas, child, project, childPose);
      const restored = await canvasFrame(dialog);
      assert.equal(pixel(restored.image, 430, 415), '4c8dff');
      context.evidence.transform = { rotated: rotated.revision, scaled: scaled.revision, restored: restored.revision };
    });
    await context.check('子对象拖动、方向键和目录拖放按画布方向移动，切换父级保持外观', async () => {
      await moveTransformedChild(page, project);
      const parentId = await objectRow(dialog, '巡逻员').getAttribute('data-scene-tree-object');
      assert.ok(parentId);
      await field(dialog, '父对象').selectOption('');
      await expect(field(dialog, '旋转')).toHaveValue('30');
      await expect(field(dialog, '缩放')).toHaveValue('150');
      await checkPose(canvas, button(dialog, '移动提灯'), project, childPose);
      await field(dialog, '父对象').selectOption(parentId);
      await expect(field(dialog, '横坐标 X')).toHaveValue('100');
      await expect(field(dialog, '纵坐标 Y')).toHaveValue('-40');
      await expect(field(dialog, '旋转')).toHaveValue('-60');
      await expect(field(dialog, '缩放')).toHaveValue('75');
    });
    await context.check('控制分组、变换和碰撞形状可在预制体源编辑、按实例覆盖和还原', async () => {
      await objectRow(dialog, '巡航艇 1').click();
      await expect(control).toHaveValue('arrows');
      await button(dialog, '编辑源').click();
      await control.selectOption('ijkl');
      await shape.selectOption('circle');
      await edit(dialog, '旋转', -30);
      await edit(dialog, '缩放', 150);
      await button(dialog, '返回对象').click();
      await expect(control).toHaveValue('ijkl');
      await expect(shape).toHaveValue('circle');
      await control.selectOption('wasd');
      await shape.selectOption('box');
      await edit(dialog, '旋转', 15);
      await edit(dialog, '缩放', 125);
      for (const name of ['控制分组', '碰撞形状', '旋转', '缩放']) await expect(dialog.locator('.scene-world-binding')).toContainText(name);
      await button(dialog, '还原覆盖').click();
      await expect(control).toHaveValue('ijkl');
      await expect(shape).toHaveValue('circle');
      await expect(field(dialog, '旋转')).toHaveValue('-30');
      await expect(field(dialog, '缩放')).toHaveValue('150');
      await objectRow(dialog, '巡航艇 2').click();
      await control.selectOption('arrows');
      await shape.selectOption('box');
      await expect(objectRow(dialog, '巡航艇 1')).toContainText('IJKL');
      await expect(objectRow(dialog, '巡航艇 2')).toContainText('方向键');
      await checkPose(canvas, canvas.locator('[data-shape=box]'), project,
        { worldX: 160, worldY: 50, width: 44, height: 24, worldRotation: -30, worldScale: 1.5 });
      const bounds = await box(canvas);
      for (const name of ['旋转巡航艇 2', '等比缩放巡航艇 2']) {
        const handle = button(dialog, name);
        const rect = await box(handle);
        expect(rect.x).toBeGreaterThanOrEqual(bounds.x);
        expect(rect.y).toBeGreaterThanOrEqual(bounds.y);
        expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        expect(rect.y + rect.height).toBeLessThanOrEqual(bounds.y + bounds.height);
        await handle.hover();
        await expect(handle).toHaveCSS('background-color', 'rgb(255, 255, 255)');
        await expect(handle).toHaveCSS('color', 'rgb(4, 63, 119)');
      }
      await control.scrollIntoViewIfNeeded();
      await context.capture('02-实例覆盖与矩形碰撞');
    });
    await context.check('预制体实例计入移动上限，停用一个后可继续分配，实体不能挂到任意移动对象下', async () => {
      await addObject(dialog, '领航员');
      await expect(field(dialog, '移动速度')).toBeDisabled();
      await expect(button(dialog, '实例化巡航艇')).toBeDisabled();
      await expect(button(dialog, '编辑预制体巡航艇')).toHaveAttribute('draggable', 'false');
      await field(dialog, '碰撞方式').selectOption('solid');
      await expect(field(dialog, '父对象').locator('option:disabled')).toHaveCount(sceneWorldLimits.movers + 1);
      await field(dialog, '碰撞方式').selectOption('none');
      await objectRow(dialog, '巡航艇 3').click();
      await edit(dialog, '移动速度', 0);
      await objectRow(dialog, '领航员').click();
      await expect(field(dialog, '移动速度')).toBeEnabled();
      await expect(button(dialog, '实例化巡航艇')).toBeEnabled();
      await edit(dialog, '移动速度', 180);
      await edit(dialog, '横坐标 X', 350);
      await edit(dialog, '纵坐标 Y', 215);
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await edit(dialog, '横坐标 X', 760);
      await expect(control).toHaveValue('scene');
      await expect(dialog.locator('details.scene-movement')).toBeVisible();
      await expect(canvas.locator('[data-scene-collider]')).toHaveCount(sceneWorldLimits.movers);
      await context.capture('03-多对象分组');
    });
    await context.check('保存后核对所有移动分组和子对象世界变换，检查剧情预览及重开', async () => {
      const saved = await saveWorld(context);
      const design = await checkSceneFrame(context, saved, 'design');
      await button(dialog, '关闭场景布置').click();
      await expect(dialog).toHaveCount(0);
      assert.equal(saved.schemaVersion, sceneBehaviorProjectFormat);
      assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
      const objects = resolveSceneObjects(saved, saved.scenes.find(item => item.id === scene.id)!);
      const movers = objects.filter(object => object.speed > 0);
      assert.equal(movers.length, sceneWorldLimits.movers);
      assert.deepEqual(new Set(movers.map(object => object.control ?? 'scene')), new Set(['arrows', 'ijkl', 'wasd', 'scene']));
      const child = objects.find(object => object.name === '提灯')!;
      assert.equal(child.worldX, childPose.worldX);
      assert.equal(child.worldY, childPose.worldY);
      assert.equal(child.worldRotation, childPose.worldRotation);
      assert.equal(child.worldScale, childPose.worldScale);
      await checkStoryPreview(context, saved, design);
      await context.reopen();
      await context.setTheme('codexLight');
      const reopened = await openFromLine(context.page, passage.lines[0].id);
      const reopenedFrame = await checkSceneFrame(context, saved, 'reopened');
      assert.ok(reopenedFrame.data.equals(design.data), '重开后场景画面改变');
      await objectRow(reopened, '巡航艇 2').click();
      await expect(field(reopened, '控制分组')).toHaveValue('arrows');
      await expect(field(reopened, '碰撞形状')).toHaveValue('box');
      await objectRow(reopened, '提灯').click();
      await checkPose(reopened.locator('.scene-world-canvas'), button(reopened, '移动提灯'), saved, childPose);
      await context.capture('05-浅色多对象重开');
      await button(reopened, '关闭场景布置').click();
    });
    await context.check('内嵌试玩按作品顺序上报全部移动对象，监视器显示各组实际坐标和输入', async () => {
      await withSceneWatch(context, passage.lines[0].id, async ({ watch, movers }) => {
        const keys = { scene: '场景控制', arrows: '方向键', wasd: 'WASD', ijkl: 'IJKL' };
        for (const mover of movers) {
          const coordinates = ' · 横向 ' + mover.worldX + ' px · 纵向 ' + mover.worldY + ' px';
          await expect(watch).toContainText(mover.name + coordinates + ' · ' + keys[mover.control ?? 'scene']);
        }
        await expect(watch).not.toContainText('巡航艇 3 ·');
        await context.capture('06-多对象运行状态', watch);
      });
    });
  },
};

const hierarchy: DesktopAcceptanceModule = {
  async fixture(input) {
    let project = await fixture(input);
    const sceneId = project.scenes.find(scene => scene.name === sceneName)!.id;
    const prefabId = makeId('sceneprefab');
    project = addScenePrefab(project, { id: prefabId, name: '港口灯具', traits: { ...defaultSceneTraits(), collision: 'solid' } });
    project = addSceneObject(project, sceneId, { id: 'pier', name: '码头根组', x: 300, y: 200 });
    project = addSceneObject(project, sceneId, { id: 'lamp', name: '东侧灯', parentId: 'pier', prefabId, x: 40, y: 30, overrides: { width: 90 } });
    project = addSceneObject(project, sceneId, { id: 'lamp2', name: '西侧灯', prefabId, x: 700, y: 200, overrides: { color: '#AA2233' } });
    return project;
  },
  async run(context) {
    const initial = await context.read();
    const scene = initial.scenes.find(item => item.name === sceneName)!;
    const passage = initial.nodes.find(node => node.kind === 'passage' && node.sceneId === scene.id);
    assert.ok(passage?.kind === 'passage');
    await context.setTheme('codexDark');
    const dialog = await openFromLine(context.page, passage.lines[0].id);
    const search = field(dialog, '搜索场景对象或预制体');
    const component = field(dialog, '筛选组件');
    const prefab = field(dialog, '筛选预制体');
    await context.check('搜索保留祖先，组件覆盖筛选区分继承，清除后恢复折叠', async () => {
      const root = objectRow(dialog, '码头根组');
      await root.locator('.scene-world-toggle').click();
      await expect(objectRow(dialog, '东侧灯')).toHaveCount(0);
      await search.fill('东侧');
      await expect(root).toHaveAttribute('data-context', 'true');
      await expect(objectRow(dialog, '东侧灯')).toHaveAttribute('aria-level', '2');
      await component.selectOption('transform');
      await expect(dialog.getByRole('status').filter({ hasText: '个匹配对象' })).toHaveText('1 个匹配对象');
      await objectRow(dialog, '东侧灯').focus();
      await objectRow(dialog, '东侧灯').press('ArrowLeft');
      await expect(root).toHaveAttribute('aria-selected', 'true');
      await root.press('ArrowLeft');
      await expect(objectRow(dialog, '东侧灯')).toHaveCount(0);
      await root.press('ArrowRight');
      await expect(objectRow(dialog, '东侧灯')).toBeVisible();
      await context.assertNoHorizontalOverflow('深色场景目录', dialog.locator('.scene-world-hierarchy'));
      await context.capture('01-搜索与覆盖');
      await button(dialog, '清除筛选').click();
      await expect(objectRow(dialog, '东侧灯')).toHaveCount(0);
    });
    await context.check('预制体定位实例，按有效碰撞属性筛选，空结果和新建对象可恢复', async () => {
      await button(dialog, '关闭场景布置').click();
      await context.setTheme('codexLight');
      await context.setWindowWidth(1050);
      await openFromLine(context.page, passage.lines[0].id);
      await button(dialog, '定位「港口灯具」的实例').click();
      await expect(objectRow(dialog, '东侧灯')).toHaveAttribute('aria-selected', 'true');
      await expect(objectRow(dialog, '西侧灯')).toBeVisible();
      await component.selectOption('collidable');
      await expect(dialog.getByRole('status').filter({ hasText: '个匹配对象' })).toHaveText('2 个匹配对象');
      await search.fill('不存在');
      await expect(dialog.getByText('没有匹配的对象。')).toBeVisible();
      await context.assertNoHorizontalOverflow('浅色场景目录', dialog.locator('.scene-world-hierarchy'));
      await context.capture('02-浅色空结果');
      await search.press('Escape');
      await expect(search).toHaveValue('');
      await expect(prefab).not.toHaveValue('*');
      await button(dialog, '添加对象').click();
      await expect(button(dialog, '清除筛选')).toHaveCount(0);
      await expect(field(dialog, '对象名称')).toBeVisible();
      await edit(dialog, '对象名称', '新建路标');
      await expect(objectRow(dialog, '新建路标')).toHaveAttribute('aria-selected', 'true');
      await button(dialog, '关闭场景布置').press('Control+z');
      await expect(objectRow(dialog, '新建路标')).toHaveCount(0);
      await button(dialog, '关闭场景布置').press('Control+z');
      await button(dialog, '关闭场景布置').click();
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'scene-world', label: '场景布置', modules: { layout: acceptance, transforms, components, hierarchy } });
