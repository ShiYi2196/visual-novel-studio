import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { assetFiles, createProject, type Project } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { currentScriptText } from '../src/core/script-text';
import { parseProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { readPlain, sha256 } from './lib/game-template-files';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';

const sourceDirectory = path.join(process.env.APPDATA!, 'visual-novel-studio/templates/aihong@current');
const sourceFile = path.join(sourceDirectory, 'project.vns.json');
const sourceBytes = await readPlain(sourceDirectory, 'project.vns.json');
const source = parseProject((await readPublishedProjectSource(sourceFile)).value).project;
const textState = (project: Project) => {
  assert.ok(project.scriptText);
  const parsed = applyTextScript(project, project.scriptText.content);
  return { invalid: parsed.issues.some(issue => issue.severity === 'error'), pending: projectToText(parsed.project) !== projectToText(project) };
};
assert.deepEqual(textState(source), { invalid: false, pending: true }, '真实模板必须仍保留合法但未同步的原始文本');
assert.ok(source.assets.every(asset => !asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length && asset.kind !== 'script'));
const mediaHashes: Record<string, string> = {};
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const saveButton = (page: Page) => page.getByRole('button', { name: /^保存(?:模板|工程)$/ });
const expectSaved = async (page: Page) => {
  await expect(page.locator('.workbench-save-state')).toHaveText('已保存', { timeout: 45000 });
  await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
  await expect(saveButton(page)).toBeEnabled();
};
const read = async (file: string) => parseProject((await readPublishedProjectSource(file)).value).project;
const unchangedStory = (project: Project, before = source) => {
  assert.deepEqual(project.scriptText, before.scriptText);
  assert.deepEqual(project.nodes, before.nodes);
  assert.deepEqual(project.chapters, before.chapters);
  assert.deepEqual(project.scenes, before.scenes);
};
const save = async (page: Page, file: string) => {
  await saveButton(page).click();
  await expectSaved(page);
  return read(file);
};
const createObject = async (page: Page, name: string, kind?: string) => {
  await expect(button(page, '创建对象')).toBeEnabled();
  await button(page, '创建对象').click();
  const menu = page.locator('[aria-label="创建对象菜单"]:popover-open');
  await menu.locator(kind ? `[data-ui-create-kind="${kind}"]` : '[data-ui-create-empty="true"]').click();
  const input = page.getByRole('textbox', { name: '控件显示名称', exact: true });
  await expect(input).toBeEditable();
  await input.fill(name); await input.press('Tab');
};
const confirmFlowProtection = async (page: Page) => {
  await expectSaved(page);
  await expect(button(page, '创建对象')).toBeEnabled();
  await expect(page.locator('.ui-player-flow-inspector').getByRole('status').filter({ hasText: '尚未同步' })).toBeVisible();
  await page.getByRole('button', { name: /管理显示的剧情/ }).click();
  await expect(page.getByRole('button', { name: /^选择显示的剧情/ })).toBeDisabled();
};

await runDesktopAcceptance({ artifactFolder: 'template-ui-editing-2026-12-05', label: '未同步剧本下的界面编辑', modules: {
  template: {
    templateFixtures: true,
    fixture: ({ name }) => createProject(name),
    async prepare({ root, fixtureDirectory }) {
      const target = path.join(path.dirname(fixtureDirectory), 'profile/templates/aihong@current');
      assert.ok(target.startsWith(path.join(root, 'artifacts/template-ui-editing-2026-12-05/editor') + path.sep));
      await fs.mkdir(target, { recursive: true });
      for (const relative of new Set(source.assets.flatMap(assetFiles))) {
        const bytes = await readPlain(sourceDirectory, relative);
        mediaHashes[relative] = sha256(bytes);
        await fs.mkdir(path.dirname(path.join(target, relative)), { recursive: true });
        await fs.writeFile(path.join(target, relative), bytes, { flag: 'wx' });
      }
      await fs.writeFile(path.join(target, 'project.vns.json'), JSON.stringify(source), { flag: 'wx' });
    },
    async run(context) {
      const page = context.page;
      const profile = await context.app.evaluate(({ app }) => app.getPath('userData'));
      const file = path.join(profile, 'templates/aihong@current/project.vns.json');
      let addedId = '', buttonId = '';
      await context.save();
      await context.check('刚打开实际模板即创建界面对象，不先编辑或应用剧本', async () => {
        await button(page, '项目窗口').click(); await button(page, '模板库').click();
        await page.getByRole('article', { name: `模板 ${source.name}`, exact: true }).getByRole('button', { name: '打开编辑', exact: true }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', file, { timeout: 45000 });
        await expect(page.locator('.template-editing-badge')).toHaveText('模板编辑');
        unchangedStory(await read(file));
        await context.design('main');
        await createObject(page, '未同步文本中的新对象');
        const saved = await save(page, file);
        unchangedStory(saved); assert.deepEqual(textState(saved), { invalid: false, pending: true });
        const added = saved.ui.components.find(item => item.name === '未同步文本中的新对象');
        assert.ok(added?.objectRoot); addedId = added.id;
        await context.capture('01-pristine-template-ui-edit');
      });
      await context.check('层级启停、画布可见性和撤销重做不修改剧本', async () => {
        await context.selectObject(addedId);
        const row = page.locator(`[data-hierarchy-id="${addedId}"]`);
        const active = row.locator('[data-ui-hierarchy-state="active"]');
        await expect(active).toBeEnabled(); await active.uncheck();
        await row.locator('.ui-hierarchy-caption').click();
        await page.keyboard.press('Control+z'); await expect(active).toBeChecked();
        await page.keyboard.press('Control+y'); await expect(active).not.toBeChecked();
        await active.check();
        await row.getByRole('button', { name: /^在画布隐藏 / }).click();
        await expect(row.getByRole('button', { name: /^在画布显示 / })).toBeEnabled();
        await row.getByRole('button', { name: /^在画布显示 / }).click();
        await row.getByRole('button', { name: /^锁定 / }).click();
        await expect(page.getByRole('textbox', { name: '控件显示名称', exact: true })).not.toBeEditable();
        await row.getByRole('button', { name: /^解锁 / }).click();
        await expect(page.getByRole('textbox', { name: '控件显示名称', exact: true })).toBeEditable();
        const saved = await save(page, file); unchangedStory(saved);
        assert.notEqual(saved.ui.components.find(item => item.id === addedId)?.active, false);
      });
      await context.check('按钮组件、点击事件与页面动画可创建并保存', async () => {
        await createObject(page, '未同步文本中的按钮', 'button');
        const created = await save(page, file); unchangedStory(created);
        const owner = created.ui.components.find(item => item.name === '未同步文本中的按钮');
        assert.ok(owner?.objectRoot); buttonId = owner.id;
        const member = created.ui.components.find(item => item.objectId === buttonId && item.kind === 'button');
        assert.ok(member);
        await page.locator(`[data-hierarchy-id="${addedId}"] .ui-hierarchy-caption`).click({ modifiers: ['Control'] });
        await expect(page.getByRole('complementary', { name: '共同属性编辑', exact: true })).toBeVisible();
        const shared = page.getByRole('checkbox', { name: '共同启用', exact: true });
        await expect(shared).toBeEnabled();
        await shared.uncheck();
        const disabled = await save(page, file); unchangedStory(disabled);
        assert.equal(disabled.ui.components.find(item => item.id === addedId)?.active, false);
        assert.equal(disabled.ui.components.find(item => item.id === buttonId)?.active, false);
        await shared.check();
        await context.selectObject(buttonId);
        await page.getByLabel('界面编辑模式', { exact: true }).getByRole('button', { name: '事件图', exact: true }).click();
        const clickEvent = page.locator('.ui-event-control-details').getByRole('button', { name: '点击时', exact: true });
        await expect(clickEvent).toBeEnabled(); await clickEvent.click();
        const events = await save(page, file); unchangedStory(events);
        assert.ok(events.blueprints.some(graph => graph.nodes.some(node => node.type === 'eventClick' && node.properties.componentId === member.id)));
        await context.capture('02-page-event-edit');
        await context.design('main'); await context.selectObject(buttonId);
        await button(page, '动画').click();
        await expect(button(page, '新建页面动画')).toBeEnabled(); await button(page, '新建页面动画').click();
        const animated = await save(page, file); unchangedStory(animated);
        assert.equal(animated.ui.animations?.length ?? 0, (source.ui.animations?.length ?? 0) + 1);
        await context.capture('03-page-animation-edit');
        await button(page, '返回设计').click();
      });
      await context.check('涉及剧情改写的来源选项仍受同步保护', async () => {
        const flow = source.ui.components.find(item => item.kind === 'flowchart'); assert.ok(flow);
        await context.design('flowchart'); await context.selectObject(flow.objectId ?? flow.id);
        await confirmFlowProtection(page);
        unchangedStory(await save(page, file));
        await context.capture('04-story-protection-retained', page, undefined, async () => {
          await expectSaved(page);
          await expect(button(page, '创建对象')).toBeEnabled();
          await expect(page.getByRole('button', { name: /^选择显示的剧情/ })).toBeDisabled();
        });
      });
      await context.check('未同步文本随界面修改保存重开，深浅主题均可编辑', async () => {
        await button(page, '返回模板库').click();
        await page.getByRole('article', { name: `模板 ${source.name}`, exact: true }).getByRole('button', { name: '打开编辑', exact: true }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', file);
        await context.design('main'); await context.selectObject(buttonId);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await expect(button(page, '创建对象')).toBeEnabled();
          await expect(page.getByRole('textbox', { name: '控件显示名称', exact: true })).toBeEditable();
          await context.narrowTo199();
          await context.assertNoHorizontalOverflow('未同步文本下的对象属性', page.locator('.ui-inspector-shell .inspector-scroll:visible'), 199);
          await context.capture(`05-reopened-${theme}`);
          await context.restoreWidth();
        }
        const saved = await save(page, file); unchangedStory(saved);
        assert.deepEqual(textState(saved), { invalid: false, pending: true });
        context.evidence.original = { file: sourceFile, sha256: sha256(sourceBytes), mediaFiles: Object.keys(mediaHashes).length };
        context.evidence.pristineStoryPreserved = true;
        await button(page, '返回模板库').click(); await button(page, '最近项目').click();
        await page.locator('.recent-project-open').filter({ hasText: context.projectFile }).click();
        await expect(page.locator('.project-title')).toHaveAttribute('title', context.projectFile);
      });
    },
  },
  invalid: {
    fixture: ({ name }) => {
      const project = createProject(name);
      project.scriptText = currentScriptText(projectToText(project) + '\n@条件：');
      project.ui.pages = { ...project.ui.pages, main: { ...project.ui.pages?.main, layout: 'custom' } };
      return project;
    },
    async run(context) {
      const page = context.page, initial = await context.read();
      assert.equal(textState(initial).invalid, true);
      await context.check('有语法错误的剧本也能独立编辑和保存界面', async () => {
        await context.design('main');
        await createObject(page, '错误文本仍可编辑界面', 'button');
        const saved = await context.save(); unchangedStory(saved, initial);
        assert.equal(textState(saved).invalid, true);
        assert.ok(saved.ui.components.some(item => item.name === '错误文本仍可编辑界面'));
        await context.capture('06-invalid-text-ui-editable');
      });
      await context.check('错误文本与界面修改同时重开，不强制应用或丢稿', async () => {
        await context.reopen(); await context.design('main');
        await expect(button(context.page, '创建对象')).toBeEnabled();
        const saved = await context.read(); unchangedStory(saved, initial);
        assert.equal(textState(saved).invalid, true);
        context.evidence.invalidStoryPreserved = true;
      });
    },
  },
} });
assert.equal(sha256(await readPlain(sourceDirectory, 'project.vns.json')), sha256(sourceBytes));
for (const [relative, digest] of Object.entries(mediaHashes)) assert.equal(sha256(await readPlain(sourceDirectory, relative)), digest, relative);
console.log(`真实模板主文件及${Object.keys(mediaHashes).length}份素材未改动。`);
