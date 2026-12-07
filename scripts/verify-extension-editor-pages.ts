import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { readInvestigationScene } from '../src/core/investigation-scene';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { expectCandidate, sha256 } from '../tests/helpers/extension-packages';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';

const workspaceName = '场景交互', ownScene = '雾港探索';
const packageId = 'studio.tide-archive';
const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => createProject(name),
  async run(context) {
    let page = context.page;
    const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
    const workspace = () => page.getByRole('region', { name: workspaceName, exact: true });
    const open = async () => { await button(page, '添加页面').click(); await page.getByRole('dialog', { name: '添加页面', exact: true }).getByRole('button', { name: new RegExp('^' + workspaceName) }).click(); await expect(workspace()).toBeVisible(); };
    await context.check('顶部仅淡色加号，安装扩展后出现具名编辑页', async () => {
      await expect(button(page, '玩法预设')).toHaveCount(0);
      const trigger = button(page, '添加页面');
      assert.equal((await trigger.innerText()).trim(), '');
      assert.ok(await trigger.evaluate(element => Number(getComputedStyle(element).opacity) <= .65));
      await trigger.click(); await expect(page.getByRole('dialog', { name: '添加页面' })).toContainText('扩展提供的编辑页会出现在这里'); await page.keyboard.press('Escape');
      const opened = context.app.waitForEvent('window'); await button(page, '扩展').click(); const extension = await opened;
      await extension.waitForURL('**#extensions');
      await context.app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(context.root, 'resources/extensions/studio.tide-archive-1.3.0/extension.vns.json'));
      await button(extension, '选择本地扩展…').click();
      await extension.locator(`[data-extension-id="${packageId}"]`).click();
      const detail = extension.locator('.extension-detail');
      await expect(detail).toContainText('编辑器页面');
      await button(extension, '添加到项目').click(); await button(extension, '确认添加').click();
      await expect(button(extension, '确认添加')).not.toBeVisible();
      await context.capture('01-extension-editor-page', extension);
      await context.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('#extensions'))?.close(); });
      await page.bringToFront(); await open();
      await expect(page.locator('[data-workspace-tab]').filter({ hasText: workspaceName })).toHaveAttribute('aria-pressed', 'true');
      assert.equal(await page.getByRole('dialog', { name: '玩法预设', exact: true }).count(), 0);
      const saved = await context.save(); assert.equal(saved.editorPages?.length, 1); assert.equal(saved.schemaVersion, 35);
      context.evidence.installed = { pageId: saved.editorPages![0].id, templateIds: saved.editorPages![0].presetIds };
    });
    await context.check('复制模板即编辑，切换标签不丢失内容且统一撤销', async () => {
      await workspace().getByRole('button', { name: '复制并编辑', exact: true }).click();
      await workspace().getByLabel('场景名称', { exact: true }).fill(ownScene); await workspace().getByLabel('场景画面标题').click();
      await workspace().getByRole('button', { name: '添加互动点', exact: true }).click();
      await workspace().getByLabel('互动点名称', { exact: true }).fill('仓库门牌'); await workspace().getByLabel('互动点点击后内容').fill('门牌上写着七号仓库。');
      await workspace().getByLabel('互动点返回内容').fill('七号仓库'); await workspace().getByLabel('场景画面标题').click();
      await context.capture('02-full-workspace-dark');
      await page.locator('[data-workspace-tab="characters"]').click(); await page.locator('[data-workspace-tab]').filter({ hasText: workspaceName }).click();
      await expect(workspace().getByLabel('场景名称')).toHaveValue(ownScene);
      await workspace().getByLabel('互动点列表').getByRole('button', { name: '仓库门牌', exact: true }).click();
      await expect(workspace().getByLabel('互动点返回内容')).toHaveValue('七号仓库');
      await workspace().getByLabel('互动点返回内容').fill('改后线索'); await workspace().getByLabel('场景画面标题').click();
      await button(page, '撤销').click(); await expect(workspace().getByLabel('互动点返回内容')).toHaveValue('七号仓库');
      await button(page, '重做').click(); await expect(workspace().getByLabel('互动点返回内容')).toHaveValue('改后线索');
      const saved = await context.save(), preset = saved.gamePresets!.find(item => item.name === ownScene)!;
      assert.equal(preset.editorPageId, saved.editorPages![0].id); assert.equal(readInvestigationScene(saved, preset).points.length, 4);
    });
    await context.check('互动点拖动可取消，实际测试结果保留，Ctrl+S写入', async () => {
      const target = workspace().getByRole('button', { name: '选择互动点：仓库门牌', exact: true });
      const before = await workspace().getByLabel('互动点横向', { exact: true }).inputValue();
      const bounds = await target.boundingBox(); assert.ok(bounds);
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2); await page.mouse.down(); await page.mouse.move(bounds.x + bounds.width / 2 + 35, bounds.y + bounds.height / 2 + 18, { steps: 5 }); await page.keyboard.press('Escape'); await page.mouse.up();
      await expect(workspace().getByLabel('互动点横向', { exact: true })).toHaveValue(before);
      await workspace().getByRole('button', { name: '测试互动', exact: true }).click(); await workspace().getByRole('button', { name: '互动：仓库门牌', exact: true }).click();
      await expect(workspace().locator('.investigation-scene-detail')).toHaveText('门牌上写着七号仓库。');
      await context.capture('03-interaction-preview'); await workspace().getByRole('button', { name: '返回布置', exact: true }).click();
      await workspace().getByLabel('场景说明').fill('沿着仓库中的线索继续探索。'); await page.keyboard.press('Control+s');
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      const saved = await context.read(); assert.equal(readInvestigationScene(saved, saved.gamePresets!.find(item => item.name === ownScene)!).description, '沿着仓库中的线索继续探索。');
    });
    await context.check('关闭重开标签和重启保留内容，不删除资源', async () => {
      const before = await context.save(); await workspace().getByRole('button', { name: '关闭编辑页标签', exact: true }).click();
      await expect(page.locator('[data-workspace-tab]').filter({ hasText: workspaceName })).toHaveCount(0); await open();
      await expect(workspace().getByLabel('场景名称')).toHaveValue(ownScene); assert.deepEqual((await context.save()).gamePresets, before.gamePresets);
      await context.reopen(); page = context.page;
      await page.locator('[data-workspace-tab]').filter({ hasText: workspaceName }).click(); await expect(workspace().getByLabel('场景名称')).toHaveValue(ownScene);
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 窄窗口全页布局与加号菜单`, async () => {
      await context.setTheme(theme); await context.setWindowWidth(1050);
      await context.assertNoHorizontalOverflow('编辑页', workspace());
      await button(page, '添加页面').click(); await context.assertPopoverFits('添加页面', page.getByRole('dialog', { name: '添加页面', exact: true }));
      await context.capture(`04-add-page-${theme}`); await page.keyboard.press('Escape');
      await expect(button(page, '添加页面')).toBeFocused();
      await context.capture(`05-workspace-${theme}`); await context.restoreWidth();
    });
    await context.check('剧本调用与编辑页双向定位', async () => {
      await workspace().getByRole('button', { name: '在剧本使用', exact: true }).click();
      await expect(page.getByLabel('调用玩法预设')).toBeVisible();
      await button(page, '打开编辑页').click(); await expect(workspace().getByLabel('场景名称')).toHaveValue(ownScene);
      await workspace().getByRole('button', { name: '页面与事件', exact: true }).click();
      await expect(page.locator('[data-workspace-tab="ui"]')).toHaveAttribute('aria-pressed', 'true');
      await page.locator('[data-workspace-tab]').filter({ hasText: workspaceName }).click();
      await context.capture('06-story-linked-editor');
    });
    await context.check('作者创建具名页面，制作扩展可独立选择且重映射后继续编辑', async () => {
      await button(page, '添加页面').click(); await button(page, '新建编辑页…').click();
      const dialog = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await dialog.getByLabel('编辑页名称').fill('港口档案'); await dialog.getByRole('button', { name: '创建编辑页', exact: true }).click();
      const custom = page.getByRole('region', { name: '港口档案', exact: true }); await expect(custom).toBeVisible();
      await custom.getByLabel('场景名称').fill('港口探索模板'); await custom.getByLabel('场景画面标题').click();
      const saved = await context.save(), authored = saved.editorPages!.find(item => item.name === '港口档案')!;
      const built = buildExtension(saved, { pages: [], blueprints: [], editorPages: [authored.id] }, { id: 'acceptance.harbor-editor', name: '港口编辑页', version: '1.0.0', author: '验收', license: 'CC0' }, {});
      assert.deepEqual(built.problems, []); assert.ok(built.manifest && built.project);
      const recipient = expectCandidate(planExtension(createProject('第二部作品'), { kind: 'install', packageId: built.manifest.id }, { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } }));
      assert.notEqual(recipient.editorPages![0].id, authored.id); assert.equal(recipient.gamePresets![0].name, '港口探索模板');
      await fs.writeFile(path.join(context.output, 'shared-recipient.json'), JSON.stringify(recipient, null, 2));
      const opened = context.app.waitForEvent('window'); await button(page, '扩展').click(); const extension = await opened; await extension.waitForURL('**#extensions');
      await button(extension, '制作扩展…').click();
      const maker = extension.getByRole('dialog', { name: '制作扩展', exact: true });
      await expect(maker.getByRole('group', { name: '要分享的编辑页' })).toContainText('港口档案');
      const choicesFit = await maker.locator('.extension-author-items-detailed label').evaluateAll(labels => labels.every(label => {
        const copy = label.querySelector('span'), detail = copy?.querySelector('small');
        if (!copy || !detail) return false;
        const copyBounds = copy.getBoundingClientRect(), detailBounds = detail.getBoundingClientRect();
        return copyBounds.width >= 160 && detailBounds.top >= copyBounds.top + 12 && label.scrollWidth <= label.clientWidth + 1 && copyBounds.height < 65;
      }));
      assert.ok(choicesFit, '名称和说明应分行排列，不能挤成竖排或横向溢出');
      await context.capture('07-package-editor-page-selection', extension);
      await button(extension, '关闭制作扩展').click();
      await context.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('#extensions'))?.close(); });
      await page.bringToFront();
      context.evidence.shared = { authored: authored.id, imported: recipient.editorPages![0].id, gamePages: recipient.ui.customPages.map(item => item.id), presetIds: recipient.editorPages![0].presetIds };
    });
    await context.check('编辑页资源可定位索引文档，保存重开仍保留定义', async () => {
      const saved = await context.save();
      const authored = saved.editorPages!.find(item => item.name === '港口档案')!;
      const located = await page.evaluate(async ({ project, key }) => window.studio!.locateContent!(project, key, false), { project: saved, key: `editorPage:${authored.id}` });
      assert.ok(located && !located.directory && !located.temporary);
      assert.ok(path.relative(context.fixtureDirectory, located.file) && !path.relative(context.fixtureDirectory, located.file).startsWith('..'));
      const document = JSON.parse(await fs.readFile(located.file, 'utf8'));
      assert.equal(document.type, 'editorPage'); assert.equal(document.data.id, authored.id);
      context.evidence.located = located;
      await context.reopen(); page = context.page;
      await page.locator('[data-workspace-tab]').filter({ hasText: '港口档案' }).click();
      await expect(page.getByRole('region', { name: '港口档案', exact: true }).getByLabel('场景名称')).toHaveValue('港口探索模板');
    });
    await context.check('自定义游戏页面可创建通用填写页，不限定场景互动', async () => {
      const before = await context.save(), source = before.gamePresets!.find(item => !item.scene)!;
      await button(page, '添加页面').click(); await button(page, '新建编辑页…').click();
      const dialog = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await dialog.getByLabel('编辑页名称').fill('场景参数表'); await dialog.getByLabel('编辑页起步内容').selectOption('page');
      await dialog.getByLabel('编辑页对应游戏页面').selectOption(source.pageId); await dialog.getByRole('button', { name: '创建编辑页', exact: true }).click();
      const form = page.getByRole('region', { name: '场景参数表', exact: true });
      await expect(form.getByLabel('玩法内容名称')).toHaveValue('场景参数表 · 起步内容');
      const saved = await context.save(), definition = saved.editorPages!.find(item => item.name === '场景参数表')!;
      assert.equal(saved.gamePresets!.find(item => item.id === definition.presetIds[0])!.pageId, source.pageId);
      assert.equal(saved.ui.customPages.length, before.ui.customPages.length);
      await context.capture('08-generic-page-form');
    });
    const source = await readExtensionFolder(path.join(context.root, 'resources/extensions/studio.tide-archive-1.3.0'));
    context.evidence.package = { id: source.manifest.id, version: source.manifest.version, provides: source.manifest.provides };
  },
};

await runDesktopAcceptance({ label: '扩展编辑页', artifactFolder: 'extension-workspace-pages-2026-12-03', fingerprintTemplates: true, modules: { workspace: acceptance } });
