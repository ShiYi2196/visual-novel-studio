import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { projectSchema, type PassageNode, type Project, type StoryNode } from '../src/core/model';
import { saveProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';
import { inlineStoryEditedWords, inlineStoryExitsFixture, inlineStoryIds as ids } from '../tests/fixtures/inline-story-exits';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories, type VerificationCleanup } from './lib/verification-cleanup';
import { openStoryMode } from './lib/story-workspace';

if (process.env.VNS_INSTALLED_EXE) throw new Error('此验收只运行统一构建后的开发版。');
const root = path.resolve('.');
const runId = `${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`;
const output = path.join(root, 'artifacts/editor-plugins-scale-2026-11-26/inline-story-exits', `run-${runId}`);
const projectFile = path.join(output, 'fixture/project.vns.json');
const profile = path.join(output, 'profile');
const fixture = inlineStoryExitsFixture();
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
type ProcessRecord = { pid?: number; exited: boolean; normal: boolean; exitCode?: number | null; signal?: NodeJS.Signals | null };
const report = {
  status: 'running' as 'running' | 'passed' | 'failed', runId, phase: '准备原创隔离工程',
  checks: [] as { name: string; durationMs: number }[], screenshots: [] as string[], pageErrors: [] as string[],
  processes: [] as ProcessRecord[], errors: [] as string[], evidence: {} as Record<string, unknown>,
  scope: { syntheticProject: true, realAuthorProjectsRead: false, compiledDevelopmentEditor: true, nativeGameLaunched: false },
  cleanup: undefined as VerificationCleanup | undefined,
};
let app: ElectronApplication | undefined;
let page!: Page;
let baseline: Project;
let expected: Project;
let failure: unknown;
const read = async () => projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
const writeReport = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
const moduleCard = (id: string) => page.locator(`.passage-section#node-${id}`);
const continuation = (id: string) => moduleCard(id).locator('[data-module-continuation]');
const continuationTarget = (id: string) => continuation(id).locator('[data-module-continuation-target]');
const textInput = () => moduleCard(ids.plain).locator(`#line-${ids.plainSecond} textarea.dialogue-input`);
const preview = () => page.locator('.story-preview-content');
const modal = () => page.getByRole('dialog', { name: '编辑模块内容', exact: true });
const button = (name: string) => page.getByRole('button', { name, exact: true });

function storyNode(project: Project, id: string): StoryNode {
  const node = project.nodes.find(item => item.id === id);
  assert.ok(node, `剧情节点未保留：${id}`);
  return node;
}
function passage(project: Project, id: string): PassageNode {
  const node = storyNode(project, id);
  assert.ok(node.kind === 'passage');
  return node;
}
function jump(project: Project, id: string) {
  const node = storyNode(project, id);
  assert.ok(node.kind === 'jump');
  return node;
}
function assertPreserved(project: Project) {
  assert.equal(project.entryId, expected.entryId);
  assert.deepEqual(project.nodes, expected.nodes);
  assert.deepEqual(project.chapters, baseline.chapters);
  assert.deepEqual(project.scenes, baseline.scenes);
  assert.deepEqual(project.characters, baseline.characters);
  assert.deepEqual(project.variables, baseline.variables);
  assert.deepEqual(project.assets, baseline.assets);
  assert.deepEqual(project.ui, baseline.ui);
}
async function check(name: string, work: () => Promise<void>) {
  report.phase = name;
  await writeReport();
  console.log(`开始：${name}`);
  const started = Date.now();
  await work();
  report.checks.push({ name, durationMs: Date.now() - started });
  await writeReport();
  console.log(`通过：${name}`);
}
async function launch() {
  app = await launchDesktopFixture({ root, profile, projectFile });
  report.processes.push({ pid: app.process().pid, exited: false, normal: false });
  page = await app.firstWindow({ timeout: 45000 });
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => report.pageErrors.push(error.message));
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45000 });
  await page.evaluate('globalThis.__name = value => value');
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && !item.webContents.isDestroyed())!;
    if (window.isMaximized()) window.unmaximize();
    window.setContentSize(1600, 1000);
    window.webContents.setBackgroundThrottling(false);
    window.show(); window.focus();
  });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist/index.html'));
  report.evidence.renderer = page.url();
}
async function close() {
  if (!app) return;
  const owned = app, child = owned.process(), record = report.processes.at(-1)!;
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  try {
    if (!exited()) {
      await owned.evaluate(({ BrowserWindow }) => {
        for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed() && !window.webContents.isDestroyed()) window.close();
      });
      await expect.poll(exited, { timeout: 15000 }).toBe(true);
    }
    record.normal = child.exitCode === 0 && child.signalCode === null;
    assert.ok(record.normal, '独立验收进程没有正常退出。');
  } catch (error) {
    if (!exited()) await owned.close().catch(closeError => report.errors.push(`关闭隔离窗口：${String(closeError)}`));
    throw error;
  } finally {
    record.exited = exited(); record.exitCode = child.exitCode; record.signal = child.signalCode;
    if (record.exited) app = undefined;
  }
}
async function screenshot(name: string) {
  const data = await app!.evaluate(async ({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && !item.webContents.isDestroyed())!;
    return (await window.webContents.capturePage()).toPNG().toString('base64');
  });
  assert.ok(data.length);
  const file = `${name}.png`;
  await fs.writeFile(path.join(output, file), Buffer.from(data, 'base64'));
  report.screenshots.push(file);
}
async function save() {
  await button('保存工程').click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  return read();
}
async function undo() { await button('撤销').click(); }
async function redo() { await button('重做').click(); }
async function noModal() { await expect(modal()).toHaveCount(0); }
async function previewSecond(words: string) {
  await expect(preview()).toHaveAttribute('data-preview-key', `${ids.plain}/${ids.plainSecond}`);
  await expect(preview().locator('.ui-dialogue-preview')).toContainText(words);
  await expect(moduleCard(ids.plain).locator(`#line-${ids.plainSecond}`)).toHaveClass(/selected/);
}
async function chooseModule(id: string) {
  await moduleCard(id).locator('.passage-header').click();
  await expect(moduleCard(id)).toHaveClass(/active/);
}
async function openModuleFields(id: string) {
  const card = moduleCard(id), panel = card.locator(`[data-module-inline-inspector="${id}"]`);
  if (!await panel.isVisible()) {
    if (storyNode(baseline, id).kind === 'jump') await card.getByRole('button', { name: '跳转模块设置', exact: true }).click();
    else await card.locator('.node-summary').click();
  }
  await expect(panel).toBeVisible();
  await noModal();
  return panel;
}
async function setTarget(target: Locator, id: string) {
  await target.focus();
  await target.selectOption(id);
  await expect(target).toHaveValue(id);
}
function nodeProgram(source: string, id: string) {
  const start = source.indexOf(`label vn_node_${id}:`);
  assert.ok(start >= 0, `编译脚本缺少原节点标签：${id}`);
  const next = source.indexOf('\nlabel vn_node_', start + 1);
  return source.slice(start, next < 0 ? undefined : next);
}

await fs.mkdir(output, { recursive: true });
try {
  const actualOutput = await fs.realpath(output), actualRoot = await fs.realpath(root), relative = path.relative(actualRoot, actualOutput);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
  const html = await fs.readFile(path.join(root, 'dist/index.html'), 'utf8');
  const assets = [...html.matchAll(/(?:src|href)="\.\/assets\/([^"?#]+\.(?:js|css))"/g)].map(match => 'dist/assets/' + match[1]);
  assert.ok(assets.some(file => file.endsWith('.js')) && assets.some(file => file.endsWith('.css')));
  report.evidence.build = Object.fromEntries(await Promise.all(['dist/index.html', 'dist-desktop/main.cjs', 'dist-desktop/preload.cjs', ...assets].map(async file => [file, digest(await fs.readFile(path.join(root, file)))])));
  await saveProject(projectFile, fixture);
  baseline = await read(); expected = structuredClone(baseline);
  await fs.copyFile(projectFile, path.join(output, 'initial-project.json'));

  await check('普通台词和独占跳转同卡显示，共享及故事入口跳转保持独立', async () => {
    await launch(); await openStoryMode(page, 'script');
    await expect(moduleCard(ids.plain)).toBeVisible();
    await expect(moduleCard(ids.legacyJump)).toHaveCount(0);
    await expect(continuation(ids.legacy)).toHaveAttribute('data-module-inline-jump', ids.legacyJump);
    await expect(moduleCard(ids.sharedJump)).toHaveCount(1);
    await expect(moduleCard(ids.entryJump)).toHaveCount(1);
    await noModal();
    assertPreserved(await read());
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
  });

  await check('在普通台词同卡连接跨章目标，输入焦点和右预览保持当前句', async () => {
    const input = textInput();
    await input.click(); await input.fill(inlineStoryEditedWords);
    await expect(input).toBeFocused();
    await previewSecond(inlineStoryEditedWords);
    passage(expected, ids.plain).lines[1].text = inlineStoryEditedWords;
    const target = continuationTarget(ids.plain);
    await setTarget(target, ids.destination);
    passage(expected, ids.plain).next = ids.destination;
    await previewSecond(inlineStoryEditedWords);
    await noModal();
    await expect(input).toHaveValue(inlineStoryEditedWords);
    await input.focus(); await input.press('End');
    await expect(input).toBeFocused();
    assert.equal(await input.evaluate((element: HTMLTextAreaElement) => element.selectionStart), inlineStoryEditedWords.length);
    assertPreserved(await save());
    await screenshot('01-dialogue-and-cross-chapter-target');
  });

  await check('台词下不显示自定义摘要，仍能就地查看原来的文字演出', async () => {
    const row = moduleCard(ids.plain).locator(`#line-${ids.plainSecond}`);
    const arrow = row.getByRole('button', { name: /第2行台词文字演出/ });
    const fields = row.getByRole('region', { name: '第2行台词文字演出', exact: true });
    await expect(row.getByText('文字：自定义', { exact: true })).toHaveCount(0);
    await expect(arrow).toHaveAttribute('aria-expanded', 'false');
    await arrow.focus(); await arrow.press('Enter');
    await expect(fields).toBeVisible();
    await fields.getByRole('tab', { name: '播放速度', exact: true }).click();
    await expect(fields.getByLabel('显示方式', { exact: true })).toHaveValue('instant');
    await arrow.click(); await expect(fields).toHaveCount(0);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assertPreserved(await read());
  });

  await check('原地设置过渡、解除目标和撤销重做，保留断开出口的设置', async () => {
    const card = moduleCard(ids.plain);
    const target = continuationTarget(ids.plain);
    await card.getByRole('button', { name: '过渡设置', exact: true }).click();
    const transition = card.getByRole('combobox', { name: '过渡方式', exact: true });
    await transition.selectOption('dissolve');
    const seconds = card.getByRole('spinbutton', { name: '总时长（秒）', exact: true });
    await seconds.fill('0.35'); await seconds.press('Tab');
    passage(expected, ids.plain).transitions = { next: { mode: 'dissolve', duration: .35 } };
    assertPreserved(await save());
    await setTarget(target, '');
    await expect(target).toHaveValue('');
    const disconnected = await save();
    assert.equal(passage(disconnected, ids.plain).next, undefined);
    assert.deepEqual(passage(disconnected, ids.plain).transitions, passage(expected, ids.plain).transitions);
    await undo(); await expect(target).toHaveValue(ids.destination);
    await redo(); await expect(target).toHaveValue('');
    await undo(); await expect(target).toHaveValue(ids.destination);
    await expect(transition).toHaveValue('dissolve');
    await expect(seconds).toHaveValue('0.35');
    await previewSecond(inlineStoryEditedWords);
    assertPreserved(await save());
  });

  await check('旧独占跳转原地改接，保留编号、零秒转场和传入参数', async () => {
    const card = moduleCard(ids.legacy);
    await chooseModule(ids.legacy);
    await card.getByRole('button', { name: '跳转模块设置', exact: true }).click();
    const fields = card.locator(`[data-module-inline-inspector="${ids.legacyJump}"]`);
    await expect(fields).toBeVisible();
    await expect(fields.getByRole('spinbutton', { name: '场景转场总时长 秒', exact: true })).toHaveValue('0');
    await expect(fields.getByRole('combobox', { name: '场景切换方式', exact: true })).toHaveValue('dissolve');
    await noModal();
    await fields.getByRole('button', { name: '收起设置', exact: true }).click();
    await expect(fields).toHaveCount(0);
    const target = continuationTarget(ids.legacy);
    await expect(target).toHaveValue(ids.destination);
    await setTarget(target, ids.alternate);
    const legacy = jump(expected, ids.legacyJump);
    legacy.target = ids.alternate;
    legacy.sceneTransition = { ...legacy.sceneTransition!, fromSceneId: ids.scene, toSceneId: ids.alternateScene };
    await noModal();
    const saved = await save();
    assert.equal(passage(saved, ids.legacy).next, ids.legacyJump);
    assert.equal(jump(saved, ids.legacyJump).sceneTransition?.duration, 0);
    assert.deepEqual(jump(saved, ids.legacyJump).sceneTransition?.parameters, { direction: '海边', count: 3 });
    assertPreserved(saved);
    await undo(); await expect(target).toHaveValue(ids.destination);
    await redo(); await expect(target).toHaveValue(ids.alternate);
    assertPreserved(await save());
    await screenshot('02-preserved-legacy-jump');
  });

  await check('共享跳转和入口跳转不被合并，编辑共享来源不改写共享节点', async () => {
    await expect(moduleCard(ids.sharedJump)).toHaveCount(1);
    await expect(moduleCard(ids.entryJump)).toHaveCount(1);
    const target = continuationTarget(ids.shared);
    await expect(target).toHaveValue(ids.sharedJump);
    await setTarget(target, ids.alternate);
    const changed = await save();
    assert.equal(passage(changed, ids.shared).next, ids.alternate);
    assert.deepEqual(storyNode(changed, ids.sharedJump), storyNode(baseline, ids.sharedJump));
    assert.deepEqual(storyNode(changed, ids.sharedReader), storyNode(baseline, ids.sharedReader));
    assert.deepEqual(storyNode(changed, ids.entryJump), storyNode(baseline, ids.entryJump));
    assert.equal(changed.entryId, ids.entryJump);
    await undo(); await expect(target).toHaveValue(ids.sharedJump);
    assertPreserved(await save());
  });

  await check('选择、条件、参数、调用、返回、互动、小游戏及结束均在页内展开', async () => {
    const checked: string[] = [];
    for (const id of [ids.sharedReader, ids.condition, ids.assignment, ids.call, ids.return, ids.interaction, ids.minigame, ids.end, ids.entryJump, ids.sharedJump]) {
      const panel = await openModuleFields(id);
      await expect(panel.locator('.inspector')).toBeVisible();
      assert.equal(await panel.locator('.inspector').evaluate(element => !!element.closest('.passage-section')), true);
      await panel.getByRole('button', { name: '收起设置', exact: true }).click();
      await expect(panel).toHaveCount(0);
      checked.push(id);
    }
    const choice = await openModuleFields(ids.sharedReader);
    const prompt = choice.getByRole('textbox', { name: '选择提示', exact: true });
    await prompt.fill('确认沿岸路线');
    const saved = await save(), selected = storyNode(saved, ids.sharedReader);
    assert.ok(selected.kind === 'choice'); assert.equal(selected.prompt, '确认沿岸路线');
    await undo(); await expect(prompt).toHaveValue('选择路线');
    await redo(); await expect(prompt).toHaveValue('确认沿岸路线');
    await undo(); await expect(prompt).toHaveValue('选择路线');
    await noModal(); assertPreserved(await save());
    report.evidence.inlineModuleKinds = checked.map(id => storyNode(baseline, id).kind);
    await screenshot('03-inline-choice-content');
  });

  await check('保存正常退出重开后，正文、合并显示和所有节点身份保持一致', async () => {
    await textInput().click();
    await previewSecond(inlineStoryEditedWords);
    const saved = await save(); assertPreserved(saved);
    await fs.copyFile(projectFile, path.join(output, 'saved-project.json'));
    const savedHash = digest(await fs.readFile(projectFile));
    await close(); await launch();
    await expect(page.getByRole('group', { name: '剧本编辑模式' }).getByRole('button', { name: '模块编辑', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(textInput()).toHaveValue(inlineStoryEditedWords);
    await expect(moduleCard(ids.legacyJump)).toHaveCount(0);
    await expect(moduleCard(ids.sharedJump)).toHaveCount(1);
    await expect(moduleCard(ids.entryJump)).toHaveCount(1);
    report.evidence.reopenedInitialPreviewKey = await preview().getAttribute('data-preview-key');
    await textInput().click();
    await previewSecond(inlineStoryEditedWords);
    await expect(page.locator('.dirty-dot')).toHaveCount(0);
    assert.equal(digest(await fs.readFile(projectFile)), savedHash);
    assertPreserved(await read());
    report.evidence.savedProjectSha256 = savedHash;
    await screenshot('04-reopened-inline-story');
  });

  await check('最终保存数据生成真实剧情路线，旧跳转标签及场景参数保留', async () => {
    const saved = await read(), actual = compileProject(saved), wanted = compileProject(expected);
    assert.deepEqual(actual.diagnostics.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(wanted.diagnostics.filter(issue => issue.severity === 'error'), []);
    assert.deepEqual(actual.files, wanted.files);
    const story = actual.files['game/story.rpy'];
    assert.ok(story);
    assert.ok(nodeProgram(story, ids.entryJump).includes(`jump vn_node_${ids.plain}`));
    assert.ok(nodeProgram(story, ids.plain).includes(`jump vn_node_${ids.destination}`));
    assert.ok(nodeProgram(story, ids.plain).includes('vn_flow_transition_queue({"mode": "dissolve", "duration": 0.35}'));
    assert.ok(nodeProgram(story, ids.legacy).includes(`jump vn_node_${ids.legacyJump}`));
    assert.ok(nodeProgram(story, ids.legacyJump).includes(`jump vn_node_${ids.alternate}`));
    assert.ok(nodeProgram(story, ids.legacyJump).includes('"parameters": {"direction": "海边", "count": 3}'));
    assert.ok(nodeProgram(story, ids.shared).includes(`jump vn_node_${ids.sharedJump}`));
    assert.ok(nodeProgram(story, ids.sharedReader).includes(`jump vn_node_${ids.sharedJump}`));
    assert.ok(nodeProgram(story, ids.sharedJump).includes(`jump vn_node_${ids.destination}`));
    for (const node of baseline.nodes) assert.ok(story.includes(`label vn_node_${node.id}:`), `编译时丢失原节点 ${node.id}`);
    for (const line of passage(baseline, ids.plain).lines) assert.ok(Object.values(actual.sourceMap).some(location => location.nodeId === ids.plain && location.lineId === line.id));
    await fs.writeFile(path.join(output, 'generated-story.rpy'), story);
    report.evidence.compilation = { storySha256: digest(story), files: Object.keys(actual.files).length, unchangedNodeIds: baseline.nodes.map(node => node.id), exactExpectedFiles: true,
      routes: [[ids.entryJump, ids.plain, ids.destination], [ids.legacy, ids.legacyJump, ids.alternate], [ids.shared, ids.sharedJump, ids.destination], [ids.sharedReader, ids.sharedJump, ids.destination]] };
  });
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  failure = error; report.status = 'failed';
  report.errors.push(error instanceof Error ? error.stack ?? error.message : String(error));
  console.error(`失败：${report.phase}`, error);
  await fs.copyFile(projectFile, path.join(output, 'last-saved-project.json')).catch(copyError => report.errors.push(`保存失败现场：${String(copyError)}`));
  if (app) await screenshot('failure').catch(captureError => report.errors.push(`捕获失败画面：${String(captureError)}`));
} finally {
  try { await close(); } catch (error) { failure ??= error; report.errors.push(`关闭验收进程：${String(error)}`); }
  try {
    assert.ok(!app && report.processes.every(process => process.exited), '验收进程尚未退出，暂保留它的隔离目录。');
    report.cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']);
    assert.deepEqual(report.cleanup.errors, []);
  } catch (error) { failure ??= error; report.errors.push(`清理本轮目录：${String(error)}`); }
  if (failure) report.status = 'failed';
  await writeReport();
  console.log(`${report.status === 'passed' ? '通过' : '失败'}：${path.join(output, 'report.json')}`);
}
if (failure) process.exitCode = 1;
