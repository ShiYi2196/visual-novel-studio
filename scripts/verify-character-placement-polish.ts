import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { createProject } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

assert.ok(!process.env.VNS_INSTALLED_EXE, '请使用同轮源码编译的开发版。');
const root = path.resolve('.');
const evidence = path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/character-editor-polish-2026-12-01');
const output = path.join(evidence, 'editor', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const fixture = path.join(output, 'fixture'), profile = path.join(output, 'profile'), projectFile = path.join(fixture, 'project.vns.json');
const project = createProject('角色站位与构图界面验收');
project.width = 1280; project.height = 720;
project.assets = ['portrait', 'smile'].map(id => ({ id, name: id, kind: 'image', path: `${id}.svg`, width: 240, height: 420, visibleBounds: { x: 34, y: 20, width: 120, height: 380 } }));
project.characters = [{ id: 'hero', name: '主角', color: '#c98c72', defaultExpressionId: 'normal', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }, { id: 'smiling', name: '微笑', assetId: 'smile' }],
  displayPresets: [{ id: 'left', name: '左', x: .25, y: 1, scale: 1, useDefaultFraming: true }, { id: 'center', name: '中', x: .5, y: 1, scale: 1, useDefaultFraming: true }, { id: 'right', name: '右', x: .75, y: 1, scale: 1, useDefaultFraming: true }], defaultDisplayPresetId: 'center',
  framingPresets: Array.from({ length: 8 }, (_, index) => ({ id: `framing_${index}`, name: `构图 ${index + 1}`, top: .08, bottom: 1 + index * .03 })), defaultFramingId: 'framing_0' }];
const checks: string[] = [], report: Record<string, unknown> = { status: 'running', checks, output };
const record = (name: string) => { checks.push(name); console.log(`通过：${name}`); };
const errors: string[] = [];
let app: ElectronApplication | undefined, page: Page | undefined;

async function setTheme(theme: 'dark' | 'light') {
  await page!.getByRole('button', { name: '作品设置', exact: true }).click();
  const settings = page!.getByRole('dialog', { name: '作品设置', exact: true });
  await settings.getByRole('button', { name: '编辑器外观', exact: true }).click();
  await settings.getByRole('group', { name: '编辑器配色' }).getByRole('button', { name: theme === 'dark' ? /^深色/ : /^浅色/ }).click();
  await settings.getByRole('button', { name: '关闭作品设置', exact: true }).click();
  await expect(page!.locator('html')).toHaveAttribute('data-editor-theme', theme === 'dark' ? 'codexDark' : 'codexLight');
}

async function save() {
  await page!.getByRole('button', { name: '保存工程', exact: true }).click();
  await expect(page!.locator('.dirty-dot')).toHaveCount(0);
  return (await loadProject(projectFile)).project.characters[0];
}

try {
  await fs.mkdir(fixture, { recursive: true });
  for (const [name, color] of [['portrait', '#bd6c63'], ['smile', '#4a8b88']]) await fs.writeFile(path.join(fixture, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="420"><circle cx="94" cy="69" r="49" fill="#edba91"/><rect x="34" y="118" width="120" height="282" rx="42" fill="${color}"/></svg>`);
  await saveProject(projectFile, withAuthorWorkflowFormat(project));
  app = await launchDesktopFixture({ root, projectFile, profile });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; if (window.isMaximized()) window.unmaximize(); window.setContentSize(1280, 850); });
  await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 60000 });
  await page.locator('[data-workspace-tab="characters"]').click();
  await page.locator('[data-character-id="hero"]').click();
  await page.getByRole('tab', { name: '构图与站位', exact: true }).click();
  const card = page.locator('.portrait-composer'), preview = card.getByRole('group', { name: '站位与构图组合预览' });
  await expect(preview).toBeVisible();
  const frames = card.getByRole('list', { name: '立绘构图列表' }), positions = card.getByRole('list', { name: '角色站位列表' });
  assert.ok(await frames.evaluate(element => element.scrollHeight > element.clientHeight));
  await frames.evaluate(element => { element.scrollTop = element.scrollHeight; });
  assert.ok(await frames.evaluate(element => element.scrollTop > 0));
  await positions.getByRole('button', { name: '左', exact: true }).click();
  await frames.getByRole('button', { name: '构图 2', exact: true }).click();
  await expect(preview).toHaveAttribute('data-position', 'left');
  await expect(preview).toHaveAttribute('data-framing', 'framing_1');
  const image = preview.getByRole('img');
  const originalImage = await image.getAttribute('src');
  await card.getByLabel('预览表情', { exact: true }).selectOption('smiling');
  await expect(image).not.toHaveAttribute('src', originalImage!);
  await image.evaluate(element => (element as HTMLImageElement).decode());
  await expect(page.locator('.dirty-dot')).toHaveCount(0);
  const portraitFit = await preview.evaluate(element => {
    const screen = element.querySelector('.portrait-preview-screen')!.getBoundingClientRect();
    const portrait = element.querySelector('img')!.getBoundingClientRect();
    const zoom = portrait.height / 420;
    return { top: (portrait.top + 20 * zoom - screen.top) / screen.height, bottom: (portrait.top + 400 * zoom - screen.top) / screen.height, center: (portrait.left + 94 * zoom - screen.left) / screen.width };
  });
  assert.ok(Math.abs(portraitFit.top - .08) < .01 && Math.abs(portraitFit.bottom - 1.03) < .01 && Math.abs(portraitFit.center - .25) < .01);
  record('组合采用实际不透明边界；切换预览表情不修改工程');
  await card.getByRole('button', { name: '新增角色站位', exact: true }).click();
  const newName = card.getByRole('textbox', { name: '站位名称', exact: true });
  await newName.fill('左侧近景'); await newName.press('Enter');
  await expect(newName).toHaveValue('左侧近景');
  await positions.getByRole('button', { name: '左侧近景', exact: true }).click();
  await positions.getByRole('button', { name: '左侧近景设为默认角色站位', exact: true }).click();
  const savedPosition = await save();
  assert.equal(savedPosition.defaultDisplayPresetId, savedPosition.displayPresets!.find(item => item.name === '左侧近景')?.id);
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  await undo.click();
  await expect(positions.getByRole('button', { name: '中设为默认角色站位', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await save();
  await card.getByRole('button', { name: '新增立绘构图', exact: true }).click();
  const name = card.getByRole('textbox', { name: '构图名称', exact: true });
  await name.fill('屏外构图'); await name.press('Enter');
  await frames.getByRole('button', { name: '屏外构图设为默认立绘构图', exact: true }).click();
  const savedFrame = await save();
  assert.equal(savedFrame.defaultFramingId, savedFrame.framingPresets!.find(item => item.name === '屏外构图')?.id);
  record('两区预设可滚动，选择、新增、命名、设默认和撤销接入工程历史');

  for (const [label, stop] of [['立绘顶部', 'Escape'], ['立绘底部', 'blur']] as const) {
    const handle = card.getByRole('button', { name: '拖动' + label });
    const input = card.getByRole('spinbutton', { name: label, exact: true });
    const before = await input.inputValue();
    const move = async () => {
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox(); assert.ok(box);
      const centerX = box.x + box.width / 2, centerY = box.y + box.height / 2;
      await page!.mouse.move(centerX, centerY); await page!.mouse.down(); await page!.mouse.move(centerX, centerY + 12, { steps: 5 });
      await expect(input).not.toHaveValue(before);
      await expect(page!.locator('.dirty-dot')).toHaveCount(0);
    };
    await move();
    if (stop === 'Escape') await page.keyboard.press(stop);
    else await card.getByRole('combobox', { name: '预览表情' }).focus();
    await page.mouse.up();
    await expect(input).toHaveValue(before);
    await move(); await page.mouse.up();
    await expect(page.locator('.dirty-dot')).toHaveCount(1);
    await expect(input).not.toHaveValue(before);
    await undo.click(); await expect(input).toHaveValue(before); await expect(page.locator('.dirty-dot')).toHaveCount(0);
  }
  record('上下导线拖动仅局部更新，Esc 或失焦取消，松手一次提交且可一次撤销');
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(theme);
    for (const width of [1280, 1024]) {
      await app.evaluate(({ BrowserWindow }, nextWidth) => BrowserWindow.getAllWindows()[0].setContentSize(nextWidth, 850), width);
      await expect.poll(() => page!.evaluate(() => window.innerWidth)).toBe(width);
      assert.ok(await card.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
      const bottomField = await card.getByRole('spinbutton', { name: '立绘底部', exact: true }).boundingBox();
      const workspace = await page!.locator('.character-workspace-scroll').boundingBox();
      assert.ok(bottomField && workspace && bottomField.y + bottomField.height <= workspace.y + workspace.height, '预览与构图参数须同时位于工作区可见范围');
      await card.screenshot({ path: path.join(output, `placement-${theme}-${width}.png`) });
    }
  }
  record('深浅主题、1280/1024 宽度与站位构图卡无横向溢出');
  assert.deepEqual(errors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error);
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
} finally {
  if (app) {
    const child = app.process();
    try { await app.close(); } catch (error) { report.status = 'failed'; report.closeError = String(error); }
    report.process = { pid: child.pid, exitCode: child.exitCode, signal: child.signalCode };
    if (child.exitCode !== 0 || child.signalCode !== null) report.status = 'failed';
  }
  await fs.mkdir(output, { recursive: true });
  try {
    const cleanup = await cleanVerificationDirectories(output, ['fixture', 'profile']); report.cleanup = cleanup;
    if (cleanup.errors.length) report.status = 'failed';
  } catch (error) { report.cleanupError = String(error); report.status = 'failed'; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
if (report.status !== 'passed') process.exitCode = 1;
