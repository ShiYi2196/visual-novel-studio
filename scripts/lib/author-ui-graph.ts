import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../../src/core/blueprint';
import { colorContrast } from '../../src/renderer/editor-theme';
import type { AuthorUiFixture } from './author-ui-desktop-fixture';

const first = 'author_graph_first', second = 'author_graph_second', graphId = 'author_ui_canvas';

export function prepareGraphUiFixture({ project }: AuthorUiFixture) {
  const graph = createBlueprintGraph('function', '港口灯光'); graph.id = graphId;
  Object.assign(graph.nodes[0], { id: 'author_graph_entry', name: '开场入口', x: 0, y: 0 });
  graph.nodes.push(...[first, second].map((id, index) => ({ ...blueprintNodeDefaults('delay'), id, name: '等待片刻', x: 470 + 470 * index, y: 0 })));
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', first, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, first, 'exec_out', second, 'exec_in'), undefined);
  graph.nodes.push(...Array.from({ length: 96 }, (_, index) => ({ ...blueprintNodeDefaults('comment'), id: 'author_graph_note_' + index, name: '调度记录 ' + String(index + 1).padStart(2, '0'), x: index % 12 * 360, y: 360 + Math.floor(index / 12) * 230, properties: { text: index === 95 ? '远端的潮汐备忘' : '留待演出确认' } })));
  project.blueprints.push(graph);
}

async function foregroundContrast(row: Locator) {
  const values = await row.evaluate(element => {
    const style = getComputedStyle(element), hex = (value: string) => '#' + (value.match(/\d+(?:\.\d+)?/g) ?? []).slice(0, 3).map(channel => Math.round(Number(channel)).toString(16).padStart(2, '0')).join('');
    return { background: hex(style.backgroundColor), title: hex(getComputedStyle(element.querySelector('strong')!).color), context: hex(getComputedStyle(element.querySelector('span')!).color) };
  });
  for (const foreground of [values.title, values.context]) assert.ok(colorContrast(foreground, values.background) >= 4.5, `查找选中项的正文/上下文对比度不足：${foreground} / ${values.background}`);
}

async function withinWindow(popup: Locator) {
  await expect.poll(() => popup.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1 && element.scrollWidth <= element.clientWidth + 1; })).toBe(true);
}

export async function verifyGraphUi(page: Page, shot: (name: string) => Promise<void>) {
  await page.locator('[data-workspace-tab="blueprint"]').click();
  await page.getByLabel('蓝图资源', { exact: true }).selectOption('graph:' + graphId);
  const workspace = page.locator('.generic-blueprint-workspace:visible'), canvas = workspace.getByLabel('蓝图节点画布', { exact: true });
  const card = (id: string) => canvas.locator(`.react-flow__node[data-id="${id}"]`), wires = canvas.locator('.react-flow__edge');
  const trigger = workspace.getByRole('button', { name: '查找本图节点', exact: true }), finder = page.getByRole('dialog', { name: '本图节点查找', exact: true }), input = finder.getByRole('textbox', { name: '查找本图节点', exact: true });
  const properties = workspace.getByLabel('蓝图属性', { exact: true });
  const neighbors = properties.locator('.blueprint-neighbors');
  const openNeighbors = async () => { if (!await neighbors.evaluate(element => element.hasAttribute('open'))) await neighbors.locator('summary').click(); };
  await expect(canvas.locator('.react-flow__node')).toHaveCount(99); await expect(wires).toHaveCount(2);
  await trigger.click(); await expect(input).toBeFocused(); await expect(finder.locator('[data-find-node]')).toHaveCount(32); await withinWindow(finder);
  await finder.getByRole('button', { name: '下一页查找结果' }).click(); await expect(finder.getByRole('status')).toContainText('33–64');
  await input.fill('潮汐备忘'); await expect(finder.locator('[data-find-node]')).toHaveCount(1); await foregroundContrast(finder.locator('[aria-current="true"]')); await shot('graph-01-find-remote-note');
  await finder.locator('[data-find-node="author_graph_note_95"]').click(); await expect(card('author_graph_note_95')).toHaveClass(/selected/); await expect(canvas).toBeFocused();
  await canvas.press('Control+f'); await input.fill('ddpk'); await expect(finder.locator('[data-find-node]')).toHaveCount(2);
  await input.press('ArrowDown'); await expect(finder.locator('[aria-current="true"]')).toHaveAttribute('data-find-node', second);
  await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 }); await expect(input).toBeFocused(); await expect(card('author_graph_note_95')).toHaveClass(/selected/);
  await input.press('Enter'); await expect(card(second)).toHaveClass(/selected/); await openNeighbors();
  await neighbors.getByRole('button', { name: /^定位上游：等待片刻/ }).click(); await expect(card(first)).toHaveClass(/selected/); await openNeighbors();
  await expect(neighbors.locator('.blueprint-neighbor-row')).toHaveCount(2);
  const divider = workspace.getByRole('separator', { name: '调整蓝图属性宽度' });
  await divider.press('Home'); await expect(divider).toHaveAttribute('aria-valuenow', '280');
  const [panelBox, dividerBox] = await Promise.all([properties.boundingBox(), divider.boundingBox()]);
  assert.ok(panelBox && dividerBox && dividerBox.height > 0, '应能测量蓝图属性栏及其分隔条');
  const centerX = dividerBox.x + dividerBox.width / 2, centerY = dividerBox.y + dividerBox.height / 2;
  const shrinkLeft = panelBox.x + panelBox.width / 2 < centerX;
  await page.mouse.move(centerX, centerY); await page.mouse.down();
  try { await page.mouse.move(centerX + (shrinkLeft ? -20 : 20), centerY, { steps: 4 }); } finally { await page.mouse.up(); }
  await expect(divider).toHaveAttribute('aria-valuenow', '260');
  for (let width = 250; width >= 180; width -= 10) {
    await divider.press(shrinkLeft ? 'ArrowLeft' : 'ArrowRight'); await expect(divider).toHaveAttribute('aria-valuenow', String(width));
  }
  await expect.poll(() => properties.evaluate(element => Math.round(element.getBoundingClientRect().width))).toBe(180);
  await expect.poll(() => neighbors.evaluate(element => element.scrollWidth <= element.clientWidth + 1 && element.getBoundingClientRect().width > 0)).toBe(true);
  await shot('graph-02-connected-node-inspector'); await divider.press('Home'); await expect(divider).toHaveAttribute('aria-valuenow', '280');
  const wireActions = workspace.getByRole('group', { name: '所选连线操作' });
  await neighbors.getByRole('button', { name: /^选中下游连线：等待片刻/ }).click(); await expect(wireActions).toContainText('等待片刻');
  await wireActions.getByRole('button', { name: '定位目标', exact: true }).click(); await expect(card(second)).toHaveClass(/selected/); await openNeighbors();
  await neighbors.getByRole('button', { name: /^选中上游连线：等待片刻/ }).click(); await shot('graph-03-wire-actions');
  await wireActions.getByRole('button', { name: '断开连线', exact: true }).click(); await expect(wires).toHaveCount(1); await expect(canvas.locator('.react-flow__node')).toHaveCount(99);
  await canvas.press('Control+z'); await expect(wires).toHaveCount(2);
  await canvas.focus(); await canvas.press('Space'); const picker = page.getByRole('dialog', { name: '添加蓝图节点', exact: true });
  const addInput = picker.getByRole('textbox', { name: '搜索要添加的节点' }); await addInput.fill('等待'); await expect(picker.locator('[data-active="true"]')).toHaveAttribute('data-node-picker-item', 'delay');
  await addInput.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true }); await expect(picker).toBeVisible();
  await addInput.press('Escape'); await expect(picker).toHaveCount(0); await expect(canvas.locator('.react-flow__node')).toHaveCount(99);
  await canvas.press('Control+a'); const selectedContext = properties.locator('.blueprint-multiple-selection');
  await expect(selectedContext).toContainText('已选 99 个节点'); await selectedContext.getByRole('button', { name: '仅选此节点' }).click(); await expect(canvas.locator('.react-flow__node.selected')).toHaveCount(1);
  await page.locator('[data-workspace-tab="flowchart"]').click();
  const flow = page.locator('.unified-flow-workspace:visible'), flowCanvas = flow.getByLabel('流程图画布', { exact: true }), flowInput = flow.getByRole('textbox', { name: '搜索流程图', exact: true });
  const flowResults = page.getByRole('region', { name: '流程图搜索结果', exact: true });
  await flowCanvas.focus(); await flowCanvas.press('Control+f'); await expect(flowInput).toBeFocused(); await flowInput.fill('游戏启动');
  await withinWindow(flowResults); await expect(flowResults.locator('[aria-current="true"]')).toHaveAttribute('data-find-node', 'flow:launch');
  await foregroundContrast(flowResults.locator('[aria-current="true"]')); await shot('graph-04-flow-search'); await flowInput.press('Enter');
  await expect(flowCanvas.locator('.react-flow__node[data-id="flow:launch"]')).toHaveClass(/selected/);
  const inspector = flow.getByLabel('流程节点属性', { exact: true }); await expect(inspector).toContainText('游戏启动');
  await inspector.getByRole('button', { name: /^定位后续节点：/ }).click(); await expect(flowCanvas.locator('.react-flow__node[data-id="flow:title"]')).toHaveClass(/selected/);
  await flowInput.fill('游戏启动'); await expect(flowResults.locator('[aria-current="true"]')).toHaveAttribute('data-find-node', 'flow:launch'); await flowInput.press('Enter'); await expect(inspector).toContainText('游戏启动');
  await inspector.getByRole('button', { name: '编辑后续过渡', exact: true }).click(); await expect(flow.getByLabel('连线过渡属性', { exact: true })).toBeVisible();
  await flowInput.click(); await flowInput.fill('没有这样的流程名称'); await expect(flowResults).toContainText('没有匹配'); await flowInput.press('Escape'); await expect(flowResults).toHaveCount(0); await expect(flowCanvas).toBeFocused();
}
