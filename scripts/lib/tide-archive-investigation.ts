import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { saveGamePreset, serializeGamePresetTableRows } from '../../src/core/game-presets';
import type { GamePresetLayoutField } from '../../src/core/game-preset-layout';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent, type UiPageParameter } from '../../src/core/model';
import { migrateBundledUiObjects } from './bundled-ui-objects';

export const investigationPackage = { id: 'studio.tide-archive', name: '潮痕档案 · 双点调查', version: '1.1.0', author: '叙事工坊', license: 'CC0-1.0；原创布局、蓝图与文案，可使用、改写和分享。', description: '选择现场底图，直接拖拽和缩放两个可点击调查区；布局同步到游戏。填写物证名称、线索和可选的结构化备忘表，将取得的线索交还剧本。' };
export const investigationPageId = 'tide_evidence_page', investigationPresetId = 'tide_quay_case';
const fields = [
  ['heading', '现场名称', '退潮后的信号室'], ['brief', '调查说明', '桌上留下两件物品。日出前，你只能带走一条线索。'],
  ['first_point', '调查点一', '木盒里的测潮尺'], ['first_clue', '调查点一的线索', '刻痕比昨夜的最高水位高了一寸。'],
  ['second_point', '调查点二', '翻开的灯塔日志'], ['second_clue', '调查点二的线索', '末行记录来自一盏早已熄灭的灯。'],
] as const;
const placements = [
  ['first_x', '第一调查区横坐标', .08], ['first_y', '第一调查区纵坐标', .625], ['first_w', '第一调查区宽度', .4], ['first_h', '第一调查区高度', .14],
  ['second_x', '第二调查区横坐标', .52], ['second_y', '第二调查区纵坐标', .625], ['second_w', '第二调查区宽度', .4], ['second_h', '第二调查区高度', .14],
] as const;

export function tideInvestigationAuthor(): Project {
  const project = createProject(investigationPackage.name), pageId = investigationPageId;
  const components: UiComponent[] = [];
  const place = (id: string, kind: UiComponent['kind'], name: string, text: string, horizontal: number, vertical: number, width: number, height: number, style: UiComponent['style']) => {
    components.push({ id, kind, name, text, x: horizontal, y: vertical, width, height, style, page: 'custom', layer: components.length });
  };
  place('tide_paper', 'panel', '现场底纸', '', 0, 0, 1, 1, { background: '#152321' });
  place('tide_scene_image', 'image', '现场底图', '', 0, 0, 1, 1, { imageFit: 'stretch' });
  place('tide_caption_shade', 'panel', '现场文字衬底', '', .06, .05, .88, .47, { background: '#152321CC', radius: 8 });
  place('tide_rule', 'panel', '档案标线', '', .08, .17, .84, .005, { background: '#71C0AB' });
  place('tide_file', 'text', '档案号', '潮痕档案　／　勘查记录 01', .08, .07, .84, .08, { fontSize: 22, textColor: '#A4DCC7' });
  place('tide_heading', 'text', '现场名称', fields[0][2], .08, .22, .84, .11, { fontSize: 41, textColor: '#F4F0DF' });
  place('tide_brief', 'text', '现场记录', fields[1][2], .08, .37, .84, .14, { fontSize: 24, textColor: '#DFE9DA' });
  const points = [['first', .08], ['second', .52]] as const;
  for (const [index, [key, horizontal]] of points.entries()) {
    place('tide_' + key, 'button', '调查点' + (index + 1), fields[2 + index * 2][2], horizontal, .625, .4, .14, { fontSize: 25, align: 'center', textColor: '#F1F3E9', background: '#294642A6', hoverBackground: '#3D6259CC', pressedBackground: '#486754', borderColor: '#71C0AB', borderWidth: 2, radius: 5 });
  }
  place('tide_cancel', 'button', '退出调查', '暂不取证', .72, .85, .20, .075, { fontSize: 20, align: 'center', textColor: '#E7EBD8', background: '#37403A', radius: 4 });
  project.ui.customPages = [{ id: pageId, name: '潮痕档案 · 调查现场', modal: true, components }];
  const inputs: UiPageParameter[] = fields.map(([id, name, defaultValue]) => ({ id, name, defaultValue, direction: 'input', dataType: 'string', required: false }));
  inputs.push({ id: 'scene_image', name: '场景底图', direction: 'input', dataType: 'asset', required: false, defaultValue: '' },
    ...placements.map(([id, name, defaultValue]): UiPageParameter => ({ id, name, defaultValue, direction: 'input', dataType: 'number', required: false })),
    { id: 'show_notes', name: '填写线索备忘表', direction: 'input', dataType: 'boolean', required: false, defaultValue: false },
    { id: 'clue_table', name: '线索备忘表', direction: 'input', dataType: 'string', required: false, defaultValue: '' });
  project.ui.pageInterfaces = { [pageId]: { version: 1, inputs, outputs: [{ id: 'clue', name: '取得的线索', direction: 'output', dataType: 'string', required: false, defaultValue: '' }] } };
  const graph: BlueprintGraph = { id: 'tide_field_notes', name: '调查现场 · 展示与取证', kind: 'ui', uiPageId: pageId, nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
  project.blueprints.push(graph);
  const add = (type: BlueprintNode['type'], id: string, column: number, row: number, properties: BlueprintNode['properties'] = {}) => {
    const node = blueprintNodeDefaults(type); Object.assign(node, { id: 'tide_' + id, x: column * 350, y: row * 245 }); Object.assign(node.properties, properties); graph.nodes.push(node); return node;
  };
  const wire = (from: BlueprintNode, to: BlueprintNode, output = from.type.startsWith('event') ? 'exec' : 'exec_out', input = 'exec_in') => {
    synchronizeBlueprintSignatures(project);
    const issue = connectBlueprintPins(graph, from.id, output, to.id, input); if (issue) throw new Error(issue);
    graph.links.at(-1)!.id = `tide_wire_${graph.links.length}`;
  };
  let previous = add('event', 'show', 0, 0);
  for (const [index, [port, control]] of [['heading', 'tide_heading'], ['brief', 'tide_brief'], ['first_point', 'tide_first'], ['second_point', 'tide_second']].entries()) {
    const read = add('getPageInput', `read_${port}`, index + 1, 1, { pageId, parameterId: port });
    const display = add('setUiProperty', `display_${port}`, index + 1, 0, { componentId: control, property: 'text' });
    wire(previous, display); wire(read, display, 'value', 'value'); previous = display;
  }
  const dynamicProperties = [
    { inputId: 'scene_image', componentId: 'tide_scene_image', property: 'image' },
    ...points.flatMap(([key]) => [['x', 'x'], ['y', 'y'], ['w', 'width'], ['h', 'height']].map(([suffix, property]) => ({ inputId: `${key}_${suffix}`, componentId: `tide_${key}`, property }))),
  ];
  for (const [index, binding] of dynamicProperties.entries()) {
    const read = add('getPageInput', `read_${binding.inputId}`, index + 5, 1, { pageId, parameterId: binding.inputId });
    const display = add('setUiProperty', `display_${binding.inputId}`, index + 5, 0, { componentId: binding.componentId, property: binding.property });
    wire(previous, display); wire(read, display, 'value', 'value'); previous = display;
  }
  for (const [index, [key]] of points.entries()) {
    const click = add('eventClick', `${key}_click`, 0, 2 + index * 2, { componentId: `tide_${key}` });
    const clue = add('getPageInput', `${key}_read`, 0, 3 + index * 2, { pageId, parameterId: key + '_clue' });
    const close = add('closeUiPage', `${key}_finish`, 1, 2 + index * 2, { pageId, reason: 'completed' });
    wire(click, close); wire(clue, close, 'value', 'out_clue');
  }
  wire(add('eventClick', 'cancel_click', 0, 6, { componentId: 'tide_cancel' }), add('closeUiPage', 'leave', 1, 6, { pageId, reason: 'cancelled' }));
  const authored = migrateBundledUiObjects(project);
  saveGamePreset(authored, { id: investigationPresetId, name: '信号室的夜潮', pageId, description: '在现场底图上布置两个调查区，选择物证后取得对应线索；退出调查不取得线索。', inputs: {
    ...Object.fromEntries(fields.map(([id,, value]) => [id, value])), ...Object.fromEntries(placements.map(([id,, value]) => [id, value])), scene_image: '', show_notes: false,
    clue_table: serializeGamePresetTableRows([{ clue: '测潮尺', note: '记录刻痕与当夜潮位的差异。', verified: false }, { clue: '灯塔日志', note: '核对末行记录的来源。', verified: false }]),
  }, editorLayout: {
    title: '现场勘查单', description: '选底图、拖动调查区，再填写每件物证返回的线索。坐标为画布比例，游戏中使用同一位置与尺寸。', sections: [
      { title: '现场记录', fields: [{ inputId: 'heading', widget: 'text' }, { inputId: 'brief', widget: 'multiline' }, { inputId: 'scene_image', widget: 'asset', assetKind: 'image', help: '底图拉伸铺满游戏页面，与标点画布保持一致。' }] },
      { title: '调查点布置', canvas: { title: '现场底图与可点击调查区', backgroundInputId: 'scene_image', mode: 'rect', hotspots: points.map(([key], index) => ({ id: key, label: `调查点 ${index + 1}`, labelInputId: `${key}_point`, xInputId: `${key}_x`, yInputId: `${key}_y`, widthInputId: `${key}_w`, heightInputId: `${key}_h`, color: index ? '#E8BA75' : '#71C0AB' })) },
        fields: placements.map(([inputId, label]): GamePresetLayoutField => ({ inputId, label, widget: 'slider', width: 'half', min: inputId.endsWith('_w') || inputId.endsWith('_h') ? .04 : 0, max: 1, step: .001, unit: '比例' })) },
      { title: '第一件物证', fields: [{ inputId: 'first_point', widget: 'text' }, { inputId: 'first_clue', widget: 'multiline', help: '取走第一件物证时交给剧本的线索。' }] },
      { title: '第二件物证', fields: [{ inputId: 'second_point', widget: 'text' }, { inputId: 'second_clue', widget: 'multiline', help: '取走第二件物证时交给剧本的线索。' }] },
      { title: '线索备忘', description: '供作者整理调查思路，不改变玩家取得的线索。', fields: [{ inputId: 'show_notes', width: 'half' }, { inputId: 'clue_table', widget: 'table', visibleWhen: { inputId: 'show_notes', equals: true }, columns: [{ key: 'clue', label: '物证', type: 'text' }, { key: 'note', label: '备忘', type: 'multiline' }, { key: 'verified', label: '已核对', type: 'boolean' }] }] },
    ],
  } });
  return authored;
}
