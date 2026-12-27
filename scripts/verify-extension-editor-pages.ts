import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { editorPageProjectFormat } from '../src/core/project-format';
import { readInvestigationScene } from '../src/core/investigation-scene';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { expectCandidate, sha256 } from '../tests/helpers/extension-packages';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceContext, DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { investigationEditorPackage } from './lib/extension-editor-page-sample';
import { openExtensionDisclosure } from './lib/extension-disclosure';
import { openStoryMode } from './lib/story-workspace';
import { fallbackEditorPageId } from '../src/renderer/workspace-navigation-state';

const ownScene = '雾港探索';
async function checkSceneCommands(page: Page, available: boolean) {
  await openStoryMode(page, 'text');
  const input = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  const initial = await input.inputValue();
  await input.press('Control+End');
  await page.keyboard.insertText('\n@场景交');
  const scene = page.getByRole('listbox', { name: '文本补全建议' }).locator('strong').filter({ hasText: /^场景交互$/ });
  if (available) await expect(scene).toBeVisible();
  else await expect(scene).toHaveCount(0);
  await input.press('Escape');
  await input.fill(initial);
  await input.press('Control+End');
  await page.keyboard.insertText('\n');
  await page.keyboard.type('/');
  const panel = page.getByRole('dialog', { name: '中文指令面板', exact: true });
  await expect(panel).toBeVisible();
  const search = panel.getByRole('textbox', { name: '筛选中文指令', exact: true });
  await search.fill('场景交互');
  const candidates = panel.locator('[data-node-picker-item]').filter({ hasText: '场景交互' });
  if (available) await expect(candidates).toHaveCount(1);
  else await expect(candidates).toHaveCount(0);
  await search.press('Escape');
  await input.fill(initial);
  const state = page.locator('.workbench-save-state');
  for (let attempt = 0; attempt < 8 && await state.getAttribute('data-unsaved') === 'true'; attempt++) {
    await page.getByRole('button', { name: '撤销', exact: true }).click();
  }
  await expect(state).toHaveAttribute('data-unsaved', 'false');
  await expect(input).toHaveValue(initial);
  await openStoryMode(page, 'script');
}

async function installLocalPackage(context: DesktopAcceptanceContext, extension: Page, folder: string, packageId: string) {
  await extension.waitForURL('**#extensions');
  await context.app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(folder, 'extension.vns.json'));
  const button = (name: string) => extension.getByRole('button', { name, exact: true });
  await button('选择本地扩展…').click();
  await extension.locator('[data-extension-id="' + packageId + '"]').click();
  await expect(extension.locator('.extension-detail')).toContainText('编辑器页面');
  await button('添加到项目').click();
  await button('确认添加').click();
  await expect(button('确认添加')).not.toBeVisible();
  await context.capture('01-extension-editor-page', extension);
  await Promise.all([extension.waitForEvent('close'), button('关闭扩展').click()]);
  await context.page.bringToFront();
}

const acceptance: DesktopAcceptanceModule = {
  fixture: ({ name }) => createProject(name),
  async run(context) {
    let page = context.page;
    const folder = path.join(context.root, 'resources/extensions', `${investigationEditorPackage.id}-${investigationEditorPackage.version}`);
    const source = await readExtensionFolder(folder);
    const offeredPage = source.manifest.provides.find(item => item.kind === 'editorPage');
    assert.ok(offeredPage);
    const workspaceName = offeredPage.name;
    const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
    const workspace = () => page.getByRole('region', { name: workspaceName, exact: true });
    const menu = () => page.getByRole('dialog', { name: '添加页面', exact: true });
    const addStory = () => page.getByRole('combobox', { name: '添加剧情节点', exact: true });
    const loadedSceneCanvas = () => page.evaluate(() => Array.from(document.styleSheets).some(sheet => /\/InvestigationSceneEditor-[^/]+\.css(?:\?|$)/.test(sheet.href ?? '')));
    const open = async () => {
      await button(page, '添加页面').click();
      await menu().getByRole('region').filter({ hasText: source.manifest.name }).getByRole('button', { name: workspaceName, exact: true }).click();
      await expect(workspace()).toBeVisible();
    };
    await context.check('空作品重新打开后清除本地缓存中已失效的扩展和全部玩法页签', async () => {
      const key = 'vns-editor-pages:' + (await context.read()).id;
      await page.evaluate(({ key, stale }) => localStorage.setItem(key, JSON.stringify(stale)), {
        key, stale: [fallbackEditorPageId, 'removed_extension_page', fallbackEditorPageId],
      });
      await context.reopen();
      page = context.page;
      await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBe('[]');
      await expect(page.locator('[data-workspace-tab]').filter({ hasText: /暂不可用的页面|全部玩法/ })).toHaveCount(0);
      await expect(button(page, '添加页面')).toBeVisible();
    });
    await context.check('空作品仅显示通用入口，前往界面不创建场景或预设', async () => {
      const before = await context.read();
      await checkSceneCommands(page, false);
      await expect(addStory().locator('option[value="interaction"]')).toContainText('剧情热区');
      await expect(addStory().locator('option[value="minigame"], option[value^="preset:"], option[value^="custom:"]')).toHaveCount(0);
      await expect(addStory()).not.toContainText(/密码锁|限时点击|信号室|场景交互/);
      assert.equal(await loadedSceneCanvas(), false);
      await expect(button(page, '玩法预设')).toHaveCount(0);
      const trigger = button(page, '添加页面');
      assert.equal((await trigger.innerText()).trim(), '');
      assert.ok(await trigger.evaluate(element => Number(getComputedStyle(element).opacity) <= .65));
      await trigger.click();
      await expect(menu().getByRole('button', { name: workspaceName, exact: true })).toHaveCount(0);
      await expect(menu().getByRole('button', { name: '全部玩法', exact: true })).toHaveCount(0);
      await menu().getByRole('button', { name: '新建编辑页…' }).click();
      const dialog = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('编辑页起步内容')).toHaveCount(0);
      await expect(dialog).not.toContainText('场景交互');
      await expect(dialog.getByRole('button', { name: '前往界面' })).toBeFocused();
      await context.capture('00-empty-project');
      await dialog.getByRole('button', { name: '前往界面' }).click();
      await expect(page.locator('[data-workspace-tab="ui"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      assert.deepEqual(await context.read(), before);
    });
    await context.check('安装扩展后出现具名编辑页', async () => {
      await button(page, '添加页面').click();
      await menu().getByRole('button', { name: '新建编辑页…' }).click();
      const opened = context.app.waitForEvent('window');
      await page.getByRole('dialog', { name: '新建编辑页' }).getByRole('button', { name: '管理扩展…' }).click();
      await installLocalPackage(context, await opened, folder, source.manifest.id);
      await open();
      await expect(page.locator('[data-workspace-tab]').filter({ hasText: workspaceName })).toHaveAttribute('aria-pressed', 'true');
      assert.equal(await page.getByRole('dialog', { name: '玩法预设', exact: true }).count(), 0);
      await expect(workspace().locator('.editor-page-source')).toContainText(source.manifest.name);
      await expect(workspace().getByLabel('场景名称', { exact: true })).toBeDisabled();
      assert.equal(await loadedSceneCanvas(), true);
      const saved = await context.save(); assert.equal(saved.editorPages?.length, 1); assert.ok(saved.schemaVersion >= editorPageProjectFormat);
      assert.equal(saved.editorPages![0].id, saved.extensions!.installed[0].idMap[offeredPage.id]);
      context.evidence.installed = { pageId: saved.editorPages![0].id, templateIds: saved.editorPages![0].presetIds };
    });
    await context.check('安装后的剧本菜单以扩展来源区分预设，直接调用并整体撤销', async () => {
      const initial = await context.read();
      const preset = initial.gamePresets!.find(item => item.id === initial.editorPages![0].presetIds[0])!;
      const passage = initial.nodes.find(item => item.kind === 'passage')!;
      assert.ok(passage.kind === 'passage' && passage.next && preset);
      await checkSceneCommands(page, true);
      await page.locator(`#node-${passage.id} .dialogue-input`).first().click();
      await expect(addStory().locator(`option[value="preset:${preset.id}"]`)).toHaveText(`${preset.name} · ${source.manifest.name}`);
      await addStory().selectOption(`preset:${preset.id}`);
      await expect(page.getByLabel('调用玩法预设', { exact: true })).toHaveValue(preset.id);
      await expect(addStory().locator(`option[value="preset:${preset.id}"]`)).toHaveCount(1);
      await expect(addStory().locator('option[value="minigame"]')).toHaveCount(0);
      const saved = await context.save(), call = saved.nodes.find(item => item.kind === 'minigame');
      assert.ok(call?.kind === 'minigame' && call.template === 'preset' && call.presetId === preset.id);
      const linked = saved.nodes.find(item => item.id === passage.id);
      assert.ok(linked?.kind === 'passage' && linked.next === call.id);
      assert.deepEqual([call.success, call.failure, call.cancel], [passage.next, passage.next, passage.next]);
      await context.capture('01a-extension-call');
      await button(page, '撤销').click();
      assert.deepEqual((await context.save()).nodes, initial.nodes);
      await page.locator('[data-workspace-tab]').filter({ hasText: workspaceName }).click();
      await expect(workspace()).toBeVisible();
    });
    await context.check('复制模板即编辑，切换标签不丢失内容且统一撤销', async () => {
      await workspace().getByRole('button', { name: '复制并编辑', exact: true }).click();
      await expect(workspace().getByLabel('场景名称', { exact: true })).toBeEditable();
      await expect(workspace().locator('nav [aria-current="true"]')).toContainText('当前作品');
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
      const project = await context.read(), preset = project.gamePresets!.find(item => item.name === ownScene)!;
      const point = readInvestigationScene(project, preset).points.find(item => item.name === '仓库门牌')!;
      const binding = preset.scene!.bindings.points.find(item => item.id === point.id)!;
      await workspace().getByRole('button', { name: '测试互动', exact: true }).click();
      const frame = workspace().getByLabel('参数联动预演画面', { exact: true });
      await frame.locator(`[data-preview-component="${binding.buttonId}"]`).click();
      await expect(frame).toContainText('门牌上写着七号仓库。');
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
      const call = page.getByLabel('调用玩法预设', { exact: true });
      await expect(call).toBeVisible();
      await expect(call.locator('option:checked')).toContainText(`${ownScene} · 场景交互 · 当前作品`);
      await expect(call).toContainText(`场景交互 · 扩展 · ${source.manifest.name}`);
      await button(page, '打开编辑页').click(); await expect(workspace().getByLabel('场景名称')).toHaveValue(ownScene);
      await workspace().getByRole('button', { name: '页面与事件', exact: true }).click();
      await expect(page.locator('[data-workspace-tab="ui"]')).toHaveAttribute('aria-pressed', 'true');
      await page.locator('[data-workspace-tab]').filter({ hasText: workspaceName }).click();
      await context.capture('06-story-linked-editor');
    });
    await context.check('作者创建具名页面，制作扩展可独立选择且重映射后继续编辑', async () => {
      await button(page, '添加页面').click(); await button(page, '新建编辑页…').click();
      const dialog = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await expect(dialog.getByLabel('编辑页起步内容')).toHaveValue('existing');
      await expect(dialog.getByLabel('编辑页名称')).toHaveValue('');
      const choices = dialog.getByRole('group', { name: '起步模板' });
      await expect(choices).toContainText(`场景交互 · 扩展 · ${source.manifest.name}`);
      await expect(choices.locator('label').filter({ hasText: ownScene })).toContainText(`当前作品 · 编辑页「${workspaceName}」`);
      await dialog.getByLabel('编辑页名称').fill('港口档案');
      await expect(dialog.getByRole('button', { name: '创建编辑页' })).toBeDisabled();
      await dialog.getByLabel('编辑页起步内容').selectOption('author');
      await dialog.getByRole('button', { name: '创建场景交互编辑页' }).click();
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
    await context.check('复用已有场景时只创建编辑页，保留原场景归属和事件图', async () => {
      const before = await context.read(), scene = before.gamePresets!.find(item => item.name === ownScene)!;
      await button(page, '添加页面').click();
      await menu().getByRole('button', { name: '新建编辑页…' }).click();
      const dialog = page.getByRole('dialog', { name: '新建编辑页', exact: true });
      await dialog.getByLabel('编辑页名称').fill('探索精选');
      await dialog.getByRole('checkbox', { name: ownScene }).check();
      await dialog.getByRole('button', { name: '创建编辑页', exact: true }).click();
      const custom = page.getByRole('region', { name: '探索精选', exact: true });
      await expect(custom.getByLabel('场景名称', { exact: true })).toHaveValue(ownScene);
      const saved = await context.save();
      assert.deepEqual(saved.editorPages!.find(item => item.name === '探索精选')?.presetIds, [scene.id]);
      assert.deepEqual(saved.gamePresets, before.gamePresets);
      assert.deepEqual(saved.ui.customPages, before.ui.customPages);
      assert.deepEqual(saved.blueprints, before.blueprints);
    });
    context.evidence.package = { id: source.manifest.id, version: source.manifest.version, provides: source.manifest.provides };
  },
};

function lifecycle(action: '移除扩展' | '解除关联'): DesktopAcceptanceModule {
  const removing = action === '移除扩展';
  return {
    fixture: ({ name }) => createProject(name),
    async run(context) {
      await context.check('用扩展窗口安装完整扩展和随附素材，保存后再进行管理操作', async () => {
        const folder = path.join(context.root, 'resources/extensions', investigationEditorPackage.id + '-' + investigationEditorPackage.version);
        const opened = context.app.waitForEvent('window');
        await context.page.getByRole('button', { name: '扩展', exact: true }).click();
        await installLocalPackage(context, await opened, folder, investigationEditorPackage.id);
        await context.save();
      });
      const initial = await context.read();
      const record = initial.extensions!.installed[0];
      const definition = initial.editorPages![0];
      assert.ok(record && definition && initial.gamePresets?.length);
      const tabId = 'editor-page:' + definition.id;
      const tab = () => context.page.locator('[data-workspace-tab="' + tabId + '"]');
      const workspace = () => context.page.getByRole('region', { name: definition.name, exact: true });
      const button = (name: string) => context.page.getByRole('button', { name, exact: true });
      const storageKey = 'vns-editor-pages:' + initial.id;
      const stored = () => context.page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]') as string[], storageKey);
      const ensureWorkspace = async (installed: boolean) => {
        await expect(tab()).toHaveAttribute('aria-pressed', 'true');
        await expect(workspace().getByLabel('场景名称', { exact: true })).toBeEnabled({ enabled: !installed });
        await expect(workspace().locator('.editor-page-workspace-header')).toContainText(installed ? record.name : '当前作品');
      };
      await context.check('进入扩展编辑页，在扩展窗口预览并执行' + action, async () => {
        await button('添加页面').click();
        await context.page.getByRole('dialog', { name: '添加页面', exact: true }).getByRole('button', { name: definition.name, exact: true }).click();
        await ensureWorkspace(true);
        await expect.poll(stored).toEqual([definition.id]);
        const opened = context.app.waitForEvent('window');
        await button('扩展').click();
        const extension = await opened;
        await extension.waitForURL('**#extensions');
        const manager = extension.getByRole('dialog', { name: '扩展', exact: true });
        await manager.getByRole('button', { name: '本项目使用', exact: true }).click();
        await manager.locator('[data-extension-id="' + record.id + '"]').click();
        await openExtensionDisclosure(manager, '管理已添加的内容');
        await manager.getByRole('button', { name: action, exact: true }).click();
        const impact = manager.getByRole('region', { name: '影响预览', exact: true });
        const confirm = impact.getByRole('button', { name: removing ? '确认移除' : '确认解除关联', exact: true });
        await expect(confirm).toBeEnabled();
        await context.capture('01-impact', extension);
        await confirm.click();
        await expect(impact).toBeHidden();
        await Promise.all([extension.waitForEvent('close'), manager.getByRole('button', { name: '关闭扩展', exact: true }).click()]);
        await context.page.bringToFront();
        await expect(context.page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'true');
        assert.deepEqual(await context.read(), initial);
      });
      await context.check('确认' + action + '仍可单步撤销及重做，保存前核对页面状态', async () => {
        const checkApplied = async () => {
          if (removing) {
            await expect(tab()).toHaveAttribute('aria-pressed', 'true');
            await expect(tab()).toContainText(definition.name + '（已移除）');
            await expect(context.page.locator('.editor-page-workspace')).toContainText('已从作品移除此编辑页');
            await expect(button('撤销移除')).toBeEnabled();
            await expect.poll(stored).toEqual([]);
          } else await ensureWorkspace(false);
        };
        await checkApplied();
        await context.capture('02-applied');
        await button(removing ? '撤销移除' : '撤销').click();
        await ensureWorkspace(true);
        await expect.poll(stored).toEqual([definition.id]);
        await context.capture('03-undo');
        await button('重做').click();
        await checkApplied();
        const saved = await context.save();
        assert.deepEqual(saved.extensions?.installed ?? [], []);
        assert.deepEqual(saved.nodes, initial.nodes);
        assert.deepEqual(saved.editorPages ?? [], removing ? [] : initial.editorPages);
        assert.deepEqual(saved.gamePresets ?? [], removing ? [] : initial.gamePresets);
        if (removing) {
          await expect(tab()).toHaveCount(0);
          await expect(context.page.locator('[data-workspace-tab][aria-pressed="true"]')).toHaveCount(1);
        } else await ensureWorkspace(false);
        await context.capture('04-saved');
      });
      await context.check('重启后核对页签缓存、添加页面、玩法调用、指令面板和文本补全', async () => {
        await context.reopen();
        await expect.poll(stored).toEqual(removing ? [] : [definition.id]);
        await expect(tab()).toHaveCount(removing ? 0 : 1);
        if (!removing) {
          await tab().click();
          await ensureWorkspace(false);
        }
        await checkSceneCommands(context.page, !removing);
        const add = context.page.getByLabel('添加剧情节点', { exact: true });
        await expect(add.locator('option[value="interaction"]')).toContainText('剧情热区');
        await expect(add.locator('option[value^="preset:"]')).toHaveCount(removing ? 0 : initial.gamePresets!.length);
        await button('添加页面').click();
        const menu = context.page.getByRole('dialog', { name: '添加页面', exact: true });
        await expect(menu).not.toContainText(record.name);
        for (const name of [definition.name, '全部玩法']) await expect(menu.getByRole('button', { name, exact: true })).toHaveCount(removing ? 0 : 1);
        await context.capture('05-reopened-menu');
        await context.page.keyboard.press('Escape');
      });
    },
  };
}

await runDesktopAcceptance({ label: '扩展编辑页', artifactFolder: 'extension-workspace-pages-2026-12-03', fingerprintTemplates: true,
  modules: { workspace: acceptance, remove: lifecycle('移除扩展'), detach: lifecycle('解除关联') } });
