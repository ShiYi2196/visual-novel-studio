import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins } from '../../src/core/blueprint';
import type { DataTable } from '../../src/core/data-table';
import { configureTableNode } from '../../src/core/data-table-blueprint';
import { saveEditorPage } from '../../src/core/editor-pages';
import { createCustomUiPage } from '../../src/core/game-flow';
import { saveGamePreset } from '../../src/core/game-presets';
import { createProject, type BlueprintNode, type Project, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, tableListProjectFormat } from '../../src/core/project-format';
import { projectIdentities, projectShape, referenceContext, rewriteReferences } from '../../src/core/project-references';
import { ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { tableControlNames } from '../../src/core/ui-table-repeat';
export { growthArt, growthCover } from './growth-art';

export const growthPackage = {
  id: 'studio.growth', name: '角色养成', version: '1.0.0', author: '叙事工坊',
  license: 'CC0-1.0；原创头像、页面与文案，可使用、改写和分享。',
  description: '训练角色、提升能力，体力不足时可休息恢复。添加后打开顶部「＋ → 角色养成」，点「在剧本使用」。在数据表「角色属性」中增减角色、替换头像和设置初始数值。',
};
export const growthSelection = {
  pages: [], blueprints: [], gamePresets: ['growth_preset'], editorPages: ['growth_editor'], dataTables: ['growth_members'],
};

const members = [
  { id: 'lin', title: '林岚', skill: 10, energy: 2 },
  { id: 'yu', title: '余舟', skill: 8, energy: 3 },
  { id: 'xia', title: '夏禾', skill: 12, energy: 1 },
];

function growthEvents(project: Project, pageId: string, table: DataTable, train: string, rest: string) {
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  function node(type: BlueprintNode['type'], x: number, y: number, properties: BlueprintNode['properties'] = {}) {
    const result = blueprintNodeDefaults(type);
    Object.assign(result.properties, properties);
    result.x = x;
    result.y = y;
    graph.nodes.push(result);
    synchronizeBlueprintNodeValuePins(project, graph, result);
    return result;
  }
  function wire(from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') {
    const problem = connectBlueprintPins(graph, from.id, output, to.id, input);
    if (problem) throw new Error(problem);
  }
  function currentRow(y: number) {
    const current = node('tableRow', 60, y, { mode: 'current' });
    configureTableNode(current, table);
    return current;
  }
  function field(row: BlueprintNode, type: 'tableField' | 'setTableField', key: string, x: number, y: number) {
    const result = node(type, x, y);
    configureTableNode(result, table, table.structure.columns.find(column => column.id === key));
    wire(row, 'row', result, 'row');
    return result;
  }
  function feedback(row: BlueprintNode, value: string, x: number, y: number) {
    const message = field(row, 'setTableField', 'hint', x, y);
    message.properties.value = value;
    return message;
  }

  const training = ensureUiClickEvent(project, graph, train, pageId);
  const y = training.y;
  const member = currentRow(y + 550);
  const energy = field(member, 'tableField', 'energy', 500, y + 360);
  const enough = node('compare', 940, y + 320, { operator: 'gte', b: 1 });
  wire(energy, 'value', enough, 'a');
  const branch = node('branch', 1380, y);
  wire(training, 'exec', branch);
  wire(enough, 'result', branch, 'condition');
  wire(branch, 'false', feedback(member, '体力不足，请休息', 1820, y + 420));

  const cost = node('math', 1380, y + 720, { operation: 'subtract', b: 1 });
  wire(energy, 'value', cost, 'a');
  const spend = field(member, 'setTableField', 'energy', 1820, y);
  wire(branch, 'true', spend);
  wire(cost, 'result', spend, 'value');
  const skill = field(member, 'tableField', 'skill', 500, y + 1050);
  const gain = node('math', 1820, y + 1050, { operation: 'add', b: 1 });
  wire(skill, 'value', gain, 'a');
  const improve = field(member, 'setTableField', 'skill', 2260, y);
  wire(spend, 'exec_out', improve);
  wire(gain, 'result', improve, 'value');
  wire(improve, 'exec_out', feedback(member, '训练完成', 2700, y));

  const resting = ensureUiClickEvent(project, graph, rest, pageId);
  resting.y = y + 1600;
  const restingMember = currentRow(resting.y + 350);
  const limit = field(restingMember, 'tableField', 'limit', 500, resting.y + 350);
  const restore = field(restingMember, 'setTableField', 'energy', 940, resting.y);
  wire(resting, 'exec', restore);
  wire(limit, 'value', restore, 'value');
  wire(restore, 'exec_out', feedback(restingMember, '体力已恢复', 1380, resting.y));
  return graph;
}

export function growthAuthor() {
  const project = createProject(growthPackage.name);
  const table: DataTable = {
    id: 'growth_members', name: '角色属性', version: 1,
    description: '每行一名角色。体力和体力上限请填非负整数，体力不超过上限。能力、体力与状态随存档保存。',
    structure: { id: 'growth_member', name: '养成角色', columns: [
      { id: 'title', name: '姓名', type: 'string', state: false, defaultValue: '新角色' },
      { id: 'avatar', name: '头像', type: 'asset', state: false, defaultValue: '' },
      { id: 'skill', name: '能力', type: 'number', state: true, defaultValue: 1 },
      { id: 'energy', name: '体力', type: 'number', state: true, defaultValue: 2 },
      { id: 'limit', name: '体力上限', type: 'number', state: false, defaultValue: 2 },
      { id: 'hint', name: '状态', type: 'string', state: true, defaultValue: '准备就绪' },
    ] },
    rows: members.map(({ id, title, skill, energy }) => ({ id, enabled: true,
      cells: { title, avatar: 'avatar_' + id, skill, energy, limit: energy, hint: '准备就绪' },
    })),
  };
  project.dataTables = [table];
  for (const { id, title } of members) {
    project.assets.push({ id: 'avatar_' + id, name: title + '头像', kind: 'image', path: 'assets/' + id + '.png', width: 160, height: 160 });
  }
  requireProjectFormat(project, tableListProjectFormat);
  const page = createCustomUiPage(project, growthPackage.name);
  const root = (name: string) => page.components.find(item => item.objectRoot && item.name === name)!;
  const title = root('页面标题'), close = root('关闭按钮');
  const exit = uiObjectMembers(page.components, close.id);
  page.background = '#102e32';
  uiObjectMembers(page.components, root('页面背景').id).find(item => item.kind === 'image')!.style = { background: page.background };
  project.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [
    { id: 'heading', direction: 'input', name: '养成标题', dataType: 'string', required: false, defaultValue: growthPackage.name },
    { id: 'exit', direction: 'input', name: '返回按钮文字', dataType: 'string', required: false, defaultValue: '返回剧情' },
  ], outputs: [] } };
  function bindCaption(item: UiComponent, parameterId: string) {
    item.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: page.id, parameterId } } } };
  }
  Object.assign(title, { x: .07, y: .052, width: .33, height: .115 });
  const heading = uiObjectMembers(page.components, title.id).find(item => item.kind === 'text')!;
  heading.style = { fontSize: 38, textColor: '#ffe2a2', align: 'left' };
  bindCaption(heading, 'heading');
  Object.assign(close, { x: .775, y: .84, width: .155, height: .085 });
  const caption = exit.find(item => item.kind === 'text')!;
  caption.style = { fontSize: 21, textColor: '#163838', align: 'center' };
  bindCaption(caption, 'exit');
  exit.find(item => item.kind === 'image')!.style = { background: '#ffe2a2', radius: 10 };

  function add(kind: 'text' | 'image' | 'button', properties: Partial<UiComponent>) {
    const object = insertUiObject(project, page.id, kind, properties);
    return uiObjectMembers(page.components, object.id).find(component => component.kind === kind)!;
  }
  const label = { fontSize: 20, textColor: '#c2e2db', align: 'center' as const };
  add('text', { name: '训练规则', text: '训练消耗 1 点体力，能力提升 1 点。休息可恢复全部体力。',
    x: .4, y: .052, width: .53, height: .115, style: { ...label, align: 'right' } });
  const row = insertUiObject(project, page.id, undefined, { name: '角色行', x: .07, y: .207, width: .86, height: .176 });
  row.tableRepeat = { tableId: table.id, gap: 13, pageSize: 3 };
  const child = { parentId: row.id, y: 0, height: 1 };
  add('image', { ...child, name: '行底色', imageMode: 'color', x: 0, width: 1, style: { background: '#1d4246', radius: 14 } });
  add('image', { ...child, name: '头像', tableFieldId: 'avatar', imageMode: 'image', x: .018, y: .11, width: .09, height: .78 });
  add('text', { ...child, name: '姓名', tableFieldId: 'title', x: .129, y: .105, width: .225, height: .44,
    style: { fontSize: 27, textColor: '#fff6df', align: 'left' } });
  add('text', { ...child, name: '状态', tableFieldId: 'hint', x: .129, y: .545, width: .225, height: .34,
    style: { ...label, textColor: '#95e1c6', align: 'left' } });
  const number = { ...label, fontSize: 30, textColor: '#ffe2a2' };
  const stat = { ...child, y: .1, height: .445 };
  add('text', { ...stat, name: '能力', tableFieldId: 'skill', x: .345, width: .125, style: number });
  add('text', { ...stat, name: '体力', tableFieldId: 'energy', x: .477, width: .078, style: { ...number, align: 'right' } });
  add('text', { ...stat, name: '体力分隔', text: '/', x: .555, width: .028, style: label });
  add('text', { ...stat, name: '体力上限', tableFieldId: 'limit', x: .583, width: .078, style: { ...number, align: 'left' } });
  for (const [text, x] of [['能力', .345], ['体力', .5065]] as const) {
    add('text', { ...child, name: text + '标签', text, x, y: .545, width: .125, height: .34, style: label });
  }
  const action = { ...child, y: .225, width: .14, height: .55, action: undefined };
  const train = add('button', { ...action, name: '训练', text: '训练', x: .68,
    style: { ...label, fontSize: 23, textColor: '#0c3430', background: '#89e4bf', hoverBackground: '#b2f3d7', radius: 10 } });
  const navigation = { ...label, textColor: '#effcf6', background: '#345c61', hoverBackground: '#45777c',
    disabledBackground: '#1c3b3e', disabledTextColor: '#90aeaa', radius: 10 };
  const rest = add('button', { ...action, name: '休息', text: '休息', x: .838, style: { ...navigation, fontSize: 23 } });
  const footer = { y: .84, height: .085 };
  for (const [role, x] of [['previous', .07], ['next', .35]] as const) {
    const text = tableControlNames[role];
    add('button', { ...footer, name: text, text, action: undefined, x, width: .11, style: navigation, tableControl: { ownerId: row.id, role } });
  }
  add('text', { ...footer, name: '角色范围', x: .18, width: .17, style: label, tableControl: { ownerId: row.id, role: 'range' } });
  add('text', { name: '空列表提示', text: '暂无可训练的角色', x: .07, y: .435, width: .86, height: .1,
    style: label, tableControl: { ownerId: row.id, role: 'empty' } });

  const graph = growthEvents(project, page.id, table, train.id, rest.id);
  saveGamePreset(project, { id: 'growth_preset', name: growthPackage.name, pageId: page.id,
    description: '在数据表「角色属性」中编辑角色与初始数值。使用同一页面的预设共享各角色的养成进度。' });
  saveEditorPage(project, { id: 'growth_editor', name: growthPackage.name, kind: 'gamePresets', presetIds: ['growth_preset'] });
  const ids = new Map([[page.id, 'growth_page'], [graph.id, 'growth_events']]);
  page.components.forEach((item, index) => ids.set(item.id, 'growth_part_' + index));
  graph.nodes.forEach((item, index) => ids.set(item.id, 'growth_node_' + index));
  graph.links.forEach((item, index) => ids.set(item.id, 'growth_link_' + index));
  return rewriteReferences(project, projectShape, found => ids.get(found.id), referenceContext(projectIdentities(project), project.variables, project));
}
