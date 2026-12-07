import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { addGameDataParameter, gameData, gameDataEntry, gameDataInUse, gameDataParameter, parameterSuits } from '../src/core/game-data';
import { createProject, gameDataKeys, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { copyParameter, copyParameterSet, parametersResetWithSettings, storyParametersId } from '../src/core/parameter-sets';
import { changeParameterKind, changeParameterStorage } from '../src/core/parameter-usages';
import { addProjectGraphs } from '../src/core/project-resources';
import { setUiPropertyControl, uiPropertyControlCandidates, uiPropertyControlSourceProblem, uiPropertyGameDataOffers } from '../src/core/ui-property-control';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';

const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);

/** A work with one speaking line, one narrated line and one wordless performance. */
function story() {
  const project = createProject('游戏数据');
  project.characters.push({ id: 'hero', name: '满穗', color: '#ffffff', expressions: [] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = [
    { id: 'line_spoken', speakerId: 'hero', text: '我们走吧。', actions: [] },
    { id: 'line_narrated', text: '天色将明。', actions: [] },
  ];
  return { project, passage };
}

test('the catalogue describes every value the model allows', () => {
  assert.deepEqual(gameData.map(entry => entry.key), [...gameDataKeys]);
  for (const entry of gameData) {
    assert.equal(typeof entry.sample, entry.type, entry.key);
    assert.ok(entry.name && entry.description, entry.key);
  }
  assert.equal(new Set(gameData.map(entry => entry.name)).size, gameData.length);
});

test('a game value becomes one ordinary read-only parameter of the work', () => {
  const { project } = story();
  project.variables.push({ id: 'taken', name: '当前说话人', type: 'string', initial: '', persistent: false });
  const id = addGameDataParameter(project, 'speaker', storyParametersId);
  const added = project.variables.find(variable => variable.id === id)!;
  assert.deepEqual({ ...added, id: undefined }, { id: undefined, name: '当前说话人 2', type: 'string', initial: '说话人', persistent: false, resetWithSettings: false, source: 'speaker', parameterSetId: storyParametersId });
  // Asking again gives the same parameter, and it survives saving and loading.
  assert.equal(addGameDataParameter(project, 'speaker'), id);
  assert.equal(project.variables.filter(variable => variable.source === 'speaker').length, 1);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(project))).variables.find(variable => variable.id === id)?.source, 'speaker');
  assert.equal(gameDataParameter(project, 'speaker')?.id, id);
  assert.deepEqual([...gameDataInUse(project)], ['speaker']);
  assert.deepEqual(errors(project), []);
});

test('the game supplies the value: nothing of it is stored, reset or restored', () => {
  const { project } = story();
  const speaker = addGameDataParameter(project, 'speaker'), skipping = addGameDataParameter(project, 'skipping');
  project.variables.push({ id: 'own', name: '好感', type: 'number', initial: 3, persistent: false });
  // Even inside a group whose members are restored with the settings.
  project.variables.find(variable => variable.id === skipping)!.resetWithSettings = undefined;
  project.variables.find(variable => variable.id === skipping)!.parameterSetId = 'parameters_game';
  assert.deepEqual(parametersResetWithSettings(project).map(variable => variable.id), []);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  const script = compiled.files['game/story.rpy'], runtime = compiled.files['game/00-vn-game-data.rpy'], parameters = compiled.files['game/00-vn-parameters.rpy'];
  assert.match(script, /default vn_var_own = 3/);
  assert.match(script, /\$ vn_var_own = 3/);
  for (const id of [speaker, skipping]) assert.ok(!script.includes('vn_var_' + id), 'a stored variable was emitted for game data');
  assert.match(runtime, /def vn_game_data\(key\):/);
  assert.match(runtime, /vn_game_data_speakers = \{"hero": "满穗"\}/);
  assert.match(parameters, /"source": "speaker"/);
  assert.match(parameters, /if info\.get\("source"\): return vn_game_data\(info\["source"\]\)/);
  // A test override cannot assign what has no stored value.
  const overridden = compileProject(project, { preview: { variables: { [speaker]: '别人', own: 9 } } });
  assert.deepEqual(overridden.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(overridden.files['game/story.rpy'], /\$ vn_var_own = 9/);
  assert.ok(!overridden.files['game/story.rpy'].includes('vn_game_data("speaker") ='));
});

test('the story notes each spoken line only for works that read it', () => {
  const { project, passage } = story();
  const before = compileProject(project);
  assert.deepEqual(before.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.equal(before.files['game/00-vn-game-data.rpy'], undefined);
  assert.ok(!before.files['game/story.rpy'].includes('vn_game_line'));
  assert.ok(!before.files['game/story.rpy'].includes('"plain"'));

  // Reading the chapter alone needs the runtime but not the line.
  const chapter = structuredClone(project);
  addGameDataParameter(chapter, 'chapter');
  const chapterOnly = compileProject(chapter);
  assert.ok(chapterOnly.files['game/00-vn-game-data.rpy']);
  assert.ok(!chapterOnly.files['game/story.rpy'].includes('vn_game_line'));

  addGameDataParameter(project, 'hasSpeaker');
  const script = compileProject(project).files['game/story.rpy'];
  const spoken = script.indexOf('$ vn_game_line = ["hero", "我们走吧。"]'), said = script.indexOf(`vn_character_hero "我们走吧。" id vn_say_${passage.id}_line_spoken`);
  assert.ok(spoken > 0 && said > spoken, 'the line is noted before its words are said');
  assert.ok(script.includes('$ vn_game_line = ["", "天色将明。"]'));
  assert.match(script, /"plain": "我们走吧。"/);
  // A new game starts with no line.
  assert.ok(script.indexOf('$ vn_game_line = None') > 0 && script.indexOf('$ vn_game_line = None') < spoken);
});

test('conditions and blueprints read game data through the same parameter', () => {
  const { project, passage } = story();
  const has = addGameDataParameter(project, 'hasSpeaker'), chapter = addGameDataParameter(project, 'chapter');
  const end = project.nodes.find(node => node.kind === 'end')!;
  project.nodes.push({ kind: 'condition', id: 'gate', sceneId: passage.sceneId, name: '有人说话吗', x: 0, y: 0, condition: { kind: 'compare', variableId: has, operator: 'eq', value: true }, yes: end.id, no: end.id });
  passage.next = 'gate';
  const control: UiComponent = { id: 'chapter_name', kind: 'text', page: 'say', text: '章节', x: .1, y: .1, width: .3, height: .08,
    visibleWhen: { kind: 'compare', variableId: chapter, operator: 'ne', value: '' } };
  project.ui.components.push(control);
  setUiPropertyControl(project, control.id, 'ui:say', 'text', { mode: 'follow', parameterId: chapter });
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(compiled.files['game/story.rpy'], /if \(vn_game_data\("hasSpeaker"\) == True\):/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /vn_game_data\("chapter"\) != ""/);
});

test('whatever would write game data is reported where it is', () => {
  const { project, passage } = story();
  const speaker = addGameDataParameter(project, 'speaker'), skipping = addGameDataParameter(project, 'skipping');
  assert.deepEqual(errors(project), []);
  const end = project.nodes.find(node => node.kind === 'end')!;

  const byStory = structuredClone(project);
  byStory.nodes.push({ kind: 'set', id: 'rename', sceneId: passage.sceneId, name: '改说话人', x: 0, y: 0, variableId: speaker, operation: 'set', value: '别人', next: end.id });
  const reported = validateProject(byStory).filter(issue => issue.severity === 'error');
  assert.equal(reported.length, 1);
  assert.match(reported[0].message, /当前说话人.*只能读取.*改说话人/);
  assert.equal(reported[0].nodeId, 'rename');
  assert.deepEqual(compileProject(byStory).files, {});

  const byBlueprint = structuredClone(project);
  const graph = createBlueprintGraph('function', '改快进');
  graph.nodes.push({ ...blueprintNodeDefaults('setVariable'), id: 'write_skip', name: '设置状态', x: 0, y: 0, properties: { variableId: skipping, scope: 'project', value: true } });
  addProjectGraphs(byBlueprint, graph);
  assert.ok(errors(byBlueprint).some(message => /正在快进.*只能读取.*改快进 \/ 设置状态/.test(message)), errors(byBlueprint).join('\n'));

  const byControl = structuredClone(project);
  byControl.ui.components.push({ id: 'toggle', name: '快进开关', kind: 'preference', page: 'preferences', parameterId: skipping, text: '快进', x: .1, y: .1, width: .3, height: .1 });
  assert.ok(errors(byControl).some(message => /正在快进.*只能读取.*快进开关/.test(message)), errors(byControl).join('\n'));

  const bySync = structuredClone(project);
  bySync.ui.components.push({ id: 'name_plate', name: '名牌', kind: 'text', page: 'say', text: '', x: .1, y: .1, width: .3, height: .1, propertyControls: { text: { mode: 'sync', parameterId: speaker } } });
  assert.ok(errors(bySync).some(message => /当前说话人.*只能读取/.test(message)), errors(bySync).join('\n'));
});

test('a game-data parameter must stay what the game offers', () => {
  const { project } = story();
  const id = addGameDataParameter(project, 'dialogue'), parameter = project.variables.find(variable => variable.id === id)!;
  assert.throws(() => changeParameterKind(project, id, 'number'), /类型由游戏决定/);
  assert.throws(() => changeParameterStorage(project, id, true), /不能保存在本机/);
  assert.throws(() => copyParameter(project, id), /不能复制/);
  assert.equal(copyParameter(project, id, true).kind, 'variable');
  const group = copyParameterSet(project, storyParametersId);
  assert.ok(group.kind === 'set' && group.variables.length === 0);
  // The sample is the author's; the type and lifetime are not.
  parameter.initial = '示例台词';
  assert.deepEqual(errors(project), []);
  parameter.persistent = true;
  assert.ok(errors(project).some(message => /不能保存在本机/.test(message)));
  parameter.persistent = false; parameter.type = 'number'; parameter.initial = 1;
  assert.ok(errors(project).some(message => /类型应为文字/.test(message)));
});

test('a property can follow game data, but not write it or be constrained by it', () => {
  const { project } = story();
  const control: UiComponent = { id: 'name_plate', kind: 'text', page: 'say', text: '名字', x: .1, y: .1, width: .3, height: .1 };
  project.ui.components.push(control);
  // Nothing is added to the work until the author picks a value.
  assert.deepEqual(uiPropertyGameDataOffers(project, control, 'text').map(entry => entry.key), ['speaker', 'hasSpeaker', 'dialogue', 'chapter', 'scene', 'skipping', 'autoForward']);
  assert.deepEqual(uiPropertyGameDataOffers(project, control, 'visible').map(entry => entry.key), ['hasSpeaker', 'skipping', 'autoForward']);
  assert.deepEqual(uiPropertyGameDataOffers(project, control, 'align'), []);
  assert.deepEqual(uiPropertyGameDataOffers(project, control, 'opacity'), []);
  assert.equal(project.variables.length, 0);

  const speaker = addGameDataParameter(project, 'speaker');
  assert.deepEqual(uiPropertyGameDataOffers(project, control, 'text').map(entry => entry.key), ['speaker', 'hasSpeaker', 'dialogue', 'chapter', 'scene', 'skipping', 'autoForward']);
  assert.deepEqual(uiPropertyControlCandidates(project, control, 'text').map(variable => variable.id), [speaker]);
  assert.deepEqual(uiPropertyControlCandidates(project, control, 'align'), []);
  assert.equal(uiPropertyControlSourceProblem(project, control, 'text', { mode: 'follow', parameterId: speaker }), undefined);
  assert.match(uiPropertyControlSourceProblem(project, control, 'text', { mode: 'sync', parameterId: speaker })!, /只能读取，请改用单向跟随/);
  assert.match(uiPropertyControlSourceProblem(project, control, 'align', { mode: 'follow', parameterId: speaker })!, /由游戏决定/);
  assert.throws(() => setUiPropertyControl(project, control.id, 'ui:say', 'text', { mode: 'sync', parameterId: speaker }), /只能读取/);
  setUiPropertyControl(project, control.id, 'ui:say', 'text', { mode: 'follow', parameterId: speaker });
  assert.deepEqual(errors(project), []);
  assert.equal(gameDataEntry('speaker').sample, '说话人');
});

test('pickers start from a parameter that suits the use', () => {
  const { project } = story();
  // A work whose first parameters are all supplied by the game: a new step that reads starts from one
  // it can read anywhere, a new step that writes starts from the work's own parameter.
  const words = addGameDataParameter(project, 'historyDialogue'), speaker = addGameDataParameter(project, 'speaker');
  project.variables.push({ id: 'courage', name: '胆识', type: 'number', initial: 0, persistent: false });
  const suits = (use: 'read' | 'write') => project.variables.filter(variable => parameterSuits(variable, use)).map(variable => variable.id);
  assert.deepEqual(suits('read'), [speaker, 'courage']);
  assert.deepEqual(suits('write'), ['courage']);
  assert.deepEqual(project.variables.filter(variable => parameterSuits(variable)).map(variable => variable.id), suits('read'), 'reading is the default use');
  assert.equal(project.variables[0].id, words);
  // What a step would get if it took the first parameter instead is reported at once.
  const condition = project.nodes.find(node => node.kind === 'start')!;
  project.nodes.push({ id: 'reads_record', kind: 'condition', sceneId: condition.sceneId, name: '条件', x: 0, y: 0, condition: { kind: 'compare', variableId: words, operator: 'eq', value: '' } });
  assert.ok(errors(project).some(message => /只有按「台词记录」重复的面板里的控件才读得到/.test(message)), errors(project).join('\n'));
});
