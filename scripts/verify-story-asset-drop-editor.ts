import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, projectSchema } from '../src/core/model';
import { projectToText } from '../src/core/text-script';
import { currentScriptText } from '../src/core/script-text';
import { saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';
import { storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';

assert.ok(!process.env.VNS_INSTALLED_EXE, 'Use the isolated source build.');
assert.deepEqual(process.argv.slice(2), []);
const root = path.resolve('.');
const output = path.join(root, 'artifacts', 'story-asset-drop-2026-11-27', 'run-' + randomUUID().slice(0, 12));
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile');
const projectFile = path.join(fixture, 'project.vns.json');
const project = createProject('拖入台词素材验收');
project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
project.assets = [
  { id: 'drop_voice', name: '新对白音频', kind: 'audio', category: 'voice', path: 'assets/voice.wav' },
  { id: 'prior_voice', name: '保留的对白音频', kind: 'audio', category: 'voice', path: 'assets/prior.wav' },
  { id: 'drop_bg', name: '新背景图', kind: 'image', category: 'scene', path: 'assets/bg.png' },
];
const duplicate = '灯还亮着。'.repeat(26);
project.nodes = [{ kind: 'passage', id: 'drop_passage', name: '灯塔', sceneId: project.scenes[0].id, x: 40, y: 50, lines: [
  { id: 'drop_first', text: duplicate, voiceId: 'prior_voice', actions: [] },
  ...Array.from({ length: 55 }, (_, index) => ({ id: `filler_${index}`, text: '段内背景文字 ' + index, actions: [] })),
  { id: 'drop_second', text: duplicate, actions: [{ kind: 'pause', seconds: .13 }] },
] }];
project.entryId = 'drop_passage';
project.scriptText = currentScriptText(projectToText(project));

let app: ElectronApplication | undefined, page: Page | undefined, failure: unknown;
const checks: string[] = [], pageErrors: string[] = [];
let phase = '准备隔离工程', exited = false;
const report = () => fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: failure ? 'failed' : 'passed', phase, checks, pageErrors, exited, error: failure instanceof Error ? failure.stack : failure }, null, 2));
const input = () => page!.getByRole('textbox', { name: '中文文本剧本', exact: true });
const dialog = () => page!.getByRole('dialog', { name: '将素材添加到台词' });
const dock = () => page!.locator('.content-browser.content-dock');
const button = (name: string) => page!.getByRole('button', { name, exact: true });
const screenshot = async (name: string) => {
  const base64 = await app!.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(path.join(output, name + '.png'), Buffer.from(base64, 'base64'));
};

async function openDock() {
  if (!await dock().isVisible()) await page!.keyboard.press('Control+Space');
  await expect(dock()).toBeVisible();
  await dock().getByLabel('资源显示范围', { exact: true }).selectOption('all');
}

async function locateLastDuplicate() {
  const row = (await input().inputValue()).split('\n').lastIndexOf(`旁白：${duplicate}`) + 1;
  assert.ok(row > 0);
  await input().evaluate((element, value) => {
    const textarea = element as HTMLTextAreaElement;
    const at = textarea.value.lastIndexOf(`旁白：${value}`);
    textarea.focus(); textarea.setSelectionRange(at, at);
    textarea.scrollTop = textarea.scrollHeight;
    textarea.dispatchEvent(new Event('scroll'));
  }, duplicate);
  const highlight = page!.locator(`[data-text-row="${row}"]`);
  await expect(highlight).toBeVisible();
  return { row, highlight };
}

async function drop(name: string, id: string, wrapped = false) {
  await openDock();
  await dock().getByLabel('搜索资源和蓝图', { exact: true }).fill(name);
  const tile = dock().locator(`[data-content-key="asset:${id}"]`);
  await expect(tile).toBeVisible();
  const target = await locateLastDuplicate();
  const textBox = await input().boundingBox(), tileBox = await tile.boundingBox(), rowBox = await target.highlight.boundingBox();
  assert.ok(tileBox && textBox && rowBox);
  const overlapStart = Math.max(rowBox.y, textBox.y), overlapEnd = Math.min(rowBox.y + rowBox.height, textBox.y + textBox.height);
  assert.ok(overlapEnd > overlapStart + 2);
  const from = { x: tileBox.x + tileBox.width / 2, y: tileBox.y + tileBox.height / 2 };
  const to = { x: textBox.x + Math.min(textBox.width / 2, 100), y: wrapped ? overlapEnd - 4 : (overlapStart + overlapEnd) / 2 };
  await page!.mouse.move(from.x, from.y); await page!.mouse.down();
  await page!.mouse.move(from.x + 10, from.y - 14, { steps: 6 });
  await page!.mouse.move(to.x, to.y, { steps: 24 });
  await page!.mouse.move(to.x + 1, to.y);
  try { await expect(page!.locator('.text-code-surface')).toHaveAttribute('data-story-asset-drop-line', String(target.row), { timeout: 4000 }); }
  finally { await page!.mouse.up(); }
  await expect(dialog()).toBeVisible();
  await expect(dialog()).toContainText(`第 ${target.row} 行`);
}

try {
  await fs.mkdir(path.join(fixture, 'assets'), { recursive: true });
  await fs.writeFile(path.join(fixture, 'assets', 'voice.wav'), storyFlowVoiceWav());
  await fs.writeFile(path.join(fixture, 'assets', 'prior.wav'), storyFlowVoiceWav());
  const image = new PNG({ width: 16, height: 9 });
  image.data.fill(160);
  await fs.writeFile(path.join(fixture, 'assets', 'bg.png'), PNG.sync.write(image));
  await saveProject(projectFile, project);
  app = await launchDesktopFixture({ root, projectFile, profile });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => pageErrors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1600, 1000); window.focus(); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
  assert.equal(path.resolve(fileURLToPath(page.url())), path.join(root, 'dist', 'index.html'));
  if (!await input().isVisible()) await button('文本编辑').click();

  phase = '合法未保存草稿、自动换行和滚动';
  const source = await input().inputValue();
  const draft = source.replace('段内背景文字 4', '未保存草稿第 4 行');
  assert.notEqual(draft, source);
  await input().fill(draft);
  await button('自动换行').click();
  await expect(button('自动换行')).toHaveAttribute('aria-pressed', 'true');
  await locateLastDuplicate();
  await drop('新对白音频', 'drop_voice', true);
  await expect(dialog().getByLabel('素材用途').locator('option')).toHaveCount(3);
  await screenshot('audio-options');
  await page.keyboard.press('Escape');
  await expect(dialog()).toHaveCount(0);
  await expect(input()).toHaveValue(draft);
  checks.push('Ctrl+空格、真实拖放、滚动及折行命中，Esc 取消不改草稿');

  phase = '重复台词配音及撤销重做';
  await drop('新对白音频', 'drop_voice', true);
  await dialog().getByRole('button', { name: '添加到台词' }).click();
  await expect(dialog()).toHaveCount(0);
  const voiced = await input().inputValue();
  assert.match(voiced, /@配音：新对白音频/);
  await button('撤销文本修改').click();
  await expect(input()).toHaveValue(draft);
  await button('重做文本修改').click();
  await expect(input()).toHaveValue(voiced);
  checks.push('只给第二个重复台词设置配音，一步撤销、一步重做');

  phase = '图片默认背景，选择同句覆盖';
  await drop('新背景图', 'drop_bg', true);
  await expect(dialog().getByLabel('素材用途').locator('option').first()).toHaveText('设为背景');
  await dialog().getByLabel('素材用途').selectOption({ label: '添加覆盖图片（仅本句）' });
  await screenshot('overlay-choice');
  await dialog().getByRole('button', { name: '添加到台词' }).click();
  await expect(dialog()).toHaveCount(0);
  checks.push('图片根据类别默认背景，可明确改为仅本句覆盖');

  phase = '跨项目身份冲突拦截';
  const beforeRejected = await input().inputValue();
  const { highlight } = await locateLastDuplicate();
  const rowBox = await highlight.boundingBox(), inputBox = await input().boundingBox();
  assert.ok(rowBox && inputBox);
  await input().evaluate((element, { clientX, clientY }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('application/vnd.vns.story-asset', JSON.stringify({ session: 'other-project', assetId: 'drop_voice' }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer, clientX, clientY }));
  }, { clientX: inputBox.x + 40, clientY: rowBox.y + rowBox.height / 2 });
  await expect(page.locator('.status-message')).toContainText('不能拖入其他作品的素材');
  await expect(dialog()).toHaveCount(0);
  await expect(input()).toHaveValue(beforeRejected);
  checks.push('模拟跨作品负样本：同素材 ID 也拒绝且不修改内容');

  phase = '保存项目语义核对';
  await button('保存工程').click();
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const saved = projectSchema.parse(JSON.parse(await fs.readFile(projectFile, 'utf8')));
  const passage = saved.nodes.find(node => node.id === 'drop_passage');
  assert.ok(passage?.kind === 'passage');
  assert.equal(passage.lines.find(line => line.id === 'drop_first')?.voiceId, 'prior_voice');
  const edited = passage.lines.find(line => line.id === 'drop_second');
  assert.equal(edited?.voiceId, 'drop_voice');
  assert.deepEqual(edited?.actions[0], { kind: 'pause', seconds: .13 });
  assert.ok(edited?.actions.some(action => action.kind === 'visual' && action.assetId === 'drop_bg' && action.lifetime === 'line'));
  assert.equal(passage.lines.find(line => line.id === 'filler_4')?.text, '未保存草稿第 4 行');
  await fs.copyFile(projectFile, path.join(output, 'saved-project.json'));
  checks.push('保存后保留原配音及原动作，目标台词的配音与图片正确');
  assert.deepEqual(pageErrors, []);
} catch (error) {
  failure = error;
  console.error(phase, error);
  if (app) await screenshot('failure').catch(() => undefined);
} finally {
  try {
    if (app) {
      const child = app.process();
      await app.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.close(); }).catch(() => undefined);
      try { await expect.poll(() => child.exitCode !== null || child.signalCode !== null, { timeout: 12000 }).toBe(true); }
      finally { if (child.exitCode === null && child.signalCode === null) await app.close(); exited = child.exitCode !== null || child.signalCode !== null; }
      assert.equal(child.exitCode, 0);
    }
  } catch (error) { failure ??= error; }
  try {
    if (!app || exited) assert.deepEqual((await cleanVerificationDirectories(output, ['fixture', 'profile'])).errors, []);
  } catch (error) { failure ??= error; }
  await report();
}
if (failure) process.exitCode = 1;
else console.log('通过：' + path.join(output, 'report.json'));
