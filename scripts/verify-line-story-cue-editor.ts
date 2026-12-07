import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { type Project } from '../src/core/model';
import { lineStoryFixture } from '../tests/fixtures/line-story-cue';
import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { closeLineSheet, lineSheetPreview, openLineSheet, saveLineSheet, storySidePreview } from './lib/line-sheet-workspace';

function getSheet(project: Project) {
  const node = project.nodes.find(candidate => candidate.id === 'arrival');
  assert.ok(node?.kind === 'passage');
  const sheet = node.lines[0].actions.find(action => action.kind === 'linePerformance');
  assert.ok(sheet?.kind === 'linePerformance'); return sheet;
}

await runDesktopAcceptance({ label: '本句剧情指令', artifactFolder: 'character-editor-polish-2026-12-01', modules: {
  'line-story-cue': { fixture() {
    const { project } = lineStoryFixture(); getSheet(project).cues = []; return project;
  }, async run(context) {
    const { page } = context;
    await page.locator('.view-tabs').getByRole('button', { name: '剧本', exact: true }).click();
    await page.getByRole('group', { name: '剧本编辑模式', exact: true }).getByRole('button', { name: '文本编辑', exact: true }).click();
    const input = page.locator('textarea.text-source-input:visible');
    await expect.poll(() => input.inputValue()).toContain('Old line.');
    await input.evaluate((text: HTMLTextAreaElement) => { const position = text.value.indexOf('Old line.'); text.focus(); text.setSelectionRange(position, position); }); await input.press('ArrowRight');
    await expect(storySidePreview(page)).toHaveAttribute('data-preview-key', 'arrival/departing');
    await openLineSheet(page);
    const preview = lineSheetPreview(page);
    const panel = preview.getByRole('region', { name: '本句演出时间轴', exact: true });
    const add = panel.getByRole('button', { name: '触发点', exact: true });
    await context.check('指令轨用数值类型的作品参数和真实玩法目标', async () => {
      await add.click(); await panel.getByRole('button', { name: '修改作品参数', exact: true }).click();
      await panel.getByLabel('指令作品参数', { exact: true }).selectOption('score');
      await panel.getByLabel('参数修改方式', { exact: true }).selectOption('subtract');
      const amount = panel.getByLabel('指令参数值', { exact: true }); await amount.fill('3'); await amount.press('Tab');
      await context.capture('01-parameter', panel);
      await add.click(); await panel.getByRole('button', { name: '转入剧情', exact: true }).click();
      const target = panel.getByLabel('转入剧情节点', { exact: true }); await target.selectOption('game');
      await expect(target).toHaveValue('game'); await context.capture('02-game-target', panel);
      const saved = await saveLineSheet(context); const sheet = getSheet(saved);
      assert.deepEqual(sheet.cues.map(cue => cue.action.kind === 'storyCue' && cue.action.command), [{ operation: 'set', variableId: 'score', mode: 'subtract', value: 3 }, { operation: 'route', targetId: 'game' }]);
    });
    await context.check('播放头经过转入点不跳离当前编辑行，也不修改工程初值', async () => {
      const local = panel.getByLabel('本句播放头（秒）', { exact: true }); await local.fill('1'); await local.press('Tab'); await local.fill('0'); await local.press('Tab');
      await expect(preview).toHaveAttribute('data-preview-key', 'arrival/departing'); assert.equal((await context.read()).variables.find(variable => variable.id === 'score')?.initial, 10);
    });
    await closeLineSheet(page);
  } },
} });
