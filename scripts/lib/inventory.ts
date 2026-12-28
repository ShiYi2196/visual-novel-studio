import { synchronizeBlueprintNodeValuePins } from '../../src/core/blueprint';
import { exampleBuilder } from '../../src/core/blueprint-examples';
import type { DataTable } from '../../src/core/data-table';
import { configureTableNode } from '../../src/core/data-table-blueprint';
import { saveEditorPage } from '../../src/core/editor-pages';
import { createCustomUiPage } from '../../src/core/game-flow';
import { saveGamePreset } from '../../src/core/game-presets';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, tableListProjectFormat } from '../../src/core/project-format';
import { projectIdentities, projectShape, referenceContext, rewriteReferences } from '../../src/core/project-references';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { tableControlNames, type TableControl } from '../../src/core/ui-table-repeat';
export { inventoryArt, inventoryCover } from './inventory-art';

export const inventoryPackage = {
  id: 'studio.inventory', name: '背包与物品', version: '1.0.0', author: '叙事工坊',
  license: 'CC0-1.0；原创像素画、页面与文案，可使用、改写和分享。',
  description: '按类别翻找物品，每次使用一件，剩余数量随游戏存档。添加后从顶部「＋ → 背包与物品」打开，点「在剧本使用」插入背包。在数据表「背包物品」中增减物品、设置初始数量。',
};
export const inventorySelection = {
  pages: [], blueprints: [], gamePresets: ['inventory_preset'], editorPages: ['inventory_editor'], dataTables: ['inventory_items'],
};
const items = [
  ['tea', '薄荷茶', 'drink', '新摘的薄荷叶，入口微凉。', 1],
  ['bread', '蜂蜜面包', 'food', '外皮烤得金黄，掰开还冒着热气。', 3],
  ['bandage', '绷带', 'aid', '柔软的棉布卷，用来包扎伤口。', 2],
  ['juice', '苹果汁', 'drink', '山谷里酿出的秋日甜香。', 2],
  ['biscuit', '燕麦饼干', 'food', '裹着坚果碎，适合在路上充饥。', 1],
  ['salve', '草药膏', 'aid', '散发松木气息的外用药膏。', 0],
] as const;

function addUseEvent(project: Project, pageId: string, table: DataTable, buttonId: string, noticeId: string) {
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  const click = ensureUiClickEvent(project, graph, buttonId, pageId);
  const { node, link, chain } = exampleBuilder(graph);
  const current = node('tableRow', { mode: 'current' }, '当前物品');
  const quantity = node('tableField', {}, '持有数量');
  const title = node('tableField', {}, '物品名称');
  const enough = node('compare', { operator: 'gte', b: 1 }, '至少有一件');
  const branch = node('branch');
  const remaining = node('math', { operation: 'subtract', b: 1 }, '扣除一件');
  const write = node('setTableField', {}, '保存剩余数量');
  const countColumn = table.structure.columns.find(column => column.id === 'quantity');
  configureTableNode(current, table);
  configureTableNode(quantity, table, countColumn);
  configureTableNode(title, table, table.structure.columns.find(column => column.id === 'title'));
  configureTableNode(write, table, countColumn);
  const y = click.y;
  Object.assign(current, { x: 60, y: y + 420 });
  Object.assign(quantity, { x: 490, y: y + 420 });
  Object.assign(title, { x: 490, y: y + 850 });
  Object.assign(enough, { x: 920, y: y + 320 });
  Object.assign(branch, { x: 1320, y });
  Object.assign(remaining, { x: 1320, y: y + 430 });
  Object.assign(write, { x: 1760, y });
  chain(click, branch);
  for (const target of [quantity, title, write]) link(current, 'row', target, 'row');
  link(quantity, 'value', enough, 'a');
  link(enough, 'result', branch, 'condition');
  link(branch, 'true', write, 'exec_in');
  link(quantity, 'value', remaining, 'a');
  link(remaining, 'result', write, 'value');
  function feedback(message: string, top: number) {
    const format = node('formatText', { format: '{value} · ' + message });
    const display = node('setUiProperty', { componentId: noticeId, property: 'text', value: message }, message);
    Object.assign(format, { x: 2190, y: top + 220 });
    Object.assign(display, { x: 2610, y: top });
    synchronizeBlueprintNodeValuePins(project, graph, display);
    link(title, 'value', format, 'value');
    link(format, 'text', display, 'value');
    return display;
  }
  chain(write, feedback('已使用 1 件', y));
  link(branch, 'false', feedback('数量不足', y + 620), 'exec_in');
  return graph;
}

export function inventoryAuthor() {
  const project = createProject(inventoryPackage.name);
  for (const [id, name] of items) {
    project.assets.push({ id: 'icon_' + id, name, kind: 'image', path: 'assets/' + id + '.png', width: 128, height: 128 });
  }
  const table: DataTable = {
    id: 'inventory_items', name: '背包物品', version: 1,
    description: '每行一种物品。数量是新游戏开始时的件数，使用后随存档保存。停用行可隐藏物品。',
    structure: { id: 'inventory_item', name: '物品', columns: [
      { id: 'title', name: '名称', type: 'string', state: false, defaultValue: '新物品' },
      { id: 'category', name: '类别', type: 'enum', state: false, defaultValue: 'drink', enumeration: {
        id: 'inventory_category', name: '物品类别', options: [
          { id: 'drink', name: '饮品' }, { id: 'food', name: '点心' }, { id: 'aid', name: '药品' },
        ],
      } },
      { id: 'description', name: '说明', type: 'string', state: false, defaultValue: '' },
      { id: 'quantity', name: '数量', type: 'number', state: true, defaultValue: 1 },
      { id: 'art', name: '图标', type: 'asset', state: false, defaultValue: '' },
    ] },
    rows: items.map(([id, title, category, description, quantity]) => ({
      id, enabled: true, cells: { title, category, description, quantity, art: 'icon_' + id },
    })),
  };
  project.dataTables = [table];
  requireProjectFormat(project, tableListProjectFormat);
  const page = createCustomUiPage(project, inventoryPackage.name);
  const root = (name: string) => page.components.find(item => item.objectRoot && item.name === name)!;
  const title = root('页面标题'), close = root('关闭按钮');
  const heading = uiObjectMembers(page.components, title.id).find(item => item.kind === 'text')!;
  const exit = uiObjectMembers(page.components, close.id);
  page.background = '#10262c';
  uiObjectMembers(page.components, root('页面背景').id).find(item => item.kind === 'image')!.style = { background: page.background };
  project.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [
    { id: 'heading', direction: 'input', name: '背包标题', dataType: 'string', required: false, defaultValue: inventoryPackage.name },
    { id: 'exit', direction: 'input', name: '返回按钮文字', dataType: 'string', required: false, defaultValue: '返回剧情' },
  ], outputs: [] } };
  function bindCaption(item: UiComponent, parameterId: string) {
    item.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: page.id, parameterId } } } };
  }
  Object.assign(title, { x: .065, y: .052, width: .5, height: .11 });
  heading.style = { fontSize: 38, textColor: '#ffe3ab', align: 'left' };
  bindCaption(heading, 'heading');
  Object.assign(close, { x: .795, y: .84, width: .14, height: .085 });
  const caption = exit.find(item => item.kind === 'text')!;
  caption.style = { fontSize: 21, textColor: '#e4fffc', align: 'center' };
  bindCaption(caption, 'exit');
  exit.find(item => item.kind === 'image')!.style = { background: '#37616a', radius: 9 };

  function add(kind: 'text' | 'image' | 'button', properties: Partial<UiComponent>) {
    const object = insertUiObject(project, page.id, kind, properties);
    return uiObjectMembers(page.components, object.id).find(item => item.kind === kind)!;
  }
  const label = { fontSize: 21, textColor: '#c5dcd8', align: 'center' as const };
  const row = insertUiObject(project, page.id, undefined, { name: '物品行', x: .065, y: .203, width: .87, height: .176 });
  row.tableRepeat = { tableId: table.id, gap: 13, pageSize: 3, filterFieldId: 'category' };
  const child = { parentId: row.id, y: 0, height: 1 };
  add('image', { ...child, name: '行底色', imageMode: 'color', x: 0, width: 1, style: { background: '#1e3b41', radius: 13 } });
  add('image', { ...child, name: '物品图标', tableFieldId: 'art', imageMode: 'image', x: .016, y: .12, width: .086, height: .756 });
  add('text', { ...child, name: '名称', tableFieldId: 'title', x: .121, y: .1, width: .195, height: .45,
    style: { fontSize: 26, textColor: '#fff5db', align: 'left' } });
  add('text', { ...child, name: '类别', tableFieldId: 'category', x: .121, y: .54, width: .195, height: .36,
    style: { fontSize: 19, textColor: '#8adac0', align: 'left' } });
  add('text', { ...child, name: '说明', tableFieldId: 'description', x: .32, width: .38, style: { ...label, align: 'left' } });
  add('text', { ...child, name: '数量', tableFieldId: 'quantity', x: .7, y: .09, width: .11, height: .46,
    style: { ...label, fontSize: 29, textColor: '#ffe3ab' } });
  add('text', { ...child, name: '数量标签', text: '持有', x: .7, y: .54, width: .11, height: .36, style: { ...label, fontSize: 18 } });
  const use = add('button', { ...child, name: '使用一件', text: '使用', action: undefined, x: .836, y: .25, width: .135, height: .5,
    style: { ...label, textColor: '#142f2f', background: '#96e1bd', hoverBackground: '#c3f7d9', radius: 9 } });
  const notice = add('text', { name: '使用提示', text: '每次使用 1 件', x: .065, y: .825, width: .3, height: .115,
    style: { ...label, textColor: '#ffe3ab', align: 'left' } });
  const navigation = { ...label, background: '#2b4d54', hoverBackground: '#406972', textColor: '#edfffb',
    disabledBackground: '#1b3339', disabledTextColor: '#8dabaf', radius: 9 };
  function control(role: TableControl['role'], x: number, y: number, width: number) {
    const button = role === 'filter' || role === 'next' || role === 'previous';
    const name = tableControlNames[role];
    add(button ? 'button' : 'text', { name, text: role === 'empty' ? '此类别暂无物品' : name, action: undefined,
      x, y, width, height: .085, style: button ? navigation : label, tableControl: { ownerId: row.id, role } });
  }
  control('filterLabel', .635, .067, .16);
  control('filter', .795, .067, .14);
  control('previous', .37, .84, .105);
  control('range', .475, .84, .16);
  control('next', .635, .84, .105);
  control('empty', .065, .46, .87);

  const graph = addUseEvent(project, page.id, table, use.id, notice.id);
  saveGamePreset(project, { id: 'inventory_preset', name: inventoryPackage.name, pageId: page.id,
    description: '所有背包预设共用「背包物品」表和存档中的持有数量。可在页面蓝图的「使用一件」成功分支继续添加物品效果。' });
  saveEditorPage(project, { id: 'inventory_editor', name: inventoryPackage.name, kind: 'gamePresets', presetIds: ['inventory_preset'] });
  // 让同版本随附包的生成结果与随机创建的工程 ID 无关。
  const ids = new Map([[page.id, 'inventory_page'], [graph.id, 'inventory_events']]);
  page.components.forEach((item, index) => ids.set(item.id, 'inventory_part_' + index));
  graph.nodes.forEach((item, index) => ids.set(item.id, 'inventory_node_' + index));
  graph.links.forEach((item, index) => ids.set(item.id, 'inventory_link_' + index));
  return rewriteReferences(project, projectShape, found => ids.get(found.id), referenceContext(projectIdentities(project), project.variables, project));
}
