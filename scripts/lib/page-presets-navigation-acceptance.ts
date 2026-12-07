import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { connectPageToStory } from '../../src/core/game-flow';
import { createProject } from '../../src/core/model';
import { addUiPageFeature } from '../../src/core/ui-page-settings-authoring';
import type { PagePresetsDesktopModule } from './page-presets-desktop-context';
import { openUiPageSettings, openUiPageUsage, setUiNativeContent } from './ui-design-controls';

const firstPage = { id: 'page_settings_nav_first', name: '空接口测试页', modal: true, components: [] };
const secondPage = { id: 'page_settings_nav_second', name: '空状态测试页', modal: true, components: [] };
const standalonePage = { id: 'page_settings_nav_deletable', name: '可删除并撤销页', modal: true, components: [] };
const usageLine = { id: 'qa_nav_lighthouse_line', text: '在灯塔台词打开测试页。', actions: [] };
const portName = '本页标题参数', stateName = '第二页可继续';
const button = (scope: Page | Locator, name: string) => scope.getByRole('button', { name, exact: true });

export const pagePresetsNavigationAcceptance: PagePresetsDesktopModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.ui.customPages.push(structuredClone(firstPage), structuredClone(secondPage), structuredClone(standalonePage));
    addUiPageFeature(project, firstPage.id, 'stageDisplay');
    project.ui.pages = { say: { layout: 'native', showQuickMenu: true, stageViewport: { x: .05, y: .1, width: .9, height: .8, fit: 'contain' } } };
    const passage = project.nodes.find(node => node.kind === 'passage');
    assert.ok(passage?.kind === 'passage');
    passage.lines.push(structuredClone(usageLine));
    connectPageToStory(project, firstPage.id, passage.id, usageLine.id);
    return project;
  },
  async run(context) {
    const workspace = () => context.page.locator('.ui-event-workspace:visible');
    const directory = () => workspace().getByRole('complementary', { name: '我的界面', exact: true });
    const detail = (key: string) => workspace().locator(`[data-detail-id="${key}"]:visible`);
    const eventPage = () => context.page.getByLabel('事件图页面', { exact: true });
    const ports = () => directory().getByRole('region', { name: '页面输入与输出', exact: true });
    const states = () => directory().getByRole('region', { name: '页面变量', exact: true });

    await context.check('页面设置摘要打开未配置的接口目录并实际新增一个输入', async () => {
      await context.design(firstPage.id);
      const settings = await openUiPageSettings(context.page, '数据');
      const jump = button(settings, '在事件图中使用页面数据');
      await expect(settings.locator('[data-page-data-group]')).toHaveCount(3);
      await jump.click();
      await expect(eventPage()).toHaveValue(firstPage.id);
      const empty = detail(`page-interface:${firstPage.id}:empty`);
      await expect(empty).toBeVisible();
      await expect(ports().locator('[data-page-data-group="inputs"] .ui-library-toggle')).toBeFocused();
      await button(empty, '新增页面输入').click();
      const draft = detail(`page-input:${firstPage.id}:new`);
      await draft.getByLabel('页面参数名称', { exact: true }).fill(portName);
      await draft.getByLabel('页面参数默认值', { exact: true }).fill('可选标题');
      await button(draft, '创建参数').click();
      await expect(button(ports(), `编辑页面输入 ${portName}`)).toBeVisible();
      await context.capture('01-空接口新增后的当前页目录');
    });

    await context.check('在事件图保持模式切页，页面操作只落到当前页', async () => {
      await eventPage().selectOption(secondPage.id);
      await expect(eventPage()).toHaveValue(secondPage.id);
      await expect(button(ports(), `编辑页面输入 ${portName}`)).toHaveCount(0);
      const settings = await openUiPageSettings(context.page, '页面事件');
      await expect(settings).toHaveAttribute('data-page-id', secondPage.id);
      await button(settings, '编辑请求关闭时事件').click();
      await expect(eventPage()).toHaveValue(secondPage.id);
      const entry = button(directory(), '请求关闭页面时').and(directory().locator('[data-event-node-id]'));
      await expect(entry).toHaveCount(1);
      await expect(entry).toHaveAttribute('aria-pressed', 'true');
      await expect(workspace().getByLabel('请求关闭页面时 · 页面', { exact: true })).toHaveValue(secondPage.id);
      await context.capture('02-事件图内换页并新增该页关闭请求');
    });

    await context.check('空白页面变量直接新增，并与上一页定义隔离', async () => {
      await context.design(secondPage.id);
      const settings = await openUiPageSettings(context.page, '数据');
      await button(settings, '新建页面变量').click();
      await settings.getByLabel('变量名称', { exact: true }).fill(stateName);
      await button(settings, '创建变量').click();
      await button(settings, '在事件图中使用页面数据').click();
      await expect(eventPage()).toHaveValue(secondPage.id);
      await expect(states().locator('.ui-library-toggle')).toBeFocused();
      await expect(button(states(), `编辑变量 ${stateName}`)).toBeVisible();
      await context.capture('03-空状态新增后的当前页目录');
      const saved = await context.save();
      assert.deepEqual(saved.ui.pageInterfaces?.[firstPage.id]?.inputs.map(({ name, defaultValue }) => ({ name, defaultValue })), [{ name: portName, defaultValue: '可选标题' }]);
      assert.equal(saved.ui.pageInterfaces?.[secondPage.id], undefined);
      assert.equal(saved.ui.pageVariables?.[firstPage.id], undefined);
      assert.deepEqual(saved.ui.pageVariables?.[secondPage.id]?.map(({ name, initial }) => ({ name, initial })), [{ name: stateName, initial: false }]);
      const closeEvent = saved.blueprints.filter(graph => graph.uiPageId === secondPage.id).flatMap(graph => graph.nodes).find(node => node.type === 'eventPage' && node.properties.phase === 'closeRequested');
      assert.equal(closeEvent?.properties.pageId, secondPage.id);
      assert.ok(!saved.blueprints.some(graph => graph.uiPageId === firstPage.id), '新增接口定义不应隐式生成页面事件图。');
      context.evidence.pageData = { inputPage: firstPage.id, statePage: secondPage.id, closeEventId: closeEvent?.id };
    });

    await context.check('保存重开后重复摘要跳转进入定义，而非旧页草稿', async () => {
      await context.reopen();
      await context.design(firstPage.id);
      let settings = await openUiPageSettings(context.page, '数据');
      await button(settings, `编辑页面输入 ${portName}`).click();
      await button(settings, '在事件图中使用页面数据').click();
      await expect(eventPage()).toHaveValue(firstPage.id);
      await expect(workspace().locator('.ui-event-detail:visible').getByLabel(`${portName} · 名称`, { exact: true })).toHaveValue(portName);
      await context.design(secondPage.id);
      settings = await openUiPageSettings(context.page, '数据');
      await button(settings, `编辑变量 ${stateName}`).click();
      await button(settings, '在事件图中使用页面数据').click();
      await expect(eventPage()).toHaveValue(secondPage.id);
      await expect(workspace().locator('.ui-event-detail:visible').getByLabel(`状态名称 ${stateName}`, { exact: true })).toHaveValue(stateName);
    });

    await context.check('本页功能索引可重复定位同一非视觉组件，并从事件图返回组件卡', async () => {
      const page = context.page;
      const project = await context.read();
      const component = project.ui.customPages.find(item => item.id === firstPage.id)?.components.find(item => item.stageDisplay);
      assert.ok(component?.objectId);
      const mode = page.getByLabel('界面编辑模式', { exact: true });
      const inspector = page.locator('.ui-inspector:visible');
      const card = inspector.locator(`[data-ui-object-component="${component.id}"] > details.ui-inline-component-card`);
      const locate = async () => {
        const settings = await openUiPageSettings(page, '本页功能组件');
        await expect(settings).toHaveAttribute('data-page-id', firstPage.id);
        await button(settings, '定位演出显示').click();
        await expect(button(mode, '设计')).toHaveAttribute('aria-pressed', 'true');
        await expect(inspector.getByRole('tab', { name: '对象设置', exact: true })).toHaveAttribute('aria-selected', 'true');
        await expect(inspector).toHaveAttribute('data-ui-focused-member', component.id);
        await expect(card).toHaveJSProperty('open', true);
        await expect(card.locator(':scope > summary')).toBeInViewport();
      };
      await context.design(firstPage.id);
      await locate();
      await card.locator(':scope > summary').click();
      await expect(card).toHaveJSProperty('open', false);
      await locate();
      await card.locator(':scope > summary').click();
      await button(mode, '事件图').click();
      await expect(eventPage()).toHaveValue(firstPage.id);
      await locate();
      await context.capture('04-事件图返回同页音乐组件卡');
      context.evidence.pageMusicFocus = { componentId: component.id, objectId: component.objectId, from: ['设计', '重复定位', '事件图'] };
    });

    await context.check('窄窗的设计和事件图顶栏入口不互相遮挡', async () => {
      const page = context.page;
      await context.design('ui:main');
      await context.setWindowWidth(1056);
      const header = page.locator('.ui-editor-header:visible');
      for (const mode of ['设计', '事件图'] as const) {
        await button(header, mode).click();
        await context.assertNoHorizontalOverflow(`1056px 窄窗顶栏 · ${mode}`, header);
        const controls = [button(header, '设计'), button(header, '事件图'), button(header, '测试当前界面'), header.getByLabel(mode === '设计' ? '设计页面' : '事件图页面', { exact: true })];
        const bounds = await Promise.all(controls.map(control => control.evaluate(element => {
          const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
          const hits = [.15, .5, .85].every(fraction => element.contains(document.elementFromPoint(left + width * fraction, top + height / 2)));
          return { left, top, right, bottom, hits };
        })));
        assert.ok(bounds.every((bound, index) => bound.hits && bounds.slice(index + 1).every(other => bound.right <= other.left || other.right <= bound.left || bound.bottom <= other.top || other.bottom <= bound.top)), JSON.stringify(bounds));
        context.evidence[`toolbar${mode}`] = bounds;
        await context.capture(`05-窄窗顶栏-${mode}`);
        const shelf = page.getByRole('region', { name: '动画时间轴', exact: true });
        if (mode === '设计') {
          await button(shelf, '动画').click(); await button(shelf, '应用预设').click();
        } else {
          const group = directory().locator('.ui-animation-list'), toggle = group.locator('.ui-library-toggle');
          if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
          await button(group, '在设计器浏览预设').click();
        }
        await expect(button(header, '设计')).toHaveAttribute('aria-pressed', 'true');
        await expect(header.getByLabel('设计页面', { exact: true })).toHaveValue('main');
        await expect(shelf.getByLabel('选择动画预设', { exact: true })).toBeVisible();
        await expect(shelf).toHaveAttribute('data-motion-workspace', 'preset');
        await context.assertNoHorizontalOverflow(`1056px 窄窗动画架 · 来自${mode}`, shelf);
        await button(shelf, '动画').click(); await expect(shelf).toHaveAttribute('data-expanded', 'false');
      }
      await context.restoreWidth();
    });

    await context.check('从页面使用位置跳到精确台词；确认删除、撤销与重做后保存', async () => {
      const page = context.page;
      await context.design(firstPage.id);
      await openUiPageUsage(page);
      const usage = page.getByRole('dialog', { name: '页面使用位置', exact: true });
      await usage.getByRole('button', { name: new RegExp(`^剧情 · .+ / ${usageLine.text}$`, 'u') }).click();
      await expect(usage).toBeHidden();
      await expect(page.locator('[data-workspace-tab="script"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator(`#line-${usageLine.id}`)).toHaveClass(/\bselected\b/u);
      await context.capture('06-使用位置定位到精确台词');

      await context.design(standalonePage.id);
      const settings = await openUiPageSettings(page);
      await button(settings, '页面更多设置').click();
      await button(page.getByRole('dialog', { name: '页面更多设置', exact: true }), '删除自定义页面').click();
      const dialog = page.getByRole('dialog', { name: '删除页面及影响', exact: true });
      const option = page.getByLabel('设计页面', { exact: true }).locator(`option[value="${standalonePage.id}"]`);
      await expect(dialog).toBeVisible();
      await context.capture('07-删除自定义页面前确认影响');
      await button(dialog, '删除页面').click();
      await expect(option).toHaveCount(0);
      await button(page, '撤销').click();
      await expect(option).toHaveText(standalonePage.name);
      await button(page, '重做').click();
      await expect(option).toHaveCount(0);
      const saved = await context.save();
      assert.ok(saved.ui.customPages.some(item => item.id === firstPage.id) && saved.ui.customPages.some(item => item.id === secondPage.id));
      assert.ok(!saved.ui.customPages.some(item => item.id === standalonePage.id));
    });

    await context.check('深浅双主题展开旧版兼容配置和功能行均符合199px窄栏', async () => {
      const page = context.page;
      await context.design('ui:say');
      for (const theme of ['codexDark', 'codexLight'] as const) {
        await context.setTheme(theme);
        const settings = await openUiPageSettings(page, '本页功能组件');
        const panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
        const features = settings.locator('[data-ui-inspector-group="page-feature-index"]');
        await context.narrowTo199(panel);
        await features.locator(':scope > summary').scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`199px 功能索引 ${theme}`, panel, 199);
        await context.capture(`08-功能索引-${theme}-199px`, panel);
        await openUiPageSettings(page, '旧版兼容配置');
        const native = settings.locator('[data-page-legacy-setting="native"]');
        const quickMenu = settings.locator('[data-page-legacy-setting="quickMenu"]');
        await expect(native).toBeVisible();
        await expect(quickMenu).toBeVisible();
        await native.scrollIntoViewIfNeeded();
        await context.assertNoHorizontalOverflow(`199px 展开旧版兼容 ${theme}`, panel, 199);
        await context.capture(`09-展开旧版兼容-${theme}-199px`, panel);
        await context.restoreWidth();
      }
      assert.equal(await setUiNativeContent(page, false), 'legacy-disabled');
      const saved = await context.save();
      assert.equal(saved.ui.pages?.say?.layout, 'custom');
      assert.equal(saved.ui.pages?.say?.showQuickMenu, true, '关闭旧系统内容不能意外关闭仍独立设置的旧快捷菜单。');
    });
  },
};
