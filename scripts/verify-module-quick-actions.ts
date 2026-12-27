import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { readCreatorChoice } from '../src/core/creator-choice';
import type { Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { createDialoguePreview, prepareDialogueFixture, verifyDialogueWorkflow, verifyGodotChoices } from './lib/module-dialogue-workflow';
import { verifyActorMotionWorkflow } from './lib/module-actor-motion-workflow';
import { writeTestTone } from './lib/test-tone';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';

const root = await fs.realpath('.');
assert.equal((await fs.readFile('package.json', 'utf8')).includes('"visual-novel-studio"'), true);
const parent = path.join(root, 'artifacts');
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const output = await fs.mkdtemp(path.join(parent, 'module-quick-actions-'));
console.log(output);
const scratch = path.join(output, 'scratch');

function checkChoiceControls(project: Project) {
  assert.ok(project.ui.components.some(component => component.page === 'main' && component.action === 'start'));
  assert.ok(project.ui.components.some(component => component.page === 'choice' && component.kind === 'choiceList'));
}

for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
  const directory = path.join(scratch, key);
  await fs.mkdir(directory, { recursive: true });
  process.env[key] = directory;
}
const fixture = await saveAuthorUiFixture(scratch, '入口', async context => {
  const project = await prepareDialogueFixture(context);
  await writeTestTone(path.join(context.fixtureDirectory, 'assets', 'ambience.wav'), 3, 260);
  project.assets.push({ id: 'ambience', name: '长音效', path: 'assets/ambience.wav', kind: 'audio', category: 'sound' });
  return project;
});
const display = { width: 1460, height: 890, theme: 'codexDark', scale: 1 } as const;
const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
const app = await launchAuthorUiElectron(root, fixture, display, record);
const errors: string[] = [];
app.context().on('weberror', event => errors.push(event.error().message));

async function verifyEditor() {
  const page = await app.firstWindow();
  await readyAuthorUiWindow(app, page, root, fixture, display, record);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const actions = page.getByRole('region', { name: '本句快捷操作' });
  const click = (name: string) => actions.getByRole('button', { name, exact: true }).click();
  const inputs = page.locator('.story-module-workspace .dialogue-input');
  const line = inputs.first();
  const shoot = async (name: string, target: Page = page) => {
    await target.evaluate(() => Promise.all([...document.querySelectorAll<HTMLImageElement>('.text-stage img')].filter(image => image.getClientRects().length).map(image => image.decode())));
    const { png } = await captureAuthorUiPage(app, target, page, root, fixture);
    await fs.writeFile(path.join(output, `${name}.png`), png, { flag: 'wx' });
  };
  const chooseFile = async (file: string) => {
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, file);
  };
  const importImage = async (label: string, file: string) => {
    const target = path.join(scratch, path.basename(file));
    await fs.copyFile(path.join(root, 'resources/templates/aihong/assets', file), target);
    await chooseFile(target);
    await button(`浏览${label}`).click();
    const dialog = page.getByRole('dialog', { name: `${label}资源浏览器` });
    await dialog.getByRole('button', { name: '选择项目外素材' }).click();
    await expect(dialog).toHaveCount(0);
  };
  const save = async () => {
    await page.keyboard.press('Control+s');
    await expect(page.locator('.workbench-save-state')).toHaveText('已保存', { timeout: 30_000 });
    const session = await page.evaluate(() => window.studio!.getInitial());
    assert.ok(session.path && (await fs.realpath(session.path)).startsWith(fixture.fixtureDirectory + path.sep));
    return session;
  };

  await button('新建工程').click();
  await page.locator('.dialog').getByLabel('作品名称', { exact: true }).fill('街口遇雨');
  await button('创建作品').click();
  await expect(page.locator('.project-title strong')).toHaveText('街口遇雨');
  await expect(page.locator('.story-edit-modes button')).toHaveText(['文本编辑', '模块编辑', '流程编辑']);
  await expect(button('模块编辑')).toHaveAttribute('aria-pressed', 'true');
  await expect(actions).toBeVisible();
  await button('暂停实时预览').click();
  await expect(actions).toHaveCount(0);
  await button('恢复实时预览').click();
  await expect(actions).toBeVisible();
  await importImage('场景背景', 'ai_story_home.png');
  await expect(page.locator('.text-stage-background')).toBeVisible();
  await click('角色');
  await click('新建角色');
  await page.getByLabel('角色名', { exact: true }).fill('阿宁');
  await importImage('新角色立绘', 'portraits/大琼华/109通常.png');
  await button('创建并上场').click();
  await click('移入');
  await expect(button('移入')).toHaveAttribute('aria-pressed', 'true');
  await line.fill('第一行');
  await line.press('End');
  await line.press('Enter');
  await expect(line).toHaveValue('第一行\n');
  await expect(inputs).toHaveCount(1);
  await line.fill('要出发了。');
  await line.press('Control+Enter');
  await expect(inputs.nth(1)).toBeFocused();
  await inputs.nth(1).fill('天边最后一线阳光也暗了下去。');
  await button('在第1行后添加对白').click();
  await expect(inputs.nth(1)).toBeFocused();
  await expect(inputs.nth(1)).toHaveValue('');
  await expect(inputs.nth(2)).toHaveValue('天边最后一线阳光也暗了下去。');
  await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
  await expect(inputs).toHaveCount(2);
  await line.click();
  await expect(line).toHaveValue('要出发了。');
  await page.getByLabel('跟随光标').uncheck();
  await expect(actions).toHaveCount(0);
  await page.getByLabel('跟随光标').check();
  await button('编辑舞台').click();
  await expect(actions).toHaveCount(0);
  await button('编辑舞台').click();
  await click('镜头');
  await click('推近 15%');
  await click('角色');
  const actor = page.locator('.text-stage-actor');
  await expect(actor).toBeVisible();
  const box = await actor.boundingBox(); assert.ok(box);
  const left = box.x + box.width / 2, top = box.y + box.height * .22;
  await page.mouse.move(left, top); await page.mouse.down();
  await page.mouse.move(left - 77, top, { steps: 6 }); await page.mouse.up();
  await expect.poll(async () => (await actor.boundingBox())?.x).toBeLessThan(box.x - 50);
  await page.mouse.move(15, 15);
  await save();
  await shoot('stage');
  await expect(line).toHaveValue('要出发了。');
  await button('添加玩家选择').click();
  await button('填入雨伞示例').click();
  await shoot('choice');
  await button('添加并自动连线').click();
  await expect(button('修改玩家选择')).toBeVisible();
  await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
  await expect(button('添加玩家选择')).toBeVisible();
  await page.locator('.header-actions').getByRole('button', { name: '重做', exact: true }).click();
  await button('修改玩家选择').click();
  await page.getByLabel('选二后看到的旁白').fill('我跑到屋檐下，雨点打湿了衣角。');
  await button('应用修改').click();
  const saved = await save();
  const project = saved.project;
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage' && passage.next);
  const choice = readCreatorChoice(project, passage.next);
  assert.ok(choice && choice.mode !== 'direct');
  assert.equal(choice.results[1], '我跑到屋檐下，雨点打湿了衣角。');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  checkChoiceControls(project);
  assert.equal(project.characters[0].name, '阿宁');
  assert.equal(project.assets.filter(asset => asset.kind === 'image').length, 2);
  assert.ok(passage.lines[0].actions.some(action => action.kind === 'camera' && action.zoom === 1.15));
  await shoot('module');
  await button('流程编辑').click();
  await expect(page.getByRole('region', { name: '剧本流程编辑' })).toBeVisible();
  await button('模块编辑').click();
  const preview = await createDialoguePreview(app, page, fixture, record, root, output);
  await verifyGodotChoices(page, preview, project, passage, choice);
  await line.fill('出发吧，雨还没落下来。');
  await save();
  await expect(line).toHaveValue('出发吧，雨还没落下来。');
  await verifyActorMotionWorkflow({ app, page, shot: shoot, save, chooseFile, fixture });
  await chooseFile(fixture.projectFile);
  await button('打开工程').click();
  await expect(page.locator('.project-title strong')).toHaveText(fixture.project.name);
  const direct = await verifyDialogueWorkflow(app, page, shoot, save, preview);
  checkChoiceControls(direct.session.project);
  await chooseFile(saved.path!);
  await button('打开工程').click();
  await expect(page.locator('.project-title strong')).toHaveText('街口遇雨');
  await expect(page.locator('.dialogue-input').first()).toHaveValue('出发吧，雨还没落下来。');
  const reopened = await page.evaluate(() => window.studio!.getInitial());
  assert.deepEqual(readCreatorChoice(reopened.project, passage.next), choice);
  await page.evaluate(() => localStorage.setItem('vns:editor-theme', 'codexLight'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-editor-light', 'true');
  await expect(line).toHaveValue('出发吧，雨还没落下来。');
  const windowHandle = await app.browserWindow(page);
  await windowHandle.evaluate(window => window.setContentSize(1040, 680));
  await windowHandle.dispose();
  await expect(actor).toBeVisible();
  await click('镜头');
  await expect.poll(() => actions.locator('.module-action-row').first().evaluate(row => {
    const tops = [...row.querySelectorAll('button')].map(button => button.getBoundingClientRect().top);
    return Math.max(...tops) - Math.min(...tops);
  })).toBeLessThan(5);
  await expect(actions.getByRole('button', { name: '推近 15%' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => actions.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await shoot('compact');
  await button('文本编辑').click();
  await expect(actions).toHaveCount(0);
  await button('模块编辑').click();
  await expect(line).toHaveValue('出发吧，雨还没落下来。');
  assert.deepEqual(errors, []);
  console.log('模块编辑的新建、导入、续写、固定预览、实景拖动、分支、撤销、保存、Godot 内嵌的两条记忆分支和三条直接分支、返回修改与重开均通过。');
}

async function verifyDesktop() {
  try {
    await verifyEditor();
  } catch (error) {
    const main = !record.closeObserved && app.windows()[0];
    if (main && !main.isClosed()) {
      const shot = await captureAuthorUiPage(app, main, main, root, fixture).catch(() => undefined);
      if (shot) await fs.writeFile(path.join(output, 'failure.png'), shot.png, { flag: 'wx' });
    }
    throw error;
  } finally {
    if (!record.closeObserved) await closeAuthorUiElectron(app, record);
  }
}

try {
  await verifyDesktop();
  assert.ok(record.normalCloseRequested && record.closeObserved && !record.fallback, `编辑器在验收期间意外退出：${record.exitCode ?? record.signal}`);
} finally {
  if (record.closeObserved) {
    assert.equal(await fs.realpath(scratch), scratch);
    await fs.rm(scratch, { recursive: true, maxRetries: 5 });
  }
}
