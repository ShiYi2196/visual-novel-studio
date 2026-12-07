import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { createProject, type StoryNode } from '../../src/core/model';
import type { DesktopAcceptanceModule } from './modular-desktop-context';
import { openStoryMode } from './story-workspace';

export const sceneCallPreviewBranches: DesktopAcceptanceModule = {
  async fixture({ name, projectFile }) {
    const project = createProject(name);
    const sceneId = project.scenes[0].id;
    const floor = path.join(path.dirname(projectFile), 'assets');
    await fs.mkdir(floor, { recursive: true });
    for (const { id, name, color } of [
      { id: 'quay_lights', name: '码头灯火', color: [42, 99, 126, 255] },
      { id: 'warehouse_lights', name: '仓库暖灯', color: [134, 91, 50, 255] },
    ]) {
      const image = new PNG({ width: 320, height: 180 });
      image.data.fill(Buffer.from(color));
      await fs.writeFile(path.join(floor, `${id}.png`), PNG.sync.write(image));
      project.assets.push({ id, name, kind: 'image', path: `assets/${id}.png`, width: image.width, height: image.height });
    }
    const position = (id: string, name: string) => ({ id, name, sceneId, x: 80, y: 80 });
    const passage = (id: string, name: string, text: string, next?: string, background?: string): StoryNode => ({
      ...position(id, name), kind: 'passage', next,
      lines: [{ id: `${id}_line`, text, actions: background ? [{ kind: 'background', assetId: background, transition: 'none' }] : [] }],
    });
    const choice = (id: string, name: string, choices: Extract<StoryNode, { kind: 'choice' }>['choices']): StoryNode => ({ ...position(id, name), kind: 'choice', prompt: name, choices });
    project.nodes = [
      { ...position('route_start', '开始'), kind: 'start', next: 'route_opening' },
      passage('route_opening', '巡逻开始', '天刚黑，巡逻开始了。', 'route_menu'),
      choice('route_menu', '巡逻路线', [
        { id: 'left', text: '走码头', target: 'left_menu' },
        { id: 'right', text: '进仓库', target: 'right_menu' },
        { id: 'dead', text: '提前离开', target: 'route_end' },
      ]),
      choice('left_menu', '码头岔口', [{ id: 'quay', text: '查看码头灯火', target: 'left_quay' }, { id: 'desk', text: '查看值班记录', target: 'left_desk' }]),
      passage('left_quay', '码头灯火', '岸边灯火亮着。', 'route_merge', 'quay_lights'),
      passage('left_desk', '值班记录', '值班室还亮着灯。', 'route_merge', 'warehouse_lights'),
      choice('right_menu', '仓库入口', [{ id: 'entry', text: '从正门进入', target: 'right_entry' }]),
      passage('right_entry', '仓库正门', '仓库里还亮着暖灯。', 'route_merge', 'warehouse_lights'),
      passage('route_merge', '返回值班点', '巡逻结束，回到值班点。', 'route_end'),
      { ...position('route_end', '结束'), kind: 'end' },
    ];
    project.entryId = 'route_start';
    return project;
  },
  async run({ page, check, capture, assertPopoverFits }) {
    await openStoryMode(page, 'script');
    const preview = page.locator('.story-preview-content:visible');
    const trigger = preview.getByRole('button', { name: '预览分支', exact: true });
    const panel = page.getByRole('dialog', { name: '预览分支', exact: true });
    const first = panel.getByLabel('预览分支 1：巡逻路线', { exact: true });
    const second = panel.getByLabel('预览分支 2：码头岔口', { exact: true });
    const reset = panel.getByRole('button', { name: '恢复自动预览路径', exact: true });
    const inheritedBackground = preview.locator('.text-stage-background');
    const note = panel.locator('.text-preview-note').filter({ hasText: /示例路径|符合所选分支/ });
    const selectPassage = (id: string) => page.locator(`#node-${id} .dialogue-input`).click();

    await check('只有存在分支时显示入口，实时预览正文没有常驻路径历史', async () => {
      await selectPassage('route_opening');
      await expect(preview).toHaveAttribute('data-preview-key', 'route_opening/route_opening_line');
      await expect(trigger).toHaveCount(0);
      await selectPassage('route_merge');
      await expect(preview).toHaveAttribute('data-preview-key', 'route_merge/route_merge_line');
      await expect(inheritedBackground).toHaveAttribute('alt', '背景：码头灯火');
      await expect(preview.locator('.preview-detail-scroll').getByText('预览路径与选择历史', { exact: true })).toHaveCount(0);
      await expect(preview.locator('.preview-detail-scroll').getByRole('combobox')).toHaveCount(0);
      await expect(preview.locator('.preview-detail-scroll').getByText(/示例路径|符合所选分支/)).toHaveCount(0);
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(panel).toBeHidden();
      await capture('01-preview-branches-closed');
    });

    await check('分支弹层按需打开，修改早先选择后重新计算后续分支', async () => {
      await trigger.click();
      await expect(panel).toBeVisible();
      await expect(note).toContainText('走码头');
      await expect(first).toHaveValue('left');
      await expect(second).toHaveValue('quay');
      await assertPopoverFits('预览分支', panel);
      await second.selectOption('desk');
      await expect(note).toContainText('查看值班记录');
      await expect(inheritedBackground).toHaveAttribute('alt', '背景：仓库暖灯');
      await capture('02-preview-branches-selected');
      await first.selectOption('right');
      await expect(note).toContainText('进仓库');
      await expect(second).toHaveCount(0);
      await first.selectOption('left');
      await expect(second).toHaveValue('quay');
      await expect(inheritedBackground).toHaveAttribute('alt', '背景：码头灯火');
    });

    await check('不可达路径可恢复自动选择，Esc 关闭弹层并回到入口', async () => {
      await first.selectOption('dead');
      await expect(note).toContainText('符合所选分支');
      await expect(inheritedBackground).toHaveCount(0);
      await reset.click();
      await expect(first).toHaveValue('left');
      await expect(second).toHaveValue('quay');
      await expect(inheritedBackground).toHaveAttribute('alt', '背景：码头灯火');
      await panel.getByRole('button', { name: '关闭预览分支', exact: true }).focus();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(trigger).toBeFocused();
      await expect(page.locator('.workbench-save-state')).toHaveAttribute('data-unsaved', 'false');
      await capture('03-preview-branches-reset');
    });
  },
};
