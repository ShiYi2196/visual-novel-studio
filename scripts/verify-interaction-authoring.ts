import { openStoryMode } from './lib/story-workspace';
import { createUiDesignObject, editUiDesignMember, saveWorkbenchProject } from './lib/ui-design-controls';
import { openDisclosureAncestors } from './lib/ui-disclosures';
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newNode, projectSchema, type NodeKind } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'artifacts', 'interaction-authoring-verification', new Date().toISOString().replaceAll(':', '-'));
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-ia-'));
const projectDir = path.join(work, 'project');
const projectFile = path.join(projectDir, 'project.vns.json');
const userData = path.join(work, 'profile');
const checks: string[] = [];
const errors: string[] = [];
const phases: { phase: string; at: string }[] = [];
const report: Record<string, unknown> = { passed: false, output, work, projectFile, checks, errors, phases, scope: '真实编辑器交互创作、保存与重开，仅代答系统对话框。' };
let phase = 'prepare';
let app: ElectronApplication | undefined;
let page: Page | undefined;
const setPhase = (next: string) => { phase = next; phases.push({ phase, at: new Date().toISOString() }); console.log(phase); };
const hash = async (file: string) => createHash('sha256').update(await fs.readFile(file)).digest('hex');
const inspector = () => page!.locator('.inspector');
const field = (label: string, scope: Locator = inspector()) => scope.getByLabel(label, { exact: true });
const action = (name: string, scope: Locator = inspector()) => scope.locator('.action-editor').filter({ has: page!.locator('.action-editor-header > strong').filter({ hasText: new RegExp(`^(?:\\d+\\. )?${name}$`) }) });
const selectNode = async (name: string) => { await page!.locator('.tree-node').filter({ has: page!.getByText(name, { exact: true }) }).click(); };
const selectTarget = async (label: string, name: string, scope: Locator = inspector()) => { await field(label, scope).selectOption({ label: name }); };
async function addNode(kind: NodeKind, name: string) {
  await page!.getByLabel('添加剧情节点', { exact: true }).selectOption(kind);
  await field('名称').fill(name);
}
async function save() {
  await saveWorkbenchProject(page!, 15_000);
  return (await loadProject(projectFile, undefined, null)).project;
}
async function capture(name: string) { await page!.screenshot({ path: path.join(output, `${name}.png`) }); }

await fs.mkdir(output, { recursive: true });
try {
  setPhase('从示例副本打开已有玩法节点');
  const example = path.join(root, 'resources', 'example');
  const sourceFile = path.join(example, 'project.vns.json'), sourceHash = await hash(sourceFile);
  await fs.cp(example, projectDir, { recursive: true });
  const original = projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
  for (const [template, name] of [['password', '作者密码锁'], ['timedClicks', '作者限时点击']] as const) {
    const node = newNode('minigame', original.scenes[0].id);
    assert.ok(node.kind === 'minigame');
    original.nodes.push({ ...node, template, name, title: name, prompt: name, password: '1234' });
  }
  original.scriptText = currentScriptText(projectToText(original));
  await fs.writeFile(projectFile, JSON.stringify(original));
  const env: Record<string, string> = Object.fromEntries(Object.entries({ ...process.env, VNS_USER_DATA: userData, VNS_PROJECT_PATH: projectFile }).filter((entry): entry is [string, string] => entry[1] !== undefined));
  delete env.VNS_DEV_URL; delete env.VNS_TEST_ROOT;
  app = await electron.launch({ executablePath: require('electron'), args: [root], cwd: root, env: { ...env, VNS_TEST_DISCARD_ON_CLOSE: '1' } });
  page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await expect(page.locator('.project-title strong')).toHaveText(original.name);
  await app.evaluate(({ dialog }, data) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: data.projectFile });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [data.projectFile] });
  }, { projectFile });

  setPhase('author two animation keyframes, camera and a reusable effect through visible controls');
  await openStoryMode(page, 'script');
  await selectNode('雨停了');
  const opening = page.locator('#node-opening');
  await opening.getByLabel('第1行对白', { exact: true }).fill('演出已就绪，开始互动。');
  await action('显示角色').getByLabel('横向位置 %', { exact: true }).fill('45');
  await action('显示角色').getByLabel('缩放 %', { exact: true }).fill('70');
  await action('显示角色').getByLabel('角色过渡 · 入场过渡', { exact: true }).selectOption('none');
  await action('切换背景').getByLabel('转场', { exact: true }).selectOption('none');
  await page.getByLabel('添加演出动作', { exact: true }).selectOption('animate');
  const animation = action('角色动画');
  await animation.getByLabel('完成动画后继续', { exact: true }).check();
  for (const [index, x, scale, rotation, opacity, duration] of [[0, 45, 70, 0, 100, 0.1], [1, 60, 75, 4, 90, 0.2]]) {
    await animation.getByLabel('横向位置 %', { exact: true }).nth(index).fill(String(x));
    await animation.getByLabel('缩放 %', { exact: true }).nth(index).fill(String(scale));
    await animation.getByLabel('旋转 度', { exact: true }).nth(index).fill(String(rotation));
    await animation.getByLabel('不透明度 %', { exact: true }).nth(index).fill(String(opacity));
    await animation.getByLabel('到达时长 秒', { exact: true }).nth(index).fill(String(duration));
  }
  await page.getByLabel('添加演出动作', { exact: true }).selectOption('camera');
  const camera = action('镜头');
  await camera.getByLabel('横向偏移 %', { exact: true }).fill('3');
  await camera.getByLabel('镜头缩放 %', { exact: true }).fill('112');
  await camera.getByLabel('运动时长 秒', { exact: true }).fill('0.2');
  await camera.getByLabel('完成运动后继续', { exact: true }).check();
  await capture('01-authored-animation-camera');
  await inspector().getByRole('button', { name: '保存为效果', exact: true }).click();
  await field('新效果名称').fill('作者共享演出');
  await inspector().getByRole('button', { name: '保存效果', exact: true }).click();
  await opening.getByLabel('第2行对白', { exact: true }).fill('共享演出第二次调用。');
  await page.getByLabel('添加演出动作', { exact: true }).selectOption('effect');
  await field('效果实例').selectOption({ label: '作者共享演出' });
  await page.getByRole('button', { name: '管理效果', exact: true }).click();
  const manager = page.getByRole('dialog', { name: '管理效果', exact: true });
  await manager.getByLabel('效果名称', { exact: true }).fill('共享入场镜头');
  await manager.getByLabel('镜头缩放 %', { exact: true }).fill('108');
  await expect(manager.locator('.effect-manager-references li')).toHaveCount(2);
  await capture('02-authored-shared-effect');
  await manager.getByRole('button', { name: '保存修改', exact: true }).click();
  checks.push('Edited two character keyframes and camera parameters through forms; captured the action group as one shared effect, referenced it on two lines, then changed the shared camera zoom through the effect manager.');

  setPhase('author hotspot, password, timed-click configuration and all exits through visible controls');
  await openStoryMode(page, 'text');
  const endingSource = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  for (const [name, text] of [['作者成功', '作者配置的互动成功。'], ['作者失败', '作者配置的互动失败。'], ['作者取消', '作者配置的互动已取消。']]) {
    await endingSource.fill((await endingSource.inputValue()) + `\n# 段落：${name}\n@结局演出：文字=${JSON.stringify(text)}\n@独立演出：${name}\n@返回标题界面\n`);
  }
  await openStoryMode(page, 'script');
  await addNode('interaction', '作者点击互动');
  await field('互动提示').fill('点击小雨继续');
  await field('超时秒数（0 为不限时）').fill('3');
  await field('区域名称').fill('小雨入口');
  await field('关联角色').selectOption({ label: '小雨' });
  await field('左侧位置 %').fill('45');
  await field('顶部位置 %').fill('20');
  await field('区域宽度 %').fill('30');
  await field('区域高度 %').fill('45');
  await inspector().getByRole('button', { name: '添加互动区域', exact: true }).click();
  const sceneRegion = inspector().locator('.choice-editor').nth(1);
  await field('区域名称', sceneRegion).fill('查看校门');
  await field('关联角色', sceneRegion).selectOption('');
  await field('左侧位置 %', sceneRegion).fill('5');
  await field('顶部位置 %', sceneRegion).fill('20');
  await field('区域宽度 %', sceneRegion).fill('25');
  await field('区域高度 %', sceneRegion).fill('40');
  await selectNode('作者密码锁');
  await field('小游戏标题').fill('归来的口令');
  await field('小游戏提示').fill('请输入中文口令');
  await field('正确密码').fill('归来');
  await field('允许尝试次数').fill('2');
  await capture('03-authored-password');
  await selectNode('作者限时点击');
  await field('小游戏标题').fill('完成三次点击');
  await field('小游戏提示').fill('三秒内完成三次点击');
  await field('目标点击次数').fill('3');
  await field('限时秒数').fill('3');
  for (const [name, target] of [['作者密码锁', '作者限时点击'], ['作者限时点击', '作者成功']]) {
    await selectNode(name);
    await selectTarget('成功后前往', target);
    await selectTarget('失败后前往', '作者失败');
    await selectTarget('取消后前往', '作者取消');
  }
  await selectNode('作者点击互动');
  for (const index of [0, 1]) await selectTarget('点击后前往', '作者密码锁', inspector().locator('.choice-editor').nth(index));
  await selectTarget('超时后前往', '作者失败');
  await selectTarget('取消后前往', '作者取消');
  await capture('04-authored-hotspot');
  await selectNode('雨停了');
  await selectTarget('接下来', '作者点击互动');
  checks.push('Created separate character-linked and scene-only hotspots, Chinese password, timed-click game and three endings; connected success, failure, cancel and timeout ports through their visible selectors.');

  setPhase('author a Chinese title-page component, save and reload the same project');
  await page.locator('[data-workspace-tab="ui"]').click();
  await page.getByLabel('设计页面', { exact: true }).selectOption('main');
  const titleObject = await createUiDesignObject(page, 'text');
  const units = page.getByLabel('位置尺寸单位', { exact: true });
  await openDisclosureAncestors(units);
  await units.selectOption('percent');
  await page.getByLabel('横向位置 %', { exact: true }).fill('6');
  await page.getByLabel('纵向位置 %', { exact: true }).fill('30');
  await page.getByLabel('宽度 %', { exact: true }).fill('40');
  const titleText = await editUiDesignMember(page, titleObject, { name: '文字', group: 'content' });
  await page.getByLabel('文字', { exact: true }).fill('互动作者验收');
  await capture('05-authored-title');
  const authored = await save();
  assert.deepEqual(validateProject(authored).filter(issue => issue.severity === 'error'), []);
  const effect = authored.effects.find(item => item.name === '共享入场镜头')!;
  assert.ok(effect.actions?.some(item => item.kind === 'animate' && item.keyframes.length === 2 && item.keyframes[1].x === 0.6));
  assert.ok(effect.actions?.some(item => item.kind === 'camera' && item.zoom === 1.08 && item.wait));
  const authoredOpening = authored.nodes.find(node => node.id === 'opening');
  assert.ok(authoredOpening?.kind === 'passage' && authoredOpening.lines.every(line => line.actions.some(item => item.kind === 'effect' && item.effectId === effect.id)));
  assert.equal(authored.nodes.filter(node => node.kind === 'interaction').length, 1);
  const authoredHotspot = authored.nodes.find(node => node.kind === 'interaction');
  assert.ok(authoredHotspot?.kind === 'interaction' && authoredHotspot.hotspots.length === 2 && authoredHotspot.hotspots.some(item => item.characterId) && authoredHotspot.hotspots.some(item => !item.characterId));
  assert.equal(authored.nodes.filter(node => node.kind === 'minigame').length, 2);
  assert.equal(authored.ui.components.find(component => component.id === titleText)?.text, '互动作者验收');
  for (const name of ['作者成功', '作者失败', '作者取消']) {
    assert.ok(authored.nodes.some(node => node.kind === 'passage' && node.name === name), '缺少结局段落 ' + name);
  }
  for (const [name, destination] of [['作者密码锁', '作者限时点击'], ['作者限时点击', '作者成功']]) {
    const minigame = authored.nodes.find(node => node.name === name);
    assert.ok(minigame?.kind === 'minigame');
    const links = [minigame.success, minigame.failure, minigame.cancel];
    assert.deepEqual(links.map(id => authored.nodes.find(node => node.id === id)?.name), [destination, '作者失败', '作者取消']);
  }
  const snapshot = path.join(output, 'ui-authored-project.vns.json');
  await fs.copyFile(projectFile, snapshot);
  const snapshotHash = await hash(snapshot);
  Object.assign(report, { snapshot, snapshotSha256: snapshotHash, authored: { projectId: authored.id, nodes: authored.nodes.length, effectId: effect.id, uiComponents: authored.ui.components.length } });
  await page.reload();
  await expect(page.locator('.project-title strong')).toHaveText(authored.name);
  assert.deepEqual((await loadProject(projectFile, undefined, null)).project, authored);
  checks.push('Authored a Chinese title-page text component, saved via native IPC, copied the exact saved snapshot for evidence, and reloaded it without changing project data.');

  await app.close(); app = undefined; page = undefined;
  assert.equal(await hash(projectFile), snapshotHash);
  assert.equal(await hash(sourceFile), sourceHash);
  assert.deepEqual(errors, []);
  checks.push('确认重开前后工程快照及示例源文件哈希不变。');
  Object.assign(report, { passed: true, snapshotUnchanged: true, sourceUnchanged: true });
} catch (error) {
  report.error = String(error).slice(0, 5000);
  report.failedPhase = phase;
  if (page && !page.isClosed()) await capture('failure').catch(() => {});
  process.exitCode = 1;
} finally {
  if (app) await app.close();
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}
