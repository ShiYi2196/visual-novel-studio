import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createProject, type PassageNode } from '../../src/core/model';
import { uiInteractionProjectFormat } from '../../src/core/project-format';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openDisclosureAncestors } from './ui-disclosures';

const buttonId = 'qa_story_play_button';

export const storyPlaybackAuthoring: DesktopAcceptanceModule = {
  fixture({ name }) {
    const project = createProject(name);
    project.schemaVersion = uiInteractionProjectFormat;
    project.ui.pages = { say: { layout: 'custom' } };
    project.ui.components.push({ id: buttonId, name: '播放序章按钮', kind: 'button', page: 'say', text: '播放序章', x: .12, y: .18, width: .32, height: .09 });
    const passage = project.nodes.find((node): node is PassageNode => node.kind === 'passage');
    assert.ok(passage);
    passage.name = '序章 · 海边';
    passage.lines[0].text = '潮声又近了。';
    return project;
  },
  async run(context) {
    const { page, check, capture } = context;
    const openButtonStack = async () => {
      await context.design('ui:say');
      await context.selectObject(buttonId);
      const inspector = page.locator('.ui-inspector:visible');
      const interaction = inspector.locator('details[data-ui-inspector-group="interaction"]');
      await openDisclosureAncestors(interaction);
      if (await interaction.getAttribute('open') === null) await interaction.locator(':scope > summary').click();
      return inspector.locator(`[data-ui-click-steps="${buttonId}"]`);
    };
    let stack = await openButtonStack();
    const add = stack.locator('[data-ui-click-add-step] button[aria-label="添加操作"]');
    await check('按钮点击操作按剧情目录添加播放剧情并选择真实段落', async () => {
      await add.click();
      const menu = page.getByRole('dialog', { name: '可添加的点击步骤', exact: true });
      await expect(menu).toBeVisible();
      await menu.getByRole('button', { name: '播放剧情', exact: true }).click();
      const picker = menu.getByLabel('剧情段落', { exact: true });
      const passage = (await context.read()).nodes.find(node => node.kind === 'passage');
      assert.ok(passage);
      await picker.selectOption(passage.id);
      await menu.getByRole('button', { name: '添加选定步骤', exact: true }).click();
      await expect(stack.locator('[data-ui-click-step-kind="playStory"]')).toHaveCount(1);
      await capture('01-play-story-step');
      const saved = await context.save();
      const plan = saved.ui.clickPlans?.find(plan => plan.steps.some(step => step.kind === 'playStory'));
      const step = plan?.steps.find(step => step.kind === 'playStory');
      assert.equal(step?.nodeId, passage.id);
      assert.equal(step?.mode, 'call');
    });
    await check('剧情段落显示首句并可定位原文，跳转模式保留真实引用', async () => {
      const row = stack.locator('[data-ui-click-step-kind="playStory"]');
      await expect(row).toContainText('序章 · 海边');
      await expect(row).toContainText('潮声又近了。');
      const locate = row.getByRole('button', { name: '定位原文', exact: true });
      await expect(locate).toHaveCount(1);
      await locate.click();
      const passage = (await context.read()).nodes.find(node => node.kind === 'passage');
      assert.ok(passage);
      const line = passage.lines.find(line => !line.silent && !!line.text.trim());
      assert.ok(line);
      await expect(page.locator(`[id="line-${line.id}"].selected`)).toBeVisible();
      stack = await openButtonStack();
      const selectedRow = stack.locator('[data-ui-click-step-kind="playStory"]');
      const title = selectedRow.locator('.ui-click-steps-row-title');
      if (await title.getAttribute('aria-expanded') === 'false') await title.click();
      const mode = selectedRow.getByLabel('剧情播放方式', { exact: true });
      await mode.selectOption('jump');
      const saved = await context.save();
      const step = saved.ui.clickPlans?.flatMap(plan => plan.steps).find(step => step.kind === 'playStory');
      assert.equal(step?.mode, 'jump');
      await capture('02-play-story-location-and-jump');
    });
    await check('查看页面流程可见播放剧情真实出口卡', async () => {
      await page.locator('[data-workspace-tab="flowchart"]').click();
      await page.getByLabel('查看页面流程', { exact: true }).selectOption('ui:say');
      await expect(page.locator('.game-flow-node.story')).toContainText('跳转剧情 · 序章 · 海边');
      await capture('03-play-story-page-flow');
      stack = await openButtonStack();
    });
    await check('转换为事件图蓝图后保留播放剧情节点与真实段落设置', async () => {
      const convert = stack.getByRole('button', { name: '转为事件图蓝图', exact: true });
      await expect(convert).toHaveCount(1);
      await convert.click();
      await expect(page.locator('.node-kind-playStory')).toHaveCount(1);
      await page.locator('.node-kind-playStory').getByRole('button', { name: '编辑节点参数', exact: true }).click();
      await expect(page.getByLabel('剧情段落', { exact: true })).toHaveValue((await context.read()).nodes.find(node => node.kind === 'passage')!.id);
      await expect(page.getByLabel('剧情播放方式', { exact: true })).toHaveValue('jump');
      const saved = await context.save();
      const passage = saved.nodes.find(node => node.kind === 'passage');
      assert.ok(passage);
      const playback = saved.blueprints.flatMap(graph => graph.nodes).find(node => node.type === 'playStory');
      assert.equal(playback?.properties.nodeId, passage.id);
      assert.equal(playback?.properties.mode, 'jump');
      await capture('04-play-story-blueprint');
    });
  },
};
