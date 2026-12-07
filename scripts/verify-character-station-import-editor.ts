import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject } from '../src/core/model';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { closeLineSheet, lineSheetDialog, lineSheetPreview, openLineSheet, saveLineSheet, storySidePreview } from './lib/line-sheet-workspace';

await runDesktopAcceptance({ label: '关键帧导入角色站位', artifactFolder: 'character-editor-polish-2026-12-01', modules: {
  'line-station-import': {
    fixture: async ({ projectFile }) => {
      const project = createProject('本句站位导入');
      project.width = 960; project.height = 540;
      project.assets.push({ id: 'portrait', name: '合成立绘', path: 'portrait.svg', kind: 'image', width: 160, height: 280 });
      await fs.mkdir(path.dirname(projectFile), { recursive: true });
      await fs.writeFile(path.join(path.dirname(projectFile), 'portrait.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="280"><rect x="20" y="10" width="120" height="270" rx="35" fill="#c5784f"/></svg>');
      project.characters = [{ id: 'actor', name: '目标角色', color: '#ffffff', expressions: [{ id: 'normal', name: '通常', assetId: 'portrait' }], displayPresets: [{ id: 'target', name: '指定站位', x: .65, y: .85, scale: 5, useDefaultFraming: false }] }];
      const sheet = createLinePerformance('sheet'), commands = addLineTrack(sheet, 'command');
      putLineCue(sheet, commands.id, 2, { kind: 'pause', seconds: 0 });
      project.nodes.find(node => node.kind === 'passage')!.lines = [{ id: 'import_line', text: '站位导入只改变当前角色。', actions: [
        { kind: 'show', characterId: 'actor', expressionId: 'normal', x: .25, y: .8, scale: 1, layer: 10, transition: 'none', lifetime: 'persistent', actorMotion: false },
        { kind: 'show', characterId: 'actor', expressionId: 'normal', instanceId: '2', x: .75, y: .8, scale: 1, layer: 10, transition: 'none', lifetime: 'persistent', actorMotion: false },
        { kind: 'pause', seconds: 2 }, sheet,
      ] }];
      return withAuthorWorkflowFormat(project);
    },
    run: async context => {
      const { page } = context;
      await context.check('本句原点之后导入当前编号角色，保留缩放且不影响其他实例', async () => {
        await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
        await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '文本编辑', exact: true }).click();
        const source = page.locator('textarea.text-source-input:visible');
        await expect.poll(() => source.inputValue()).toContain('站位导入只改变当前角色。');
        await source.evaluate((element: HTMLTextAreaElement) => { const position = element.value.indexOf('站位导入只改变当前角色。'); element.focus(); element.setSelectionRange(position, position); });
        await source.press('ArrowRight');
        await context.capture('00-preview-without-sheet');
        await openLineSheet(page);
        const preview = lineSheetPreview(page);
        const panel = preview.getByRole('region', { name: '本句演出时间轴', exact: true });
        const clock = panel.getByLabel('本句播放头（秒）', { exact: true }); await clock.fill('0.6'); await clock.press('Tab');
        await panel.getByLabel('添加角色轨道', { exact: true }).selectOption({ label: '目标角色 · 第 2 个' });
        await panel.locator('.line-sheet-actor-fields > summary').click();
        const before = await saveLineSheet(context);
        await panel.getByLabel('导入角色站位', { exact: true }).selectOption('target');
        await expect(panel.getByLabel('横向位置（%）', { exact: true })).toHaveValue('65');
        await expect(panel.getByLabel('纵向位置（%）', { exact: true })).toHaveValue('85');
        await expect(panel.getByLabel('缩放（%）', { exact: true })).toHaveValue('100');
        const saved = await saveLineSheet(context);
        const sheet = saved.nodes.find(node => node.kind === 'passage')!.lines[0].actions.find(action => action.kind === 'linePerformance')!;
        assert.ok(sheet.kind === 'linePerformance');
        const cue = sheet.cues.find(item => item.action.kind === 'playActorMotion');
        assert.ok(cue?.action.kind === 'playActorMotion' && cue.action.motion.source === 'inline');
        assert.equal(cue.at, .6); assert.equal(cue.action.instanceId, '2'); assert.deepEqual(Object.keys(cue.action.motion.curves).sort(), ['x', 'y']);
        assert.deepEqual(saved.characters, before.characters);
        const actors = preview.locator('.preview-stage-frame .text-stage-actor[data-character-id="actor"]');
        assert.deepEqual((await actors.evaluateAll(elements => elements.map(element => parseFloat((element as HTMLElement).style.left)))).sort(), [25, 65]);
        await context.capture('01-line-station-import');
        await closeLineSheet(page);
        await page.getByRole('button', { name: '撤销', exact: true }).click();
        assert.deepEqual((await context.save()).nodes, before.nodes);
        await page.getByRole('button', { name: '重做', exact: true }).click();
        assert.deepEqual((await context.save()).nodes, saved.nodes);
      });
      await context.check('演出指令独立开窗，收起重开及 Esc 返回后实时预览不带时间轴', async () => {
        await openLineSheet(page);
        const preview = lineSheetPreview(page);
        const panel = preview.getByRole('region', { name: '本句演出时间轴', exact: true });
        await panel.getByRole('button', { name: '收起本句演出', exact: true }).click();
        await expect(panel).toHaveCount(0);
        await preview.locator('.line-sheet-switcher').getByRole('button', { name: '本句演出', exact: true }).click();
        await expect(panel).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(lineSheetDialog(page)).toHaveCount(0);
        await expect(storySidePreview(page).locator('.line-sheet-switcher, .line-performance-sheet')).toHaveCount(0);
        await openLineSheet(page);
        await expect(panel.locator('.line-cue-clip')).toHaveCount(2);
        await closeLineSheet(page);
      });
    },
  },
} });
