import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { characterMotionSheet, updateCharacterMotionSheet } from '../src/core/character-motion-authoring';
import { createProject, type ActorMotionDefinition } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { createVisualObject } from '../src/core/visual-object';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { openStoryMode } from './lib/story-workspace';

const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
const field = (scope: Locator, name: string) => scope.getByLabel(name, { exact: true });
const colors = { hero: [216, 55, 122], guest: [43, 205, 179], light: [242, 186, 53] };
const duration = 3;

async function fixture({ projectFile, name }: DesktopAcceptanceFixture) {
  const project = createProject(name);
  project.width = 800;
  project.height = 450;
  await fs.mkdir(path.join(path.dirname(projectFile), 'assets'));
  for (const [id, rgb] of Object.entries(colors)) {
    const { width, height } = id === 'light' ? { width: 64, height: 64 } : { width: 110, height: 240 };
    const png = new PNG({ width, height });
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const head = Math.hypot(x + .5 - width / 2, y + .5 - width / 2) < width * .46;
        if (head || y > width) png.data.set([...rgb, 255], 4 * (y * width + x));
      }
    }
    const file = 'assets/' + id + '.png';
    await fs.writeFile(path.join(path.dirname(projectFile), file), PNG.sync.write(png), { flag: 'wx' });
    project.assets.push({ id: id + '_image', name: id, kind: 'image', path: file, width, height });
  }
  const lead: ActorMotionDefinition = { id: 'walk', name: '靠近', phase: 'any', duration, amount: 1,
    curves: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .18, easing: 'linear' }] } };
  project.characters = [
    { id: 'hero', name: '晓岚', color: '#d8377a', defaultFramingId: 'full', actorTransitions: { enter: { mode: 'fade', duration: 1 } },
      expressions: [{ id: 'normal', name: '通常', assetId: 'hero_image' }], actorMotions: [lead] },
    { id: 'guest', name: '旅人', color: '#2bcdb3', expressions: [{ id: 'visitor', name: '通常', assetId: 'guest_image' }] },
  ];
  const group = { ...lead, id: 'meeting', name: '会合' };
  const sheet = characterMotionSheet(project, 'hero', group);
  sheet.tracks.push({ id: 'guest_track', name: '旅人', kind: 'actor', characterId: 'guest', instanceId: '2' },
    { id: 'image_track', name: '路灯', kind: 'image' });
  const light = createVisualObject('image', 'light_image');
  Object.assign(light, { instanceId: 'light_clip', name: '路灯', width: .08, height: .14, duration: 2.2 });
  Object.assign(light.keyframes[0], { x: .84, y: .18 });
  sheet.cues.push({ id: 'guest_show', trackId: 'guest_track', at: .75, action: { kind: 'show', characterId: 'guest',
    instanceId: '2', expressionId: 'visitor', x: .2, y: .9, scale: 1, transition: 'none', layer: 1, wait: false } },
    { id: 'light_cue', trackId: 'image_track', at: .75, action: light });
  project.characters[0].actorMotions!.push(updateCharacterMotionSheet(project, 'hero', group, sheet));
  project.nodes.find(node => node.kind === 'passage')!.lines = [{ id: 'inline', text: '走近一些。', actions: [
    { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 10, transition: 'none' },
    { kind: 'playActorMotion', characterId: 'hero', motion: { source: 'inline', duration, curves: lead.curves }, wait: true },
  ] }];
  return withAuthorWorkflowFormat(project);
}

async function animationPanel(page: Page) {
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('.character-item[data-character-id="hero"] > button:first-child').click();
  await page.getByRole('tab', { name: '角色动画', exact: true }).click();
  return page.getByRole('tabpanel', { name: '角色动画', exact: true });
}

async function seek(scope: Locator, time: number) {
  const input = field(scope, '播放头（秒）');
  await input.fill(String(time));
  await input.press('Tab');
  return frame(scope, time);
}

async function frame(scope: Locator, time: number, after = 0) {
  const canvas = scope.locator('canvas.story-godot-canvas');
  await expect.poll(async () => {
    const retry = button(scope, '重试 Godot');
    if (await retry.isVisible()) return retry.getAttribute('title');
    if (!await canvas.isVisible()) return '等待画布';
    return canvas.evaluate((element: HTMLCanvasElement, expected) => {
      const { revision, time, processId } = element.dataset;
      return Number(processId) > 0 && Number(revision) > expected.after && Math.abs(Number(time) - expected.time) < .0011
        ? '已绘制' : JSON.stringify(element.dataset);
    }, { time, after });
  }, { timeout: 30000, intervals: [30, 50, 100, 200] }).toBe('已绘制');
  const result = await canvas.evaluate((element: HTMLCanvasElement) => ({
    revision: Number(element.dataset.revision), processId: Number(element.dataset.processId),
    png: element.toDataURL().split(',')[1],
  }));
  const { data, width, height } = PNG.sync.read(Buffer.from(result.png, 'base64'));
  assert.equal(width, 800);
  assert.equal(height, 450);
  const bounds = (color: number[]) => {
    let left = width, right = -1, pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - color[0]) > 3 || Math.abs(data[i + 1] - color[1]) > 3 || Math.abs(data[i + 2] - color[2]) > 3) continue;
      left = Math.min(left, i / 4 % width);
      right = Math.max(right, i / 4 % width);
      pixels++;
    }
    return { center: (left + right + 1) / 2, pixels };
  };
  const hero = bounds(colors.hero);
  assert.ok(hero.pixels > 1000, 'Godot 画面中没有预览角色');
  return { time, processId: result.processId, revision: result.revision, rgba: createHash('sha256').update(data).digest('hex'),
    x: hero.center, guest: bounds(colors.guest).pixels, light: bounds(colors.light).pixels };
}

async function scrub(page: Page, scope: Locator, inline: boolean) {
  const ruler = scope.locator(inline ? '.actor-motion-ruler' : '.line-sheet-ruler');
  await ruler.scrollIntoViewIfNeeded();
  const rect = await ruler.boundingBox();
  const clip = await scope.locator(inline ? '.actor-motion-object-clip' : '.line-sheet-row .line-cue-clip').first().boundingBox();
  assert.ok(rect && clip);
  const frames: Awaited<ReturnType<typeof frame>>[] = [];
  const start = await frame(scope, 0);
  const player = field(scope, '播放头（秒）');
  try {
    for (const seconds of [.3, 1, 1.8, 1, .3]) {
      await page.mouse.move(Math.round(clip.x + seconds * clip.width / duration), rect.y + rect.height / 2);
      if (!frames.length) await page.mouse.down();
      await expect.poll(async () => Math.abs(Number(await player.inputValue()) - seconds), { intervals: [16, 32] }).toBeLessThan(.06);
      const time = Number(await player.inputValue());
      const drawn = await frame(scope, time, frames.at(-1)?.revision ?? start.revision);
      assert.equal(drawn.processId, start.processId);
      assert.ok(Math.abs(drawn.x - (400 + 48 * time)) <= 2, '横向位置与曲线不同 ' + JSON.stringify(drawn));
      assert.equal(drawn.guest > 0 && drawn.light > 0, !inline && time >= .75);
      frames.push(drawn);
    }
  } finally { await page.mouse.up(); }
  assert.equal(frames[0].rgba, frames[4].rgba);
  assert.equal(frames[1].rgba, frames[3].rgba);
  assert.notEqual(frames[1].rgba, frames[2].rgba);
  return frames;
}

async function play(page: Page, scope: Locator) {
  await button(scope, '跳到动画开头').click();
  const start = await frame(scope, 0);
  await button(scope, '播放角色动画').click();
  await expect.poll(async () => Number(await scope.locator('canvas.story-godot-canvas').getAttribute('data-time')),
    { intervals: [30, 50] }).toBeGreaterThan(.9);
  await button(scope, '暂停角色动画').click();
  const paused = await frame(scope, Number(await field(scope, '播放头（秒）').inputValue()), start.revision);
  assert.ok(paused.x > start.x + 35 && paused.time < duration);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(Number(await field(scope, '播放头（秒）').inputValue()), paused.time);
  return paused;
}

async function run(context: DesktopAcceptanceContext) {
  const { page, app, check, capture, evidence } = context;
  await context.setTheme('codexDark');
  const previous = await app.evaluate(() => process.env.VNS_GODOT_EXE);
  await app.evaluate((_, file) => { process.env.VNS_GODOT_EXE = file; }, path.join(context.fixtureDirectory, 'missing.exe'));
  const panel = await animationPanel(page);
  await check('启动失败显示内联立绘，恢复引擎后原位重试', async () => {
    const retry = button(panel, '重试 Godot');
    try {
      await expect(retry).toHaveAttribute('title', /未找到 Godot/);
      await expect(panel.locator('[data-stage-character="hero"] img')).toBeVisible();
      await capture('01-fallback');
    } finally {
      await app.evaluate((_, value) => {
        if (value === undefined) delete process.env.VNS_GODOT_EXE;
        else process.env.VNS_GODOT_EXE = value;
      }, previous);
    }
    await retry.click();
    evidence.recovered = await frame(panel, 0);
    await expect(panel.locator('[data-stage-character="hero"] img')).toHaveCount(0);
  });
  await check('单角色切站位、播放暂停与末帧，预览不写工程', async () => {
    await field(panel, '预览站位').selectOption('left');
    const left = await frame(panel, 0, 1);
    assert.ok(Math.abs(left.x - 200) <= 2);
    await field(panel, '预览站位').selectOption('default');
    const center = await frame(panel, 0, left.revision);
    assert.ok(Math.abs(center.x - 400) <= 2);
    evidence.single = await play(page, panel);
    await button(panel, '跳到动画结尾').click();
    const end = await frame(panel, duration);
    assert.ok(Math.abs(end.x - 544) <= 2);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await capture('02-single-end');
  });
  await check('多角色和图片轨道正反向拖动，播放中只绘制一层画面', async () => {
    await field(panel, '编辑角色动画').selectOption('meeting');
    evidence.group = await scrub(page, panel, false);
    evidence.groupPause = await play(page, panel);
    await expect(panel.locator('.character-animation-stage [data-visual-handle="light_clip"]')).toBeAttached();
    await expect(panel.locator('.character-animation-stage image')).toHaveCount(0);
    await capture('03-group');
  });
  let savedHash = '';
  await check('实拖主角写入关键帧，撤销重做并 Ctrl+S 保存', async () => {
    const before = await seek(panel, 1.5);
    const rect = await button(panel, '调整角色 晓岚').boundingBox();
    assert.ok(rect);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    let dragging = before;
    try {
      await page.mouse.move(x + 26, y, { steps: 4 });
      await expect.poll(async () => {
        dragging = await frame(panel, before.time, before.revision);
        return dragging.x;
      }).toBeGreaterThan(before.x + 10);
    } finally { await page.mouse.up(); }
    const edited = await frame(panel, before.time, dragging.revision);
    assert.ok(edited.x > before.x + 10);
    await button(page, '撤销').click();
    const restored = await frame(panel, before.time, edited.revision);
    assert.equal(restored.rgba, before.rgba);
    await button(page, '重做').click();
    const redone = await frame(panel, before.time, restored.revision);
    assert.equal(redone.rgba, edited.rgba);
    evidence.drag = { before, dragging, edited, restored, redone };
    savedHash = redone.rgba;
    await page.keyboard.press('Control+s');
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
  });
  await check('构图与站位组合画面使用独立取帧，保留画面外参考', async () => {
    await page.getByRole('tab', { name: '构图与站位', exact: true }).click();
    const preview = page.locator('.portrait-composer');
    const center = await frame(preview, 0);
    await button(preview.getByRole('list', { name: '角色站位列表' }), '右').click();
    const right = await frame(preview, 0, center.revision);
    assert.ok(Math.abs(right.x - 600) <= 2);
    const handle = button(preview, '拖动立绘底部');
    await expect(handle).toBeInViewport();
    const rect = await handle.boundingBox();
    assert.ok(rect);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x, y - 24);
      await expect.poll(async () => (await frame(preview, 0, right.revision)).rgba).not.toBe(right.rgba);
      await page.keyboard.press('Escape');
    } finally { await page.mouse.up(); }
    await expect.poll(async () => (await frame(preview, 0)).rgba).toBe(right.rgba);
    await capture('04-framing');
  });
  await check('关闭重开后动画重现，浅色界面实测手动动作片段拖帧和播放', async () => {
    await context.reopen();
    await context.setTheme('codexLight');
    const next = context.page;
    const restored = await animationPanel(next);
    await field(restored, '编辑角色动画').selectOption('meeting');
    const reopened = await seek(restored, 1.5);
    assert.equal(reopened.rgba, savedHash);
    evidence.reopened = reopened;
    await capture('05-reopened');
    await openStoryMode(next, 'script');
    const line = next.locator('#line-inline');
    await line.locator('.dialogue-input').focus();
    await line.locator('.line-effect-chip[data-action-kind="playActorMotion"]').click();
    const timeline = line.locator('.actor-motion-studio');
    evidence.inline = await scrub(next, timeline, true);
    const paused = await play(next, timeline);
    evidence.inlinePause = paused;
    await timeline.locator('.actor-motion-preview').scrollIntoViewIfNeeded();
    const portrait = timeline.locator('.actor-motion-portrait');
    await expect(portrait).toBeVisible();
    await expect(timeline.locator('.actor-motion-preview img')).toHaveCount(0);
    const rect = await portrait.boundingBox();
    assert.ok(rect);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await next.mouse.move(x, y);
    await next.mouse.down();
    try {
      await next.mouse.move(x + 24, y);
      const moved = await frame(timeline, paused.time, paused.revision);
      assert.ok(moved.x > paused.x + 10);
      await next.keyboard.press('Escape');
      const reset = await frame(timeline, paused.time, moved.revision);
      assert.equal(reset.rgba, paused.rgba);
      evidence.inlineCancel = { moved, reset };
    } finally { await next.mouse.up(); }
    await expect(next.locator('.dirty-dot')).toHaveCount(0);
    await capture('06-inline');
  });
}

await runDesktopAcceptance({ label: 'Godot 角色动画画布', artifactFolder: 'godot-actor-motion', modules: {
  motion: { fixture, run },
} });
