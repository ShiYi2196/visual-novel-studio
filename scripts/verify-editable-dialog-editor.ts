import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { createConfirmationPage } from '../src/core/game-flow';
import { projectSchema } from '../src/core/model';
import { baseConfirmationInterface, defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { uiPageInterface } from '../src/core/ui-page-interface';
import { systemPageDisplayName, uiPageContentKey } from '../src/core/ui-pages';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { containedPath } from '../src/desktop/project-store';
import { editableDialogFixture, editableDialogIds } from './lib/editable-dialog-fixture';
import { aihongFlowStyleNames, aihongUiPageNames } from './lib/aihong-ui-preset-names';
import { projectFiles, readPlain, sha256 } from './lib/game-template-files';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openUiPageSettings } from './lib/ui-design-controls';
import { openUiPreviewWindow } from './lib/ui-preview-window';

const button = (scope: Locator | Page, name: string) => scope.getByRole('button', { name, exact: true });
let fixture: ReturnType<typeof editableDialogFixture>, freshPageId = '';
const candidateRoot = path.resolve('artifacts/editable-dialog-contracts-2026-12-06/aihong-names/candidate-aihong-names');
const candidate = projectSchema.parse((await readPublishedProjectSource(path.join(candidateRoot, 'project.vns.json'))).value);

await runDesktopAcceptance({ artifactFolder: 'editable-dialog-contracts-2026-12-06', label: '可编辑弹窗与哀鸿命名', modules: {
  dialogs: {
    fixture({ name }) {
      fixture = editableDialogFixture(name);
      fixture.project.ui.pageInterfaces![defaultConfirmationPageId] = baseConfirmationInterface();
      freshPageId = createConfirmationPage(fixture.project, '新建普通询问').page.id;
      return fixture.project;
    },
    async run(context) {
      let page = context.page;
      const settings = () => page.getByLabel('当前页面设置', { exact: true }).filter({ visible: true });
      const pane = () => settings().getByLabel('页面输入与输出', { exact: true });
      const open = async (id: string) => { await context.design(id); await openUiPageSettings(page); };
      const expandMapping = async () => {
        const mapping = pane().locator('[data-dialog-contract]');
        if (await mapping.getAttribute('open') === null) await mapping.locator(':scope > summary').click();
        return mapping;
      };
      await context.check('旧固定接口显式转换且撤销恢复，转换不改原组件或调用', async () => {
        await open(defaultConfirmationPageId);
        await button(pane(), '编辑页面输入 提示文字').click();
        await expect(pane()).toContainText('系统固定');
        const before = await context.read();
        await button(pane(), '转为可编辑弹窗接口').click();
        await expect(pane().getByText('系统固定', { exact: true })).toHaveCount(0);
        const converted = await context.save();
        assert.deepEqual(converted.ui.components, before.ui.components);
        assert.deepEqual(converted.blueprints, before.blueprints);
        assert.equal(converted.ui.pageInterfaces![defaultConfirmationPageId].confirmationAdapter?.messageInputId, 'message');
        await button(page, '撤销').click();
        await expect(button(pane(), '转为可编辑弹窗接口')).toBeVisible();
        await button(page, '重做').click();
        await expandMapping();
        await context.capture('01-converted-ordinary-interface');
      });
      await context.check('输入可改名，映射保护可解释且可解除，输出可独立删除', async () => {
        const edit = button(pane(), '编辑页面输入 提示文字');
        if (await edit.getAttribute('aria-expanded') !== 'true') await edit.click();
        await pane().getByLabel('提示文字 · 名称', { exact: true }).fill('询问正文');
        await pane().getByLabel('提示文字 · 名称', { exact: true }).press('Enter');
        await expandMapping();
        await expect(pane().getByLabel('确认调用的提示输入', { exact: true })).toHaveValue('message');
        await pane().getByLabel('确认调用的结果输出', { exact: true }).selectOption('');
        await button(pane(), '编辑页面输出 是否确认').click();
        await button(pane(), '删除页面参数 是否确认').click();
        await button(pane().getByRole('alertdialog'), '确认修改页面接口').click();
        const saved = await context.save();
        assert.equal(uiPageInterface(saved, defaultConfirmationPageId)!.outputs.length, 0);
        assert.equal(uiPageInterface(saved, defaultConfirmationPageId)!.inputs[0].id, 'message');
        await context.capture('02-mapping-and-ordinary-input');
      });
      await context.check('新确认页有真实点击和返回节点，页面选项可增添第三种结果', async () => {
        await open(freshPageId);
        await expect(button(pane(), '转为可编辑弹窗接口')).toHaveCount(0);
        const graph = (await context.read()).blueprints.find(graph => graph.uiPageId === freshPageId)!;
        assert.equal(graph.nodes.filter(node => node.type === 'eventClick').length, 2);
        assert.deepEqual(graph.nodes.filter(node => node.type === 'finishDataDialog').map(node => node.properties.actionId).sort(), ['cancel', 'confirm']);
        await button(pane(), '编辑弹窗选项').click();
        await button(pane(), '新增弹窗选项').click();
        await pane().getByLabel('新弹窗选项名称', { exact: true }).fill('稍后再说');
        await pane().getByLabel('新弹窗选项标识', { exact: true }).fill('later');
        await button(pane(), '创建选项').click();
        await expect(pane().getByLabel('选择弹窗选项')).toHaveValue('later');
        await button(settings(), '在事件图编辑输入与结果').click();
        await expect(page.locator('.react-flow__node').filter({ hasText: '返回确认' })).toBeVisible();
        await context.capture('03-editable-return-graph');
        assert.equal(uiPageInterface(await context.save(), freshPageId)!.dialogActions!.length, 3);
      });
      await context.check('实际预演按当前调用传入数据，第三选项与取消各只结算一次', async () => {
        await context.design(editableDialogIds.hub);
        const preview = await openUiPreviewWindow(context.app, page);
        try {
          const part = (id: string) => preview.locator(`[data-preview-component="${id}"]`);
          await part(editableDialogIds.open).click();
          await expect(part(fixture.layout.textId)).toContainText('本次委托：纯数据输入');
          await expect(part('editable_context')).toContainText('数量 7');
          await context.capture('04-three-data-results', preview);
          await part(fixture.later.id).click();
          await expect(part('editable_status')).toContainText('later / 已预约');
          await expect(part('editable_status')).toContainText('完成次数：1');
          await part(editableDialogIds.open).click();
          await part(fixture.cancel.id).click();
          await expect(part('editable_status')).toContainText('cancel / 未交付');
          await expect(part('editable_status')).toContainText('完成次数：2');
          await context.capture('05-cancel-result', preview);
        } finally { await preview.close(); }
      });
      for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme}199px下输入输出与确认映射可读`, async () => {
        await context.setTheme(theme); await open(editableDialogIds.dialog); await context.narrowTo199();
        await button(pane(), '编辑页面输入 说明文字').click();
        const mapping = await expandMapping();
        await mapping.scrollIntoViewIfNeeded();
        await expect(pane().getByLabel('确认调用的提示输入')).toHaveValue('prompt');
        await expect(pane().getByLabel('确认调用的结果输出')).toHaveValue('accepted');
        await expect(pane().getByLabel('确认调用的提示输入')).toBeInViewport();
        await expect(pane().getByLabel('确认调用的结果输出')).toBeInViewport();
        await context.assertNoHorizontalOverflow(theme, page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
        await context.capture('06-' + theme + '-199');
        await context.restoreWidth();
      });
      await context.check('保存重开保留可编辑契约、稳定身份和返回接线', async () => {
        const before = await context.save(); await context.reopen(); page = context.page;
        const after = await context.read(); assert.deepEqual(after.ui.pageInterfaces, before.ui.pageInterfaces); assert.deepEqual(after.blueprints, before.blueprints);
        await open(defaultConfirmationPageId);
        await expect(button(pane(), '编辑页面输入 询问正文')).toBeVisible();
        await expect(pane().getByText('系统固定', { exact: true })).toHaveCount(0);
        await context.capture('07-reopened');
        context.evidence.defaultInterface = uiPageInterface(after, defaultConfirmationPageId);
        context.evidence.freshInterface = uiPageInterface(after, freshPageId);
      });
    },
  },
  aihong: {
    saveTimeoutMs: 60000,
    async fixture({ name, projectFile }) {
      for (const relative of projectFiles(candidate)) {
        const target = containedPath(path.dirname(projectFile), relative);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, await readPlain(candidateRoot, relative), { flag: 'wx' });
      }
      return { ...candidate, name };
    },
    async run(context) {
      const page = context.page;
      await context.check('实际页面目录显示十一项在用哀鸿前缀，十二页身份与逻辑不变', async () => {
        const saved = await context.read();
        for (const item of aihongUiPageNames) assert.equal(systemPageDisplayName(saved, item.page), '哀鸿 · ' + item.name);
        assert.deepEqual(saved.nodes, candidate.nodes); assert.deepEqual(saved.blueprints, candidate.blueprints);
        await context.design('main');
        await expect(page.getByLabel('设计页面', { exact: true })).toHaveAttribute('title', '哀鸿 · 标题');
        await page.getByLabel('设计页面', { exact: true }).click();
        const directory = page.getByRole('dialog', { name: '页面目录', exact: true });
        await directory.getByLabel('搜索页面或扩展').fill('哀鸿');
        await expect(directory.locator('[data-page-id]')).toHaveCount(11);
        for (const item of aihongUiPageNames.filter(item => item.page !== 'chapterTitle')) await expect(directory.locator(`[data-page-id="ui:${item.page}"]`)).toContainText('哀鸿 · ' + item.name);
        await context.capture('01-aihong-page-names');
        await directory.getByLabel('搜索页面或扩展').press('Escape');
      });
      await context.check('资源管理器名称与保存文件同步，三项外观预设可识别且素材未改', async () => {
        await page.locator('[data-workspace-tab="assets"]').click();
        const browser = page.getByLabel('资源管理器', { exact: true }).filter({ visible: true });
        await browser.getByLabel('资源显示范围', { exact: true }).selectOption('all');
        await browser.getByLabel('搜索资源和蓝图', { exact: true }).fill('哀鸿');
        for (const item of aihongUiPageNames) await expect(browser.locator(`[data-content-key="${uiPageContentKey('ui:' + item.page)}"]`)).toContainText('哀鸿 · ' + item.name);
        await context.capture('02-aihong-resource-names');
        const saved = await context.save();
        for (const item of aihongFlowStyleNames) assert.equal(saved.ui.flowStyles?.find(style => style.id === item.id)?.name, '哀鸿 · ' + item.name);
        for (const relative of projectFiles(candidate)) assert.equal(sha256(await readPlain(path.dirname(context.projectFile), relative)), sha256(await readPlain(candidateRoot, relative)));
        await context.reopen();
        const restored = await context.read(); assert.deepEqual(restored.ui.pages, saved.ui.pages); assert.deepEqual(restored.ui.flowStyles, saved.ui.flowStyles);
        context.evidence.names = { pages: aihongUiPageNames.length, styles: aihongFlowStyleNames.length, media: projectFiles(candidate).length };
      });
    },
  },
} });
