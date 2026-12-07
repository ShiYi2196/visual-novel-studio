import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../../src/core/model';
import { insertUiObject } from '../../src/core/ui-objects';
import type { ProjectEditHistory } from '../../src/renderer/project-edit-history';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openDisclosure, openDisclosureAncestors } from './ui-disclosures';
import { openUiGlobalSettings } from './ui-design-controls';

const ownerName = '色板验收对象', componentName = '色板验收色块', originalColor = '#3469ab';

type ColorProbe = {
  history: ProjectEditHistory;
  stop: () => { points: number; paints: number; pointerToMutationMs: number[]; frameIntervalsMs: number[]; longTaskMs: number[] };
};
type ProbeWindow = Window & { colorAcceptanceProbe?: ColorProbe };

function startColorProbe(page: Page, projectId: string, componentId: string) {
  return page.evaluate(({ projectId, componentId }) => {
    type Fiber = { return?: Fiber; memoizedState?: { memoizedState?: unknown; next?: NonNullable<Fiber['memoizedState']> } };
    const element = document.querySelector<HTMLElement>(`.ui-canvas [data-component-id="${CSS.escape(componentId)}"]`);
    if (!element) throw new Error('找不到验收画布对象');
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
    const metrics = { points: 0, paints: 0, pointerToMutationMs: [] as number[], frameIntervalsMs: [] as number[], longTaskMs: [] as number[] };
    let active = false, latestInput: number | undefined, previousFrame: number | undefined, shown = element.style.backgroundColor, frame = 0;
    const sample = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.shared-color-spectrum')) return;
      if (event.type === 'pointerdown') { active = true; previousFrame = undefined; }
      if (!active) return;
      latestInput = performance.now();
      if (event.type === 'pointermove') metrics.points++;
      if (event.type === 'pointerup' || event.type === 'pointercancel') active = false;
    };
    const mutation = new MutationObserver(() => {
      const color = element.style.backgroundColor;
      if (color === shown) return;
      shown = color; metrics.paints++;
      if (latestInput !== undefined) { metrics.pointerToMutationMs.push(performance.now() - latestInput); latestInput = undefined; }
    });
    mutation.observe(element, { attributeFilter: ['style'] });
    const tick = (time: number) => {
      if (active && previousFrame !== undefined) metrics.frameIntervalsMs.push(time - previousFrame);
      previousFrame = active ? time : undefined;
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
      mutation.disconnect(); longTasks?.disconnect(); cancelAnimationFrame(frame);
      for (const event of events) document.removeEventListener(event, sample, true);
      delete (window as ProbeWindow).colorAcceptanceProbe;
      return metrics;
    } };
  }, { projectId, componentId });
}

export const workbenchColorsAcceptance: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
    const root = insertUiObject(project, 'ui:main', 'image', { name: ownerName, x: .18, y: .24, width: .48, height: .44, imageMode: 'color', style: { background: originalColor } });
    const image = project.ui.components.find(component => component.objectId === root.id)!;
    image.name = componentName;
    return project;
  },
  async run(context) {
    const { page } = context, loaded = await context.read();
    const component = loaded.ui.components.find(item => item.name === componentName);
    assert.ok(component?.objectId);
    const id = component.id;
    const canvas = page.locator(`.ui-canvas [data-component-id="${id}"]`);
    const color = page.getByRole('textbox', { name: '色块颜色颜色值', exact: true });
    const trigger = page.getByRole('button', { name: '色块颜色色块', exact: true });
    const dialog = page.getByRole('dialog', { name: '色块颜色调色', exact: true });
    const hex = dialog.getByRole('textbox', { name: '十六进制', exact: true });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const finish = dialog.getByRole('button', { name: '完成', exact: true });
    const revision = () => page.evaluate(() => (window as ProbeWindow).colorAcceptanceProbe!.history.revision);
    const authoredColor = () => page.evaluate(componentId => (window as ProbeWindow).colorAcceptanceProbe!.history.getProject().ui.components.find(item => item.id === componentId)?.style?.background, id);
    const prepare = async () => {
      await context.design('main'); await context.selectObject(component.objectId!);
      const member = page.locator(`[data-ui-inspector-group="member-${id}"]`);
      await openDisclosureAncestors(member);
      if (await member.getAttribute('open') === null) await member.locator(':scope > summary').click();
      if (!await trigger.count()) await openDisclosure(page, '外观');
      await openDisclosureAncestors(trigger);
      await expect(color).toHaveValue(originalColor);
    };
    await prepare();
    await startColorProbe(page, loaded.id, id);
    try {
      await context.check('实际拖动更新设计画布，完成一次提交，单次撤销和重做', async () => {
        const before = await revision();
        await expect(canvas).toHaveCSS('background-color', 'rgb(52, 105, 171)');
        await trigger.click();
        const spectrum = dialog.getByRole('group', { name: '饱和度与明度', exact: true });
        const bounds = await spectrum.boundingBox(); assert.ok(bounds);
        await page.mouse.move(bounds.x + bounds.width * .15, bounds.y + bounds.height * .15);
        await page.mouse.down();
        try {
          await page.mouse.move(bounds.x + bounds.width * .85, bounds.y + bounds.height * .7, { steps: 24 });
          await expect(canvas).not.toHaveCSS('background-color', 'rgb(52, 105, 171)');
          assert.equal(await revision(), before);
          assert.equal(await authoredColor(), originalColor);
        } finally { await page.mouse.up(); }
        const beforeFinish = await revision();
        assert.equal(beforeFinish, before);
        assert.equal(await authoredColor(), originalColor);
        await dialog.getByRole('button', { name: 'HSV', exact: true }).click();
        await expect(dialog.getByRole('spinbutton', { name: '色相 H', exact: true })).toBeVisible();
        await hex.fill('#cf4d1180');
        await expect(canvas).toHaveCSS('background-color', 'rgba(207, 77, 17, 0.5)');
        await finish.click(); await expect(dialog).toHaveCount(0);
        const afterFinish = await revision();
        assert.equal(afterFinish, before + 1);
        context.evidence.colorHistory = { before, beforeFinish, afterFinish, duringDragCommits: beforeFinish - before, confirmationCommits: afterFinish - beforeFinish };
        await expect(color).toHaveValue('#cf4d1180');
        const saved = await context.save();
        assert.equal(saved.ui.components.find(item => item.id === id)?.style?.background, '#cf4d1180');
        await button('撤销').click(); await expect(color).toHaveValue(originalColor);
        await button('重做').click(); await expect(color).toHaveValue('#cf4d1180');
        await button('撤销').click(); await expect(color).toHaveValue(originalColor);
      });
      await context.check('Escape 取消与外部改色撤回试色，旧草稿无法覆盖新值', async () => {
        const before = await revision();
        await trigger.click(); await hex.fill('#11aa66');
        await expect(canvas).toHaveCSS('background-color', 'rgb(17, 170, 102)');
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
        await expect(canvas).toHaveCSS('background-color', 'rgb(52, 105, 171)');
        const afterCancel = await revision();
        assert.equal(afterCancel, before);
        context.evidence.colorCancellation = { before, afterCancel, commits: afterCancel - before };
        assert.equal(await authoredColor(), originalColor);
        await trigger.click(); await hex.fill('#aa6611');
        await page.evaluate(componentId => {
          (window as ProbeWindow).colorAcceptanceProbe!.history.commitUi('验收外部改色', draft => {
            const target = draft.ui.components.find(item => item.id === componentId)!;
            (target.style ??= {}).background = '#6611aa';
          }, { separate: true });
        }, id);
        await expect(dialog.getByRole('alert')).toContainText('颜色来源已变化');
        await expect(finish).toBeDisabled();
        await expect(canvas).toHaveCSS('background-color', 'rgb(102, 17, 170)');
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
        assert.equal(await revision(), before + 1);
        assert.equal(await authoredColor(), '#6611aa');
        await button('撤销').click(); await expect(color).toHaveValue(originalColor);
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
      context.evidence.colorDrag = { ...metrics, method: 'Chromium trusted mouse with 24 move steps. History revision from the existing ProjectEditHistory hook. MutationObserver of actual canvas inline background; time from latest captured pointer event to observed DOM mutation, not a pixel presentation timestamp. RAF sampled while dragging. Long-task data covers both interaction checks.' };
    }
    const metrics = context.evidence.colorDrag as { points: number; pointerToMutationMs: number[]; frameIntervalsMs: number[] };
    assert.ok(metrics.points >= 12 && metrics.pointerToMutationMs.length >= 3 && metrics.frameIntervalsMs.length > 0, '真实拖动未产生足够取样');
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
        await context.assertPopoverFits(`调色面板 ${theme}`, dialog);
        await context.capture(`color-picker-${theme}`);
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
      } finally { await context.restoreWidth(); }
    });
    assert.equal((await context.save()).ui.components.find(item => item.id === id)?.style?.background, originalColor);
  },
};
