import { blueprintNodeDefaults, blueprintPin, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { ExtensionMetadata, ExtensionSelection } from '../../src/core/extension-authoring';
import { type BlueprintGraph, type BlueprintNode, type Project, type StoryLine, type UiComponent, type VariableValue } from '../../src/core/model';
import { wayfarerKitProject, wayfarerPanel, wayfarerText, wayfarerPalette } from './wayfarer-kit';
import { bundledUiEditions } from './bundled-ui-editions';
import { createSamplePrefab, placeSamplePrefab } from './sample-prefab';
import { componentShape, graphShape, projectIdentities, referenceContext, rewriteReferences } from '../../src/core/project-references';
import { wayfarerSettingsIds } from './wayfarer-settings';

export const martialGrowthIds = {
  advance: 'martial_advance_day', resolve: 'martial_resolve_trial', day: 'martial_day', courage: 'martial_courage', skill: 'martial_skill',
  roll: 'martial_roll', score: 'martial_score', passed: 'martial_passed', settled: 'martial_settled', settlements: 'martial_settlements',
  version: 'martial_state_version', result: 'martial_result_text', night: 'martial_night_scheme',
  card: 'martial_attribute_card',
} as const;

export const martialGrowthText = {
  introduction: '你来到松风驿的第一天，前辈递来一本空白手札。午后练一门本领，傍晚便去试着守一次山门。',
  training: '今天的修习已经记入手札。胆识与身法都会参与山门检定；存档记录当前数值，换界面不会改变它们。',
  result: '山门考验已经结算。右上角显示本次结果；反复查看、保存读档和更换界面都沿用这一次的点数。',
  revisit: '你再次翻开结果页。骰点与结算次数没有变化，手札保留的是已经发生的事情。',
  ending: '山中岁月还长。下一次行程可以沿用这份日程与检定蓝图，换一张界面继续写下去。',
  incompatible: '这份手札的状态版本与当前玩法不兼容，已暂停日程和检定。原有数值与存档不会被转换；请使用匹配的玩法版本，或联系作品作者。',
};

export const martialGrowthMetadata: ExtensionMetadata = {
  id: 'studio.martial-growth', name: '松风手札 · 日程与检定', version: bundledUiEditions['studio.martial-growth'].version, author: '叙事工坊',
  description: '可绑定作品变量的日程推进与一次性属性检定，附独立结果面板。随机点数先保存再计算，界面只读结果，状态随剧情存档和回退。',
  license: '本包的原创布局、玩法蓝图和示例文字以 CC0-1.0 提供，可使用、修改和分享。不包含第三方游戏素材。',
};
export const martialGrowthSelection: ExtensionSelection = { pages: ['say'], blueprints: [martialGrowthIds.advance, martialGrowthIds.resolve], prefabs: [martialGrowthIds.card] };

function graphBuilder(project: Project, graph: BlueprintGraph) {
  project.blueprints.push(graph);
  const node = (type: BlueprintNode['type'], key: string, properties: Record<string, VariableValue> = {}) => {
    const item = blueprintNodeDefaults(type, graph.nodes.length);
    item.id = `${graph.id}_${key}`; Object.assign(item.properties, properties); graph.nodes.push(item);
    return item;
  };
  const wire = (from: BlueprintNode, output: string, to: BlueprintNode, input: string) => {
    graph.links.push({ id: `${graph.id}_wire_${graph.links.length}`, fromNodeId: from.id, fromPinId: output, toNodeId: to.id, toPinId: input });
  };
  const sequence = (...items: BlueprintNode[]) => items.slice(1).forEach((next, index) => wire(items[index], items[index].type === 'event' ? 'exec' : 'exec_out', next, 'exec_in'));
  const read = (variableId: string, key = variableId) => node('getVariable', `read_${key}`, { scope: 'project', variableId });
  const write = (variableId: string, key = variableId, value: VariableValue = 0) => node('setVariable', `write_${key}`, { scope: 'project', variableId, value });
  return { node, wire, sequence, read, write };
}

function emptyGraph(id: string, name: string, description: string): BlueprintGraph {
  return { id, name, description, kind: 'function', nodes: [], links: [], exposedInputs: [], exposedOutputs: [] };
}

export function addMartialGrowth(project: Project) {
  const ids = martialGrowthIds;
  project.variables.push(
    { id: ids.day, name: '手札 · 当前日程', type: 'number', initial: 1, persistent: false },
    { id: ids.courage, name: '手札 · 胆识', type: 'number', initial: 3, persistent: false },
    { id: ids.skill, name: '手札 · 身法', type: 'number', initial: 2, persistent: false },
    { id: ids.roll, name: '手札 · 已保存的骰点', type: 'number', initial: 0, persistent: false },
    { id: ids.score, name: '手札 · 检定总值', type: 'number', initial: 0, persistent: false },
    { id: ids.passed, name: '手札 · 是否通过', type: 'boolean', initial: false, persistent: false },
    { id: ids.settled, name: '手札 · 是否已经结算', type: 'boolean', initial: false, persistent: false },
    { id: ids.settlements, name: '手札 · 结算次数', type: 'number', initial: 0, persistent: false },
    { id: ids.version, name: '手札 · 状态版本（当前为1）', type: 'number', initial: 1, persistent: false },
    { id: ids.result, name: '手札 · 结果文字', type: 'string', initial: '尚未进行山门检定', persistent: false },
  );
  const advance = emptyGraph(ids.advance, '日程推进', '状态版本1。每次明确调用推进一天，增加传入的胆识与身法；显示或关闭页面不调用此函数。未知状态版本保持原值。');
  advance.exposedInputs = [blueprintPin('courage_gain', '胆识增量', 'input', 'number', 0), blueprintPin('skill_gain', '身法增量', 'input', 'number', 0)];
  advance.exposedOutputs = [blueprintPin('day', '推进后的日程', 'output', 'number', 1)];
  const first = graphBuilder(project, advance), start = first.node('event', 'start');
  const version = first.read(ids.version), supported = first.node('compare', 'version_supported', { operator: 'eq', b: 1 });
  first.wire(version, 'value', supported, 'a');
  const guard = first.node('branch', 'version_guard'); first.wire(supported, 'result', guard, 'condition'); first.sequence(start, guard);
  let last: BlueprintNode | undefined;
  for (const [name, variableId, inputId] of [['day', ids.day, ''], ['courage', ids.courage, 'courage_gain'], ['skill', ids.skill, 'skill_gain']] as const) {
    const before = first.read(variableId), add = first.node('math', `${name}_add`, { operation: 'add', b: 1 }), store = first.write(variableId);
    first.wire(before, 'value', add, 'a');
    if (inputId) first.wire(first.node('getInput', `${name}_input`, { inputId }), 'value', add, 'b');
    first.wire(add, 'result', store, 'value');
    first.wire(last ?? guard, last ? 'exec_out' : 'true', store, 'exec_in'); last = store;
  }
  const dayOutput = first.node('setOutput', 'day_output', { outputId: 'day' });
  first.wire(first.read(ids.day, 'final_day'), 'value', dayOutput, 'value'); first.sequence(last!, dayOutput);
  const advanceWarning = first.node('confirmMessage', 'incompatible', { message: martialGrowthText.incompatible });
  first.wire(guard, 'false', advanceWarning, 'exec_in');
  first.wire(advanceWarning, 'yes', dayOutput, 'exec_in'); first.wire(advanceWarning, 'no', dayOutput, 'exec_in');

  const resolve = emptyGraph(ids.resolve, '一次性属性检定', '状态版本1。首次调用保存1至6的骰点，再以胆识＋身法＋骰点与难度比较；后续调用只返回已保存的结果。开始新事件时由作者显式重置已结算标记。未知状态版本不结算。');
  resolve.exposedInputs = [blueprintPin('difficulty', '难度', 'input', 'number', 10)];
  resolve.exposedOutputs = [blueprintPin('score', '已保存总值', 'output', 'number', 0), blueprintPin('passed', '是否通过', 'output', 'boolean', false)];
  const trial = graphBuilder(project, resolve), enter = trial.node('event', 'start');
  const validVersion = trial.node('compare', 'version_supported', { operator: 'eq', b: 1 }); trial.wire(trial.read(ids.version), 'value', validVersion, 'a');
  const versionGuard = trial.node('branch', 'version_guard'); trial.wire(validVersion, 'result', versionGuard, 'condition'); trial.sequence(enter, versionGuard);
  const settledGuard = trial.node('branch', 'settled_guard'); trial.wire(trial.read(ids.settled), 'value', settledGuard, 'condition'); trial.wire(versionGuard, 'true', settledGuard, 'exec_in');
  const random = trial.node('random', 'roll', { min: 1, max: 6.999999 }), floor = trial.node('round', 'whole_roll', { mode: 'floor' });
  trial.wire(random, 'value', floor, 'value');
  const saveRoll = trial.write(ids.roll); trial.wire(floor, 'result', saveRoll, 'value'); trial.wire(settledGuard, 'false', saveRoll, 'exec_in');
  const attributes = trial.node('math', 'attributes', { operation: 'add' });
  trial.wire(trial.read(ids.courage), 'value', attributes, 'a'); trial.wire(trial.read(ids.skill), 'value', attributes, 'b');
  const score = trial.node('math', 'total', { operation: 'add' }); trial.wire(attributes, 'result', score, 'a'); trial.wire(trial.read(ids.roll, 'saved_roll'), 'value', score, 'b');
  const saveScore = trial.write(ids.score); trial.wire(score, 'result', saveScore, 'value'); trial.sequence(saveRoll, saveScore);
  const comparison = trial.node('compare', 'threshold', { operator: 'gte' }); trial.wire(trial.read(ids.score, 'saved_score'), 'value', comparison, 'a');
  trial.wire(trial.node('getInput', 'difficulty', { inputId: 'difficulty' }), 'value', comparison, 'b');
  const savePass = trial.write(ids.passed, ids.passed, false); trial.wire(comparison, 'result', savePass, 'value'); trial.sequence(saveScore, savePass);
  const caption = trial.node('select', 'caption', { true_value: '稳住山门，通过考验', false_value: '尚需磨炼，来日再试' });
  trial.wire(trial.read(ids.passed, 'saved_passed'), 'value', caption, 'condition');
  const saveCaption = trial.write(ids.result, ids.result, ''); trial.wire(caption, 'result', saveCaption, 'value'); trial.sequence(savePass, saveCaption);
  const count = trial.node('math', 'count', { operation: 'add', b: 1 }); trial.wire(trial.read(ids.settlements), 'value', count, 'a');
  const saveCount = trial.write(ids.settlements); trial.wire(count, 'result', saveCount, 'value');
  const finish = trial.write(ids.settled, 'settled', true); trial.sequence(saveCaption, saveCount, finish);
  const outputScore = trial.node('setOutput', 'score_output', { outputId: 'score' }), outputPass = trial.node('setOutput', 'passed_output', { outputId: 'passed' });
  trial.wire(trial.read(ids.score, 'return_score'), 'value', outputScore, 'value'); trial.wire(trial.read(ids.passed, 'return_passed'), 'value', outputPass, 'value');
  trial.sequence(finish, outputScore, outputPass); trial.wire(settledGuard, 'true', outputScore, 'exec_in');
  const trialWarning = trial.node('confirmMessage', 'incompatible', { message: martialGrowthText.incompatible });
  trial.wire(versionGuard, 'false', trialWarning, 'exec_in');
  trial.wire(trialWarning, 'yes', outputScore, 'exec_in'); trial.wire(trialWarning, 'no', outputScore, 'exec_in');
  synchronizeBlueprintSignatures(project);
}

function statCard(key: string, title: string, left: number): UiComponent[] {
  const root: UiComponent = { id: `martial_card_${key}`, page: 'say', kind: 'image', name: `${title}卡片`, text: '',
    x: left, y: .06, width: .16, height: .14, style: { background: wayfarerPalette.panel, borderColor: wayfarerPalette.accent, borderWidth: 1, radius: 4 } };
  return [root,
    { id: `martial_card_${key}_label`, parentId: root.id, page: 'say', kind: 'text', name: '项目名称', text: title,
      x: .07, y: .09, width: .86, height: .3, style: { fontSize: 19, textColor: wayfarerPalette.muted } },
    { id: `martial_card_${key}_value`, parentId: root.id, page: 'say', kind: 'text', name: '项目数值', text: '',
      x: .07, y: .43, width: .86, height: .46, style: { fontSize: 32, textColor: wayfarerPalette.text } },
  ];
}

function bindNumberReadout(component: UiComponent, parameterId: string) {
  component.propertyControls = { ...component.propertyControls, text: { mode: 'follow', parameterId, format: { version: 1, decimals: 0 } } };
}

export function martialGrowthProject(): Project {
  return wayfarerKitProject(configureMartialSample);
}

function configureMartialSample(project: Project) {
  const ids = martialGrowthIds;
  project.schemaVersion = 12;
  project.id = 'studio_martial_growth_sample'; project.name = '松风手札 · 一日入门';
  project.characters = [{ id: 'martial_mentor', name: '山门前辈', color: wayfarerPalette.accent, expressions: [] }];
  project.chapters = [{ id: 'martial_chapter', name: '松风驿的一天' }];
  project.scenes = [{ id: 'martial_scene', chapterId: 'martial_chapter', name: '山门' }]; project.entryId = 'martial_start';
  addMartialGrowth(project);
  const sourceCard = statCard('source', '日程', .045);
  project.ui.components.push(...sourceCard);
  bindNumberReadout(sourceCard[2], ids.day);
  const card = createSamplePrefab(project, 'ui:say', sourceCard[0].id, '手札 · 数值卡片', ids.card);
  card.revision = 2;
  const labelId = card.components.find(component => component.name === '项目名称')!.id;
  const valueId = card.components.find(component => component.name === '项目数值')!.id;
  card.exposed = [{ id: 'label', name: '项目名称', componentId: labelId, path: 'text' },
    { id: 'color', name: '底板颜色', componentId: card.rootId, path: 'style.background' }];
  project.ui.components = project.ui.components.filter(component => !sourceCard.some(source => source.id === component.id));
  for (const [index, [key, title, variableId]] of [['day', '日程', ids.day], ['courage', '胆识', ids.courage], ['skill', '身法', ids.skill]].entries()) {
    const instance = placeSamplePrefab(project, ids.card, 'ui:say', { [ids.day]: variableId }, `martial_card_${key}`);
    const root = project.ui.components.find(component => component.id === instance.rootId)!;
    root.x = .045 + index * .18; root.y = .06; root.name = `${title}卡片`;
    project.ui.components.find(component => component.id === instance.ids[labelId])!.text = title;
    project.ui.components.find(component => component.id === instance.ids[valueId])!.name = `${title}数值`;
  }
  const result = wayfarerPanel('say', 'trial_result', .64, .06, .315, .28);
  result.id = 'martial_trial_result'; result.name = '已保存的检定结果'; result.visibleWhen = { kind: 'compare', variableId: ids.settled, operator: 'eq', value: true };
  const description = wayfarerText('say', 'trial_caption', '', .05, .08, .9, .32, 25);
  description.id = 'martial_trial_caption'; description.parentId = result.id; description.propertyControls = { text: { mode: 'follow', parameterId: ids.result } };
  const totalLabel = wayfarerText('say', 'trial_total_label', '总值', .06, .50, .24, .2, 20); totalLabel.parentId = result.id;
  const total = wayfarerText('say', 'trial_total', '', .32, .46, .21, .3, 34); total.id = 'martial_trial_total'; total.parentId = result.id;
  const rolls = wayfarerText('say', 'trial_once', '一次检定 · 随存档保存', .06, .79, .88, .15, 17); rolls.parentId = result.id;
  project.ui.components.push(result, description, totalLabel, total, rolls);
  bindNumberReadout(total, ids.score);
  const warning = wayfarerPanel('say', 'incompatible_panel', .045, .39, .91, .16, '#60362D');
  warning.id = 'martial_incompatible_panel'; warning.name = '玩法版本不兼容提示';
  warning.visibleWhen = { kind: 'compare', variableId: ids.version, operator: 'ne', value: 1 };
  const warningText = wayfarerText('say', 'incompatible_text', martialGrowthText.incompatible, .035, .17, .93, .68, 24);
  warningText.id = 'martial_incompatible_text'; warningText.parentId = warning.id;
  project.ui.components.push(warning, warningText);
  const nightComponents = project.ui.components.filter(component => component.page === 'say' || component.page === 'choice').map(component => {
    const dark = structuredClone(component);
    dark.style = { ...dark.style, ...(dark.kind === 'panel' ? { background: '#132333', borderColor: '#7D9CB7' } : { textColor: '#E1EDF7' }),
      ...(dark.kind === 'choiceList' ? { background: '#233C52', hoverBackground: '#42657D' } : {}) };
    return dark;
  });
  project.ui.instances = [{ id: ids.night, name: '夜行墨蓝（同一玩法）', components: nightComponents,
    pages: { say: { layout: 'custom', showQuickMenu: false }, choice: { layout: 'custom' } } }];
  for (const graphId of [wayfarerSettingsIds.musicEvent, wayfarerSettingsIds.refresh, ...project.blueprints.filter(graph => graph.kind === 'ui' && graph.uiPageId === 'ui:say').map(graph => graph.id)]) {
    const graph = project.blueprints.find(graph => graph.id === graphId)!;
    const identities = new Map([graph.id, ...graph.nodes.map(node => node.id), ...graph.links.map(link => link.id)].map((id, index): [string, string] => [id, `martial_night_${graphId}_${index}`]));
    const nightGraph = rewriteReferences(graph, graphShape, found => identities.get(found.id), referenceContext(projectIdentities(project), project.variables));
    nightGraph.name = '夜行墨蓝 · ' + graph.name; nightGraph.uiInstanceId = ids.night;
    nightGraph.nodes.filter(node => node.type === 'eventValueChanged' || node.type === 'eventPage' || node.type === 'eventTimer').forEach(node => { node.properties.uiInstanceId = ids.night; });
    for (let index = 0; index < nightComponents.length; index++) nightComponents[index] = rewriteReferences(nightComponents[index], componentShape, found => identities.get(found.id), referenceContext(projectIdentities(project), project.variables));
    project.blueprints.push(nightGraph);
  }
  const sceneId = 'martial_scene';
  const line = (id: string, text: string, actions: StoryLine['actions'] = []): StoryLine => ({ id, text, actions });
  project.nodes = [
    { kind: 'start', id: 'martial_start', name: '开始', sceneId, x: 40, y: 260, next: 'martial_intro' },
    { kind: 'passage', id: 'martial_intro', name: '初到松风驿', sceneId, x: 320, y: 260,
      lines: [line('martial_line_intro', martialGrowthText.introduction)], next: 'martial_training_choice' },
    { kind: 'choice', id: 'martial_training_choice', name: '安排修习', sceneId, x: 620, y: 260, prompt: '',
      choices: [{ id: 'martial_train_courage', text: '守夜巡山（胆识＋2）', target: 'martial_courage_training' },
        { id: 'martial_train_skill', text: '溪边练步（身法＋2）', target: 'martial_skill_training' }] },
    { kind: 'passage', id: 'martial_courage_training', name: '守夜巡山', sceneId, x: 920, y: 100,
      lines: [line('martial_line_courage', martialGrowthText.training, [{ kind: 'blueprint', blueprintId: ids.advance, inputs: { courage_gain: 2, skill_gain: 0 } }])], next: 'martial_trial' },
    { kind: 'passage', id: 'martial_skill_training', name: '溪边练步', sceneId, x: 920, y: 420,
      lines: [line('martial_line_skill', martialGrowthText.training, [{ kind: 'blueprint', blueprintId: ids.advance, inputs: { courage_gain: 0, skill_gain: 2 } }])], next: 'martial_trial' },
    { kind: 'passage', id: 'martial_trial', name: '山门检定', sceneId, x: 1230, y: 260,
      lines: [line('martial_line_result', martialGrowthText.result, [{ kind: 'blueprint', blueprintId: ids.resolve, inputs: { difficulty: 10 } }])], next: 'martial_revisit' },
    { kind: 'passage', id: 'martial_revisit', name: '再次查看结果', sceneId, x: 1540, y: 260,
      lines: [line('martial_line_revisit', martialGrowthText.revisit, [{ kind: 'blueprint', blueprintId: ids.resolve, inputs: { difficulty: 99 } }])], next: 'martial_ending' },
    { kind: 'passage', id: 'martial_ending', name: '来日', sceneId, x: 1850, y: 260,
      lines: [line('martial_line_ending', martialGrowthText.ending)], next: 'martial_end' },
    { kind: 'end', id: 'martial_end', name: '返回标题', sceneId, x: 2160, y: 260 },
  ];
}
