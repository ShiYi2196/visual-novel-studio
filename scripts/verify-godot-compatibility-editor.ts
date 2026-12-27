import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createProject, projectSchema } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { insertUiObject } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { openStoryMode } from './lib/story-workspace';
import { signalGif } from './lib/timed-gif-fixture';
import { expectWorkbenchSaved, workbenchSaveState } from './lib/ui-design-controls';

const dialogue = '旁白：岸边的灯亮了。';
const source = ['# 章节：夜航', '# 小章节：港口', '# 段落：靠岸', dialogue, '@返回标题界面'].join('\n');

function controls(page: Page) {
  const check = page.getByRole('button', { name: '检查 Godot 兼容性', exact: true });
  const panel = page.getByRole('region', { name: '问题与运行结果' });
  const status = panel.getByRole('status');
  const issues = panel.getByRole('group', { name: 'Godot 兼容性问题' });
  const toggle = page.locator('[aria-controls="workbench-problems"]');
  return { check, panel, status, issues, toggle };
}

await runDesktopAcceptance({ label: 'Godot 兼容性检查', artifactFolder: 'godot-compatibility', modules: {
  story: {
    async fixture({ name, projectFile }) {
      const { project, issues } = applyTextScript(createProject(name), source);
      assert.deepEqual(issues, []);
      const file = 'assets/场景/signal.gif';
      const assetPath = path.join(path.dirname(projectFile), file);
      await fs.mkdir(path.dirname(assetPath), { recursive: true });
      await fs.writeFile(assetPath, signalGif, { flag: 'wx' });
      project.assets.push({ id: 'signal', name: '信号灯', path: file, kind: 'image', category: 'scene', width: 16, height: 16 });
      ensureAssetAssignments(project);
      assert.deepEqual(validateProject(projectSchema.parse(project)), []);
      return project;
    },
    async run(context) {
      const { page } = context;
      const { check, panel, status, issues, toggle } = controls(page);
      const original = await context.read();
      const input = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
      const selection = () => input.evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd));
      const workers: string[] = [];
      page.on('worker', worker => {
        if (worker.url().includes('godot-compatibility.worker')) workers.push(worker.url());
      });
      await openStoryMode(page, 'text');
      const initial = await input.inputValue();
      assert.ok(initial.includes(dialogue));
      await context.check('手动启动静态检查，正常工程显示范围与零诊断', async () => {
        await expect(toggle).toHaveText('检查通过');
        await expect(panel).toBeHidden();
        assert.equal(workers.length, 0);
        await check.focus();
        await check.press('Enter');
        await expect(status).toContainText('Godot 检查完成 · 0 个错误 · 0 个警告', { timeout: 60_000 });
        await expect(status).toContainText('启动流程、可达剧情和相关界面');
        await expect(status).toContainText('素材文件与发布环境');
        await expect(issues).toHaveCount(0);
        await expect(check).toBeEnabled();
        await expectWorkbenchSaved(page);
        assert.equal(workers.length, 1);
        await context.capture('01-检查完成');
      });
      await context.check('未应用文本中的 GIF 背景触发真实编译错误并定位到对应对白', async () => {
        const draft = initial.replace(dialogue, '@背景：信号灯\n' + dialogue);
        await input.fill(draft);
        await expect(status).toHaveAttribute('data-status', 'stale');
        await expect(toggle).toHaveText('Godot 待复查');
        assert.equal(workers.length, 1);
        await check.click();
        await expect(status).toContainText('1 个错误 · 0 个警告', { timeout: 60_000 });
        await expect(toggle).toHaveText('1 个错误');
        const row = issues.locator('[data-code="preview.godot.story"] .diagnostic-main');
        await expect(row).toContainText('Godot 暂不支持素材「信号灯」的格式');
        await expect(row).toContainText('定位文本');
        await row.click();
        await expect(input).toBeFocused();
        await expect.poll(selection).toBe(dialogue);
        await expect(input).toHaveValue(draft);
        await expect(workbenchSaveState(page)).toHaveAttribute('data-unsaved', 'true');
        assert.deepEqual(await context.read(), original);
        await context.capture('02-草稿编译错误定位');
        await input.press('Control+z');
        await expect(input).toHaveValue(initial);
        await expect(status).toHaveAttribute('data-status', 'stale');
        await expect(issues).toHaveCount(0);
        await expectWorkbenchSaved(page);
        assert.equal(workers.length, 2);
      });
      await context.check('解析失败不显示编译通过，自动检查和手动检查共享一条定位记录', async () => {
        const invalid = '@未知指令：信号灯';
        await input.fill(initial.replace(dialogue, invalid + '\n' + dialogue));
        await expect(toggle).toHaveText(/个错误/);
        await check.click();
        await expect(status).toHaveAttribute('data-status', 'invalidText', { timeout: 60_000 });
        await expect(status).toContainText('Godot 编译尚未执行');
        const row = panel.locator('.diagnostic-main.error').filter({ hasText: invalid });
        await expect(row).toHaveCount(1);
        await row.click();
        await expect.poll(selection).toBe(invalid);
        await context.capture('03-文本错误定位');
        await input.press('Control+z');
        await expect(input).toHaveValue(initial);
        await expect(status).toHaveAttribute('data-status', 'stale');
        await check.click();
        await expect(status).toContainText('0 个错误 · 0 个警告', { timeout: 60_000 });
        await expect(panel.locator('.diagnostic-item')).toHaveCount(0);
        await expectWorkbenchSaved(page);
        assert.deepEqual(await context.read(), original);
        assert.equal(workers.length, 4);
        await expect.poll(() => page.workers().some(worker => worker.url().includes('godot-compatibility.worker'))).toBe(false);
      });
    },
  },
  dialogue: {
    fixture({ name }) {
      const project = createProject(name);
      project.nodes.find(node => node.kind === 'passage')!.lines[0].text = '岸边的灯亮了。';
      project.ui.pages = { say: { layout: 'custom' } };
      insertUiObject(project, 'ui:say', 'text', { name: '对白正文', binding: 'dialogue', visible: false });
      assert.deepEqual(validateProject(projectSchema.parse(project)), []);
      return project;
    },
    async run(context) {
      const { page } = context;
      const original = await context.read();
      const member = original.ui.components.find(component => component.binding === 'dialogue');
      assert.ok(member?.objectId);
      const { check, status, issues, toggle } = controls(page);
      await context.setTheme('codexLight');
      await context.setWindowWidth(1024);
      await context.check('隐藏正文触发 Godot 降级警告，定位到对应对话页对象', async () => {
        await expect(check).toBeInViewport({ ratio: .99 });
        await check.click();
        await expect(status).toContainText('0 个错误 · 1 个警告', { timeout: 60_000 });
        await expect(toggle).toHaveText('1 个提示');
        const warning = issues.locator('[data-code="preview.godot.dialogue"]');
        await expect(warning).toHaveAttribute('data-component-id', member.id);
        await expect(warning).toContainText('Godot 将使用默认对话框');
        await warning.locator('.diagnostic-main').click();
        await expect(page.getByLabel('设计页面', { exact: true })).toHaveValue('say');
        const selected = page.locator('[data-hierarchy-id="' + member.objectId + '"]');
        await expect(selected).toHaveAttribute('aria-selected', 'true');
        await expect(selected).toBeInViewport();
        await expectWorkbenchSaved(page);
        assert.deepEqual(await context.read(), original);
        await context.capture('04-浅色窄窗警告定位');
      });
    },
  },
} });
