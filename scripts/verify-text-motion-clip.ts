import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { createProject, type Project } from '../src/core/model';
import { insertTimelineAction, performanceTimeline } from '../src/core/performance-timeline';
import { addTimelineComponent, timelineForNode } from '../src/core/timeline-component';
import { createVisualObject } from '../src/core/visual-object';
import { fitBlueprintCanvas } from './lib/blueprint-canvas';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { assertPopoverItemsReachable } from './lib/popover-acceptance';

const ownerName = '演出蓝图';
const clipText = '片段里的逐字文字';
const glyphCount = Array.from(clipText).length;
const pixelsPerSecond = 100;

function createTimelineFixture(name: string) {
  const project = createProject(name);
  const owner = createBlueprintGraph('effect', ownerName);
  project.blueprints.push(owner);
  const { timeline } = addTimelineComponent(project, owner.id);
  return { project, timeline };
}

function timelineBinding(project: Project) {
  const owner = project.blueprints.find(graph => graph.name === ownerName);
  assert.ok(owner, '缺少演出蓝图');
  const call = owner.nodes.find(node => node.type === 'callFunction');
  assert.ok(call, '缺少时间轴调用节点');
  const timeline = timelineForNode(project, call);
  assert.ok(timeline, '调用节点未关联时间轴预设');
  return { owner, call, timeline };
}

async function openTimeline(context: DesktopAcceptanceContext) {
  const { page } = context;
  const { owner, call, timeline } = timelineBinding(await context.read());
  await page.locator('[data-workspace-tab="blueprint"]').click();
  await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + owner.id);
  await expect(page.getByLabel('蓝图节点画布', { exact: true })).toHaveAttribute('data-graph-id', owner.id);
  await fitBlueprintCanvas(page);
  await page.locator(`.react-flow__node[data-id="${call.id}"] .graph-node-title strong`).click();
  await page.getByRole('button', { name: '编辑时间轴', exact: true }).click();
  const workspace = page.getByRole('region', { name: '时间轴工作区', exact: true });
  await expect(workspace.getByLabel('时间轴预设', { exact: true })).toHaveValue('graph:' + timeline.id);
  await expect(workspace.getByLabel('时间轴画布', { exact: true })).toBeVisible();
}

async function dragPlayhead(playhead: Locator, seconds: number) {
  const mouse = playhead.page().mouse;
  const current = Number(await playhead.getAttribute('aria-valuenow'));
  const bounds = await playhead.boundingBox();
  assert.ok(bounds, '时间轴播放头不可见');
  const start = Math.round(bounds.x + bounds.width / 2);
  const middle = Math.round(bounds.y + bounds.height / 2);
  await mouse.move(start, middle);
  await mouse.down();
  try {
    await expect(playhead).toHaveAttribute('data-dragging', 'true');
    await mouse.move(start + Math.round((seconds - current) * pixelsPerSecond), middle, { steps: 8 });
  } finally {
    await mouse.up();
  }
  await expect(playhead).toHaveAttribute('aria-valuenow', String(seconds));
}

async function configureMotion(inspector: Locator) {
  await inspector.getByRole('tab', { name: '动画', exact: true }).click();
  const motion = inspector.locator('.text-motion-fields');
  const field = (label: string) => motion.getByLabel(label, { exact: true });
  const setNumber = async (label: string, value: string) => {
    const input = field(label);
    await input.fill(value);
    await input.press('Tab');
    await expect(input).toHaveValue(value);
  };
  await motion.getByText('文字动画', { exact: true }).click();
  await expect(field('文字显示方式')).toHaveValue('instant');
  await field('文字显示方式').selectOption('duration');
  await setNumber('逐字显示时长（秒）', '2');
  await field('入场效果').selectOption('drop');
  await motion.getByText('调整入场动画', { exact: true }).click();
  await setNumber('入场纵向位移', '-80');
  await field('入场顺序').selectOption('reverse');
  await field('持续效果').selectOption('wave');
  await field('退场效果').selectOption('zoom');
  await setNumber('退场总时长（秒）', '0.6');
}

const motion: DesktopAcceptanceModule = {
  fixture({ name }) {
    const { project, timeline } = createTimelineFixture(name);
    const object = createVisualObject('text');
    object.text = clipText;
    object.fontSize = 72;
    object.duration = 4;
    insertTimelineAction(project, timeline, object, 0);
    return project;
  },
  async run(context) {
    const { page } = context;
    const playhead = page.getByRole('slider', { name: '时间轴播放头', exact: true });
    const preview = page.locator('.performance-preview');
    const glyphs = preview.locator('[data-visual-text] .styled-char');
    const waves = preview.locator('[data-visual-text] .styled-char-loop[data-text-loop="wave"]');
    const opacities = () => glyphs.evaluateAll(nodes => nodes.map(node => Number(getComputedStyle(node).opacity)));
    const waveStyles = () => waves.evaluateAll(nodes => nodes.map(node => {
      const { transform, opacity, animationName } = getComputedStyle(node);
      return { transform, opacity, animationName };
    }));

    await context.check('从演出蓝图编辑时间轴文字动画', async () => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await context.setTheme('codexDark');
      await openTimeline(context);
      await page.getByLabel('轨道缩放', { exact: true }).selectOption(String(pixelsPerSecond));
      await expect(page.getByLabel('时间轴画布', { exact: true })).toHaveAttribute('data-zoom', String(pixelsPerSecond));
      const clip = page.locator('.timeline-clip[data-clip-kind="text"]');
      await expect(clip).toHaveAttribute('data-duration', '4');
      await clip.click();
      await configureMotion(page.getByRole('region', { name: '演出片段参数', exact: true }));
    });

    await context.check('倒序入场，暂停预览后波浪保持当前帧', async () => {
      await playhead.press('Home');
      await dragPlayhead(playhead, 0.8);
      await expect(glyphs).toHaveCount(glyphCount);
      await expect(waves).toHaveCount(glyphCount);
      await expect(glyphs.first()).toHaveCSS('opacity', '0');
      await expect.poll(async () => (await opacities())[glyphCount - 1]).toBeGreaterThan(0);
      await context.capture('clip-revealing');

      const play = preview.getByRole('button', { name: '播放预览', exact: true });
      await play.click();
      await expect.poll(async () => Number(await playhead.getAttribute('aria-valuenow'))).toBeGreaterThan(0.9);
      await preview.getByRole('button', { name: '暂停预览', exact: true }).click();
      await expect(play).toBeVisible();
      const pausedAt = await playhead.getAttribute('aria-valuenow');
      const paused = await waveStyles();
      assert.equal(paused.length, glyphCount);
      assert.ok(new Set(paused.map(style => style.transform)).size > 1, '波浪应在不同字符上产生不同位移');
      await page.waitForTimeout(200);
      assert.equal(await playhead.getAttribute('aria-valuenow'), pausedAt);
      assert.deepEqual(await waveStyles(), paused, '暂停时逐字波浪仍在变化');
      context.evidence.paused = { pausedAt, styles: paused };
      await context.capture('clip-paused');
    });

    await context.check('浅色主题下完整显示、缩放退场并回拖恢复同一帧', async () => {
      await context.setTheme('codexLight');
      await playhead.press('Home');
      await dragPlayhead(playhead, 2.5);
      const visible = Array<number>(glyphCount).fill(1);
      await expect.poll(opacities).toEqual(visible);
      const full = await waveStyles();
      assert.equal(full.length, glyphCount);
      await dragPlayhead(playhead, 3.75);
      await expect.poll(async () => (await opacities()).some(value => value < 1)).toBe(true);
      const leaving = await waveStyles();
      assert.equal(leaving.length, glyphCount);
      assert.notDeepEqual(leaving, full, '播放头前移后波浪应改变相位');
      await context.capture('clip-leaving');
      await dragPlayhead(playhead, 2.5);
      await expect.poll(opacities).toEqual(visible);
      await expect.poll(waveStyles).toEqual(full);
      await context.capture('clip-restored-light');
    });

    await context.check('保存后核对文字片段及完整动画配置', async () => {
      const { timeline } = timelineBinding(await context.save());
      const node = timeline.nodes.find(item => item.type === 'savedAction');
      assert.ok(node);
      const action = rawSavedBlueprintAction(node);
      assert.ok(action?.kind === 'visual' && action.content === 'text');
      assert.equal(action.text, clipText);
      assert.equal(action.duration, 4);
      assert.deepEqual(action.textMotion, {
        speed: 'duration', duration: 2, entrance: 'drop', entranceAnimation: { y: -80, order: 'reverse' },
        loop: 'wave', exit: 'zoom', exitTotal: 0.6,
      });
    });
  },
};

const commands: DesktopAcceptanceModule = {
  fixture: ({ name }) => createTimelineFixture(name).project,
  async run(context) {
    const { page } = context;
    await context.check('浅色主题下从添加片段菜单依次添加隐藏界面和显示界面', async () => {
      await context.setTheme('codexLight');
      await openTimeline(context);
      const canvas = page.getByLabel('时间轴画布', { exact: true });
      const playhead = canvas.getByRole('slider', { name: '时间轴播放头', exact: true });
      const menu = page.getByRole('menu', { name: '添加片段菜单', exact: true });
      await expect(canvas.locator('.timeline-clip')).toHaveCount(0);
      await playhead.press('Home');
      for (const [index, label] of ['隐藏界面', '显示界面'].entries()) {
        const seconds = index + 1;
        await playhead.press('Shift+ArrowRight');
        await expect(playhead).toHaveAttribute('aria-valuenow', String(seconds));
        await page.getByRole('button', { name: '添加片段', exact: true }).click();
        await menu.getByText('演出指令', { exact: true }).click();
        const item = menu.getByRole('menuitem', { name: label, exact: true });
        await assertPopoverItemsReachable(menu, [item]);
        if (index === 0) await context.capture('interface-commands-menu-light');
        await item.click();
        await expect(menu).toBeHidden();
        const clip = canvas.getByRole('button', { name: `${label}，开始 ${seconds.toFixed(2)} 秒`, exact: true });
        await expect(clip).toHaveAttribute('aria-pressed', 'true');
      }
      await context.capture('interface-commands-light');
    });

    await context.check('保存后按时间轴执行顺序核对两条界面指令', async () => {
      const saved = await context.save();
      const { timeline } = timelineBinding(saved);
      const model = performanceTimeline(saved, timeline);
      assert.equal(model.reason, undefined);
      const clips = model.clips.map(clip => {
        const node = timeline.nodes.find(item => item.id === clip.nodeId);
        assert.ok(node);
        return { at: clip.at, duration: clip.duration, action: rawSavedBlueprintAction(node) };
      });
      assert.deepEqual(clips, [
        { at: 1, duration: 0, action: { kind: 'hideInterface' } },
        { at: 2, duration: 0, action: { kind: 'showInterface' } },
      ]);
      context.evidence.interfaceCommands = clips;
    });
  },
};

await runDesktopAcceptance({ artifactFolder: 'text-motion-clip', label: '时间轴文字动画与界面指令', modules: { motion, commands } });
