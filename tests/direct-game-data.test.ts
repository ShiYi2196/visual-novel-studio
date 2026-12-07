import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { addGameDataParameter, gameDataGroups, gameDataStack } from '../src/core/game-data';
import { projectGameDataInUse } from '../src/core/game-data-usage';
import { evaluateUiValueStack, uiValueSourceDesignContext, uiValueStackProblem } from '../src/core/ui-value-source';
import { uiValueStackSchema } from '../src/core/ui-value-stack-schema';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { compileProject } from '../src/runtime/compiler';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { blueprintParameterGroups } from '../src/renderer/blueprint-parameter-groups';
import { validateProject } from '../src/core/validate';
import { directGameDataFixture } from '../scripts/lib/direct-game-data-fixture';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { previewRoute } from '../src/core/preview-route';
import { uiPreviewGameData } from '../src/core/ui-preview-game-data';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';

test('direct property data and grouped pickers need no generated parameters', () => {
  const project = directGameDataFixture(), before = structuredClone(project.variables);
  const stack = gameDataStack('dialogue');
  assert.equal(evaluateUiValueStack(project, stack, { gameData: { dialogue: '真实台词' } }), '真实台词');
  assert.equal(evaluateUiValueStack(project, stack), '');
  assert.equal(evaluateUiValueStack(project, stack, uiValueSourceDesignContext(project)), '这里是当前台词。');
  assert.deepEqual(project.variables, before);
  assert.deepEqual(gameDataGroups().map(group => group.name), ['当前对白', '剧情位置', '播放状态', '台词记录', '当前选项', '存读档槽位', '画廊条目']);
});

test('types, missing values and list row boundaries remain strict', () => {
  const project = directGameDataFixture();
  assert.equal(uiValueStackProblem(project, gameDataStack('skipping')), undefined);
  assert.match(uiValueStackProblem(project, { ...gameDataStack('skipping'), type: 'number' })!, /类型/);
  assert.throws(() => evaluateUiValueStack(project, gameDataStack('skipping'), { gameData: { skipping: 'false' } }), /类型/);
  assert.throws(() => evaluateUiValueStack(project, gameDataStack('dialogue'), { gameData: { dialogue: null } }), /类型/);
  assert.equal(uiValueStackSchema.safeParse({ version: 1, type: 'string', base: { kind: 'gameData', field: 'saveSlotTime' } }).success, false);
  assert.match(uiValueStackProblem(project, gameDataStack('saveSlotTime'))!, /列表行/);
  assert.equal(uiValueStackProblem(project, gameDataStack('saveSlotTime'), { rowList: 'saveSlots' }), undefined);
  assert.equal(evaluateUiValueStack(project, gameDataStack('hasSpeaker', true), { gameData: { hasSpeaker: true } }), '开启');
});

test('direct usage opts into format49 while unchanged projects keep their version', () => {
  const old = createProject(), initial = old.schemaVersion;
  assert.equal(withAuthorWorkflowFormat(old).schemaVersion, initial);
  const project = directGameDataFixture();
  assert.equal(project.schemaVersion, 49);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 48 }).success, false);
  assert.ok(projectSchema.safeParse(project).success);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('native compile tracks true dialogue for direct property and blueprint reads without special variables', () => {
  const project = directGameDataFixture(), built = compileProject(project);
  assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual([...projectGameDataInUse(project)].sort(), ['dialogue', 'hasSpeaker', 'speaker']);
  assert.match(built.files['game/story.rpy'], /vn_game_data\("dialogue"\)/);
  assert.match(built.files['game/story.rpy'], /vn_game_line = \["qa_speaker", "直接读取第一句。"\]/);
  assert.match(built.files['game/00-vn-game-data.rpy'], /def vn_game_data/);
  assert.equal(project.variables.some(variable => variable.source), false);
});

test('blueprint data reads are typed and reevaluated at invocation time', () => {
  const project = directGameDataFixture();
  const context = previewActionContext(project);
  context.gameData = key => key === 'dialogue' ? '新的台词' : '';
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: 'qa_read_game_data' }], context);
  assert.equal(context.variables.qa_read_result, '新的台词');
  assert.equal(context.incomplete, false);
  const graph = project.blueprints.find(item => item.id === 'qa_read_game_data')!;
  const read = graph.nodes.find(node => node.type === 'getGameData')!;
  read.properties.field = 'skipping';
  synchronizeBlueprintSignatures(project);
  assert.equal(read.pins.find(pin => pin.id === 'value')?.dataType, 'boolean');
  assert.ok(validateProject(project).some(issue => issue.severity === 'error'));
});

test('existing readonly references remain intact but do not appear as author parameters', () => {
  const project = createProject();
  const id = addGameDataParameter(project, 'speaker');
  const original = structuredClone(project);
  assert.ok(!blueprintParameterGroups(project, project.variables, '').some(group => group.variables.some(variable => variable.id === id)));
  assert.deepEqual(project, original);
});

test('blueprint-only direct data emits the runtime and rejects invented fields', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '直接读取');
  const read = blueprintNodeDefaults('getGameData');
  graph.nodes.push(read); project.blueprints.push(graph);
  const prepared = withAuthorWorkflowFormat(project), built = compileProject(prepared);
  assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.ok(built.files['game/00-vn-game-data.rpy']);
  read.properties.field = 'not_a_real_field';
  assert.ok(validateProject(prepared).some(issue => issue.message.includes('游戏数据字段')));
});

test('story preview reads the last displayed line and clears silent performances', () => {
  const project = directGameDataFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.equal(passage.kind, 'passage');
  passage.lines[1].actions = [{ kind: 'blueprint', blueprintId: 'qa_read_game_data' }];
  const second = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'qa_second' });
  assert.equal(second.context.variables.qa_read_result, '直接读取第一句。');
  assert.equal(second.context.gameData?.('dialogue'), '旁白的第二句。');
  assert.equal(second.context.gameData?.('speaker'), '');
  assert.equal(second.context.gameData?.('scene'), project.scenes[0].name);
  passage.lines.push({ id: 'qa_silent', silent: true, text: '', actions: [{ kind: 'blueprint', blueprintId: 'qa_read_game_data' }] });
  const silent = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'qa_silent' });
  assert.equal(silent.context.variables.qa_read_result, '');
  assert.equal(silent.context.gameData?.('hasSpeaker'), false);
  passage.lines.pop();
  project.nodes.push({ kind: 'condition', id: 'qa_condition', sceneId: passage.sceneId, name: '按实际读取分支', x: 0, y: 0,
    condition: { kind: 'compare', variableId: 'qa_read_result', operator: 'eq', value: '直接读取第一句。' }, yes: passage.next });
  passage.next = 'qa_condition';
  const route = previewRoute(project, project.nodes.find(node => node.kind === 'end')!.id);
  assert.ok(route && !route.incomplete);
});

test('missing or forged output pins are rejected before export', () => {
  const project = directGameDataFixture();
  const read = project.blueprints.find(graph => graph.id === 'qa_read_game_data')!.nodes.find(node => node.type === 'getGameData')!;
  read.pins = [];
  assert.ok(validateProject(project).some(issue => issue.message.includes('游戏数据输出类型')));
});

test('live dialogue snapshots replace design samples without author parameters', () => {
  const project = directGameDataFixture(), page = project.ui.customPages[0];
  const words = page.components.find(component => component.id === 'qa_words')!;
  const who = page.components.find(component => component.id === 'qa_who')!;
  const context = { gameData: uiPreviewGameData(project, { speaker: '小舟', dialogue: '现在的对白' }) };
  assert.equal(uiPropertyControlSnapshot(project, words, {}, undefined, context).component.text, '现在的对白');
  assert.equal(uiPropertyControlSnapshot(project, who, {}, undefined, context).values.visible, true);
  context.gameData = uiPreviewGameData(project, { dialogue: '旁白' });
  assert.equal(uiPropertyControlSnapshot(project, who, {}, undefined, context).component.text, '');
  assert.equal(uiPropertyControlSnapshot(project, who, {}, undefined, context).values.visible, false);
  assert.equal(project.variables.length, 1);
});
