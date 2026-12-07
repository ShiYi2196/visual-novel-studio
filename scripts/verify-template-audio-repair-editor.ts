import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../src/core/model';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import type { DesktopAcceptanceModule } from './lib/modular-desktop-context';
import { templateMediaHashes } from './lib/template-audio-repair';
import { samplePageAudio } from './lib/sample-audio-source';

const root = path.resolve('artifacts/template-audio-repair-2026-12-07');
const prepared = JSON.parse(await fs.readFile(path.join(root, 'prepared.json'), 'utf8'));
const modules: Record<string, DesktopAcceptanceModule> = {};
for (const item of prepared.results) {
  const candidate = parseProject((await readPublishedProjectSource(path.join(item.candidate, 'project.vns.json'))).value).project;
  const id = item.id.startsWith('aihong') ? 'aihong' : 'hungry_lamb';
  modules[id] = {
    templateFixtures: true, fixture: ({ name }) => createProject(name), saveTimeoutMs: 60000,
    async prepare({ fixtureDirectory }) {
      const target = path.join(path.dirname(fixtureDirectory), 'profile/templates', item.id);
      await saveProject(path.join(target, 'project.vns.json'), candidate, item.candidate, undefined, null);
    },
    async run(context) {
      const button = (name: string) => context.page.getByRole('button', { name, exact: true });
      const templateFile = path.join(path.dirname(context.fixtureDirectory), 'profile/templates', item.id, 'project.vns.json');
      const readTemplate = async () => parseProject((await readPublishedProjectSource(templateFile)).value).project;
      const saveTemplate = async () => {
        await expect(context.page.locator('.project-title')).toHaveAttribute('title', templateFile);
        await button('保存模板').click();
        await expect(context.page.locator('.workbench-save-state')).toHaveText('已保存', { timeout: 60000 });
        await expect(context.page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
        return readTemplate();
      };
      await context.check('模板库保留名称，可打开本机当前模板编辑', async () => {
        await button('项目窗口').click();
        const hub = context.page.getByRole('main', { name: '项目窗口', exact: true });
        await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '模板库', exact: true }).click();
        const card = hub.getByRole('article', { name: '模板 ' + candidate.name, exact: true });
        await expect(card).toBeVisible(); await expect(card).not.toContainText('无法读取');
        await card.getByRole('button', { name: '打开编辑', exact: true }).click();
        await expect(context.page.locator('.project-title strong')).toHaveText(candidate.name, { timeout: 60000 });
        const opened = await saveTemplate();
        assert.deepEqual(opened.nodes, candidate.nodes); assert.deepEqual(opened.scriptText, candidate.scriptText);
        assert.deepEqual(validateProject(opened).filter(issue => issue.severity === 'error'), []);
        await context.capture('01-template-opened');
      });
      await context.check('界面和标题事件图可编辑，旧页面音乐已替换', async () => {
        await context.design('main');
        const current = await readTemplate();
        const owner = current.ui.components.find(component => component.page === 'main' && component.objectRoot)!;
        await context.selectObject(owner.id);
        await expect(context.page.locator('.ui-inspector-shell')).toBeVisible();
        const nameField = context.page.getByRole('textbox', { name: '控件显示名称', exact: true });
        const originalName = await nameField.inputValue();
        await nameField.fill(originalName + '编辑验证'); await nameField.press('Tab');
        assert.equal((await saveTemplate()).ui.components.find(component => component.id === owner.id)?.name, originalName + '编辑验证');
        await context.page.keyboard.press('Control+z');
        await expect(nameField).toHaveValue(originalName); await saveTemplate();
        assert.equal(samplePageAudio(current)?.assetId, item.music.assetId);
        assert.ok(!JSON.stringify(current).includes('"pageAudio"'));
        await context.capture('02-editable-title');
        await context.page.getByRole('button', { name: '事件图', exact: true }).click();
        await expect(context.page.getByText('播放音乐', { exact: true }).first()).toBeVisible();
        await context.capture('03-title-audio-graph');
      });
      await context.check('从模板创建独立作品，全部素材字节一致并可保存重开', async () => {
        await button('返回模板库').click();
        const hub = context.page.getByRole('main', { name: '项目窗口', exact: true });
        await hub.getByRole('navigation', { name: '项目操作' }).getByRole('button', { name: '新建项目', exact: true }).click();
        const name = candidate.name + '新作验证';
        await hub.getByLabel('新项目名称').fill(name); await hub.getByLabel('新项目保存位置').fill(context.fixtureDirectory);
        await hub.getByRole('group', { name: '选择项目模板' }).getByRole('button').filter({ has: context.page.locator('strong', { hasText: candidate.name }) }).click();
        await hub.getByRole('button', { name: '创建并打开项目', exact: true }).click();
        await expect(context.page.locator('.project-title strong')).toHaveText(name, { timeout: 60000 });
        const saved: Project = await context.save(); assert.notEqual(saved.id, candidate.id);
        assert.deepEqual(saved.nodes, candidate.nodes); assert.deepEqual(saved.scriptText, candidate.scriptText);
        const file = await context.page.locator('.project-title').getAttribute('title'); assert.ok(file);
        assert.deepEqual(await templateMediaHashes(saved, path.dirname(file)), item.media);
        await context.reopen(); assert.deepEqual(await context.read(), saved);
        await context.design('main'); await context.capture('04-independent-reopened');
      });
    },
  };
}
await runDesktopAcceptance({ artifactFolder: 'template-audio-repair-2026-12-07', label: '模板修复', modules });
