import assert from 'node:assert/strict';
import { expect, type Locator } from '@playwright/test';
import { readPickerColor } from '../../src/core/color-picker';
import { createProject } from '../../src/core/model';
import { insertUiObject } from '../../src/core/ui-objects';
import type { ProjectEditHistory } from '../../src/renderer/project-edit-history';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openDisclosure, openDisclosureAncestors } from './ui-disclosures';
import { openUiGlobalSettings } from './ui-design-controls';
import { uiGodotCanvas } from './ui-godot-canvas';

const ownerName = '色板验收对象', componentName = '色板验收色块', originalColor = '#3469ab';
const swatchRect = { x: .18, y: .24, width: .48, height: .44 };

type DragMetrics = { points: number; paints: number; pointerToPixelMs: number[]; frameIntervalsMs: number[]; longTaskMs: number[] };
type ColorProbe = {
  history: ProjectEditHistory;
  stop: () => DragMetrics;
};
type ProbeWindow = Window & { colorAcceptanceProbe?: ColorProbe };

function startColorProbe(surface: Locator, projectId: string, center: { x: number; y: number }) {
  return surface.evaluate((element: HTMLCanvasElement, { projectId, x, y }) => {
    type Fiber = { return?: Fiber; memoizedState?: { memoizedState?: unknown; next?: NonNullable<Fiber['memoizedState']> } };
    const key = Object.keys(element).find(key => key.startsWith('__reactFiber$'));
    const field = element as unknown as Record<string, Fiber>;
    let history: ProjectEditHistory | undefined;
    for (let fiber: Fiber | undefined = key ? field[key] : undefined; fiber && !history; fiber = fiber.return) {
      for (let hook = fiber.memoizedState; hook; hook = hook.next) {
        const candidate = hook.memoizedState as ProjectEditHistory | undefined;
        if (typeof candidate?.commitUi === 'function' && typeof candidate?.revision === 'number' && candidate.getProject().id === projectId) {
          history = candidate; break;
        }
      }
    }
    if (!history) throw new Error('找不到合成工程的编辑历史');
    const metrics: DragMetrics = { points: 0, paints: 0, pointerToPixelMs: [], frameIntervalsMs: [], longTaskMs: [] };
    const context = element.getContext('2d')!;
    const pixel = () => context.getImageData(x, y, 1, 1).data.toString();
    let shown = pixel(), sampledRevision = element.dataset.revision;
    let active = false, latestInput: number | undefined, previousFrame: number | undefined, frame = 0;
    const sample = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.shared-color-spectrum')) return;
      if (event.type === 'pointerdown') { active = true; previousFrame = undefined; }
      if (!active) return;
      latestInput = performance.now();
      if (event.type === 'pointermove') metrics.points++;
      if (event.type === 'pointerup' || event.type === 'pointercancel') active = false;
    };
    const tick = (time: number) => {
      if (active && previousFrame !== undefined) metrics.frameIntervalsMs.push(time - previousFrame);
      previousFrame = active ? time : undefined;
      if (active && sampledRevision !== element.dataset.revision) {
        sampledRevision = element.dataset.revision;
        const color = pixel();
        if (color !== shown) {
          shown = color;
          metrics.paints++;
          if (latestInput !== undefined) metrics.pointerToPixelMs.push(performance.now() - latestInput);
          latestInput = undefined;
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    const longTasks = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(entries => {
      metrics.longTaskMs.push(...entries.getEntries().map(entry => entry.duration));
    }) : undefined;
    longTasks?.observe({ entryTypes: ['longtask'] });
    const events = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
    for (const event of events) document.addEventListener(event, sample, true);
    (window as ProbeWindow).colorAcceptanceProbe = { history, stop: () => {
      longTasks?.disconnect(); cancelAnimationFrame(frame);
      for (const event of events) document.removeEventListener(event, sample, true);
      delete (window as ProbeWindow).colorAcceptanceProbe;
      return metrics;
    } };
  }, { projectId, ...center });
}

export const workbenchColorsAcceptance: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
    const root = insertUiObject(project, 'ui:main', 'image', { name: ownerName, ...swatchRect, imageMode: 'color', style: { background: originalColor } });
    const image = project.ui.components.find(component => component.objectId === root.id)!;
    image.name = componentName;
    return project;
  },
  async run(context) {
    const { page } = context, loaded = await context.read();
    const component = loaded.ui.components.find(item => item.name === componentName);
    assert.ok(component?.objectId);
    const id = component.id;
    const godot = uiGodotCanvas(page);
    const center = {
      x: Math.floor((swatchRect.x + swatchRect.width / 2) * loaded.width),
      y: Math.floor((swatchRect.y + swatchRect.height / 2) * loaded.height),
    };
    const color = page.getByRole('textbox', { name: '色块颜色颜色值', exact: true });
    const trigger = page.getByRole('button', { name: '色块颜色色块', exact: true });
    const dialog = page.getByRole('dialog', { name: '色块颜色调色', exact: true });
    const hex = dialog.getByRole('textbox', { name: '十六进制', exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const finish = dialog.getByRole('button', { name: '完成', exact: true });
    const revision = () => page.evaluate(() => (window as ProbeWindow).colorAcceptanceProbe!.history.revision);
    const authoredColor = () => page.evaluate(componentId => (window as ProbeWindow).colorAcceptanceProbe!.history.getProject().ui.components.find(item => item.id === componentId)?.style?.background, id);
    const expectPixel = async (value: string) => {
      const { red, green, blue, alpha } = readPickerColor(value);
      // 半透明色经过 Godot 预乘、桌面端还原和 Chromium 画布读回，允许 RGB 量化误差。
      const tolerance = alpha === 255 ? 1 : 3;
      await expect.poll(async () => {
        const rgba = await godot.surface.evaluate(async (canvas: HTMLCanvasElement, { x, y }) => {
          // 让拖动探针先记录这一帧，再决定是否松开鼠标。
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data);
        }, center);
        const matches = [red, green, blue].every((channel, i) => Math.abs(channel - rgba[i]) <= tolerance);
        return matches && Math.abs(alpha - rgba[3]) <= 1 ? value : rgba;
      }, { message: `Godot 画布色块中心应显示 ${value}`, intervals: [32, 64, 100] }).toBe(value);
    };
    const expectColor = async (value: string) => {
      await expect(color).toHaveValue(value);
      await expectPixel(value);
    };
    const prepare = async () => {
      await context.design('main'); await context.selectObject(component.objectId!);
      const member = page.locator(`[data-ui-inspector-group="member-${id}"]`);
      await openDisclosureAncestors(member);
      if (await member.getAttribute('open') === null) await member.locator(':scope > summary').click();
      if (!await trigger.count()) await openDisclosure(page, '外观');
      await openDisclosureAncestors(trigger);
      await godot.expectPage('ui:main');
      await expectColor(originalColor);
    };
    await prepare();
    await startColorProbe(godot.surface, loaded.id, center);
    try {
      await context.check('实际拖动更新设计画布，完成一次提交，单次撤销和重做', async () => {
        const before = await revision();
        await trigger.click();
        const spectrum = dialog.getByRole('group', { name: '饱和度与明度', exact: true });
        const bounds = await spectrum.boundingBox(); assert.ok(bounds);
        await page.mouse.move(bounds.x + bounds.width * .15, bounds.y + bounds.height * .15);
        await page.mouse.down();
        try {
          let prior = originalColor;
          for (const [x, y] of [[.38, .33], [.62, .52], [.85, .7]]) {
            await page.mouse.move(bounds.x + bounds.width * x, bounds.y + bounds.height * y, { steps: 8 });
            // 色板在 RAF 中发布合并后的指针位置，等下一帧读取最终值。
            const picked = await hex.evaluate((input: HTMLInputElement) => new Promise<string>(resolve => {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(input.value)));
            }));
            assert.notEqual(picked, prior);
            await expectPixel(picked);
            prior = picked;
          }
          assert.equal(await revision(), before);
          assert.equal(await authoredColor(), originalColor);
        } finally { await page.mouse.up(); }
        const beforeFinish = await revision();
        assert.equal(beforeFinish, before);
        assert.equal(await authoredColor(), originalColor);
        await dialog.getByRole('button', { name: 'HSV', exact: true }).click();
        await expect(dialog.getByRole('spinbutton', { name: '色相 H', exact: true })).toBeVisible();
        await hex.fill('#cf4d1180');
        await expectPixel('#cf4d1180');
        await finish.click(); await expect(dialog).toHaveCount(0);
        const afterFinish = await revision();
        assert.equal(afterFinish, before + 1);
        context.evidence.colorHistory = { before, beforeFinish, afterFinish, duringDragCommits: beforeFinish - before, confirmationCommits: afterFinish - beforeFinish };
        await expectColor('#cf4d1180');
        const saved = await context.save();
        assert.equal(saved.ui.components.find(item => item.id === id)?.style?.background, '#cf4d1180');
        await button('撤销').click(); await expectColor(originalColor);
        await button('重做').click(); await expectColor('#cf4d1180');
        await button('撤销').click(); await expectColor(originalColor);
      });
      await context.check('Escape 取消与外部改色撤回试色，旧草稿无法覆盖新值', async () => {
        const before = await revision();
        await trigger.click(); await hex.fill('#11aa66');
        await expectPixel('#11aa66');
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
        await expectColor(originalColor);
        const afterCancel = await revision();
        assert.equal(afterCancel, before);
        context.evidence.colorCancellation = { before, afterCancel, commits: afterCancel - before };
        assert.equal(await authoredColor(), originalColor);
        await trigger.click(); await hex.fill('#aa6611');
        await expectPixel('#aa6611');
        await page.evaluate(componentId => {
          (window as ProbeWindow).colorAcceptanceProbe!.history.commitUi('验收外部改色', draft => {
            const target = draft.ui.components.find(item => item.id === componentId)!;
            (target.style ??= {}).background = '#6611aa';
          }, { separate: true });
        }, id);
        await expect(dialog.getByRole('alert')).toContainText('颜色来源已变化');
        await expect(finish).toBeDisabled();
        await expectPixel('#6611aa');
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
        await expectColor('#6611aa');
        assert.equal(await revision(), before + 1);
        assert.equal(await authoredColor(), '#6611aa');
        await button('撤销').click(); await expectColor(originalColor);
      });
      await context.check('全局六位配色的 Esc 保留父弹窗，确认后只写入一次', async () => {
        const global = await openUiGlobalSettings(page);
        const group = global.locator('[data-ui-inspector-group="主题默认配色与字体"]');
        if (await group.getAttribute('open') === null) await group.locator(':scope > summary').click();
        const swatch = group.getByRole('button', { name: '强调色色块', exact: true });
        const palette = page.getByRole('dialog', { name: '强调色调色', exact: true });
        const hex = palette.getByRole('textbox', { name: '十六进制', exact: true });
        const initial = await revision();
        await swatch.click();
        await expect(palette.getByRole('slider', { name: '不透明度', exact: true })).toHaveCount(0);
        await hex.fill('#ab321');
        await expect(palette.getByRole('button', { name: '完成', exact: true })).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(palette).toHaveCount(0); await expect(global).toBeVisible();
        assert.equal(await revision(), initial);
        await swatch.click(); await hex.fill('#ab3210');
        await palette.getByRole('button', { name: '完成', exact: true }).click();
        await expect(palette).toHaveCount(0); await expect(global).toBeVisible();
        assert.equal(await revision(), initial + 1);
        assert.equal(await page.evaluate(() => (window as ProbeWindow).colorAcceptanceProbe!.history.getProject().ui.accent), '#ab3210');
        await global.getByRole('button', { name: '关闭作品设置', exact: true }).click();
        await button('撤销').click();
        assert.equal(await page.evaluate(() => (window as ProbeWindow).colorAcceptanceProbe!.history.getProject().ui.accent), loaded.ui.accent);
      });
    } finally {
      const metrics = await page.evaluate(() => (window as ProbeWindow).colorAcceptanceProbe?.stop());
      context.evidence.colorDrag = { ...metrics, method: 'Chromium 真实鼠标拖动 3 段，每段 8 步。按住期间每个 RAF 检查 Godot 新帧，记录最近指针事件到读出色块中心 RGBA 变化的间隔。历史修订号来自 ProjectEditHistory，长任务覆盖拖动、取消与全局配色。' };
    }
    const metrics = context.evidence.colorDrag as DragMetrics;
    assert.ok(metrics.points >= 12 && metrics.pointerToPixelMs.length >= 3 && metrics.frameIntervalsMs.length > 0, '真实拖动未产生足够取样');
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 色板与 199px 属性栏无横向溢出`, async () => {
      await context.setTheme(theme); await prepare();
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      await context.narrowTo199(panel);
      try {
        await color.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`调色 ${theme}`, panel, 199);
        await context.capture(`color-inspector-199-${theme}`, panel);
        await trigger.click();
        await dialog.getByRole('button', { name: 'HSV', exact: true }).click();
        await hex.fill('#d49b7ca0');
        await expectPixel('#d49b7ca0');
        await context.assertPopoverFits(`调色面板 ${theme}`, dialog);
        await context.capture(`color-picker-${theme}`);
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
        await expectColor(originalColor);
      } finally { await context.restoreWidth(); }
    });
    assert.equal((await context.save()).ui.components.find(item => item.id === id)?.style?.background, originalColor);
  },
};
