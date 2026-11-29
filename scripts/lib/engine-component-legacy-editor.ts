import assert from 'node:assert/strict';
import { expect, type Page } from '@playwright/test';
import { behaviorScriptPins, compileBehaviorScript } from '../../src/core/behavior-script';
import { createBlueprintGraph } from '../../src/core/blueprint';
import type { BlueprintGraph, Project, UiComponent } from '../../src/core/model';
import { openDisclosureAncestors } from './ui-disclosures';

const legacyIds = {
  page: 'ui:say', single: 'qa_legacy_single_host', multi: 'qa_legacy_multi_host',
  singleGraph: 'qa_legacy_single_function', multiGraph: 'qa_legacy_multi_function',
  root: 'qa_legacy_event_root', member: 'qa_legacy_event_member',
  rootGraph: 'qa_legacy_event_show', memberGraph: 'qa_legacy_event_click',
} as const;

export function addEngineComponentLegacyFixture(project: Project) {
  const ids = legacyIds;
  const makeGraph = (id: string, name: string, source: string): BlueprintGraph => ({
    ...createBlueprintGraph('function', name), id, nodes: [], links: [],
    script: { language: 'vns-ts', version: 1, source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 1 })),
  });
  const makeControl = (id: string, name: string, kind: UiComponent['kind'], x: number): UiComponent => ({
    id, page: 'say', kind, name, text: name, x, y: .32, width: .16, height: .07,
  });
  const first = makeControl('qa_legacy_caption_first', '旧脚本第一文字', 'text', .06);
  const second = makeControl('qa_legacy_caption_second', '旧脚本第二文字', 'text', .23);
  const singleScript = makeGraph(ids.singleGraph, '旧脚本 · 唯一目标', 'function change(target: component): void { setText(target, "转换后仍只写原文字"); }');
  const multiScript = makeGraph(ids.multiGraph, '旧脚本 · 两个目标', 'function change(first: component, second: component): void { setText(first, "第一"); setText(second, "第二"); }');
  const single = makeControl(ids.single, '单目标旧脚本按钮', 'button', .4);
  const multi = makeControl(ids.multi, '多目标旧脚本按钮', 'button', .57);
  single.action = 'return';
  single.scriptBehaviors = [{ id: 'qa_legacy_single_mount', graphId: singleScript.id, event: 'click', inputs: { target: { source: 'component', componentId: first.id } } }];
  multi.scriptBehaviors = [{ id: 'qa_legacy_multi_mount', graphId: multiScript.id, event: 'click', inputs: { first: { source: 'component', componentId: first.id }, second: { source: 'component', componentId: second.id } } }];
  const show = { ...createBlueprintGraph('ui', '旧事件 · 页面显示'), id: ids.rootGraph, uiPageId: ids.page };
  const click = { ...createBlueprintGraph('ui', '旧事件 · 点击前'), id: ids.memberGraph, uiPageId: ids.page };
  const root: UiComponent = { ...makeControl(ids.root, '仅有旧事件的对象', 'panel', .74), height: .13, objectRoot: true, events: { onShow: show.id } };
  const member = { ...makeControl(ids.member, '仅有点击前事件的成员', 'button', 0), y: 0, width: 1, height: 1,
    objectId: root.id, action: 'return' as const, events: { beforeClick: click.id } };
  project.blueprints.push(singleScript, multiScript, show, click);
  project.ui.components.push(first, second, single, multi, root, member);
  return { ids };
}

export async function checkEngineComponentLegacy(page: Page, { ids, select, save, capture, design }: ReturnType<typeof addEngineComponentLegacyFixture> & {
  select: (id: string) => Promise<void>;
  save: () => Promise<Project>;
  capture: (name: string) => Promise<void>;
  design: (pageId?: string) => Promise<void>;
}) {
  const inspector = page.locator('.ui-inspector:visible');
  const group = (id: string) => inspector.locator(`[data-ui-inspector-group="legacy-component-${ids.page}-${id}"]`);
  const open = async (id: string) => {
    const card = group(id);
    await expect(card).toHaveCount(1);
    await openDisclosureAncestors(card);
    if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click();
    return card;
  };
  const namedButton = (name: string) => page.getByRole('button', { name, exact: true });
  const component = (project: Project, id: string) => project.ui.components.find(item => item.id === id);
  const graph = (project: Project, id: string) => project.blueprints.find(item => item.id === id);

  await design(ids.page);
  const before = await save();
  await select(ids.multi);
  const multi = await open(ids.multi);
  await expect(multi).toContainText('暂不可转换');
  await expect(multi).toContainText('一个组件输入和一次无条件的固定文本写入');
  await expect(multi.getByRole('button', { name: '转为自定义组件', exact: true })).toHaveCount(0);
  assert.deepEqual(await save(), before, '查看被拒绝的旧挂载不得修改项目。');
  await capture('legacy-component-keeps-multiple-targets');

  await select(ids.single);
  const single = await open(ids.single);
  await single.getByRole('button', { name: '打开原脚本', exact: true }).click();
  await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue(`graph:${ids.singleGraph}`);
  await expect(page.getByRole('textbox', { name: '脚本源码', exact: true })).toHaveValue(/转换后仍只写原文字/);
  await design(ids.page); await select(ids.single); await open(ids.single);
  const convert = single.getByRole('button', { name: '转为自定义组件', exact: true });
  await expect(convert).toBeEnabled(); await convert.click();
  await expect(single).toHaveCount(0);
  await expect(inspector.locator('[data-ui-behavior-instance="qa_legacy_single_mount"]')).toBeVisible();
  await capture('legacy-component-converted-in-place');
  await namedButton('撤销').click();
  await expect(single).toHaveCount(1); await expect(convert).toBeEnabled();
  assert.deepEqual(await save(), before, '一次撤销应恢复完整图资源和原挂载。');

  await convert.click();
  const after = await save();
  const oldHost = component(before, ids.single), newHost = component(after, ids.single);
  assert.ok(oldHost?.scriptBehaviors?.length && newHost?.scriptBehaviors?.length);
  assert.deepEqual(newHost, { ...oldHost, scriptBehaviors: oldHost.scriptBehaviors.map(mount => ({ ...mount, definition: true, version: 2 })) });
  assert.equal(graph(after, ids.singleGraph)?.script?.version, 2);
  assert.equal(graph(after, ids.singleGraph)?.componentDefinition?.version, 2);
  assert.equal(graph(after, ids.singleGraph)?.script?.source, graph(before, ids.singleGraph)?.script?.source);
  assert.deepEqual(graph(after, ids.multiGraph), graph(before, ids.multiGraph));

  await select(ids.root);
  const root = await open(ids.root);
  await expect(root).toContainText('页面显示事件图');
  await capture('legacy-only-object-event');
  await root.getByRole('button', { name: '打开原事件图', exact: true }).click();
  await expect(page.getByLabel('当前页面事件图', { exact: true })).toHaveValue(ids.rootGraph);
  await design(ids.page); await select(ids.root);
  const member = await open(ids.member);
  await expect(member).toContainText('先执行组件的点击事件，再执行此点击前事件图');
  await expect(member.getByRole('button', { name: '打开原脚本', exact: true })).toHaveCount(0);
  await capture('legacy-only-member-event');
  await member.getByRole('button', { name: '打开原事件图', exact: true }).click();
  await expect(page.getByLabel('当前页面事件图', { exact: true })).toHaveValue(ids.memberGraph);
}
