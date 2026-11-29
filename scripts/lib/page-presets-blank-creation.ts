import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import type { Project } from '../../src/core/model';
import { systemPrefabSourceId, systemUiPrefabs } from '../../src/core/ui-system-prefabs';
import { colorContrast, editorPalette } from '../../src/renderer/editor-theme';
import { inspectBlankSystemPrefabs, verifyBlankSystemPrefabsEditor } from './blank-system-prefabs-acceptance';
import type { PagePresetsDesktopContext, PagePresetsDesktopModule, PagePresetsTheme } from './page-presets-desktop-context';
import { openUiPageSettings } from './ui-design-controls';
import { openUiPreviewWindow } from './ui-preview-window';

const hubName = '空白界面专项甲', editorName = '空白界面专项乙';
const button = (target: Page | Locator, label: string) => target.getByRole('button', { name: label, exact: true });
type PrefabListGeometry = {
  scrollTop: number; visibleHeight: number; contentHeight: number; overflowY: string; clearance: number;
  hit: Record<'item' | 'input' | 'action', boolean>;
};

type PointerPoint = { x: number; y: number };
type PrefabState = 'normal' | 'hover' | 'selectedHover' | 'selected' | 'focused';

async function moveToCenter(target: Locator) {
  const point = await target.evaluate(element => {
    const box = element.getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2);
    return { x, y, hit: element.contains(document.elementFromPoint(x, y)) };
  });
  assert.ok(point.hit, `指针目标中心被遮挡：${JSON.stringify(point)}`);
  await target.page().mouse.move(point.x, point.y, { steps: 5 });
  return { x: point.x, y: point.y };
}

function prefabPaintState(item: Locator, point: PointerPoint) {
  return item.evaluate((element, point) => {
    const bounds = (node: Element) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    const label = element.querySelector(':scope > span')!, nav = element.closest('nav')!;
    const hit = document.elementFromPoint(point.x, point.y), style = getComputedStyle(element);
    return { button: bounds(element), label: bounds(label), nav: bounds(nav), scrollTop: nav.scrollTop,
      viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, windowFocused: document.hasFocus(),
      point, hit: hit?.tagName, hitsLabel: label.contains(hit), hovered: element.matches(':hover'),
      pressed: element.getAttribute('aria-pressed') === 'true', focused: element === document.activeElement,
      focusVisible: element.matches(':focus-visible'), background: style.backgroundColor, outline: style.outline, offset: style.outlineOffset };
  }, point);
}

function prefabItemFrame(image: PNG, state: Awaited<ReturnType<typeof prefabPaintState>>) {
  const scaleX = image.width / state.viewport[0], scaleY = image.height / state.viewport[1];
  const colorAt = (column: number, row: number) => {
    assert.ok(column >= 0 && column < image.width && row >= 0 && row < image.height);
    const offset = (row * image.width + column) * 4;
    return '#' + image.data.toString('hex', offset, offset + 3);
  };
  const counts = new Map<string, number>();
  const label = state.label;
  for (let row = Math.ceil(label.y * scaleY); row < Math.floor((label.y + label.height) * scaleY); row++) for (let column = Math.ceil(label.x * scaleX); column < Math.floor((label.x + label.width) * scaleX); column++) {
    const color = colorAt(column, row);
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  const [[background]] = [...counts].sort((first, second) => second[1] - first[1]);
  const ink = [...counts].filter(([color, count]) => color !== background && count >= 3)
    .map(([foreground]) => ({ foreground, ratio: colorContrast(foreground, background) })).sort((first, second) => second.ratio - first.ratio)[0];
  const box = state.button;
  const pixel = (horizontal: number, vertical: number) => colorAt(Math.floor((box.x + horizontal) * scaleX), Math.floor((box.y + vertical) * scaleY));
  return { width: box.width, height: box.height, pixel, contrast: { background, foreground: ink?.foreground, ratio: Number((ink?.ratio ?? 1).toFixed(2)) }, inkRatio: ink?.ratio ?? 1 };
}

async function capturePrefabState(context: PagePresetsDesktopContext, item: Locator, point: PointerPoint, theme: PagePresetsTheme, state: PrefabState, name: string, evidence: Record<string, unknown>) {
  const hovered = state === 'hover' || state === 'selectedHover', pressed = state !== 'normal' && state !== 'hover';
  const palette = editorPalette(theme), expected = pressed ? palette.selection : hovered ? palette.raised : palette.panel;
  const background = 'rgb(' + [1, 3, 5].map(offset => parseInt(expected.slice(offset, offset + 2), 16)).join(', ') + ')';
  const expectedState = { hovered, hitsLabel: hovered, pressed, focusVisible: state === 'focused', background };
  await expect.poll(async () => {
    const sample = await prefabPaintState(item, point);
    evidence[state] = { expectedState, observed: sample };
    return { hovered: sample.hovered, hitsLabel: sample.hitsLabel, pressed: sample.pressed, focusVisible: sample.focusVisible, background: sample.background };
  }, { message: `${theme} ${state}：指针、选择、焦点与实际计算底色`, timeout: 4000 }).toEqual(expectedState);
  const before = await prefabPaintState(item, point);
  assert.ok(before.button.y >= before.nav.y && before.button.y + before.button.height <= before.nav.y + before.nav.height + 1, '列表末项没有完整滚入视口。');
  let captured: Buffer | undefined;
  await context.capture(name, context.page, png => { captured = png; });
  assert.ok(captured);
  const after = await prefabPaintState(item, point), frame = prefabItemFrame(PNG.sync.read(captured), before);
  evidence[state] = { screenshot: name + '.png', expectedState, before, after, contrast: frame.contrast };
  assert.deepEqual(after, before, `${theme} ${state}：截取原生画面时布局、指针或焦点发生变化。`);
  assert.equal(frame.contrast.background, expected, `${theme} ${state}：标签区域的实际像素底色与已稳定的计算底色不同。`);
  assert.ok(frame.inkRatio >= 4.5, `${theme} ${state}：文字像素对比度不足 4.5:1：${JSON.stringify(frame.contrast)}`);
  return frame;
}

function prefabFocusEdges(before: ReturnType<typeof prefabItemFrame>, after: typeof before) {
  return (['top', 'bottom', 'left', 'right'] as const).map(edge => {
    const sample = (frame: typeof before, position: number, inset: number) => frame.pixel(
      edge === 'left' ? inset : edge === 'right' ? frame.width - inset : frame.width * position,
      edge === 'top' ? inset : edge === 'bottom' ? frame.height - inset : frame.height * position);
    const rays = [.25, .5, .75].map(position => {
      let contrast = 1;
      for (let inset = -6; inset <= 6; inset += .5) contrast = Math.max(contrast, colorContrast(sample(before, position, inset), sample(after, position, inset)));
      return contrast;
    });
    return { edge, minimum: Math.min(...rays) };
  });
}

export const blankSystemPrefabsAcceptance: PagePresetsDesktopModule = {
  async run(context) {
    const { page } = context;
    const hub = page.getByRole('main', { name: '项目窗口', exact: true });
    const title = page.locator('.project-title strong');
    let initial: Project | undefined;

    await context.check('项目窗口新建空白，实际落盘系统对象、组件和快捷菜单实例', async () => {
      await button(hub.getByRole('navigation', { name: '项目操作', exact: true }), '新建项目').click();
      const blank = hub.getByRole('group', { name: '选择项目模板', exact: true }).getByRole('button', { name: /^空白项目/u });
      await blank.click();
      await expect(blank).toHaveAttribute('aria-pressed', 'true');
      await hub.getByLabel('新项目名称', { exact: true }).fill(hubName);
      await hub.getByLabel('新项目保存位置', { exact: true }).fill(context.fixtureDirectory);
      await context.capture('01-项目窗口空白创建');
      await button(hub, '创建并打开项目').click();
      await expect(title).toHaveText(hubName, { timeout: 45_000 });
      initial = await context.save();
      context.evidence.hubCreated = inspectBlankSystemPrefabs(initial);
    });

    await context.check('编辑器内新建空白也采用完整可编辑布局，不依赖原生黑盒', async () => {
      const first = initial;
      assert.ok(first);
      await button(page, '新建工程').click();
      const template = page.getByLabel('工程模板', { exact: true });
      const name = page.getByLabel('作品名称', { exact: true });
      await expect(template).toHaveValue('blank');
      await name.fill(editorName);
      await button(page, '创建作品').click();
      await expect(title).toHaveText(editorName, { timeout: 45_000 });
      await context.design('ui:main');
      const second = await context.save();
      const firstSummary = inspectBlankSystemPrefabs(first), secondSummary = inspectBlankSystemPrefabs(second);
      assert.notEqual(first.id, second.id);
      for (const item of ['pages', 'objects', 'components', 'sources', 'instances'] as const) assert.equal(secondSummary[item], firstSummary[item], item);
      assert.notEqual(secondSummary.quickMenuRootId, firstSummary.quickMenuRootId);
      context.evidence.editorCreated = secondSummary;

      for (const [screen, name] of [['choice', '选项'], ['history', '对话历史'], ['pause', '暂停菜单']] as const) {
        const choices = page.getByLabel('设计页面', { exact: true });
        if (await choices.locator(`option[value="${screen}"]`).count()) await choices.selectOption(screen);
        else {
          await button(page, '更多内置页面').click();
          await button(page.getByRole('dialog', { name: '更多内置页面', exact: true }), '编辑' + name).click();
        }
        await expect(choices).toHaveValue(screen);
        const settings = await openUiPageSettings(page);
        await expect(settings.locator('[data-ui-inspector-group="page-legacy-settings"]')).toHaveCount(0);
        const object = second.ui.components.find(item => item.page === screen && item.objectRoot);
        assert.ok(object);
        await context.selectObject(object.id);
        await expect(page.locator('.ui-inspector:visible')).toHaveAttribute('data-ui-object-root', 'true');
        await context.capture(`02-空白布局-${screen}`);
      }
    });

    await context.check('基础页面对象可编辑，并能将官方导航预制体挂到选定空对象', async () => {
      await context.design('ui:main');
      context.evidence.systemPrefabs = await verifyBlankSystemPrefabsEditor(page, context.save, context.capture);
    });

    await context.check('官方预制体列表在深浅主题均可滚动命中，文字对比度至少 4.5:1', async () => {
      const saved = await context.read();
      const root = saved.ui.components.find(component => component.page === 'main' && component.objectRoot);
      const last = systemUiPrefabs.at(-1);
      assert.ok(root && last);
      await context.design('ui:main');
      await context.selectObject(root.id);
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const library = page.getByRole('dialog', { name: '预制体库', exact: true });
      const list = library.getByRole('navigation', { name: '预制体列表', exact: true });
      const end = list.locator(`[data-system-prefab-id="${last.id}"]`);
      const previous = list.locator('[data-system-prefab-id]').nth(systemUiPrefabs.length - 2);
      const header = library.locator(':scope > header');
      const footer = library.locator(':scope > footer');
      const name = footer.getByRole('textbox', { name: '新预制体名称', exact: true });
      const action = button(footer, '从选中控件创建');
      const geometry: Record<string, unknown> = {};
      const focusSamples: Record<string, unknown> = {};
      const states: Record<string, unknown> = {};
      context.evidence.prefabLibraryFooter = { item: last.id, geometry, states };
      context.evidence.prefabLibraryKeyboardFocus = focusSamples;
      for (const theme of ['codexDark', 'codexLight'] as const) {
        const evidence: Record<string, unknown> = {};
        states[theme] = evidence;
        await context.setTheme(theme);
        await context.narrowTo199(panel);
        await button(page, '预制体库…').click();
        await expect(list.locator('[data-system-prefab-id]')).toHaveCount(systemUiPrefabs.length);
        await end.scrollIntoViewIfNeeded();
        const captureState = (point: PointerPoint, state: PrefabState, title: string) => capturePrefabState(context, end, point, theme, state, `${title}-${theme}-199px`, evidence);
        const outside = await moveToCenter(header);
        await expect(end).toHaveAttribute('aria-pressed', 'false');
        const normal = (await captureState(outside, 'normal', '11-官方预制体普通')).contrast;
        const inside = await moveToCenter(end.locator(':scope > span'));
        const hover = (await captureState(inside, 'hover', '12-官方预制体悬停')).contrast;
        assert.notEqual(hover.background, normal.background, `${theme} 悬停必须改变可见底色。`);
        await page.mouse.click(inside.x, inside.y);
        await expect(end).toHaveAttribute('aria-pressed', 'true');
        await expect(library.getByRole('heading', { name: last.name, exact: true })).toBeVisible();
        const selectedHover = (await captureState(inside, 'selectedHover', '13-官方预制体选中悬停')).contrast;
        const headerPoint = await moveToCenter(header);
        const selectedFrame = await captureState(headerPoint, 'selected', '14-官方预制体选中');
        const selected = selectedFrame.contrast;
        assert.equal(selectedHover.background, selected.background);
        assert.notEqual(selected.background, hover.background);
        await page.keyboard.press('Shift+Tab'); await expect(previous).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(end).toBeFocused();
        const focusedFrame = await captureState(headerPoint, 'focused', '10-官方预制体键盘焦点');
        const edges = prefabFocusEdges(selectedFrame, focusedFrame);
        focusSamples[theme] = { edges };
        assert.ok(edges.every(sample => sample.minimum >= 3), `${theme} 键盘焦点前后边缘像素对比度不足 3:1：${JSON.stringify(focusSamples[theme])}`);
        const focused = focusedFrame.contrast;
        await name.fill('只作页脚命中检查');
        await expect(name).toBeFocused();
        await expect(action).toBeEnabled();
        await action.click({ trial: true });
        const sample: PrefabListGeometry = await library.evaluate((element, lastId: string) => {
          const body = element.querySelector<HTMLElement>('.ui-prefab-library-body')!;
          const nav = body.querySelector<HTMLElement>(':scope > nav')!;
          const item = nav.querySelector<HTMLElement>(`[data-system-prefab-id="${lastId}"]`)!;
          const footer = element.querySelector<HTMLElement>(':scope > footer')!;
          const input = footer.querySelector<HTMLElement>('input')!;
          const action = footer.querySelector<HTMLElement>('button')!;
          const hit = (target: HTMLElement) => {
            const box = target.getBoundingClientRect();
            return target.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
          };
          return { scrollTop: nav.scrollTop, visibleHeight: nav.clientHeight, contentHeight: nav.scrollHeight, overflowY: getComputedStyle(nav).overflowY,
            clearance: footer.getBoundingClientRect().top - Math.max(body.getBoundingClientRect().bottom, nav.getBoundingClientRect().bottom, item.getBoundingClientRect().bottom),
            hit: { item: hit(item), input: hit(input), action: hit(action) } };
        }, last.id);
        assert.ok(sample.scrollTop > 0 && sample.contentHeight > sample.visibleHeight && ['auto', 'scroll'].includes(sample.overflowY), JSON.stringify(sample));
        assert.ok(sample.clearance >= -1, JSON.stringify(sample));
        assert.deepEqual(sample.hit, { item: true, input: true, action: true });
        geometry[theme] = { ...sample, contrast: { normal, hover, selectedHover, selected, focused } };
        await context.capture(`09-官方预制体滚动末项和页脚-${theme}-199px`, library);
        await button(library, '关闭预制体库').click();
        await expect(library).toHaveCount(0);
        await context.restoreWidth();
      }
      assert.deepEqual(await context.read(), saved);
    });

    await context.check('设置页的多个控制器默认收起，199px 双主题可展开定位并返回设置', async () => {
      const project = await context.read();
      const controllers = project.ui.components.filter(component => component.page === 'preferences' && component.controller);
      const owner = controllers.find(component => component.controller?.routes.some(route => route.kind === 'preference' && route.preference === 'textSpeed'));
      assert.ok(owner?.objectRoot);
      assert.equal(controllers.length, 12);
      await context.design('ui:preferences');
      const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      const inspector = page.locator('.ui-inspector:visible');
      const tree = page.getByRole('tree', { name: '界面对象树', exact: true });
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const settings = await openUiPageSettings(page, '本页功能组件');
        const list = settings.locator('[data-page-controller-list]');
        const summary = list.locator(':scope > summary');
        const links = list.getByRole('button', { name: /^定位页面控制器 · /u });
        await expect(summary).toHaveText('页面控制器 · 12 个');
        await expect(list).toHaveJSProperty('open', false);
        await expect(links).toHaveCount(0);
        await context.narrowTo199(panel);
        await summary.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`设置页控制器收起 ${theme}`, panel, 199);
        await context.capture(`05-设置页控制器收起-${theme}-199px`, panel);
        await summary.click();
        await expect(list).toHaveJSProperty('open', true);
        await expect(links).toHaveCount(controllers.length);
        await context.assertNoHorizontalOverflow(`设置页控制器展开 ${theme}`, panel, 199);
        await context.capture(`06-设置页控制器展开-${theme}-199px`, panel);
        await button(list, '定位页面控制器 · 文字速度').click();
        await expect(tree.locator(`[data-hierarchy-id="${owner.id}"]`)).toHaveAttribute('aria-selected', 'true');
        await expect(inspector.getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
        await expect(inspector.locator(`[data-ui-object-components="${owner.id}"]`)).toBeVisible();
        await expect(await openUiPageSettings(page, '本页功能组件')).toHaveAttribute('data-page-id', 'ui:preferences');
        if (await list.getAttribute('open') !== null) await summary.click();
        await context.restoreWidth();
      }
      context.evidence.preferenceControllerIndex = { controllers: controllers.length, located: owner.id, themes: ['codexDark', 'codexLight'] };
    });

    await context.check('新空白设置显示文字速度及自动间隔单位，音量仍用百分比', async () => {
      await context.design('ui:preferences');
      const canvas = page.locator('.ui-canvas:visible');
      await expect(canvas.getByText('35 字/秒', { exact: true })).toBeVisible();
      await expect(canvas.getByText('15 秒', { exact: true })).toBeVisible();
      await expect(canvas).not.toContainText(/3500%|1500%/u);
      await expect(canvas.locator('[data-ui-volume-percentage]').filter({ hasText: '100%' })).not.toHaveCount(0);
      const preview = await openUiPreviewWindow(context.app, page);
      try {
        await expect(preview.getByLabel('当前预演页面', { exact: true })).toHaveText('设置');
        const frame = preview.getByLabel('参数联动预演画面', { exact: true });
        const speed = frame.getByRole('slider', { name: '文字速度', exact: true });
        const interval = frame.getByRole('slider', { name: '自动播放间隔', exact: true });
        const volume = frame.getByRole('slider', { name: '总音量', exact: true });
        await expect(speed).toHaveAttribute('aria-valuenow', '35');
        await expect(interval).toHaveAttribute('aria-valuenow', '15');
        await expect(volume).toHaveAttribute('aria-valuetext', '100%');
        await expect(frame.getByText('35 字/秒', { exact: true })).toBeVisible();
        await expect(frame.getByText('15 秒', { exact: true })).toBeVisible();
        await expect(frame).not.toContainText(/3500%|1500%/u);
        await context.capture('07-独立预览设置数值单位', frame);
        await speed.press('End');
        await expect(speed).toHaveAttribute('aria-valuenow', '0');
        await expect(frame.getByText('立即显示', { exact: true })).toBeVisible();
        await context.capture('08-独立预览速度为零即立即显示', frame);
        context.evidence.preferenceReadouts = { textSpeed: '35 字/秒', instant: '立即显示', autoForwardTime: '15 秒', masterVolume: '100%' };
      } finally {
        await preview.close();
      }
    });

    await context.check('快捷菜单按钮可重命名与拆除，其余按钮和预制体来源保留', async () => {
      await context.design('ui:say');
      const before = await context.read();
      const instance = before.ui.prefabInstances?.find(item => item.prefabId === systemPrefabSourceId('quickMenu'));
      assert.ok(instance);
      const buttons = before.ui.components.filter(item => item.parentId === instance.rootId && item.objectRoot);
      const click = before.ui.components.find(item => item.kind === 'button' && item.action === 'history' && buttons.some(root => root.id === item.objectId));
      assert.ok(click?.objectId);
      const row = page.locator(`[data-hierarchy-id="${click.objectId}"]`);
      await context.selectObject(click.objectId);
      await row.press('F2');
      const rename = row.getByRole('textbox', { name: '对象名称', exact: true });
      await rename.fill('旅途回顾');
      await rename.press('Enter');
      await expect(row.locator('.ui-hierarchy-caption')).toContainText('旅途回顾');
      await context.capture('03-重命名快捷按钮');
      const accept = page.waitForEvent('dialog').then(async dialog => {
        try { assert.match(dialog.message(), /删除所选对象并解除.+实例关联/u); }
        finally { await dialog.accept(); }
      });
      await Promise.all([accept, row.press('Delete')]);
      await expect(row).toHaveCount(0);
      const saved = await context.save();
      const remaining = saved.ui.components.filter(item => item.parentId === instance.rootId && item.objectRoot);
      assert.deepEqual(remaining.map(root => root.id), buttons.filter(root => root.id !== click.objectId).map(root => root.id));
      assert.ok(!saved.ui.components.some(item => item.id === click.id));
      assert.ok(!saved.ui.prefabInstances?.some(item => item.id === instance.id));
      assert.ok(saved.ui.prefabs?.some(item => item.id === instance.prefabId));
      context.evidence.quickMenuEdit = { removed: click.objectId, remaining: remaining.map(root => root.id), retainedSource: instance.prefabId };
      await context.reopen();
      await context.design('ui:say');
      await expect(context.page.locator(`[data-hierarchy-id="${click.objectId}"]`)).toHaveCount(0);
      await expect(context.page.locator(`[data-hierarchy-id="${instance.rootId}"]`)).toBeVisible();
      await context.capture('04-保存重开后保留可拆改快捷菜单');
    });
  },
};
