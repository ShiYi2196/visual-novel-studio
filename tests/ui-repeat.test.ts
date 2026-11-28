import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { addGameDataParameter, gameDataEntry, gameListData, gameListEntry, gameLists } from '../src/core/game-data';
import { createProject, gameListKeys, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { setUiPropertyControl, uiPropertyControlCandidates, uiPropertyControlSourceProblem, uiPropertyGameDataOffers } from '../src/core/ui-property-control';
import { uiRepeatExtent, uiRepeatGrowingText, uiRepeatParts, uiRepeatProblem, uiRepeatRow, uiRepeatSource } from '../src/core/ui-repeat';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { uiRepeatSpec, usesUiRepeat } from '../src/runtime/ui-repeat-runtime';

const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const control = (id: string, kind: UiComponent['kind'], more: Partial<UiComponent> = {}): UiComponent =>
  ({ id, name: id, kind, page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1, ...more });
const inside = (parentId: string, more: Partial<UiComponent> = {}): Partial<UiComponent> => ({ parentId, childLayer: 'foreground', ...more });

/** A page with a panel, one repeated row in it and a text beside the list. */
function log() {
  const project = createProject('记录');
  project.assets.push({ id: 'paper', name: '纸', kind: 'image', path: 'paper.png' });
  const components = [
    control('area', 'panel', { name: '记录区域', x: .1, y: .1, width: .8, height: .7 }),
    control('row', 'panel', inside('area', { name: '一条记录', height: .2, repeat: { source: 'history' } })),
    control('beside', 'text', { name: '页面标题', x: .1, y: .02, width: .8, height: .06, text: '回想' }),
  ];
  project.ui.customPages = [{ id: 'log_page', name: '记录', modal: true, components }];
  const [area, row, beside] = components;
  return { project, components, area, row, beside };
}
/** The screens of the game, by name. */
function screens(project: Project) {
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error').map(issue => issue.message), []);
  const found = new Map<string, string>();
  for (const body of compiled.files['game/screens.rpy'].split(/\n(?=screen )/)) { const name = /^screen (\w+)/.exec(body)?.[1]; if (name) found.set(name, body); }
  return { compiled, found };
}

test('every list the model allows is described, with the values of one record', () => {
  assert.deepEqual(gameLists.map(list => list.key), [...gameListKeys]);
  for (const list of gameLists) {
    const values = gameListData(list.key);
    assert.ok(list.name && list.description && values.length, list.key);
    assert.ok(values.every(entry => entry.list === list.key));
    if (list.grows) assert.equal(values.find(entry => entry.key === list.grows)?.type, 'string', 'only a text can make its row taller');
  }
  assert.deepEqual(gameListData('history').map(entry => entry.key), ['historySpeaker', 'historyHasSpeaker', 'historyDialogue']);
  assert.equal(gameListEntry('history').name, '台词记录');
  assert.equal(gameDataEntry('speaker').list, undefined);
});

test('a repeated panel stores only the choice of list and how its rows are spaced', () => {
  const { project, row } = log();
  row.repeat = { source: 'history', gap: 12, limit: 50, scrollbar: true };
  const loaded = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(loaded.ui.customPages[0].components[1].repeat, { source: 'history', gap: 12, limit: 50, scrollbar: true });
  assert.equal(loaded.ui.customPages[0].components[0].repeat, undefined);
  for (const repeat of [{ source: 'elsewhere' }, { source: 'history', gap: -1 }, { source: 'history', limit: 0 }, { source: 'history', limit: 1.5 }]) {
    const broken = JSON.parse(JSON.stringify(project));
    broken.ui.customPages[0].components[1].repeat = repeat;
    assert.equal(projectSchema.safeParse(broken).success, false, JSON.stringify(repeat));
  }
});

test('a row is a panel inside another panel, made of plain controls', () => {
  const { project, components, area, row } = log();
  assert.equal(uiRepeatProblem(components, row), undefined);
  assert.equal(uiRepeatProblem(components, area), undefined, 'a panel that is not repeated has nothing to report');
  assert.deepEqual(errors(project), []);
  const broken = (change: (found: ReturnType<typeof log>) => void) => {
    const found = log();
    change(found);
    const problem = uiRepeatProblem(found.components, found.row), reported = errors(found.project);
    assert.ok(problem, 'expected a problem');
    assert.equal(reported.filter(message => message === problem).length, 1, reported.join('\n'));
    assert.deepEqual(compileProject(found.project).files, {});
    return problem;
  };
  assert.match(broken(found => { found.row.parentId = undefined; }), /「一条记录」要放在另一个面板里/);
  assert.match(broken(found => { found.area.kind = 'image'; }), /要放在另一个面板里/);
  assert.match(broken(found => { found.row.kind = 'text'; }), /不是面板，不能按数据重复/);
  assert.match(broken(found => { found.row.layout = { version: 1, rotation: 15 }; }), /不能旋转、缩放或镜像/);
  assert.match(broken(found => { found.row.layout = { version: 1, scaleX: -1 }; }), /不能旋转、缩放或镜像/);
  assert.match(broken(found => { found.area.layout = { version: 1, scroll: 'vertical' }; }), /「记录区域」不需要再开启滚动/);
  assert.match(broken(found => { found.row.layout = { version: 1, scroll: 'vertical' }; }), /「一条记录」.*不能单独滚动/);
  assert.match(broken(found => { found.components.push(control('inner', 'panel', inside('row', { name: '内框', layout: { version: 1, scroll: 'both' } }))); }), /「内框」.*不能单独滚动/);
  assert.match(broken(found => { found.components.push(control('replay', 'button', inside('row', { name: '重听' }))); }), /数据暂不提供记录操作；请把「重听」按钮移到行外/);
  assert.match(broken(found => { found.components.push(control('deep', 'panel', inside('row')), control('clip', 'video', inside('deep', { name: '短片' }))); }), /请把「短片」移到行外/);
  assert.match(broken(found => { found.components.push(control('title', 'text', inside('row', { name: '提示', binding: 'tooltip' }))); }), /「提示」显示的是页面自带的内容/);

  // A list inside a list is reported once for each of the two panels.
  const nested = log();
  nested.components.push(control('again', 'panel', inside('row', { name: '里面的列表', repeat: { source: 'history' } })));
  assert.match(uiRepeatProblem(nested.components, nested.row)!, /「里面的列表」在「一条记录」里，列表里不能再套列表/);
  assert.match(uiRepeatProblem(nested.components, nested.components[3])!, /「里面的列表」已经在另一个按数据重复的面板里/);
  assert.equal(errors(nested.project).filter(message => /列表里不能再套列表/.test(message)).length, 2);

  // Plain parts, however deep, are fine.
  const plain = log();
  plain.components.push(control('frame', 'panel', inside('row')), control('words', 'text', inside('frame')), control('icon', 'image', inside('row', { assetId: 'paper' })), control('bar', 'progress', inside('row')));
  assert.equal(uiRepeatProblem(plain.components, plain.row), undefined);
  assert.deepEqual(uiRepeatParts(plain.components, plain.row).map(part => part.id), ['row', 'frame', 'words', 'icon', 'bar']);
  assert.deepEqual(errors(plain.project), []);
});

test('only the controls of a row are offered its record', () => {
  const { project, components, row, beside } = log();
  const words = control('words', 'text', inside('row', { name: '台词' }));
  components.push(control('frame', 'panel', inside('row')), words);
  words.parentId = 'frame';
  assert.equal(uiRepeatRow(components, words), row);
  assert.equal(uiRepeatRow(components, row), row);
  assert.equal(uiRepeatRow(components, beside), undefined);
  assert.equal(uiRepeatSource(project, words), 'history');
  assert.equal(uiRepeatSource(project, row), 'history');
  assert.equal(uiRepeatSource(project, beside), undefined);

  // Nothing is added to the work until the author picks a value.
  assert.deepEqual(uiPropertyGameDataOffers(project, words, 'text').map(entry => entry.key), ['speaker', 'hasSpeaker', 'dialogue', 'chapter', 'scene', 'skipping', 'autoForward', 'historySpeaker', 'historyHasSpeaker', 'historyDialogue']);
  assert.deepEqual(uiPropertyGameDataOffers(project, words, 'visible').map(entry => entry.key), ['hasSpeaker', 'skipping', 'autoForward', 'historyHasSpeaker']);
  assert.deepEqual(uiPropertyGameDataOffers(project, beside, 'text').map(entry => entry.key), ['speaker', 'hasSpeaker', 'dialogue', 'chapter', 'scene', 'skipping', 'autoForward']);
  assert.deepEqual(uiPropertyGameDataOffers(project, beside, 'visible').map(entry => entry.key), ['hasSpeaker', 'skipping', 'autoForward']);
  assert.equal(project.variables.length, 0);

  const line = addGameDataParameter(project, 'historyDialogue'), chapter = addGameDataParameter(project, 'chapter');
  assert.deepEqual(uiPropertyControlCandidates(project, words, 'text').map(variable => variable.id), [line, chapter]);
  assert.deepEqual(uiPropertyControlCandidates(project, beside, 'text').map(variable => variable.id), [chapter]);
  assert.equal(uiPropertyControlSourceProblem(project, words, 'text', { mode: 'follow', parameterId: line }), undefined);
  assert.match(uiPropertyControlSourceProblem(project, beside, 'text', { mode: 'follow', parameterId: line })!, /「记录的台词」是台词记录里一条记录的内容，只有按「台词记录」重复的面板里的控件才读得到。/);
  assert.match(uiPropertyControlSourceProblem(project, words, 'text', { mode: 'sync', parameterId: line })!, /只能读取/);
  assert.throws(() => setUiPropertyControl(project, beside.id, 'log_page', 'text', { mode: 'follow', parameterId: line }), /只有按「台词记录」重复的面板里的控件才读得到/);
  setUiPropertyControl(project, words.id, 'log_page', 'text', { mode: 'follow', parameterId: line });
  assert.deepEqual(errors(project), []);
  // The same control stops being a reader the moment its row stops repeating.
  delete row.repeat;
  assert.equal(errors(project).filter(message => /只有按「台词记录」重复的面板里的控件才读得到/.test(message)).length, 1);
});

test('reading a record anywhere else is reported where it is', () => {
  const { project, components, beside } = log();
  const line = addGameDataParameter(project, 'historyDialogue'), spoken = addGameDataParameter(project, 'historyHasSpeaker');
  const name = control('name', 'text', inside('row', { name: '名字', visibleWhen: { kind: 'compare', variableId: spoken, operator: 'eq', value: true } }));
  components.push(name);
  assert.deepEqual(errors(project), [], 'declaring the values and reading them inside the row is fine');

  const byProperty = structuredClone(project);
  byProperty.ui.customPages[0].components[2].propertyControls = { text: { mode: 'follow', parameterId: line } };
  const property = errors(byProperty);
  assert.equal(property.length, 1, property.join('\n'));
  assert.match(property[0], /记录的台词.*只有按「台词记录」重复的面板里的控件才读得到/);
  assert.deepEqual(compileProject(byProperty).files, {});

  const byCondition = structuredClone(project);
  byCondition.ui.customPages[0].components[2].visibleWhen = { kind: 'compare', variableId: spoken, operator: 'eq', value: true };
  const condition = errors(byCondition);
  assert.equal(condition.length, 1, condition.join('\n'));
  assert.match(condition[0], /记录有说话人.*才读得到。请修改「.*页面标题.*」。/);

  // A page of the active scheme, outside any custom page.
  const byPage = structuredClone(project);
  byPage.ui.components.push({ ...control('plate', 'text', { name: '名牌' }), page: 'say', propertyControls: { text: { mode: 'follow', parameterId: line } } });
  assert.equal(errors(byPage).filter(message => /记录的台词.*才读得到/.test(message)).length, 1, errors(byPage).join('\n'));

  const byStory = structuredClone(project);
  const passage = byStory.nodes.find(node => node.kind === 'passage')!, end = byStory.nodes.find(node => node.kind === 'end')!;
  assert.ok(passage.kind === 'passage');
  byStory.nodes.push({ kind: 'condition', id: 'gate', sceneId: passage.sceneId, name: '上一句有人说吗', x: 0, y: 0, condition: { kind: 'compare', variableId: spoken, operator: 'eq', value: true }, yes: end.id, no: end.id });
  passage.next = 'gate';
  const story = validateProject(byStory).filter(issue => issue.severity === 'error');
  assert.equal(story.length, 1, story.map(issue => issue.message).join('\n'));
  assert.match(story[0].message, /「记录有说话人」是台词记录里一条记录的内容.*请修改「.*上一句有人说吗.*」。/);
  assert.equal(story[0].nodeId, 'gate');

  const byBlueprint = structuredClone(project);
  const graph = createBlueprintGraph('function', '读记录');
  graph.nodes.push({ ...blueprintNodeDefaults('getVariable'), id: 'read_line', name: '读取状态', x: 0, y: 0, properties: { variableId: line, scope: 'project' } });
  addProjectGraphs(byBlueprint, graph);
  assert.ok(errors(byBlueprint).some(message => /「记录的台词」是台词记录里一条记录的内容.*读记录 \/ 读取状态/.test(message)), errors(byBlueprint).join('\n'));
  assert.equal(beside.propertyControls, undefined, 'the checks changed nothing in the work they started from');
});

test('a row starts from one text for each text its list offers', () => {
  const { project, components, row, area } = log();
  assert.equal(uiRepeatGrowingText(project, components, row), undefined);
  const ids = addUiRepeatContent(project, row.id);
  const added = ids.map(id => components.find(component => component.id === id)!);
  const parents = added.map(text => components.find(component => text.objectId === component.id)!);
  assert.ok(parents.every(parent => parent.objectRoot));
  assert.deepEqual(added.map((text, index) => [text.kind, text.name, text.text, parents[index].parentId, parents[index].childLayer, text.page]), [
    ['text', '记录的说话人', '说话人', 'row', 'foreground', 'custom'], ['text', '记录的台词', '这里是一条台词记录。', 'row', 'foreground', 'custom'],
  ]);
  assert.deepEqual(project.variables.map(variable => variable.source), ['historySpeaker', 'historyDialogue']);
  assert.deepEqual(added.map(text => project.variables.find(variable => variable.id === text.propertyControls?.text?.parameterId)?.source), ['historySpeaker', 'historyDialogue']);
  assert.ok(parents[0].x + parents[0].width <= parents[1].x && parents[1].x + parents[1].width <= 1 + 1e-9, 'the name sits to the left of the words');
  assert.equal(uiRepeatGrowingText(project, components, row), added[1]);
  assert.deepEqual(errors(project), []);
  // Asking again adds controls, never a second parameter for the same value.
  addUiRepeatContent(project, row.id);
  assert.equal(project.variables.length, 2);
  assert.equal(components.length, 11);
  assert.equal(uiRepeatGrowingText(project, components, row), added[1], 'the first text showing the words is the one that grows');
  assert.throws(() => addUiRepeatContent(project, area.id), /请先为面板选择要重复的数据/);
  assert.throws(() => addUiRepeatContent(project, 'missing'), /请先为面板选择要重复的数据/);
  assert.equal(projectSchema.safeParse(JSON.parse(JSON.stringify(project))).success, true);
});

test('the game is told what a row is made of and what makes it taller', () => {
  const { project, components, row } = log();
  const line = addGameDataParameter(project, 'historyDialogue'), speaker = addGameDataParameter(project, 'historySpeaker');
  components.push(
    control('backdrop', 'image', inside('row', { childLayer: 'background', assetId: 'paper' })),
    control('name', 'text', inside('row', { y: 0, height: .25, propertyControls: { text: { mode: 'follow', parameterId: speaker } } })),
    control('frame', 'panel', inside('row', { y: .25, height: .5 })),
    control('words', 'text', inside('frame', { propertyControls: { text: { mode: 'follow', parameterId: line } } })),
  );
  assert.deepEqual(errors(project), []);
  assert.deepEqual(uiRepeatSpec(project, components, row), {
    row: 'row', area: 'area', source: 'history', limit: null, gap: 0, scrollbar: false, startsAtEnd: true,
    parts: ['row', 'backdrop', 'name', 'frame', 'words'], children: ['name', 'frame'],
    grow: 'words', growButton: false, growChain: ['words', 'frame'], extent: .75,
  });
  assert.equal(uiRepeatExtent(components, row, { width: 1280, height: 720 }), .75);
  row.repeat = { source: 'history', limit: 30, gap: 8 };
  assert.deepEqual([uiRepeatSpec(project, components, row).limit, uiRepeatSpec(project, components, row).gap], [30, 8]);
  // Without a text showing the words every row keeps its designed height.
  components.find(component => component.id === 'words')!.propertyControls = undefined;
  assert.deepEqual([uiRepeatSpec(project, components, row).grow, uiRepeatSpec(project, components, row).growChain], [null, []]);
});

test('the game draws the row once for every record, inside the panel around it', () => {
  const { project, row } = log();
  addUiRepeatContent(project, row.id);
  row.repeat = { source: 'history', gap: 12 };
  assert.equal(usesUiRepeat(project), true);
  const { compiled, found } = screens(project);
  const data = compiled.files['game/00-vn-game-data.rpy'], runtime = compiled.files['game/00-vn-ui.rpy'];
  assert.match(data, /def vn_game_row\(record=None\):/);
  assert.match(data, /def vn_game_list\(key, items=None\):/);
  assert.match(data, /vn_game_row_blank = \{"historySpeaker": "", "historyHasSpeaker": False, "historyDialogue": "", "choiceText": "", "choiceEnabled": False, "choiceSelected": False\}/);
  for (const name of ['vn_ui_repeat_scroll', 'vn_ui_repeat_begin', 'vn_ui_repeat_records', 'vn_ui_repeat_resolve', 'vn_ui_repeat_text_height', 'vn_ui_repeat_fit', 'vn_ui_repeat_row']) assert.ok(runtime.includes(`def ${name}(`), name);
  assert.match(compiled.files['game/00-vn-parameters.rpy'], /"source": "historyDialogue"/);

  // The control's ordinary screen becomes the list; what it draws for one record keeps its own screen.
  const list = found.get('vn_components_custom_log_page_component_row')!, one = found.get('vn_components_custom_log_page_row_row')!;
  assert.ok(list && one);
  // Where the list is scrolled to stays with this showing of it.
  assert.match(list, /^screen \w+\(.*\):\n    default _vn_repeat_scroll = vn_ui_repeat_scroll\(\)\n/);
  assert.match(list, /\$ _vn_repeat = vn_ui_repeat_begin\(\{"row": "row", "area": "area", "source": "history", "limit": None, "gap": 12, .*\}, _vn_layout, _vn_repeat_scroll\)/);
  assert.match(list, /vn_ui_repeat_viewport:\n\s+id "vn_repeat_row"\n\s+pos \(_vn_repeat\["left"\], _vn_repeat\["top"\]\)\n\s+xysize \(_vn_repeat\["width"\], _vn_repeat\["height"\]\)\n\s+child_size \(_vn_repeat\["width"\], _vn_repeat\["total"\]\)\n\s+yadjustment _vn_repeat\["scroll"\]/);
  // As long as the whole list, with only the rows the game built this time, each where it belongs.
  assert.match(list, /fixed:\n\s+xysize \(_vn_repeat\["width"\], _vn_repeat\["total"\]\)\n\s+for _vn_repeat_key, _vn_repeat_record, _vn_repeat_top, _vn_repeat_rows index _vn_repeat_key in _vn_repeat\["drawn"\]:\n\s+\$ vn_game_row\(_vn_repeat_record\)\n\s+fixed:\n\s+pos \(0, _vn_repeat_top\)/);
  assert.match(list, /use vn_components_custom_log_page_row_row\(.*_vn_layout=_vn_repeat_rows, _vn_row="#" \+ str\(_vn_repeat_key\), _vn_record=_vn_repeat_record\)/);
  assert.match(list, /\$ vn_game_row\(None\)/);
  assert.ok(!list.includes('vbar'), 'no scrollbar unless asked for');
  assert.ok(!list.includes('use expression'), 'the list never draws itself');
  assert.match(one, /id "vn_component_row"/);
  // Controls of different rows must not share what the game remembers about them.
  assert.match(one, /use expression \("vn_components_custom_log_page_component_" \+ _vn_component\) pass \(.*_vn_row=_vn_row, _vn_record=_vn_record\) id \(_vn_component \+ _vn_row\)/);
  assert.match(found.get('vn_components_custom_log_page')!, /\$ _vn_row = ""/);

  row.repeat = { source: 'history', scrollbar: true, limit: 40 };
  const barred = screens(project).found.get('vn_components_custom_log_page_component_row')!;
  assert.match(barred, /vbar value YScrollValue\("vn_repeat_row"\)/);
  assert.match(barred, /"limit": 40, "gap": 0, /);
});

test('pages without a repeated row are compiled exactly as before', () => {
  const { project, components, row } = log();
  addUiRepeatContent(project, row.id);
  project.ui.customPages.push({ id: 'other_page', name: '别的页面', modal: true, components: [control('other_panel', 'panel'), control('other_text', 'text', inside('other_panel'))] });
  const repeated = screens(project);
  const others = [...repeated.found].filter(([name]) => !name.includes('custom_log_page'));
  assert.ok(others.length > 3);
  for (const [name, body] of others) assert.ok(!/_vn_row|vn_ui_repeat|vn_game_row/.test(body), name);
  assert.ok([...repeated.found].some(([name, body]) => name.includes('custom_log_page') && body.includes('_vn_row')));

  // The same work with the row no longer repeated needs nothing of the list.
  delete row.repeat;
  for (const text of components.filter(component => component.propertyControls)) text.propertyControls = undefined;
  project.variables = [];
  assert.equal(usesUiRepeat(project), false);
  const plain = screens(project);
  assert.equal(plain.compiled.files['game/00-vn-game-data.rpy'], undefined);
  assert.ok(!plain.compiled.files['game/00-vn-ui.rpy'].includes('vn_ui_repeat'));
  assert.ok(!plain.compiled.files['game/screens.rpy'].includes('_vn_row'));
  assert.ok(!plain.found.has('vn_components_custom_log_page_row_row'));
  for (const [name, body] of others) assert.equal(plain.found.get(name), body, name);
});
