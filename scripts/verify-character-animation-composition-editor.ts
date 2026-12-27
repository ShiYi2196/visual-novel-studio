import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceContext, DesktopAcceptanceFixture } from './lib/modular-desktop-context';
import { verifyAnimationMenus } from './lib/character-animation-menu-acceptance';
import { signalGif } from './lib/timed-gif-fixture';

const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });
const number = async (scope: Page | Locator, name: string, value: number) => { const input = scope.getByLabel(name, { exact: true }); await input.fill(String(value)); await input.press('Tab'); };
async function fixture({ projectFile }: DesktopAcceptanceFixture) {
  const project = createProject('角色多轨动画'); project.width = 960; project.height = 540;
  const directory = path.dirname(projectFile); await fs.mkdir(directory, { recursive: true });
  for (const [name, color] of [['portrait', '#58a5cf'], ['guest_image', '#d49561'], ['picture', '#b0cf58']]) {
    await fs.writeFile(path.join(directory, name + '.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320"><rect x="25" y="75" width="130" height="240" rx="35" fill="${color}"/><circle cx="90" cy="50" r="47" fill="#eac2a0"/></svg>`, { flag: 'wx' });
    project.assets.push({ id: name, name: name === 'picture' ? '绿色纸片' : name === 'portrait' ? '晓岚立绘' : '旅人立绘', kind: 'image', path: name + '.svg', width: 180, height: 320 });
  }
  await fs.writeFile(path.join(directory, 'bell.wav'), storyFlowVoiceWav(), { flag: 'wx' });
  project.assets.push({ id: 'bell', name: '铃声', kind: 'audio', path: 'bell.wav' });
  await fs.writeFile(path.join(directory, 'signal.gif'), signalGif, { flag: 'wx' });
  project.assets.push({ id: 'signal', name: '三色信号灯', kind: 'image', path: 'signal.gif', width: 16, height: 16 });
  project.characters = [{ id: 'hero', name: '晓岚', color: '#58a5cf', defaultExpressionId: 'normal', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }, { id: 'ai_expression_f7a7249abf6e4b9ddb2e', name: '微笑', assetId: 'portrait' }], actorMotions: [{ id: 'sway', name: '摇摆', phase: 'any', duration: 2, amount: 1, curves: { rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 12, easing: 'ease' }] } }] }, { id: 'guest', name: '旅人', color: '#d49561', expressions: [{ id: 'guest_normal', name: '通常', assetId: 'guest_image' }], displayPresets: [{ id: 'right', name: '右侧', x: .75, y: .9, scale: 1, useDefaultFraming: false }], defaultDisplayPresetId: 'right' }];
  project.nodes.find(node => node.kind === 'passage')!.lines = [{ id: 'line', speakerId: 'hero', text: '我们一起出发。', actions: [
    { kind: 'show', characterId: '', expressionId: 'ai_expression_f7a7249abf6e4b9ddb2e', x: .4, y: .9, scale: 1, layer: 10, lifetime: 'line', transition: 'none', actorMotion: false },
    { kind: 'linePerformance', id: 'sheet', name: '一起出发', waitForEnd: false, tracks: [{ id: 'actor', kind: 'actor', characterId: 'hero', name: '晓岚' }], cues: [{ id: 'first', trackId: 'actor', at: 0, action: { kind: 'playActorMotion', characterId: 'hero', wait: false, motion: { source: 'inline', duration: 2, curves: { x: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: .1, easing: 'ease' }], rotation: [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 10, easing: 'linear' }] } } } }] },
  ] }];
  project.scriptText = { format: 'vns-text-1', content: projectToText(project) };
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  return withAuthorWorkflowFormat(project);
}
async function openAnimations(page: Page, characterId = 'hero') {
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator(`.character-item[data-character-id="${characterId}"] > button:first-child`).click();
  await page.getByRole('tab', { name: '角色动画', exact: true }).click();
  return page.getByRole('tabpanel', { name: '角色动画', exact: true });
}
const motionOf = (project: Project) => project.characters.find(item => item.id === 'hero')!.actorMotions!.find(item => item.id === 'sway')!;
async function compositionChecks(context: DesktopAcceptanceContext) {
  const { page } = context; let panel = await openAnimations(page);
  const rows = () => panel.locator('.line-sheet-row');
  const inspector = () => panel.getByRole('complementary', { name: '所选动画对象参数' });
  const start = await context.read();
  await context.check('默认当前角色且查看不写入，幅度位于动画参数行', async () => {
    await expect(rows()).toHaveCount(1);
    await expect(panel.locator('summary').filter({ hasText: /^动画参数$/ })).toHaveCount(0);
    await expect(panel.getByLabel('动画默认幅度', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('添加角色轨道', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('添加演出轨道', { exact: true })).toBeVisible();
    await number(panel, '播放头（秒）', .5);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.deepEqual(motionOf(await context.read()), motionOf(start));
    await context.capture('01-default-owner-dark');
  });
  await context.check('库内真实添加第二角色、修改姿态自动打帧并接续', async () => {
    await panel.getByLabel('添加角色轨道', { exact: true }).selectOption('guest');
    await expect(rows()).toHaveCount(2);
    await expect(panel.locator('[data-stage-character="guest"]')).toBeVisible();
    await number(panel, '播放头（秒）', 1);
    await number(inspector(), '横向位置（%）', 60);
    await expect.poll(() => panel.locator('[data-stage-character="guest"]').evaluate((element: HTMLElement) => parseFloat(element.style.left))).toBe(60);
    await button(inspector(), '关键帧片段').click();
    await number(panel, '播放头（秒）', 1.5);
    await number(inspector(), '横向位置（%）', 45);
    await expect.poll(() => panel.locator('[data-stage-character="guest"]').evaluate((element: HTMLElement) => parseFloat(element.style.left))).toBe(45);
    const handle = panel.getByRole('button', { name: '调整角色 旅人', exact: true });
    const bounds = await handle.boundingBox(); assert.ok(bounds);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 20, bounds.y + bounds.height / 2, { steps: 5 }); await page.mouse.up();
    await expect.poll(() => panel.locator('[data-stage-character="guest"]').evaluate((element: HTMLElement) => parseFloat(element.style.left))).toBeGreaterThan(45);
    assert.equal(await handle.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
    await expect(panel.getByLabel('添加角色轨道', { exact: true })).toBeInViewport();
    await context.capture('02-two-actors-dark');
  });
  await context.check('GIF实际逐帧预览、图片自动打帧且子轨按需展开', async () => {
    await number(panel, '播放头（秒）', 0);
    await panel.getByLabel('添加演出轨道', { exact: true }).selectOption('image');
    await inspector().getByLabel('添加轨道素材', { exact: true }).selectOption('signal');
    await expect(rows()).toHaveCount(3);
    const gif = panel.locator('[data-gif-frame]');
    for (const [seconds, index] of [[.1, 0], [.5, 1], [1.2, 2]]) {
      await number(panel, '播放头（秒）', seconds);
      await expect(gif).toHaveAttribute('data-gif-frame', String(index));
    }
    await number(panel, '播放头（秒）', 1);
    await number(inspector().getByRole('group', { name: '图片当前姿态' }), '不透明度（%）', 40);
    await panel.locator('.line-sheet-row[data-track-kind="image"] .line-cue-summary-key').last().click({ button: 'right' });
    const imageMenu = page.getByRole('menu', { name: '关键帧操作：不透明度 · 帧 2', exact: true });
    await expect(imageMenu).toBeVisible();
    await imageMenu.getByRole('menuitem', { name: '瞬切', exact: true }).click();
    const imageCue = motionOf(await context.save()).composition!.sheet.cues.find(cue => cue.action.kind === 'visual' && cue.action.assetId === 'signal');
    assert.ok(imageCue?.action.kind === 'visual');
    assert.equal(imageCue.action.curves?.opacity?.[1]?.easing, 'step');
    await panel.locator('.line-sheet-row[data-track-kind="image"] .timeline-object-disclosure').click();
    await expect(panel.locator('.line-motion-property[data-motion-property="opacity"]')).toBeVisible();
    await context.capture('03-image-keyframes-dark');
  });
  await context.check('添加独立音效片段并在播放头试听与暂停', async () => {
    await page.evaluate(() => {
      const marker = window as typeof window & { __animationSoundProof?: { src: string; played: boolean; time: number }[] };
      marker.__animationSoundProof = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function() {
        const sample = { src: this.currentSrc || this.src, played: false, time: this.currentTime };
        marker.__animationSoundProof!.push(sample);
        this.addEventListener('timeupdate', () => { sample.time = Math.max(sample.time, this.currentTime); });
        return play.call(this).then(() => { sample.played = true; });
      };
    });
    await number(panel, '播放头（秒）', .5);
    await panel.getByLabel('添加演出轨道', { exact: true }).selectOption('sound');
    await inspector().getByLabel('添加轨道素材', { exact: true }).selectOption('bell');
    await expect(rows()).toHaveCount(4);
    await expect(panel.locator('.line-sheet-row[data-track-kind="sound"] .line-cue-clip')).toHaveCount(1);
    await number(panel, '播放头（秒）', 0);
    await button(panel, '播放角色动画').click();
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __animationSoundProof?: { played: boolean; time: number }[] }).__animationSoundProof?.some(sample => sample.played && sample.time > .03))).toBe(true);
    await button(panel, '暂停角色动画').click();
    const paused = await panel.getByLabel('播放头（秒）', { exact: true }).inputValue();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await panel.getByLabel('播放头（秒）', { exact: true }).inputValue(), paused);
    context.evidence.sound = await page.evaluate(() => (window as typeof window & { __animationSoundProof?: unknown }).__animationSoundProof);
    await context.capture('04-sound-clip-dark');
  });
  await context.check('整段保存、撤销重做和重开保留四种对象轨', async () => {
    const saved = await context.save(), motion = motionOf(saved);
    assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
    assert.equal(saved.schemaVersion, 30); assert.ok(motion.composition);
    assert.equal(motion.composition.sheet.tracks.length, 4);
    assert.ok(motion.composition.sheet.cues.some(cue => cue.action.kind === 'audioClip' && cue.action.assetId === 'bell'));
    await button(page, '撤销').click(); await button(page, '重做').click();
    assert.deepEqual(motionOf(await context.save()), motion);
    await context.reopen(); panel = await openAnimations(context.page);
    await expect(rows()).toHaveCount(4); assert.deepEqual(motionOf(await context.read()), motion);
    await context.setTheme('codexLight'); await context.setWindowWidth(1024);
    await number(panel, '播放头（秒）', 1.5);
    await context.assertNoHorizontalOverflow('角色动画编排', panel.locator('.character-animation-composition'));
    await expect(panel.getByLabel('添加角色轨道', { exact: true })).toBeInViewport();
    await expect(rows().last()).toBeInViewport();
    await context.capture('05-composition-light');
  });
}
async function starterChecks(context: DesktopAcceptanceContext) {
  const { page } = context;
  const panel = await openAnimations(page, 'guest');
  const name = panel.getByLabel('动画名称', { exact: true });
  const starter = panel.getByLabel('从常用动作新建动画', { exact: true });
  const library = (project: Project) => project.characters.find(item => item.id === 'guest')!.actorMotions!;
  await context.check('空动画库可用键盘新建点头，预览先下移再回到原位', async () => {
    const empty = panel.getByRole('group', { name: '常用动作' });
    await expect(empty.getByRole('button')).toHaveCount(5);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    await context.capture('01-starters-dark');
    await empty.getByRole('button', { name: /点头/ }).press('Enter');
    await expect(name).toHaveValue('点头');
    const actor = panel.locator('[data-stage-character="guest"]');
    const top = () => actor.evaluate((element: HTMLElement) => parseFloat(element.style.top));
    await expect(actor).toBeVisible();
    const initial = await top();
    await number(panel, '播放头（秒）', .2);
    await expect.poll(top).toBeGreaterThan(initial + 2);
    await number(panel, '播放头（秒）', .48);
    await expect.poll(top).toBeCloseTo(initial, 4);
    await name.fill('回应客人');
    await name.press('Tab');
    await context.capture('02-starter-edit');
  });
  await context.check('已有动画不被覆盖，常用动作支持撤销重做、窄屏、保存和重开', async () => {
    await context.setTheme('codexLight');
    await context.setWindowWidth(1024);
    await starter.selectOption('hop');
    await expect(name).toHaveValue('轻跳');
    await button(page, '撤销').click();
    await expect(name).toHaveValue('回应客人');
    await button(page, '重做').click();
    await expect(name).toHaveValue('轻跳');
    await context.assertNoHorizontalOverflow('角色动画工具栏', panel.locator('.actor-motion-library-toolbar'));
    await context.capture('03-starter-light');
    const saved = await context.save();
    assert.deepEqual(library(saved).map(item => item.name), ['回应客人', '轻跳']);
    assert.equal(library(saved)[1].curves.y?.length, 5);
    assert.equal(motionOf(saved).name, '摇摆');
    assert.deepEqual(validateProject(saved).filter(item => item.severity === 'error'), []);
    await context.reopen();
    const restored = await openAnimations(context.page, 'guest');
    await restored.getByLabel('编辑角色动画', { exact: true }).selectOption(library(saved)[1].id);
    await expect(restored.getByLabel('动画名称', { exact: true })).toHaveValue('轻跳');
    assert.deepEqual(library(await context.read()), library(saved));
  });
}

await runDesktopAcceptance({ label: '角色动画编排', artifactFolder: 'character-animation-composition-2026-12-01', modules: {
  starters: { fixture, run: starterChecks }, composition: { fixture, run: compositionChecks }, menus: { fixture, run: verifyAnimationMenus },
} });
