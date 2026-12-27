import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { createProject } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { applyTextScript } from '../src/core/text-script';
import { isStandaloneNode } from '../src/core/standalone-performance';
import { timelineWrapperCall } from '../src/core/timeline-component';
import { loadProject, parseProject } from '../src/desktop/project-store';

const root = path.resolve('.'), output = path.join(root, 'artifacts/module-editing', new Date().toISOString().replaceAll(':', '-'));
const source = [
  '# 章节：第一章',
  '# 小章节：庭院',
  '@章节进入演出文字版：标题=酒醒城破，右侧字=副标题，时长=7',
  '@独立演出：第一章进入动画',
  '# 段落：相遇',
  '旁白：第一句',
  '旁白：第二句',
  '# 段落：离开',
  '旁白：离开庭院',
  '# 章节：第二章',
  '# 小章节：街道',
  '# 段落：后续',
  '旁白：第二章正文',
].join('\n');
const parsed = applyTextScript(createProject('模块交互验收'), source);
assert.deepEqual(parsed.issues, []);
const fixture = parseProject(parsed.project).project;
const chapter = fixture.nodes.find(node => node.name === '第一章进入动画');
assert.ok(isStandaloneNode(chapter));
const passage = fixture.nodes.find(node => node.name === '相遇');
assert.ok(passage?.kind === 'passage');
const chapterAction = chapter.lines[0].actions[0];
assert.ok(chapterAction?.kind === 'blueprint');
const chapterGraph = projectGraphs(fixture).find(graph => graph.id === chapterAction.blueprintId);
assert.ok(chapterGraph?.chapterVariant === 'text');
const titlePin = chapterGraph.exposedInputs.find(pin => pin.name === '标题');
const chapterTimeline = timelineWrapperCall(fixture, chapterGraph);
assert.ok(titlePin && chapterTimeline);

// Screenshots are evidence, not source assets: keep them outside the watched project.
const projectFile = path.join(output, 'project/project.vns.json');
let server: Awaited<ReturnType<typeof createServer>> | undefined, devUrl: string | undefined;
let app: ElectronApplication | undefined, page: Page | undefined;
const errors: string[] = [], checks: string[] = [];
const launch = async () => {
  app = await launchDesktopFixture({ root, profile: path.join(output, 'profile'), projectFile, devUrl });
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow, screen }) => { const win = BrowserWindow.getAllWindows()[0], display = screen.getAllDisplays().find(display => display.id !== screen.getPrimaryDisplay().id) ?? screen.getPrimaryDisplay(); win.setBounds({ x: display.workArea.x, y: display.workArea.y, width: Math.min(1480, display.workArea.width), height: Math.min(940, display.workArea.height) }); });
  await expect(page.locator('.project-title strong')).toHaveText(fixture.name, { timeout: 45_000 });
};
const menu = (name: string) => page!.getByRole('menuitem', { name, exact: true });
const tabOrder = () => page!.locator('[data-workspace-tab]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-workspace-tab')));
await fs.mkdir(output, { recursive: true });
try {
  await fs.mkdir(path.dirname(projectFile), { recursive: true });
  await fs.writeFile(projectFile, JSON.stringify(fixture));
  if (!process.env.VNS_VERIFY_BUILT) {
    server = await createServer({ root, server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/artifacts/**', '**/resources/**'] } } });
    await server.listen();
    const address = server.httpServer?.address();
    assert.ok(address && typeof address !== 'string');
    devUrl = 'http://127.0.0.1:' + address.port;
  }
  await launch(); await openStoryMode(page!, 'script');
  await page!.locator('.story-directory').getByText('庭院', { exact: true }).click();
  const module = page!.locator('#node-' + chapter.id), dialogue = page!.locator('#node-' + passage.id);
  const titleOverride = module.getByRole('checkbox', { name: '单独设置标题', exact: true });
  const title = module.getByLabel('标题', { exact: true });
  await expect(module).toHaveAttribute('data-node-kind', 'standalone');
  await expect(module.getByRole('button', { name: '独立演出属性', exact: true })).toHaveCount(0);
  await module.locator('.passage-header').dblclick();
  await page!.getByLabel('模块名称', { exact: true }).fill('开场动画');
  await page!.getByLabel('模块名称', { exact: true }).press('Enter');
  await expect(module.locator('.passage-header')).toHaveText('开场动画');
  await module.getByRole('button', { name: '收起模块', exact: true }).click();
  await expect(module.locator('.module-body')).toBeHidden();
  await module.getByRole('button', { name: '展开模块', exact: true }).click();
  await expect(titleOverride).toBeChecked();
  await expect(title).toHaveValue('酒醒城破');
  await titleOverride.uncheck();
  await expect(title).toBeDisabled();
  await titleOverride.check();
  await title.fill('修改后的章名');
  await title.press('Tab');
  await expect(title).toHaveValue('修改后的章名');
  await page!.screenshot({ path: path.join(output, '01-module-parameters.png') });
  checks.push('模块仅显示名字，可双击改名、折叠；章节文字可直接编辑');
  await dialogue.locator('.passage-header').click({ button: 'right' });
  await menu('在上方添加剧情模块').click();
  const added = page!.locator('.passage-section').filter({ has: page!.locator('.passage-header', { hasText: '新的剧情' }) });
  await expect(added).toHaveCount(1);
  const addedId = (await added.getAttribute('id'))!.slice(5);
  const order = await page!.locator('.passage-section').evaluateAll(nodes => nodes.map(node => node.id));
  assert.equal(order[order.indexOf('node-' + passage.id) - 1], 'node-' + addedId);
  await added.locator('.passage-header').click({ button: 'right' }); await menu('复制模块').click();
  await dialogue.locator('.passage-header').click({ button: 'right' }); await menu('粘贴到模块下方').click();
  await expect(page!.locator('.passage-header').filter({ hasText: '新的剧情' })).toHaveCount(2);
  await page!.locator('#node-' + addedId).locator('.passage-header').click({ button: 'right' }); await menu('剪切模块').click();
  await expect(page!.locator('#node-' + addedId)).toHaveCount(0);
  await dialogue.locator('.passage-header').click({ button: 'right' }); await menu('粘贴到模块上方').click();
  await expect(page!.locator('.passage-header').filter({ hasText: '新的剧情' })).toHaveCount(2);
  await page!.locator('.passage-header').filter({ hasText: '新的剧情' }).first().click({ button: 'right' }); await menu('删除模块').click();
  await expect(page!.locator('.passage-header').filter({ hasText: '新的剧情' })).toHaveCount(1);
  checks.push('模块上方添加、上下粘贴、复制、剪切、删除正常');
  await dialogue.locator('.story-line').first().click({ button: 'right' }); await menu('在上方插入新台词').click();
  await expect(dialogue.locator('.story-line')).toHaveCount(3);
  await dialogue.locator('.story-line').last().click({ button: 'right' }); await menu('在下方插入新台词').click();
  await expect(dialogue.locator('.story-line')).toHaveCount(4);
  await page!.getByRole('button', { name: '添加模块', exact: true }).click(); await menu('添加独立演出模块').click();
  await expect(page!.locator('.passage-section').last().locator('.passage-header')).toHaveText('新的独立演出');
  checks.push('台词上下插入和列表底部添加正常');
  await openStoryMode(page!, 'text');
  const input = page!.getByLabel('中文文本剧本', { exact: true });
  await expect(input).toHaveValue(/@独立演出：开场动画/);
  await expect(input).toHaveValue(/修改后的章名/);
  const unfoldedText = await input.inputValue();
  await input.press('Control+Home');
  await page!.getByRole('button', { name: '折叠相遇', exact: true }).click();
  await expect(input).not.toHaveValue(/第一句/);
  await page!.getByRole('button', { name: '展开相遇', exact: true }).click();
  await expect(input).toHaveValue(/第一句/);
  await page!.getByRole('button', { name: '折叠庭院', exact: true }).click();
  await expect(input).not.toHaveValue(/离开庭院/);
  await page!.getByRole('button', { name: '展开庭院', exact: true }).click();
  await page!.getByRole('button', { name: '折叠第一章', exact: true }).click();
  await expect(input).not.toHaveValue(/修改后的章名/);
  await expect(input).toHaveValue(/^# 章节：第一章\s*$/);
  await page!.screenshot({ path: path.join(output, '02-text-folding.png') });
  await page!.getByRole('button', { name: '展开第一章', exact: true }).click();
  await expect(input).toHaveValue(unfoldedText);
  const directory = page!.locator('.story-directory');
  await directory.getByText('街道', { exact: true }).click();
  await expect(input).toHaveValue(/第二章正文/);
  await expect(input).not.toHaveValue(/修改后的章名/);
  await openStoryMode(page!, 'script');
  await directory.getByText('街道', { exact: true }).click();
  await page!.locator('.dialogue-input:visible').first().click();
  const shortcuts = page!.getByRole('region', { name: '本句快捷操作' });
  await shortcuts.getByRole('button', { name: '常驻画布', exact: true }).click();
  await expect(shortcuts.getByRole('button', { name: '新建空白画布' })).toBeVisible();
  await openStoryMode(page!, 'text');
  await expect(shortcuts).toHaveCount(0);
  await directory.getByText('庭院', { exact: true }).click();
  await expect(input).toHaveValue(unfoldedText);
  checks.push('文本分章显示，折叠恢复、跨章查看常驻画布和返回均保留各章原文');
  const tabs = page!.locator('[data-workspace-tab]');
  const [firstTab, secondTab, thirdTab, ...otherTabs] = await tabOrder();
  assert.ok(firstTab && secondTab && thirdTab);
  const first = await tabs.first().boundingBox(), third = await tabs.nth(2).boundingBox();
  assert.ok(first && third);
  await page!.mouse.move(first.x + first.width / 2, first.y + first.height / 2); await page!.mouse.down();
  try {
    await expect(tabs.first()).toHaveClass(/\btab-dragging\b/);
    await page!.mouse.move(third.x + third.width / 2, third.y + third.height / 2);
  } finally { await page!.mouse.up(); }
  const after = [secondTab, thirdTab, firstTab, ...otherTabs];
  await expect.poll(tabOrder).toEqual(after);
  await openStoryMode(page!, 'script');
  await page!.locator('.story-directory').getByText('庭院', { exact: true }).click();
  await expect(module.locator('.standalone-node-card > p')).toHaveCount(0);
  await expect(module.locator('.standalone-node-card > button')).toHaveCount(0);
  await module.locator('.action-editor-header').getByRole('button', { name: '编辑演出', exact: true }).click();
  const graphWorkspace = page!.getByRole('region', { name: '蓝图工作区', exact: true });
  await expect(graphWorkspace.getByLabel('蓝图资源', { exact: true })).toHaveValue('graph:' + chapterGraph.id);
  await graphWorkspace.locator('.react-flow__node[data-id="' + chapterTimeline.callNodeId + '"] .graph-node-title').dblclick({ position: { x: 12, y: 12 } });
  const timelineWorkspace = page!.getByRole('region', { name: '时间轴工作区', exact: true });
  await expect(timelineWorkspace.getByLabel('时间轴预设', { exact: true })).toHaveValue('graph:' + chapterTimeline.timelineId);
  const canvas = timelineWorkspace.getByLabel('时间轴画布', { exact: true });
  const chapterClip = canvas.locator('.timeline-clip[data-clip-kind="group"]');
  await expect(chapterClip).toBeVisible();
  await expect(chapterClip).toHaveAttribute('data-duration', '7');
  await expect(chapterClip).toHaveAttribute('title', /0\.00–7\.00 秒/);
  const fullHeight = timelineWorkspace.getByRole('button', { name: '属性栏通高', exact: true });
  await expect(fullHeight).toHaveAttribute('aria-pressed', 'false');
  await fullHeight.click();
  await expect(fullHeight).toHaveAttribute('aria-pressed', 'true');
  const [library, preview, tracks, inspector] = await Promise.all([
    timelineWorkspace.getByLabel('演出素材库', { exact: true }).boundingBox(),
    timelineWorkspace.locator('.timeline-preview').boundingBox(),
    canvas.boundingBox(),
    timelineWorkspace.locator('[data-dock-panel="inspector"]').boundingBox(),
  ]);
  assert.ok(library && preview && tracks && inspector);
  assert.ok(library.x + library.width <= preview.x + 1 && preview.x + preview.width <= inspector.x + 1);
  assert.ok(tracks.y >= preview.y + preview.height && inspector.height > preview.height && tracks.x + tracks.width <= inspector.x + 1);
  const divider = timelineWorkspace.getByRole('separator', { name: '调整预览与时间轴高度', exact: true });
  const box = await divider.boundingBox();
  assert.ok(box);
  await page!.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page!.mouse.down();
  await page!.mouse.move(box.x + box.width / 2, box.y - 75, { steps: 8 }); await page!.mouse.up();
  await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThan(tracks.height + 40);
  await chapterClip.click();
  await expect(chapterClip).toHaveAttribute('aria-pressed', 'true');
  await expect(timelineWorkspace.getByRole('region', { name: '演出片段参数', exact: true })).toBeVisible();
  const playhead = timelineWorkspace.getByRole('slider', { name: '时间轴播放头', exact: true });
  await playhead.press('Home');
  for (let step = 0; step < 3; step++) await playhead.press('Shift+ArrowRight');
  await expect(playhead).toHaveAttribute('aria-valuenow', '3');
  await expect(timelineWorkspace.locator('.preview-stage-frame')).toContainText('修改后的章名');
  await page!.screenshot({ path: path.join(output, '04-performance-layout.png') });
  checks.push('章节模块经蓝图进入对应的七秒时间轴，预览使用本次标题；素材、预览、时间轴和右侧属性布局正确，分隔线可拖动');
  await openStoryMode(page!, 'script');
  await expect(titleOverride).toBeChecked();
  await expect(title).toHaveValue('修改后的章名');
  const modeLabel = await titleOverride.locator('xpath=..').boundingBox();
  assert.ok(modeLabel && modeLabel.height <= 30, '参数勾选标签应保持单行，不能逐字竖排');
  await title.fill('本模块标题');
  await title.press('Tab');
  await page!.getByRole('button', { name: '保存工程', exact: true }).click(); await expect(page!.locator('.dirty-dot')).toHaveCount(0);
  const { project: saved, recovered } = await loadProject(projectFile, fixture.id, null);
  assert.equal(recovered, false);
  assert.deepEqual(saved.gameRuntime, fixture.gameRuntime);
  assert.ok(saved.scriptText?.content.includes('第二章正文'));
  const savedChapter = saved.nodes.find(node => node.id === chapter.id);
  assert.ok(isStandaloneNode(savedChapter));
  const savedAction = savedChapter.lines[0].actions[0];
  assert.ok(savedAction?.kind === 'blueprint');
  assert.equal(savedAction.blueprintId, chapterGraph.id);
  assert.equal(savedAction.inputs?.[titlePin.id], '本模块标题');
  assert.ok(saved.scriptText);
  const reparsed = applyTextScript(saved, saved.scriptText.content);
  assert.deepEqual(reparsed.issues, []);
  assert.deepEqual(JSON.parse(JSON.stringify(reparsed.project.nodes)), JSON.parse(JSON.stringify(saved.nodes)));
  await app!.close(); app = undefined; await launch();
  await expect.poll(tabOrder).toEqual(after);
  await openStoryMode(page!, 'script');
  await page!.locator('.story-directory').getByText('庭院', { exact: true }).click();
  const reopened = page!.locator('#node-' + chapter.id);
  await expect(reopened.locator('.passage-header')).toHaveText('开场动画');
  await expect(reopened.getByRole('checkbox', { name: '单独设置标题', exact: true })).toBeChecked();
  await expect(reopened.getByLabel('标题', { exact: true })).toHaveValue('本模块标题');
  await reopened.getByLabel('标题', { exact: true }).scrollIntoViewIfNeeded();
  checks.push('时间轴返回后仍可单独设置模块标题；保存重开保留参数、名称和标签顺序');
  assert.deepEqual(errors, []);
  await page!.screenshot({ path: path.join(output, '03-reopened.png') });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'passed', checks, errors }, null, 2));
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
  await fs.writeFile(path.join(output, 'failure.json'), JSON.stringify({ error: String(error), checks, errors }, null, 2));
  throw error;
} finally {
  try {
    await app?.close(); await server?.close();
  } finally {
    const cleanup = await cleanVerificationDirectories(output, ['project', 'profile']);
    assert.deepEqual(cleanup.errors, []);
    console.log(output);
  }
}
