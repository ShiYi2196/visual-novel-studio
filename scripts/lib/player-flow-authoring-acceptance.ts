import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import type { Project } from '../../src/core/model';
import { playerFlowAllEntries } from '../../src/core/player-flow-content';
import { projectToText } from '../../src/core/text-script';
import { openDisclosureAncestors } from './ui-disclosures';
import { createPlayerFlowModesFixture, playerFlowModesIds } from './player-flow-modes-fixture';
import type { DesktopAcceptanceModule } from './modular-desktop-context';

const ids = playerFlowModesIds;
const savedComponent = (project: Project, id: string = ids.empty) => project.ui.components.find(component => component.id === id)!;
const savedEntries = (project: Project) => savedComponent(project).list!.flowContent!.custom!.entries;
const laterNarration = '第二句旁白藏着灯塔的铜钥匙。';
const implicitPassageId = 'flow_authoring_implicit_passage';
const implicitNarrationId = 'flow_authoring_implicit_narration';
const implicitLaterNarrationId = 'flow_authoring_implicit_later';

export const playerFlowAuthoringAcceptance: DesktopAcceptanceModule = {
  fixture({ name }) {
    const { project, paragraph } = createPlayerFlowModesFixture();
    project.name = name;
    const passage = project.nodes.find(node => node.id === paragraph.id);
    assert.ok(passage?.kind === 'passage');
    passage.lines.push({ id: 'flow_authoring_later_narration', text: laterNarration, actions: [] });
    project.nodes.splice(project.nodes.indexOf(passage) + 1, 0, {
      id: implicitPassageId, kind: 'passage', name: '潮水之间', sceneId: passage.sceneId, x: passage.x + 260, y: passage.y,
      textHeading: false, next: passage.next, lines: [
        { id: implicitNarrationId, text: '潮水上涨了。', actions: [] },
        { id: implicitLaterNarrationId, text: '涨潮时看见第二盏灯。', actions: [] },
      ],
    });
    passage.next = implicitPassageId;
    savedComponent(project).list!.flowContent = { mode: 'custom', custom: { entries: [] } };
    project.scriptText!.content = projectToText(project);
    return project;
  },
  async run(context) {
    let page = context.page;
    let panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
    let inspector = page.locator('.ui-inspector[data-ui-flow-view]');
    const view = () => inspector.locator('.ui-inspector-view:not([hidden])');
    const dialog = (name: string) => page.getByRole('dialog', { name, exact: true });
    const button = (name: string) => view().getByRole('button', { name, exact: true });
    const inspect = async (id: string = ids.empty) => { await context.design('ui:flowchart'); await context.selectObject(id); };
    const group = async (id: string) => {
      const section = view().locator(`[data-ui-inspector-group="${id}"]`);
      await openDisclosureAncestors(section);
      if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click();
    };
    const openCustom = async () => {
      const current = await inspector.getAttribute('data-ui-flow-view');
      if (current !== 'sources') {
        if (current !== 'map') await inspector.getByRole('button', { name: '返回整张图设置' }).click();
        await group('flow-mode');
        await view().getByRole('button', { name: /管理本图剧情/ }).click();
      }
      await group('flow-sources');
      await button('添加剧情节点').click();
      return dialog('添加剧情节点');
    };
    const initial = await context.read();
    const legacy = playerFlowAllEntries(initial, savedComponent(initial, ids.copy));
    const entrance = legacy.find(entry => entry.owner?.kind === 'scene' && entry.name === '天台入口')!;
    const paragraph = legacy.find(entry => entry.owner?.kind === 'node')!;
    const chapterId = initial.chapters.find(chapter => chapter.name === '第一章')!.id;
    await inspect();

    await context.check('目录折叠、同入口去重、任意旁白搜索和取消', async () => {
      const picker = await openCustom();
      const chapter = picker.getByRole('checkbox', { name: '章节入口：第一章', exact: true });
      const scene = picker.getByRole('checkbox', { name: '小章节入口：天台入口', exact: true });
      await expect(picker).toBeVisible();
      await picker.getByRole('button', { name: '折叠章节：第一章', exact: true }).click();
      await expect(scene).toHaveCount(0);
      await picker.getByRole('button', { name: '展开章节：第一章', exact: true }).click();
      await chapter.check();
      await expect(scene).toBeChecked();
      await expect(scene.locator('xpath=../..')).toContainText('同一入口');
      await scene.uncheck();
      await expect(chapter).not.toBeChecked();
      await scene.check();
      await expect(chapter).toBeChecked();
      await expect(picker.getByRole('complementary', { name: '已选剧情摘要' })).toContainText('已选 1 个入口');
      await picker.getByRole('searchbox').fill('铜钥匙');
      await expect(picker.locator('[data-flow-source-line="flow_authoring_later_narration"]')).toHaveText('旁白' + laterNarration);
      await expect(picker.getByRole('checkbox', { name: '段落入口：做出选择', exact: true })).toBeVisible();
      await context.capture('flow-source-search');
      await picker.getByRole('button', { name: '在目录中定位：天台入口', exact: true }).click();
      await expect(scene).toBeVisible();
      await expect(picker.getByRole('searchbox')).toHaveValue('');
      await picker.getByRole('button', { name: '取消', exact: true }).click();
      await expect(picker).toHaveCount(0);
      assert.deepEqual(savedEntries(await context.save()), []);
    });

    await context.check('直接勾选旁白，同段正文同步并只写入一个隐式段落入口', async () => {
      const picker = await openCustom();
      const search = picker.getByRole('searchbox');
      const later = picker.locator(`[data-flow-source-line="${implicitLaterNarrationId}"]`).getByRole('checkbox');
      const first = picker.locator(`[data-flow-source-line="${implicitNarrationId}"]`).getByRole('checkbox');
      const entry = picker.getByRole('checkbox', { name: '段落入口：潮水之间', exact: true });
      await search.fill('第二盏灯');
      await expect(later).toHaveAccessibleName(/通过旁白勾选段落入口：潮水之间/);
      await later.check();
      await expect(entry).toBeChecked();
      await search.fill('潮水之间');
      await expect(first).toBeChecked();
      await first.uncheck();
      await expect(later).not.toBeChecked();
      await expect(entry).not.toBeChecked();
      await later.check();
      await context.capture('flow-narration-selection');
      await picker.getByRole('button', { name: '确认添加（1）', exact: true }).click();
      const saved = await context.save();
      assert.deepEqual(savedEntries(saved), [{ nodeId: implicitPassageId, owner: { kind: 'node', id: implicitPassageId } }]);
      assert.deepEqual(saved.nodes, initial.nodes);
      await page.keyboard.press('Control+z');
      assert.deepEqual(savedEntries(await context.save()), []);
    });

    await context.check('勾选章节和批量子项只提交一次且单次撤销', async () => {
      const picker = await openCustom();
      await picker.getByRole('checkbox', { name: '章节入口：第一章', exact: true }).check();
      await picker.getByRole('button', { name: '勾选子项：第一章', exact: true }).click();
      await expect(picker.getByRole('button', { name: /确认添加/ })).toBeEnabled();
      await picker.getByRole('button', { name: /确认添加/ }).click();
      const saved = await context.save(), entries = savedEntries(saved);
      assert.equal(entries.find(entry => entry.nodeId === entrance.id)?.owner?.id, chapterId);
      assert.ok(entries.some(entry => entry.nodeId === paragraph.id));
      assert.equal(new Set(entries.map(entry => entry.nodeId)).size, entries.length);
      assert.deepEqual(saved.nodes, initial.nodes);
      await page.keyboard.press('Control+z');
      assert.deepEqual(savedEntries(await context.save()), []);
      await page.keyboard.press('Control+y');
      assert.deepEqual(savedEntries(await context.save()), entries);
      context.evidence.selectedEntries = entries.map(({ nodeId, owner }) => ({ nodeId, owner }));
    });

    await context.check('单节点文字草稿预览、作用范围、应用及保存重开', async () => {
      await view().locator(`[data-flow-custom-node="${paragraph.id}"]`).getByRole('button', { name: /编辑剧情节点/ }).click();
      const original = savedEntries(await context.read()).find(entry => entry.nodeId === paragraph.id);
      const edit = async () => { await button('编辑节点文字').click(); return dialog('编辑节点文字'); };
      const draft = await edit();
      await expect(draft).toContainText('只影响当前图中的本节点');
      await draft.getByRole('textbox', { name: '节点文字第 1 段', exact: true }).fill('只在本图的一级标题');
      await draft.getByRole('button', { name: '添加文字段' }).click();
      await draft.getByRole('textbox', { name: '节点文字第 2 段', exact: true }).fill('小字预览');
      await expect(draft.locator('[data-flow-part="1"]')).toHaveText('小字预览');
      await context.capture('flow-node-draft-preview');
      await draft.getByRole('button', { name: '取消', exact: true }).click();
      assert.deepEqual(savedEntries(await context.save()).find(entry => entry.nodeId === paragraph.id), original);
      const apply = await edit();
      await apply.getByRole('textbox', { name: '节点文字第 1 段', exact: true }).fill('本图灯塔');
      await apply.getByRole('button', { name: '应用文字', exact: true }).click();
      const saved = await context.save();
      assert.equal(savedEntries(saved).find(entry => entry.nodeId === paragraph.id)?.name, '本图灯塔');
      assert.deepEqual(saved.nodes, initial.nodes);
      assert.deepEqual(playerFlowAllEntries(saved, savedComponent(saved, ids.copy)), legacy);
      await context.reopen();
      page = context.page;
      panel = page.locator('.ui-inspector-shell .inspector-scroll:visible');
      inspector = page.locator('.ui-inspector[data-ui-flow-view]');
      assert.deepEqual(savedEntries(await context.read()), savedEntries(saved));
    });

    await context.check('跟随剧本切换同入口别名且保留本图内容', async () => {
      await inspect(ids.copy);
      const before = await context.read();
      await group('flow-mode');
      await view().getByRole('button', { name: /管理显示的剧情/ }).click();
      await group('flow-sources');
      await view().getByRole('button', { name: /选择显示的剧情/ }).click();
      const picker = dialog('选择显示的剧情');
      await expect(picker).toContainText('工程共用');
      await picker.getByRole('button', { name: '改用章节名称：第一章', exact: true }).click();
      await picker.getByRole('searchbox').fill('第二盏灯');
      await expect(picker.getByText('使用此来源时添加剧本段落标题', { exact: false })).toBeVisible();
      await picker.locator(`[data-flow-source-line="${implicitLaterNarrationId}"]`).getByRole('checkbox').check();
      await picker.getByRole('button', { name: '应用选择', exact: true }).click();
      const saved = await context.save();
      assert.equal(playerFlowAllEntries(saved, savedComponent(saved, ids.copy)).find(entry => entry.id === entrance.id)?.owner?.id, chapterId);
      const passageBefore = before.nodes.find(node => node.id === implicitPassageId);
      assert.ok(passageBefore?.kind === 'passage');
      const expected = { ...passageBefore, flowchart: { visible: true } };
      delete expected.textHeading;
      assert.deepEqual(saved.nodes.find(node => node.id === implicitPassageId), expected);
      assert.deepEqual(savedEntries(saved), savedEntries(before));
      await page.keyboard.press('Control+z');
      assert.deepEqual(playerFlowAllEntries(await context.save(), savedComponent(before, ids.copy)), legacy);
    });

    for (const theme of ['codexDark', 'codexLight'] as const) await context.check(`${theme} 199px 面板及共享预设编辑窗`, async () => {
      await context.setTheme(theme);
      await inspect(ids.copy);
      await context.narrowTo199(panel);
      await group('flow-style');
      await context.assertNoHorizontalOverflow('剧情流程图组件', panel, 199);
      await view().getByRole('button', { name: '编辑预设：旧工程主线', exact: true }).click();
      const preset = dialog('节点外观预设');
      await expect(preset).toContainText('工程共用');
      await expect(preset.locator('[data-flow-preview-reference]')).toBeVisible();
      await expect(preset.getByRole('textbox', { name: '预设名称', exact: true })).toHaveValue('旧工程主线');
      await context.capture(`flow-shared-preset-${theme}`);
      await preset.getByRole('button', { name: '完成', exact: true }).click();
      await context.restoreWidth();
    });
  },
};
