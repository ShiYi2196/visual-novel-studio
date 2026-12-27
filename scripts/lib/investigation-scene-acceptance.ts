import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, type Project } from '../../src/core/model';
import { readInvestigationScene } from '../../src/core/investigation-scene';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { expectCandidate, install } from '../../tests/helpers/extension-packages';
import { tideSceneBackground } from './tide-scene-background';
import { openGamePresetLibrary } from './story-workspace';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

const copiedName = '北港仓库调查';
const presetNamed = (project: Project, name: string) => {
  const preset = project.gamePresets?.find(item => item.name === name);
  assert.ok(preset?.scene, name); return preset;
};

export const investigationSceneAcceptance: DesktopAcceptanceModule = {
  async fixture({ root, name, fixtureDirectory, projectFile }) {
    const source = await readExtensionFolder(path.join(root, 'resources/extensions/studio.tide-archive-1.2.0'));
    const project = expectCandidate(install(createProject(name), source));
    project.variables.push({ id: 'received_clue', name: '调查线索', type: 'string', initial: '', persistent: false });
    project.storyGroups = project.scenes.map(scene => ({ id: `investigation_group_${scene.id}`, name: '调查前的剧情', sceneId: scene.id, x: 0, y: 0, nodeIds: project.nodes.filter(node => node.sceneId === scene.id).map(node => node.id) }));
    for (const asset of project.assets) {
      const file = path.resolve(path.dirname(projectFile), asset.path);
      assert.ok(file.startsWith(path.resolve(fixtureDirectory) + path.sep));
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, tideSceneBackground());
    }
    return project;
  },
  async run(context) {
    let page = context.page;
    const library = () => page.getByRole('dialog', { name: '玩法预设', exact: true });
    const action = (name: string) => library().getByRole('button', { name, exact: true });
    const open = async (name?: string) => {
      await openGamePresetLibrary(page);
      await expect(library()).toBeVisible();
      if (name) await library().getByRole('navigation', { name: '玩法预设列表' }).getByRole('button', { name, exact: true }).click();
    };
    const close = async () => { await action('关闭玩法预设').click(); await expect(library()).not.toBeVisible(); };
    const initial = await context.read(), original = presetNamed(initial, '信号室的夜潮');
    const originalPage = initial.ui.customPages.find(item => item.id === original.pageId);
    const originalGraph = initial.blueprints.find(item => item.id === original.scene!.bindings.graphId);
    await context.check('扩展示例直达场景副本，取消不生成页面或预设', async () => {
      await open('信号室的夜潮');
      await expect(action('新建作品场景')).toBeEnabled();
      await expect(library()).toContainText(`扩展 · ${initial.extensions!.installed[0].name}`);
      await action('复制为作品场景').click();
      await expect(library().getByLabel('场景名称')).toHaveValue('信号室的夜潮 · 副本');
      await expect(library().locator('.investigation-scene-background')).toBeVisible();
      await expect.poll(() => library().locator('.investigation-scene-background').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(1280);
      assert.equal(await library().locator('[data-investigation-point]').count(), 3);
      await action('添加互动点').click();
      await action('取消编辑').click(); await close();
      const saved = await context.save();
      assert.deepEqual(saved.gamePresets, initial.gamePresets);
      assert.deepEqual(saved.ui.customPages, initial.ui.customPages);
    });
    await context.check('拖放、取消手势、添加复制删除和紧凑字段编辑', async () => {
      await open('信号室的夜潮'); await action('复制为作品场景').click();
      await library().getByLabel('场景名称').fill(copiedName);
      await library().getByLabel('场景画面标题').fill('仓库里的最后一盏灯');
      await action('添加互动点').click();
      await library().getByLabel('互动点名称', { exact: true }).fill('仓库门牌');
      await library().getByLabel('互动点点击后内容').fill('门牌上刻着一个被擦去的名字。');
      await library().getByLabel('互动点返回内容').fill('旧门牌');
      await library().getByLabel('互动点横向', { exact: true }).fill('45');
      await library().getByLabel('互动点纵向', { exact: true }).fill('36');
      const point = library().getByRole('button', { name: '选择互动点：仓库门牌', exact: true });
      const before = await point.boundingBox(); assert.ok(before);
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2); await page.mouse.down();
      await page.mouse.move(before.x + before.width / 2 + 35, before.y + before.height / 2 + 18, { steps: 8 });
      await page.keyboard.press('Escape'); await page.mouse.up();
      await expect(library()).toBeVisible(); await expect(library().getByLabel('互动点横向', { exact: true })).toHaveValue('45');
      await point.press('ArrowRight'); await expect(library().getByLabel('互动点横向', { exact: true })).toHaveValue('45.1');
      const resize = library().getByRole('button', { name: '调整互动点大小：仓库门牌' });
      await resize.press('Shift+ArrowRight');
      await action('复制互动点').click(); assert.equal(await library().locator('[data-investigation-point]').count(), 5);
      await action('删除互动点').click(); assert.equal(await library().locator('[data-investigation-point]').count(), 4);
      await context.capture('investigation-scene-edit-dark');
    });
    await context.check('本地互动测试明确区分查看、读完结束和取消', async () => {
      await action('测试互动').click();
      await action('互动：翻开的航海日志').click();
      await expect(library().locator('.investigation-scene-detail')).toContainText('东侧旧码头');
      await action('互动：桌上的铜钥匙').click();
      await expect(library().getByLabel('互动测试结果')).toContainText('仓库编号 07');
      await action('留在场景').click();
      await expect(library().locator('.investigation-scene-detail')).toContainText('东侧旧码头');
      await action('互动：桌上的铜钥匙').click(); await action('读完并结束互动').click();
      await expect(library().getByLabel('互动测试结果')).toContainText('七号仓库的钥匙');
      await action('重新测试互动').click(); await action('取消互动').click();
      await expect(library().getByLabel('互动测试结果')).toContainText('剧本接收参数保持不变');
      await context.capture('investigation-test-cancel'); await action('返回布置').click();
    });
    await context.check('一次保存与撤销保留扩展原页，副本有独立事件图', async () => {
      await action('保存场景').click(); await expect(action('编辑场景')).toBeVisible(); await close();
      await expect(page.getByRole('region', { name: '全部玩法', exact: true }).getByLabel('场景名称', { exact: true })).toHaveValue(copiedName);
      const saved = await context.save(), copied = presetNamed(saved, copiedName);
      assert.notEqual(copied.pageId, original.pageId);
      assert.notEqual(copied.scene!.bindings.graphId, original.scene!.bindings.graphId);
      assert.equal(readInvestigationScene(saved, copied).points.length, 4);
      assert.deepEqual(saved.ui.customPages.find(item => item.id === original.pageId), originalPage);
      assert.deepEqual(saved.blueprints.find(item => item.id === originalGraph?.id), originalGraph);
      await page.keyboard.press('Control+z'); assert.equal((await context.save()).gamePresets?.length, initial.gamePresets?.length);
      await page.keyboard.press('Control+y'); assert.equal((await context.save()).gamePresets?.length, (initial.gamePresets?.length ?? 0) + 1);
    });
    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 调查编辑窗口缩放与内容范围`, async () => {
      await context.setTheme(theme); await context.setWindowWidth(1100); await open(copiedName); await action('编辑场景').click();
      await context.assertPopoverFits('调查场景编辑窗口', library());
      const overflow = await library().locator('.investigation-editor-workspace').evaluate(element => element.scrollWidth - element.clientWidth);
      assert.ok(overflow <= 1, String(overflow));
      await context.capture(`investigation-scene-${theme}-compact`);
      await action('取消编辑').click(); await close(); await context.restoreWidth();
    });
    await context.check('场景可直接放入剧本并选择返回线索参数', async () => {
      await open(copiedName); await action('在剧本使用').click(); await expect(library()).not.toBeVisible();
      await expect(page.getByLabel('调用玩法预设')).toBeVisible();
      await page.locator('.game-preset-call-results > summary').click();
      await page.getByLabel('接收结果 取得的线索').selectOption('received_clue');
      const saved = await context.save(), preset = presetNamed(saved, copiedName);
      const node = saved.nodes.find(item => item.kind === 'minigame' && item.presetId === preset.id);
      assert.ok(node?.kind === 'minigame'); assert.equal(node.presetOutputs?.clue, 'received_clue');
      assert.ok(saved.storyGroups?.some(group => group.nodeIds.includes(node.id)), '玩法沿用插入位置所属的剧情组');
      const nodes = page.locator('.react-flow__node');
      const created = nodes.filter({ has: page.getByText(copiedName, { exact: true }) }).first();
      await expect(created).toBeVisible();
      const overlap = await nodes.evaluateAll((elements, nodeId) => {
        const added = elements.find(element => element.getAttribute('data-id') === nodeId);
        if (!added) return '新增玩法节点未显示';
        const bounds = added.getBoundingClientRect();
        return elements.some(element => {
          if (element === added || element.contains(added) || element.classList.contains('react-flow__node-storySceneFrame')) return false;
          const other = element.getBoundingClientRect();
          return Math.min(bounds.right, other.right) - Math.max(bounds.left, other.left) > 1 && Math.min(bounds.bottom, other.bottom) - Math.max(bounds.top, other.top) > 1;
        });
      }, node.id);
      assert.equal(overlap, false, '新增玩法节点不应遮住已有节点');
      await context.capture('investigation-story-call');
    });
    await context.check('保存重开后仍可直观编辑同一互动点', async () => {
      await context.reopen(); page = context.page; await open(copiedName); await action('编辑场景').click();
      await expect.poll(() => library().locator('.investigation-scene-background').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBe(1280);
      assert.equal(await library().locator('[data-investigation-point]').count(), 4);
      await library().getByLabel('互动点列表').getByRole('button', { name: '仓库门牌', exact: true }).click();
      await expect(library().getByLabel('互动点点击后内容')).toHaveValue('门牌上刻着一个被擦去的名字。');
      await expect(library().getByLabel('互动点横向', { exact: true })).toHaveValue('45.1');
      await action('取消编辑').click(); await close();
    });
  },
};
