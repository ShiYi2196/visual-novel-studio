import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from './blueprint';
import { dataTableColumnLimit, type DataColumn, type DataTable } from './data-table';
import { configureTableNode, tableNodeProblem } from './data-table-blueprint';
import { mutateProject, projectReadSnapshot } from './project-mutation';
import { createCustomUiPage } from './game-flow';
import { makeGamePreset, saveGamePreset } from './game-presets';
import { makeId, newNode, uiPageInterfaceVersion, type BlueprintNode, type Project, type UiComponent } from './model';
import { ensureUiClickEvent } from './ui-logic';
import { insertUiObject, uiObjectMembers } from './ui-objects';
import { requireProjectFormat, tableListProjectFormat } from './project-format';

const itemFields = { title: 'string', category: 'enum', quantity: 'number' } as const;

function missingItemField(table: DataTable, fields: Record<string, DataColumn['type']>) {
  for (const [id, type] of Object.entries(fields)) {
    const column = table.structure.columns.find(item => item.id === id);
    if (column?.type !== type || column.state !== (id === 'quantity')) return '生成商店需要物品表中的列 ' + id + '（' + type + '）。';
  }
}

export function tableShopProblem(table: DataTable) {
  return missingItemField(table, { ...itemFields, price: 'number', quest: 'boolean' });
}

export function isInventoryTable(table: DataTable) {
  return !missingItemField(table, itemFields);
}

export function findTableShop(project: Project, tableId: string) {
  const pages = new Set(project.blueprints.filter(graph => graph.uiPageId && graph.nodes.some(node =>
    node.type === 'purchaseItem' && node.properties.tableId === tableId && node.properties.quantityId === 'quantity',
  )).map(graph => graph.uiPageId));
  return project.ui.customPages.find(page => pages.has(page.id) && page.components.some(item => item.tableRepeat?.tableId === tableId));
}

/** 预置表按稳定标识取价，作者自行加列时仅匹配明确的价格列名。 */
export function inventoryPricing(table: DataTable) {
  const { columns } = table.structure;
  const standard = columns.find(column => column.id === 'price');
  const matches = standard ? [standard] : columns.filter(column => ['单价', '价格'].includes(column.name.trim()));
  if (matches.length > 1) return { problem: '有多个价格列，请只保留一列名为「单价」或「价格」的列。' };
  const column = matches[0];
  if (column && (column.type !== 'number' || column.state)) return { problem: '请将「' + column.name + '」设为数值列，并取消「随存档」。' };
  if (!column && columns.length >= dataTableColumnLimit) return { problem: '数据表已达列数上限，请先腾出一列或将已有数值列命名为「单价」。' };
  return { column };
}

interface InventoryShopOptions {
  editorPageId?: string;
  initialBalance?: number;
  balanceId?: string;
  defaultPrice?: number;
}

export function createInventoryShop(project: Project, tableId: string, options: InventoryShopOptions) {
  let shop!: ReturnType<typeof buildShop>;
  const updated = mutateProject(projectReadSnapshot(project), draft => {
    const table = draft.dataTables?.find(item => item.id === tableId);
    if (!table) throw new Error('所选物品表已不存在。');
    const problem = missingItemField(table, itemFields);
    if (problem) throw new Error(problem);
    if (findTableShop(draft, tableId)) throw new Error('这张表已有商店，请打开已有商店。');
    const pricing = inventoryPricing(table);
    if (pricing.problem) throw new Error(pricing.problem);
    if (!pricing.column) {
      const price = options.defaultPrice;
      if (price === undefined || !Number.isFinite(price) || price < 0) throw new Error('默认单价必须是非负数。');
      table.structure.columns.push({ id: 'price', name: '单价', type: 'number', state: false, defaultValue: price });
      table.version++;
    }
    shop = buildShop(draft, table, { ...options, priceId: pricing.column?.id ?? 'price' });
  });
  Object.assign(project, updated);
  return shop;
}

/** 物品表示例额外生成任务分支，可在新游戏开始时自动调用。 */
export function createTableShop(project: Project, tableId: string, openAtStart = false) {
  const table = project.dataTables?.find(item => item.id === tableId);
  if (!table) throw new Error('所选物品表已不存在。');
  const problem = tableShopProblem(table);
  if (problem) throw new Error(problem);
  const quest = { progress: makeId('quest'), hint: makeId('notice') };
  const shop = buildShop(project, table, { initialBalance: 60, priceId: 'price', quest });
  if (openAtStart) {
    const start = project.nodes.find(item => item.id === project.entryId);
    if (start?.kind !== 'start' || !start.next || project.scriptText) throw new Error('请在剧情中添加商店玩法预设。');
    const call = newNode('minigame', start.sceneId);
    if (call.kind !== 'minigame') throw new Error('无法创建玩法节点。');
    project.nodes.push({ ...call, name: shop.name, x: start.x + 240, y: start.y + 240, template: 'preset', presetId: shop.presetId,
      success: start.next, failure: start.next, cancel: start.next });
    start.next = call.id;
  }
  return { ...shop, ...quest };
}

function buildShop(project: Project, table: DataTable, options: InventoryShopOptions & {
  priceId: string; quest?: { progress: string; hint: string };
}) {
  const { quest, priceId, initialBalance, balanceId } = options;
  const tableId = table.id;
  const columns = new Map(table.structure.columns.map(column => [column.id, column]));
  requireProjectFormat(project, tableListProjectFormat);
  let name = '旅行商店';
  for (let i = 2; project.ui.customPages.some(page => page.name === name); i++) name = '旅行商店 ' + i;
  const page = createCustomUiPage(project, name);
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const balance = balanceId || makeId('money');
  if (!balanceId) {
    if (initialBalance === undefined || !Number.isFinite(initialBalance) || initialBalance < 0) throw new Error('初始金币必须是非负数。');
    project.variables.push({ id: balance, name: name + ' · 金币', type: 'number', initial: initialBalance, persistent: false });
  }
  if (quest) project.variables.push(
    { id: quest.progress, name: name + ' · 任务完成', type: 'boolean', initial: false, persistent: false },
    { id: quest.hint, name: name + ' · 消息', type: 'string', initial: '任务 · 获得一件任务物品', persistent: false },
  );
  page.background = '#122131';
  const title = page.components.find(item => item.objectRoot && item.name === '页面标题')!;
  const close = page.components.find(item => item.objectRoot && item.name === '关闭按钮')!;
  Object.assign(title, { x: .08, y: .07, width: .22, height: .11 });
  Object.assign(close, { x: .76, y: .83, width: .15, height: .09 });
  const titleText = uiObjectMembers(page.components, title.id)[0];
  titleText.style = { fontSize: 36, textColor: '#ffdc9b', align: 'left' };
  const exit = uiObjectMembers(page.components, close.id);
  const caption = exit.find(item => item.kind === 'text')!;
  caption.text = '离开商店';
  if (!quest) {
    project.ui.pageInterfaces ??= {};
    project.ui.pageInterfaces[page.id] = { version: uiPageInterfaceVersion, inputs: [
      { id: 'heading', direction: 'input', name: '商店标题', dataType: 'string', required: false, defaultValue: name },
      { id: 'exit', direction: 'input', name: '返回按钮文字', dataType: 'string', required: false, defaultValue: caption.text },
    ], outputs: [] };
    for (const [item, parameterId] of [[titleText, 'heading'], [caption, 'exit']] as const) {
      item.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: page.id, parameterId } } } };
    }
  }
  caption.style = { ...caption.style, fontSize: 22, textColor: '#f2eee2' };
  exit.find(item => item.kind === 'image')!.style = { background: '#314960', radius: 8 };
  const background = page.components.find(item => item.objectRoot && item.name === '页面背景')!;
  uiObjectMembers(page.components, background.id).find(item => item.kind === 'image')!.style = { background: page.background };
  function add(kind: 'text' | 'button' | 'image', patch: Partial<UiComponent>) {
    const root = insertUiObject(project, page.id, kind, patch);
    return uiObjectMembers(page.components, root.id).find(item => item.kind === kind)!;
  }
  const label = { fontSize: 22, textColor: '#c2d3e0', align: 'center' as const };
  function status(text: string, variableId: string, x: number, y: number, width: number) {
    return add('text', { name: text || '任务进度', text: '', x, y, width, height: .1, style: { ...label, textColor: '#ffdc9b', align: text ? 'right' : 'left' },
      propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template', parts: [text, { kind: 'variable', variableId }] } } } } });
  }
  status('金币  ', balance, .67, .07, .24);
  const notice = quest ? status('', quest.hint, .09, .82, .29) : add('text', {
    name: '购买提示', text: '每次购买 1 件', x: .09, y: .82, width: .29, height: .1,
    style: { ...label, textColor: '#ffdc9b', align: 'left' },
  });
  const row = insertUiObject(project, page.id, undefined, { name: '商品行', x: .08, y: .3, width: .84, height: .13 });
  row.tableRepeat = { tableId, gap: 10, pageSize: 3, filterFieldId: 'category' };
  const navigation = { ...label, fontSize: 20, textColor: '#f2f7ff', background: '#314960', hoverBackground: '#40647c',
    disabledBackground: '#1c3043', disabledTextColor: '#839aae', radius: 8 };
  function control(role: 'filter' | 'previous' | 'next', text: string, x: number, y: number, width: number) {
    add('button', { name: text, text, action: undefined, x, y, width, height: .08, style: navigation, tableControl: { ownerId: row.id, role } });
  }
  control('filter', '切换类别', .32, .085, .115);
  add('text', { name: '当前类别', text: '', x: .45, y: .085, width: .205, height: .08,
    style: { ...label, align: 'left' }, tableControl: { ownerId: row.id, role: 'filterLabel' } });
  control('previous', '上一页', .39, .835, .085);
  add('text', { name: '商品范围', text: '', x: .48, y: .835, width: .16, height: .08,
    style: { ...label, fontSize: 20 }, tableControl: { ownerId: row.id, role: 'range' } });
  control('next', '下一页', .645, .835, .085);
  add('text', { name: '缺货提示', text: '暂无符合条件的商品', x: .08, y: .45, width: .84, height: .12,
    style: label, tableControl: { ownerId: row.id, role: 'empty' } });
  const child = { parentId: row.id, y: 0, height: 1 };
  add('image', { ...child, name: '行底色', imageMode: 'color', x: 0, width: 1, style: { background: '#20374c', radius: 9 } });
  const art = columns.get('art')?.type === 'asset';
  if (art) add('image', { ...child, name: '物品图标', tableFieldId: 'art', imageMode: 'image', x: .016, y: .1, width: .068, height: .8 });
  for (const [key, x, width] of [['title', art ? .09 : .02, art ? .17 : .23], ['category', .26, .17], [priceId, .44, .13], ['quantity', .59, .17]] as const) {
    const column = columns.get(key)!;
    add('text', { name: column.name + '表头', text: column.name, x: row.x + row.width * x, width: row.width * width, y: .205, height: .08, style: label });
    add('text', { ...child, name: column.name, text: column.name, tableFieldId: key, x, width, style: { ...label, fontSize: 25, textColor: '#f6f6ea' } });
  }
  const button = add('button', { ...child, name: '购买一件', text: '购买', action: undefined, x: .8, y: .16, width: .17, height: .68,
    style: { ...label, textColor: '#ffffff', background: '#21796e', hoverBackground: '#2d9689', radius: 8 } });
  const click = ensureUiClickEvent(project, graph, button.id, page.id);
  function node(type: BlueprintNode['type'], x: number, y: number, props: BlueprintNode['properties'] = {}) {
    const result = blueprintNodeDefaults(type);
    Object.assign(result.properties, props);
    result.x = x; result.y = y;
    graph.nodes.push(result);
    synchronizeBlueprintNodeValuePins(project, graph, result);
    return result;
  }
  function wire(from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') {
    const problem = connectBlueprintPins(graph, from.id, output, to.id, input);
    if (problem) throw new Error(problem);
  }
  const y = click.y + 200;
  const current = node('tableRow', 60, y + 400, { mode: 'current' });
  configureTableNode(current, table);
  const buy = node('purchaseItem', 500, y, { variableId: balance });
  configureTableNode(buy, table);
  Object.assign(buy.properties, { priceId, quantityId: 'quantity' });
  wire(click, 'exec', buy);
  wire(current, 'row', buy, 'row');
  if (!quest) {
    const purchaseProblem = tableNodeProblem(project, graph, buy);
    if (purchaseProblem) throw new Error(purchaseProblem);
  }
  function message(x: number, offset: number, value: string) {
    if (quest) return node('setVariable', x, y + offset, { scope: 'project', variableId: quest.hint, value });
    return node('setUiProperty', x, y + offset, { componentId: notice.id, property: 'text', value });
  }
  const success = '购买成功 · 物品已放入背包';
  if (quest) {
    function read(key: string, offset: number) {
      const field = node('tableField', 500, y + offset);
      configureTableNode(field, table, columns.get(key));
      wire(current, 'row', field, 'row');
      return field;
    }
    const compare = node('compare', 950, y + 760, { operator: 'gt', b: 0 });
    wire(read('quantity', 880), 'value', compare, 'a');
    const both = node('and', 1380, y + 440);
    wire(read('quest', 480), 'value', both, 'a');
    wire(compare, 'result', both, 'b');
    const branch = node('branch', 1800, y);
    wire(buy, 'exec_out', branch);
    wire(both, 'result', branch, 'condition');
    const finish = node('setVariable', 2240, y, { scope: 'project', variableId: quest.progress, value: true });
    wire(branch, 'true', finish);
    wire(finish, 'exec_out', message(2680, 0, '任务完成 · 已获得任务物品'));
    wire(branch, 'false', message(2240, 450, success));
  } else {
    wire(buy, 'exec_out', message(950, 0, success));
  }
  wire(buy, 'blocked', message(950, 310, '金币不足'));
  const preset = makeGamePreset(page.id, name);
  if (options.editorPageId) preset.editorPageId = options.editorPageId;
  if (!quest) preset.description = '与背包共用物品数量。在数据表中调整单价，在「页面与事件」中编辑购买逻辑。';
  saveGamePreset(project, preset);
  return { name, pageId: page.id, presetId: preset.id, graphId: graph.id, balance, buttonId: button.id };
}
