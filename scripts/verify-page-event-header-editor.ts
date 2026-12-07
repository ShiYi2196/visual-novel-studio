import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject, projectSchema } from '../src/core/model';
import { appendUiPageEventOperation } from '../src/core/ui-page-event-authoring';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { uiPageEventEntries, type UiPageEventPhase } from '../src/core/ui-page-event-list';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { expectWorkbenchSaved, openUiPageSettings } from './lib/ui-design-controls';

const pageId = 'qa_event_headers';
const phases = [
  ['show', '显示时'], ['closeRequested', '请求关闭时'], ['closed', '关闭完成时'],
  ['created', '创建时'], ['focusGained', '获得焦点时'], ['focusLost', '失去焦点时'],
] as const satisfies readonly (readonly [UiPageEventPhase, string])[];

await runDesktopAcceptance({ artifactFolder: 'page-event-header-2026-12-07', label: '页面事件标题', modules: { headers: {
  fixture: ({ name }) => {
    const project = createProject(name);
    project.ui.customPages.push({ id: pageId, name: '事件标题检查', modal: false, components: [] });
    appendUiPageEventOperation(project, pageId, 'show', 'delay');
    appendUiPageEventOperation(project, pageId, 'closed', 'delay');
    synchronizeBlueprintSignatures(project);
    return projectSchema.parse(project);
  },
  async run(context) {
    let page = context.page;
    const settings = () => page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
    const events = () => settings().locator('[data-ui-inspector-group="page-events"]');
    const section = (phase: UiPageEventPhase) => events().locator(`[data-page-event-phase="${phase}"]`);
    const open = async () => {
      await context.design(pageId);
      await openUiPageSettings(page, '页面事件');
      const secondary = events().locator('.ui-page-secondary');
      if (!await secondary.evaluate(element => (element as HTMLDetailsElement).open)) await secondary.locator(':scope > summary').click();
    };
    const headersFit = async (label: string) => {
      const geometry = await events().locator('[data-page-event-phase] > summary').evaluateAll(elements => elements.map(element => {
        const heading = element.getBoundingClientRect(), title = element.querySelector(':scope > span')!.getBoundingClientRect(), button = element.querySelector('button')!.getBoundingClientRect();
        return { phase: element.parentElement!.getAttribute('data-page-event-phase'), left: heading.left, right: heading.right, titleRight: title.right, titleCenter: title.top + title.height / 2, buttonLeft: button.left, buttonRight: button.right, buttonCenter: button.top + button.height / 2, buttonWidth: button.width };
      }));
      assert.equal(geometry.length, phases.length);
      for (const item of geometry) {
        assert.ok(item.buttonLeft >= item.titleRight && item.buttonRight <= item.right + 1, JSON.stringify(item));
        assert.ok(Math.abs(item.titleCenter - item.buttonCenter) < 2 && item.buttonWidth >= 40, JSON.stringify(item));
      }
      context.evidence[label] = geometry;
      await expect(events().getByText('触发时机', { exact: false })).toHaveCount(0);
      await expect(events().locator('.ui-event-phase-tools')).toHaveCount(0);
    };

    await context.check('六类事件入口与标题同排，删除触发时机，浏览和折叠不写工程', async () => {
      await open();
      const before = await context.read();
      for (const [phase, label] of phases) {
        await expect(section(phase).locator(':scope > summary').getByRole('button', { name: '编辑' + label + '事件', exact: true })).toBeVisible();
      }
      await headersFit('dark-wide');
      await context.capture('01-dark-wide', events());
      const show = section('show');
      await show.locator(':scope > summary > span').click();
      await expect(show).not.toHaveAttribute('open');
      await expect(show.getByRole('button', { name: '编辑显示时事件', exact: true })).toBeVisible();
      await show.locator(':scope > summary').focus();
      await page.keyboard.press('Enter');
      await expect(show).toHaveAttribute('open');
      await expectWorkbenchSaved(page);
      assert.deepEqual(await context.save(), before);
    });

    await context.check('折叠状态点击和键盘打开对应事件图，不误切折叠，新增入口一次撤销', async () => {
      for (const [phase, label] of phases) {
        await open();
        const current = section(phase), summary = current.locator(':scope > summary');
        if (await current.evaluate(element => (element as HTMLDetailsElement).open)) await summary.locator(':scope > span').click();
        const before = await context.save();
        const existed = uiPageEventEntries(before, pageId, phase).some(entry => entry.editable);
        await page.evaluate(() => {
          const result: { open: boolean; prevented: boolean }[] = [];
          (window as unknown as { eventHeaderClicks: typeof result }).eventHeaderClicks = result;
          document.addEventListener('click', event => {
            const target = event.target instanceof Element ? event.target.closest('.ui-event-phase-link') : null;
            if (!target) return;
            const details = target.closest('details')!;
            setTimeout(() => result.push({ open: details.open, prevented: event.defaultPrevented }), 0);
          }, { capture: true, once: true });
        });
        const link = summary.getByRole('button', { name: '编辑' + label + '事件', exact: true });
        if (phase === 'closed' || phase === 'focusLost') { await link.focus(); await link.press('Enter'); } else await link.click();
        await expect(page.getByLabel('界面编辑模式').getByRole('button', { name: '事件图', exact: true })).toHaveAttribute('aria-pressed', 'true');
        const saved = await context.save();
        const entry = uiPageEventEntries(saved, pageId, phase).find(entry => entry.editable)!;
        assert.ok(entry.node);
        await expect(page.locator(`.react-flow__node[data-id="${entry.node.id}"]`)).toHaveClass(/selected/);
        await expect.poll(() => page.evaluate(() => (window as unknown as { eventHeaderClicks: unknown }).eventHeaderClicks)).toEqual([{ open: false, prevented: true }]);
        if (existed) assert.deepEqual(saved, before);
        else {
          await page.getByRole('button', { name: '撤销', exact: true }).click();
          assert.deepEqual(await context.save(), before);
          await page.getByRole('button', { name: '重做', exact: true }).click();
          assert.deepEqual(await context.save(), saved);
        }
      }
    });

    await context.check('深浅主题宽栏和199px窄栏保持名称与入口同排，折叠可用', async () => {
      await open();
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        for (const [phase] of phases) if (await section(phase).evaluate(element => (element as HTMLDetailsElement).open)) await section(phase).locator(':scope > summary > span').click();
        if (theme === 'codexLight') {
          await headersFit('light-wide');
          await context.capture('02-light-wide', events());
        }
        await context.narrowTo199();
        await events().scrollIntoViewIfNeeded();
        await headersFit(theme + '-narrow');
        await context.assertNoHorizontalOverflow(theme, settings());
        await context.capture('03-' + theme + '-narrow', events());
        await context.restoreWidth();
      }
    });

    await context.check('保存重开后六类入口仍定位原事件，事件列表保持可编辑', async () => {
      const before = await context.save();
      await context.reopen(); page = context.page;
      await open();
      await headersFit('reopened');
      await section('show').locator(':scope > summary').getByRole('button', { name: '编辑显示时事件', exact: true }).click();
      const entry = uiPageEventEntries(before, pageId, 'show')[0];
      await expect(page.locator(`.react-flow__node[data-id="${entry.node!.id}"]`)).toHaveClass(/selected/);
      await open();
      if (!await section('show').evaluate(element => (element as HTMLDetailsElement).open)) await section('show').locator(':scope > summary > span').click();
      await expect(section('show').getByRole('button', { name: '展开等待', exact: true })).toBeVisible();
      await expectWorkbenchSaved(page);
      assert.deepEqual(await context.save(), before);
    });
  },
} } });
