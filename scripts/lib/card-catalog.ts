import type { DataTable } from '../../src/core/data-table';
import { saveEditorPage } from '../../src/core/editor-pages';
import { createCustomUiPage } from '../../src/core/game-flow';
import { saveGamePreset } from '../../src/core/game-presets';
import { createProject, type UiComponent } from '../../src/core/model';
import { requireProjectFormat, tableListProjectFormat } from '../../src/core/project-format';
import { projectIdentities, projectShape, referenceContext, rewriteReferences } from '../../src/core/project-references';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { tableControlNames, type TableControl } from '../../src/core/ui-table-repeat';

export const catalogPackage = {
  id: 'studio.card-catalog', name: '卡牌图鉴', version: '1.0.0', author: '叙事工坊',
  license: 'CC0-1.0；原创卡面、页面与文案，可使用、改写和分享。',
  description: '按类别筛选、翻页浏览卡牌。添加后从顶部「＋ → 卡牌图鉴」打开，点「在剧本使用」插入图鉴。在数据表「卡牌资料」中替换卡面、费用和效果。',
};
export const catalogSelection = {
  pages: [], blueprints: [], gamePresets: ['catalog_preset'], editorPages: ['catalog_editor'], dataTables: ['catalog_cards'],
};
const categories = [
  { id: 'attack', name: '攻击', art: 'dawn' },
  { id: 'defense', name: '防御', art: 'dusk' },
  { id: 'support', name: '辅助', art: 'night' },
];
const cards = [
  ['flare', '破晓', 'attack', 1, '对一个目标造成 6 点伤害。'],
  ['tide', '潮汐之盾', 'defense', 2, '获得 10 点护盾，持续到下回合。'],
  ['guide', '星引', 'support', 1, '抽取 2 张牌，选择 1 张放回牌库顶。'],
  ['blaze', '流火', 'attack', 3, '对所有敌人造成 8 点伤害。'],
  ['moon', '月影', 'defense', 1, '本回合受到的下一次伤害减半。'],
  ['wish', '许愿星', 'support', 0, '弃掉 1 张牌，下回合多获得 1 点能量。'],
] as const;

export function catalogAuthor() {
  const project = createProject(catalogPackage.name);
  for (const { art, name } of categories) {
    project.assets.push({ id: art, name: name + '牌面', kind: 'image', path: 'assets/' + art + '.png', width: 320, height: 448 });
  }
  const table: DataTable = {
    id: 'catalog_cards', name: '卡牌资料', version: 1, description: '每行一张卡牌。停用行可以从图鉴中隐藏卡牌。',
    structure: { id: 'card_record', name: '卡牌', columns: [
      { id: 'title', name: '名称', type: 'string', state: false, defaultValue: '新卡牌' },
      { id: 'category', name: '类别', type: 'enum', state: false, defaultValue: 'attack', enumeration: {
        id: 'card_category', name: '卡牌类别', options: categories.map(({ id, name }) => ({ id, name })),
      } },
      { id: 'cost', name: '费用', type: 'number', state: false, defaultValue: 1 },
      { id: 'effect', name: '效果', type: 'string', state: false, defaultValue: '' },
      { id: 'art', name: '卡面', type: 'asset', state: false, defaultValue: '' },
    ] },
    rows: cards.map(([id, title, category, cost, effect]) => ({ id, enabled: true,
      cells: { title, category, cost, effect, art: categories.find(item => item.id === category)!.art },
    })),
  };
  project.dataTables = [table];
  requireProjectFormat(project, tableListProjectFormat);
  const page = createCustomUiPage(project, catalogPackage.name);
  const root = (name: string) => page.components.find(item => item.objectRoot && item.name === name)!;
  const title = root('页面标题'), close = root('关闭按钮');
  const heading = uiObjectMembers(page.components, title.id).find(item => item.kind === 'text')!;
  const exit = uiObjectMembers(page.components, close.id);
  page.background = '#101c30';
  uiObjectMembers(page.components, root('页面背景').id).find(item => item.kind === 'image')!.style = { background: page.background };
  project.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [
    { id: 'heading', direction: 'input', name: '图鉴标题', dataType: 'string', required: false, defaultValue: catalogPackage.name },
    { id: 'exit', direction: 'input', name: '返回按钮文字', dataType: 'string', required: false, defaultValue: '返回剧情' },
  ], outputs: [] } };
  function bindCaption(item: UiComponent, parameterId: string) {
    item.propertyControls = { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: page.id, parameterId } } } };
  }
  Object.assign(title, { x: .08, y: .055, width: .53, height: .115 });
  heading.style = { fontSize: 38, textColor: '#ffdfa8', align: 'left' };
  bindCaption(heading, 'heading');
  Object.assign(close, { x: .765, y: .84, width: .155, height: .085 });
  const caption = exit.find(item => item.kind === 'text')!;
  caption.style = { fontSize: 21, textColor: '#e4fffc', align: 'center' };
  bindCaption(caption, 'exit');
  exit.find(item => item.kind === 'image')!.style = { background: '#236763', radius: 9 };

  function add(kind: 'text' | 'image' | 'button', properties: Partial<UiComponent>) {
    insertUiObject(project, page.id, kind, properties);
  }
  const row = insertUiObject(project, page.id, undefined, { name: '卡牌行', x: .08, y: .207, width: .84, height: .176 });
  row.tableRepeat = { tableId: table.id, gap: 13, pageSize: 3, filterFieldId: 'category' };
  const child = { parentId: row.id, y: 0, height: 1 };
  add('image', { ...child, name: '行底色', imageMode: 'color', x: 0, width: 1, style: { background: '#20324b', radius: 12 } });
  add('image', { ...child, name: '卡面', tableFieldId: 'art', imageMode: 'image', x: .016, y: .09, width: .069, height: .82 });
  const label = { fontSize: 21, textColor: '#c1d4e4', align: 'center' as const };
  add('text', { ...child, name: '名称', tableFieldId: 'title', x: .11, y: .09, width: .215, height: .45,
    style: { fontSize: 26, textColor: '#fff5df', align: 'left' } });
  add('text', { ...child, name: '类别', tableFieldId: 'category', x: .11, y: .54, width: .215, height: .355,
    style: { fontSize: 19, textColor: '#8de0d0', align: 'left' } });
  add('text', { ...child, name: '效果', tableFieldId: 'effect', x: .335, width: .51, style: { ...label, align: 'left' } });
  add('text', { ...child, name: '费用', tableFieldId: 'cost', x: .87, y: .09, width: .1, height: .45,
    style: { ...label, fontSize: 29, textColor: '#ffdfa8' } });
  add('text', { ...child, name: '费用标签', text: '费用', x: .87, y: .54, width: .1, height: .355, style: { ...label, fontSize: 18 } });

  const navigation = { ...label, background: '#304762', hoverBackground: '#425f7b', textColor: '#e7f5ff',
    disabledBackground: '#1a2a40', disabledTextColor: '#8ba3bc', radius: 9 };
  function control(role: TableControl['role'], x: number, y: number, width: number) {
    const button = role === 'filter' || role === 'next' || role === 'previous';
    const name = tableControlNames[role];
    add(button ? 'button' : 'text', { name, text: role === 'empty' ? '此类别暂无卡牌' : name, action: undefined,
      x, y, width, height: .085, style: button ? navigation : label, tableControl: { ownerId: row.id, role } });
  }
  control('filterLabel', .61, .07, .16);
  control('filter', .77, .07, .15);
  control('previous', .305, .84, .11);
  control('range', .415, .84, .17);
  control('next', .585, .84, .11);
  control('empty', .08, .46, .84);

  saveGamePreset(project, { id: 'catalog_preset', name: catalogPackage.name, pageId: page.id,
    description: '在数据表「卡牌资料」中编辑卡牌，所有使用本页的预设共用这张表。复制预设可单独设置标题和返回按钮文字。' });
  saveEditorPage(project, { id: 'catalog_editor', name: catalogPackage.name, kind: 'gamePresets', presetIds: ['catalog_preset'] });
  // 重建随附包时保留引用身份，避免同一版本重复生成不同的内容。
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  const ids = new Map([[page.id, 'catalog_page'], [graph.id, 'catalog_events']]);
  page.components.forEach((item, index) => ids.set(item.id, 'catalog_part_' + index));
  graph.nodes.forEach((item, index) => ids.set(item.id, 'catalog_node_' + index));
  graph.links.forEach((item, index) => ids.set(item.id, 'catalog_link_' + index));
  return rewriteReferences(project, projectShape, found => ids.get(found.id), referenceContext(projectIdentities(project), project.variables, project));
}
