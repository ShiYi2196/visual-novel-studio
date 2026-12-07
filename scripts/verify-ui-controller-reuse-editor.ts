import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { planExtension } from '../src/core/extensions';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { uiControllerProjectFormat } from '../src/core/project-format';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, extensionManifestFile } from '../src/desktop/extension-library';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openUiPrefabLibrary } from './lib/ui-design-controls';
import { assertPurePresenter, authorIds, createReuseAuthor, createSkin, isolateReuse, reuseObject, reusePackage, reusePrefabName, reuseRun, reuseSlots,
  skinIds, skinKeys, targetRoutes, verifyReadonlySources, verifyReuseConnections, type ReuseSkin } from './lib/ui-controller-reuse-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await reuseRun('dual-skin-editor');
const checks: string[] = [], errors: string[] = [];
const processes: { case: string; pid?: number; code: number | null; signal: string | null; normal: boolean }[] = [];
const skins: Partial<Record<ReuseSkin, { owner: string; prefab: string; snapshot: string; sha256: string; packageSha256: string; sources: Awaited<ReturnType<typeof createSkin>>['sources'] }>> = {};
const report: Record<string, unknown> = { suite: 'dual-skin-editor', status: 'running', checks, errors, processes, skins,
  scope: '真实模板对白底图、姓名、正文、历史按钮和本机素材。不运行商业游戏、不声明全套界面还原。继续按钮为测试添加；扩展只分享逻辑。' };
let app: ElectronApplication | undefined, page: Page | undefined, projectFile = '', phase = '准备工程', failure: unknown;
let messageText = '';
const restore = await isolateReuse(scratch);
const forms = new Map<string, Awaited<ReturnType<typeof createSkin>>['sources']>();

function editor() { assert.ok(page); return page; }
const library = () => editor().getByRole('dialog', { name: '预制体库', exact: true });
const clickButton = (name: string) => editor().getByRole('button', { name, exact: true }).click();
const hierarchy = (id: string) => editor().locator(`[data-hierarchy-id="${id}"]`);
const controller = (id: string) => editor().locator(`.ui-inspector [data-ui-page-controller="${id}"]`);
const row = (owner: string, slot: string) => controller(owner).locator(`[data-ui-controller-route="${slot}"]`);
const selector = (owner: string, slot: string) => row(owner, slot).getByRole('combobox');
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const record = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, phase }, null, 2));

async function checked(name: string, task: () => Promise<void>) { phase = name; await task(); checks.push(name); await record(); console.log('通过：' + name); }

async function launch(name: string, title: string) {
  assert.ok(!app, '上个独立编辑器必须退出。');
  projectFile = path.join(scratch, name, 'project.vns.json');
  app = await launchDesktopFixture({ root, projectFile, profile: path.join(scratch, 'profiles', name), confirmClose: true });
  processes.push({ case: name, pid: app.process().pid, code: null, signal: null, normal: false });
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message)); page.setDefaultTimeout(18000);
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1500, 930); window.webContents.setBackgroundThrottling(false); });
  await expect(page.locator('.project-title strong')).toHaveText(title, { timeout: 45000 });
  assert.equal(path.relative(path.join(root, 'dist/index.html'), fileURLToPath(page.url())), '');
  if (!report.bundles) {
    const files = await page.locator('script[type="module"][src], link[rel="stylesheet"][href]').evaluateAll(nodes => nodes.map(node => node instanceof HTMLScriptElement ? node.src : (node as HTMLLinkElement).href));
    assert.ok(files.some(file => file.endsWith('.js')) && files.some(file => file.endsWith('.css')));
    report.bundles = await Promise.all(files.map(async url => ({ file: path.basename(fileURLToPath(url)), sha256: await uiObjectsDigest(fileURLToPath(url)) })));
  }
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '设计', exact: true }).click();
}

async function design(value: string) {
  const picker = editor().getByLabel('设计页面', { exact: true }); await picker.selectOption(value); await expect(picker).toHaveValue(value);
  await editor().getByLabel('画面缩放比例', { exact: true }).selectOption('50');
}

async function select(id: string) {
  await hierarchy(id).locator('.ui-hierarchy-caption').click(); await expect(hierarchy(id)).toHaveAttribute('aria-selected', 'true');
}

async function editOwner(id: string) {
  await select(id);
  for (const group of ['object-components', 'page-controller']) {
    const section = editor().locator(`.ui-inspector [data-ui-inspector-group="${group}"]`);
    await expect(section).toHaveCount(1); if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
  }
  await expect(controller(id)).toBeVisible();
}

async function save() {
  const action = editor().getByRole('button', { name: '保存界面', exact: true });
  if (await action.isEnabled()) await action.click();
  await expect(editor().locator('.ui-save-status')).toHaveText('已保存', { timeout: 30000 });
  return read();
}

async function close() {
  assert.ok(app); const windows = app.windows(), child = app.process(), state = processes.at(-1)!;
  await app.evaluate(({ BrowserWindow }, url) => { const target = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url); if (!target) throw Error('验收窗口已不存在。'); setImmediate(() => target.close()); }, editor().url());
  await expect.poll(() => windows.every(window => window.isClosed()), { timeout: 30000 }).toBe(true);
  await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 30000 }).toBe(true);
  state.code = child.exitCode; state.signal = child.signalCode; assert.equal(state.code, 0); assert.equal(state.signal, null);
  state.normal = true; app = undefined; page = undefined;
}

async function capture(name: string) { await editor().screenshot({ path: path.join(output, name + '.png') }); }

function unchanged(edited: Project, before: Project, owner: string) {
  assert.deepEqual(edited.nodes, before.nodes); assert.deepEqual(edited.characters, before.characters); assert.deepEqual(edited.assets, before.assets);
  assert.deepEqual(edited.ui.pages, before.ui.pages); assert.deepEqual(edited.ui.components.filter(item => item.id !== owner), before.ui.components);
}

try {
  const author = createReuseAuthor();
  await saveProject(path.join(scratch, 'author', 'project.vns.json'), author);
  await launch('author', author.name); await design('say'); await editOwner(authorIds.owner);
  await checked('从真实分享面板取出可发送文本，确认不含源对象、素材或外观', async () => {
    await clickButton('只分享逻辑'); const dialog = editor().getByRole('dialog', { name: '分享页面控制器逻辑', exact: true });
    const field = dialog.getByRole('textbox', { name: '控制器分享文本', exact: true }); await expect(field).toBeVisible();
    messageText = await field.inputValue();
    assert.deepEqual(JSON.parse(messageText), { format: 'vns-ui-controller-logic', version: 1, page: 'say', slots: reuseSlots, dependencies: [] });
    for (const id of Object.values(authorIds)) assert.ok(!messageText.includes(id), id);
    await fs.writeFile(path.join(output, 'message-controller.json'), messageText); await capture('00-author-message');
    await dialog.getByRole('button', { name: '关闭', exact: true }).click(); await expect(dialog).toHaveCount(0);
  });
  await checked('从已连姓名、台词和继续按钮的作者对象保存纯逻辑预制体', async () => {
    await openUiPrefabLibrary(editor());
    await library().getByLabel('新预制体名称', { exact: true }).fill(reusePrefabName);
    await library().getByRole('button', { name: '将控制器保存为预制体', exact: true }).click();
    await expect(library().getByRole('heading', { name: reusePrefabName, exact: true })).toBeVisible();
    await expect(library()).toContainText('3 个未接槽位'); await capture('01-author-shared-controller');
    await clickButton('关闭预制体库'); const stored = await save();
    assertPurePresenter(stored.ui.prefabs?.[0]); assert.deepEqual(stored.ui.components, author.ui.components); await close();
  });
  const authored = await read(), prefab = authored.ui.prefabs?.[0]; assertPurePresenter(prefab);
  const outbox = path.join(output, 'shared'); await fs.mkdir(outbox);
  const packaged = await exportExtension(authored, path.dirname(projectFile), outbox, { pages: [], blueprints: [], prefabs: [prefab.id] }, reusePackage);
  const packageFile = path.join(packaged, 'project.vns.json'), manifestFile = path.join(packaged, extensionManifestFile);
  const libraryStore = new ExtensionLibrary(path.join(scratch, 'library'), path.join(scratch, 'content', 'extensions'));
  const manifest = await libraryStore.add(manifestFile), sha256 = await uiObjectsDigest(packageFile);
  const source = await libraryStore.source(manifest.id, manifest.version);
  await checked('导出的真实本地扩展只含逻辑，不含作者引用、底图、字体或其他媒体', async () => {
    assert.equal(manifest.id, reusePackage.id); assert.equal(manifest.project, sha256); assert.deepEqual(manifest.files, []);
    assert.deepEqual((await fs.readdir(packaged)).sort(), [extensionManifestFile, 'project.vns.json'].sort());
    assert.equal(source.project.assets.length, 0); assert.equal(source.project.ui.components.length, 0); assert.equal(source.project.ui.prefabs?.length, 1);
    assertPurePresenter(source.project.ui.prefabs?.[0]);
    const contents = await fs.readFile(packageFile, 'utf8'); for (const id of Object.values(authorIds)) assert.ok(!contents.includes(id), id);
    report.package = { id: manifest.id, version: manifest.version, file: path.relative(output, packageFile), sha256, manifestSha256: await uiObjectsDigest(manifestFile), mediaCount: manifest.files.length };
  });

  await checked('独立工程粘贴：坏消息可取消，有效消息可撤销；再次导入保存后三个槽位仍未连接', async () => {
    const owner = 'reuse_message_recipient', receiver = createProject('从消息接收的对白逻辑'); receiver.id = 'reuse_message_project'; receiver.schemaVersion = uiControllerProjectFormat;
    receiver.ui.components = [{ id: owner, name: '本地空对白控制器', kind: 'panel', page: 'say', text: '', x: .12, y: .12, width: .1, height: .1, objectRoot: true, controller: { version: 1, routes: [] } }];
    await saveProject(path.join(scratch, 'messages', 'project.vns.json'), receiver); await launch('messages', receiver.name); await design('say'); await editOwner(owner);
    const before = await read(), pasted = () => editor().getByRole('dialog', { name: '粘贴页面控制器逻辑', exact: true });
    const review = async (text: string) => {
      await clickButton('粘贴控制器逻辑'); await pasted().getByLabel('控制器分享文本', { exact: true }).fill(text);
      await pasted().getByRole('button', { name: '核对依赖', exact: true }).click();
    };
    await review('{无效'); await expect(pasted().getByRole('status')).toContainText('不是有效的 JSON');
    await expect(pasted().getByRole('button', { name: '导入为未连接槽位', exact: true })).toHaveCount(0);
    await pasted().getByRole('button', { name: '取消', exact: true }).click(); await expect(pasted()).toHaveCount(0);
    assert.deepEqual(await save(), before);
    const deliver = async () => {
      await review(messageText); await expect(pasted()).toContainText('将添加 3 个未连接槽位');
      await pasted().getByRole('button', { name: '导入为未连接槽位', exact: true }).click(); await expect(pasted()).toHaveCount(0);
      for (const key of ['text:speaker', 'text:dialogue', 'action:advanceDialogue']) await expect(selector(owner, key)).toHaveValue('');
    };
    await deliver(); await clickButton('撤销'); await editOwner(owner); await expect(controller(owner).locator('[data-ui-controller-route]')).toHaveCount(0);
    await deliver(); const stored = await save(); assert.deepEqual(reuseObject(stored, owner).controller, { version: 1, routes: [], openSlots: reuseSlots });
    assert.deepEqual(stored.ui.components.map(item => item.id), [owner]); assert.deepEqual(stored.assets, before.assets); assert.deepEqual(stored.nodes, before.nodes);
    await capture('02-message-receiver'); await close();
    assert.deepEqual(reuseObject(await read(), owner).controller, { version: 1, routes: [], openSlots: reuseSlots });
    report.message = { sha256: await uiObjectsDigest(path.join(output, 'message-controller.json')), invalidCancelled: true, undoRestoredEmpty: true, savedOpenSlots: reuseSlots };
  });

  for (const key of skinKeys) {
    const { project, sources } = await createSkin(key, root, path.join(scratch, key)); forms.set(key, sources);
    const spec = skinIds(key), receiver = new ExtensionLibrary(path.join(scratch, 'profiles', key, 'extensions'), path.join(scratch, 'content', 'extensions'));
    const received = await receiver.add(manifestFile); assert.equal(received.project, sha256);
    const installed = planExtension(project, { kind: 'install', packageId: reusePackage.id }, await receiver.source(received.id, received.version));
    assert.ok(installed.canApply && installed.candidate, installed.problems.join('\n'));
    const baseline = (await saveProject(path.join(scratch, key, 'project.vns.json'), installed.candidate)).project;
    const available = baseline.ui.prefabs?.find(item => item.name === reusePrefabName); assertPurePresenter(available);
    let owner = '';
    await checked(`${spec.name}：不能放在标题页；放到对白页后只增加空对象，全部槽位待接`, async () => {
      await launch(key, baseline.name); await design('main'); await openUiPrefabLibrary(editor());
      await library().locator(`[data-prefab-id="${available.id}"]`).click(); await expect(library().getByRole('button', { name: '放入当前页面', exact: true })).toBeDisabled();
      await expect(library()).toContainText('切换到适用页面'); await clickButton('关闭预制体库');
      await design('say'); await openUiPrefabLibrary(editor()); await library().getByRole('button', { name: '放入当前页面', exact: true }).click();
      const stored = await save(), instance = stored.ui.prefabInstances?.find(item => item.prefabId === available.id);
      assert.ok(instance); owner = instance.rootId; assert.deepEqual(reuseObject(stored, owner).controller, available.components[0].controller); unchanged(stored, baseline, owner);
      await editOwner(owner);
      for (const key of ['text:speaker', 'text:dialogue', 'action:advanceDialogue']) await expect(selector(owner, key)).toHaveValue('');
      for (const id of [spec.guard, ...Object.values(authorIds)]) await expect(selector(owner, 'text:dialogue').locator(`option[value="${id}"]`)).toHaveCount(0);
    });
    await checked(`${spec.name}：接两种文本，继续动作临时换到原历史按钮，再解除并正常关窗`, async () => {
      for (const [key, target] of [['text:speaker', spec.speaker], ['text:dialogue', spec.dialogue], ['action:advanceDialogue', spec.next]]) {
        await selector(owner, key).selectOption(target); await expect(selector(owner, key)).toHaveValue(target);
      }
      const bound = await save(); verifyReuseConnections(bound, key, owner, true); unchanged(bound, baseline, owner);
      await selector(owner, 'action:advanceDialogue').selectOption(spec.history);
      const rerouted = await save(), projected = resolveUiControllerPage(rerouted, rerouted.ui.components.filter(item => item.page === 'say'), 'ui:say');
      assert.deepEqual(projected.problems, []); assert.equal(projected.components.find(item => item.id === spec.history)?.action, 'advanceDialogue');
      assert.equal(projected.components.find(item => item.id === spec.next)?.action, undefined);
      assert.equal(reuseObject(rerouted, spec.history).action, 'history');
      await row(owner, 'action:advanceDialogue').getByRole('button', { name: '解除关联', exact: true }).click(); await expect(selector(owner, 'action:advanceDialogue')).toHaveValue('');
      const unbound = await save(); verifyReuseConnections(unbound, key, owner, false); unchanged(unbound, baseline, owner);
      await capture(key + '-unlinked'); await close();
    });
    await checked(`${spec.name}：重开仍为待接，接回当地按钮，保存真实播放器输入`, async () => {
      await launch(key, baseline.name); await design('say'); await editOwner(owner);
      await expect(selector(owner, 'action:advanceDialogue')).toHaveValue(''); await expect(selector(owner, 'text:dialogue')).toHaveValue(spec.dialogue);
      await selector(owner, 'action:advanceDialogue').selectOption(spec.next);
      const saved = await save(), instance = verifyReuseConnections(saved, key, owner, true); unchanged(saved, baseline, owner);
      const projected = resolveUiControllerPage(saved, saved.ui.components.filter(item => item.page === 'say'), 'ui:say'); assert.deepEqual(projected.problems, []);
      const inGame = (id: string) => projected.components.find(component => component.id === id);
      assert.equal(inGame(spec.next)?.action, 'advanceDialogue'); assert.equal(inGame(spec.history)?.action, 'history');
      assert.equal(inGame(spec.speaker)?.binding, 'speaker'); assert.equal(inGame(spec.dialogue)?.binding, 'dialogue');
      await capture(key + '-final'); await close();
      const snapshot = key + '.vns.json'; await fs.copyFile(projectFile, path.join(output, snapshot));
      skins[key] = { owner, prefab: instance.prefabId, snapshot, sha256: await uiObjectsDigest(path.join(output, snapshot)), packageSha256: sha256, sources };
    });
  }
  await checked('两个工程独立接线、同包同剧本，模板和素材保持只读', async () => {
    const first = skins.aihong!, second = skins.hungry_lamb!;
    assert.notEqual(first.owner, second.owner); assert.equal(first.packageSha256, second.packageSha256);
    const snapshots = await Promise.all(skinKeys.map(async key => projectSchema.parse(JSON.parse(await fs.readFile(path.join(output, skins[key]!.snapshot), 'utf8')))));
    assert.deepEqual(snapshots[0].nodes, snapshots[1].nodes); assert.notEqual(snapshots[0].id, snapshots[1].id);
    for (const [index, key] of skinKeys.entries()) {
      const foreign = targetRoutes(skinIds(skinKeys[1 - index])).map(route => route.targetId), project = snapshots[index];
      assert.ok(project.ui.components.every(component => !foreign.includes(component.id) && component.id !== skins[skinKeys[1 - index]]!.owner));
      await verifyReadonlySources(root, key, forms.get(key)!);
    }
    assert.deepEqual(errors, []); assert.equal(processes.length, 6); assert.ok(processes.every(item => item.normal));
    assert.equal(await uiObjectsDigest(packageFile), sha256);
  });
} catch (error) {
  failure = error; if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => undefined);
} finally {
  if (app) {
    const child = app.process(); try { await app.close(); } catch (error) { failure ??= error; }
    const state = processes.at(-1); if (state) { state.code = child.exitCode; state.signal = child.signalCode; }
  }
  restore();
  try { const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); } catch (error) { report.cleanupError = String(error); failure ??= error; }
  report.status = failure ? 'failed' : 'passed'; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await record(); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
