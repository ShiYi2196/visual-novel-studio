import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../../src/core/model';
import { insertUiObject } from '../../src/core/ui-objects';
import { parseProject, readStoredProjectRecovery } from '../../src/desktop/project-store';
import { readPlain, samePath, sha256 } from './game-template-files';
import { requestReviewClose, reviewDialogs } from './review-native-dialog';
import { expectWorkbenchSaved, openUiPageSettings, workbenchSaveButton, workbenchSaveState } from './ui-design-controls';
import type { Ux26DesktopFixture, Ux26DesktopModule } from './ux26-desktop-context';

const projectId = 'ux26_save_fixture';
const pageId = 'ux26_save_page';
const objectId = 'ux26_save_object';
const storyId = 'ux26_save_passage';
const initial = { name: '航线公告牌', text: '潮水漫过旧码头。' };
const recovered = { ...initial, name: '从统一工程恢复稿找回的航线公告牌' };
const edited = { name: '灯塔与归港航线公告牌', text: '岸边的灯指引船只进港。' };
const closed = { name: '关窗时保存的港口公告牌', text: '最后一艘船在涨潮前靠岸。' };
const renamedPage = '夜间港口公告与航线';

function object(project: Project) {
  const item = project.ui.customPages.find(page => page.id === pageId)?.components.find(component => component.id === objectId);
  assert.ok(item?.objectRoot);
  return item;
}

function dialogue(project: Project) {
  const passage = project.nodes.find(node => node.id === storyId);
  assert.ok(passage?.kind === 'passage' && passage.lines.length === 1);
  return passage.lines[0];
}

const contents = (project: Project) => ({ name: object(project).name, text: dialogue(project).text });
const bytes = (fixture: Ux26DesktopFixture, file = fixture.projectFile) => readPlain(fixture.fixtureDirectory, path.relative(fixture.fixtureDirectory, file), 32 * 1024 * 1024);

export const acceptance: Ux26DesktopModule = {
  confirmClose: true,
  fixture({ name }) {
    const project = createProject(name);
    project.id = projectId;
    const passage = project.nodes.find(node => node.kind === 'passage');
    assert.ok(passage);
    const entry = project.nodes.find(node => node.id === project.entryId);
    assert.ok(entry?.kind === 'start');
    passage.id = entry.next = storyId;
    dialogue(project).text = initial.text;
    project.ui.customPages.push({ id: pageId, name: '港口公告', modal: false, components: [] });
    const root = insertUiObject(project, pageId, undefined, { name: initial.name });
    root.id = objectId;
    return project;
  },
  async prepare({ projectFile }, savedProject) {
    const project = structuredClone(savedProject);
    object(project).name = recovered.name;
    const savedAt = Math.max(Date.now(), Math.ceil((await fs.stat(projectFile)).mtimeMs) + 1);
    await fs.writeFile(projectFile + '.autosave', JSON.stringify({ savedAt, project, projectDirty: true }), { flag: 'wx' });
  },
  async run(context) {
    const page = () => context.page;
    const button = (name: string) => page().getByRole('button', { name, exact: true });
    const uiTab = () => page().locator('[data-workspace-tab="ui"]');
    const storyTab = () => page().locator('[data-workspace-tab="script"]');
    const objectName = () => page().getByLabel('控件显示名称', { exact: true });
    const line = () => page().getByLabel('第1行对白', { exact: true });
    const state = () => workbenchSaveState(page());
    const assertDirty = async () => {
      await expect(state()).toHaveAttribute('data-unsaved', 'true');
      await expect(state()).toHaveText('未保存');
      await expect(page().locator('.dirty-dot')).toHaveCount(1);
      await expect(workbenchSaveButton(page())).toHaveCount(1);
      await expect(button('保存界面')).toHaveCount(0);
      await expect(page().getByText('保存界面修改', { exact: true })).toHaveCount(0);
    };
    const design = async () => {
      await context.design(pageId);
      await context.selectObject(objectId);
      await expect(uiTab()).toHaveAttribute('aria-pressed', 'true');
      await expect(objectName()).toBeVisible();
    };
    const story = async () => {
      await storyTab().click();
      await expect(storyTab()).toHaveAttribute('aria-pressed', 'true');
      await expect(line()).toBeVisible();
    };
    const changeName = async (name: string) => {
      await objectName().fill(name);
      await objectName().press('Tab');
      await expect(objectName()).toHaveValue(name);
    };
    const changeDialogue = async (text: string) => {
      await line().fill(text);
      await line().press('Tab');
      await expect(line()).toHaveValue(text);
    };
    const assertOnDisk = async (file: string, expected: { name: string; text: string }) => {
      assert.deepEqual(contents(await context.read(file)), expected);
    };
    const sourceBytes = await bytes(context);
    const sourceUnchanged = async () => assert.ok((await bytes(context)).equals(sourceBytes), '另存或恢复改写了原主文件。');
    const copyFile = path.join(context.fixtureDirectory, projectId, 'project.vns.json');
    let dialogs = await reviewDialogs(context);

    try {
      await context.check('统一恢复稿保留界面与剧情，原文件字节不变', async () => {
        await assertOnDisk(context.projectFile, initial);
        await design();
        await expect(objectName()).toHaveValue(recovered.name);
        await assertDirty();
        await context.capture('01-统一恢复稿未写入原件');
        await story();
        await expect(line()).toHaveValue(initial.text);
        await design();
        await expect(objectName()).toHaveValue(recovered.name);
        await sourceUnchanged();
      });

      await context.check('Ctrl+Shift+S 将恢复内容保存到另一文件并从该文件重开', async () => {
        await assert.rejects(fs.lstat(copyFile), { code: 'ENOENT' });
        await objectName().press('Control+Shift+s');
        await expect.poll(async () => {
          const active = await page().locator('.project-title').getAttribute('title');
          return !!active && samePath(active, copyFile);
        }).toBe(true);
        await expectWorkbenchSaved(page());
        await assertOnDisk(copyFile, recovered);
        await sourceUnchanged();
        await context.reopen({ file: copyFile });
        dialogs = await reviewDialogs(context);
        await expectWorkbenchSaved(page());
        await expect(button('撤销')).toBeDisabled();
        await design();
        await expect(objectName()).toHaveValue(recovered.name);
        await story();
        await expect(line()).toHaveValue(initial.text);
        context.evidence.originalSha256 = sha256(sourceBytes);
        context.evidence.copiedSha256 = sha256(await bytes(context, copyFile));
      });

      await context.check('界面与剧本自由切换，按修改顺序共享撤销和重做', async () => {
        await design();
        await changeName(edited.name);
        await assertDirty();
        await story();
        await assertDirty();
        await changeDialogue(edited.text);
        await design();
        await expect(objectName()).toHaveValue(edited.name);
        await assertDirty();

        await uiTab().press('Control+z');
        await expect(objectName()).toHaveValue(edited.name);
        await story();
        await expect(line()).toHaveValue(initial.text);
        await assertDirty();
        await storyTab().press('Control+z');
        await expectWorkbenchSaved(page());
        await expect(button('撤销')).toBeDisabled();
        await design();
        await expect(objectName()).toHaveValue(recovered.name);

        await story();
        await storyTab().press('Control+Shift+z');
        await expect(line()).toHaveValue(initial.text);
        await assertDirty();
        await design();
        await expect(objectName()).toHaveValue(edited.name);
        await uiTab().press('Control+Shift+z');
        await story();
        await expect(line()).toHaveValue(edited.text);
        await expect(button('重做')).toBeDisabled();
        await assertDirty();
        await assertOnDisk(copyFile, recovered);
        await context.capture('02-切回剧本仍为同一未保存状态');
      });

      await context.check('自动恢复不写主文件；字段仍在编辑时 Ctrl+S 一次保存剧本与界面', async () => {
        await expect.poll(async () => {
          const snapshot = await readStoredProjectRecovery(copyFile);
          return snapshot && { ...contents(parseProject(snapshot.project).project), projectDirty: snapshot.projectDirty };
        }, { timeout: 15_000 }).toEqual({ ...edited, projectDirty: true });
        await assertOnDisk(copyFile, recovered);
        await design();
        const settings = await openUiPageSettings(page());
        const pageName = settings.getByLabel('自定义页面名称', { exact: true });
        await pageName.fill(renamedPage);
        await expect(pageName).toBeFocused();
        await pageName.press('Control+s');
        await expectWorkbenchSaved(page());
        const saved = await context.read(copyFile);
        assert.deepEqual(contents(saved), edited);
        assert.equal(saved.ui.customPages.find(item => item.id === pageId)?.name, renamedPage);
        await expect.poll(() => readStoredProjectRecovery(copyFile)).toBeNull();
        await sourceUnchanged();
        await context.capture('03-Ctrl-S保存了输入框与两工作区');
      });

      await context.check('深色、浅色 199px 对象属性栏均无横向溢出，全局保存状态可见', async () => {
        await design();
        const panel = page().locator('.ui-inspector-shell .inspector-scroll:visible');
        const layout = panel.locator('details[data-ui-inspector-group="layout"]');
        await expect(layout).toBeVisible();
        if (await layout.getAttribute('open') === null) await layout.locator(':scope > summary').click();
        await expect(layout).toHaveJSProperty('open', true);
        for (const theme of ['codexDark', 'codexLight'] as const) {
          await context.setTheme(theme);
          await context.narrowTo199(panel);
          await context.assertNoHorizontalOverflow(`${theme}: 保存后展开位置与大小`, panel, 199);
          await expectWorkbenchSaved(page());
          await expect(state()).toBeInViewport({ ratio: 1 });
          await context.capture(`04-199px-${theme}`);
        }
        await context.restoreWidth();
      });

      await context.check('关窗取消不写磁盘；再次选择保存正常关闭，重开后两处内容都在', async () => {
        await design();
        await changeName(closed.name);
        await story();
        await changeDialogue(closed.text);
        await assertDirty();
        await assertOnDisk(copyFile, edited);
        const window = await context.app.browserWindow(page());
        const windowId = await window.evaluate(native => native.id).finally(() => window.dispose());
        await dialogs.queue({ kind: 'message', button: '取消', title: '保存工程', hold: true });
        await requestReviewClose(context.app, windowId);
        await expect.poll(async () => (await dialogs.records()).map(record => record.selected)).toEqual(['取消']);
        await expect(state()).toHaveText('正在保存');
        await dialogs.release();
        await assertDirty();
        await expect(line()).toHaveValue(closed.text);
        await assertOnDisk(copyFile, edited);

        await dialogs.queue({ kind: 'message', button: '保存', title: '保存工程' });
        await context.reopen({ file: copyFile, confirmedDirtyClose: true });
        const records = await dialogs.records();
        assert.deepEqual(records.map(({ kind, owner, title, buttons, selected, unexpected }) => ({ kind, owner, title, buttons, selected, unexpected })), ['取消', '保存'].map(selected => ({ kind: 'message', owner: windowId, title: '保存工程', buttons: ['保存', '不保存', '取消'], selected, unexpected: undefined })));
        dialogs = await reviewDialogs(context);
        await expectWorkbenchSaved(page());
        await story();
        await expect(line()).toHaveValue(closed.text);
        await design();
        await expect(objectName()).toHaveValue(closed.name);
        await assertOnDisk(copyFile, closed);
        await sourceUnchanged();
        await expect.poll(() => readStoredProjectRecovery(copyFile)).toBeNull();
        await context.capture('05-关窗保存后从磁盘重开');
        context.evidence.close = { dialogs: records, copy: contents(await context.read(copyFile)), finalSha256: sha256(await bytes(context, copyFile)) };
      });
    } finally {
      await dialogs.release().catch(() => undefined);
      await dialogs.queue({ kind: 'message', button: '不保存', title: '保存工程' }).catch(() => undefined);
    }
  },
};
