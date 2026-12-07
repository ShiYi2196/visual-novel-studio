import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { addGameRuntimeBuiltin, addGameRuntimeObject, convertPlayerSettingsToGameRuntime, gameRuntimeProblems, gameRuntimeSlots } from '../src/core/game-runtime';
import { addGameRuntimeVolumeRows, availableGameRuntimeVolumeCharacters, editGameRuntimeVolumeRow, gameRuntimeDisplayComponents, gameRuntimeVolumeRows, removeGameRuntimeVolumeRow } from '../src/core/game-runtime-volume-authoring';
import { parameterPreferenceSource } from '../src/core/preferences';
import { pageAndBindingFormat } from '../src/core/project-format';
import { planResourceShare, mergeResourceShare } from '../src/core/resource-share';
import { createGameRuntimeComponents } from '../src/runtime/game-runtime-components';
import { ensureGameRuntimeUiObject, setGameRuntimeUiActive } from '../src/core/game-runtime-ui';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { buildUiObjectInventory } from '../src/core/ui-object-inventory';

function fixture() {
  const project = createProject();
  project.characters = Array.from({ length: 40 }, (_, index) => ({ id: 'actor_' + index, name: '角色' + index, color: '#FFFFFF', expressions: [] }));
  project.variables.push({ id: 'volume_a', name: '音量甲', type: 'number', initial: .37, persistent: true });
  return project;
}

test('转换四十个角色为一个列表组件，参数保持逐角色独立，按需格式40', () => {
  const project = fixture();
  convertPlayerSettingsToGameRuntime(project);
  const object = project.gameRuntime!.objects.find(object => object.name === '角色声音')!;
  assert.equal(object.components.length, 1);
  assert.equal(object.components[0].builtin?.type, 'characterVolumeList');
  assert.equal(gameRuntimeVolumeRows(object).length, 40);
  assert.equal(new Set(gameRuntimeVolumeRows(object).map(row => row.binding?.source === 'parameter' && row.binding.parameterId)).size, 40);
  assert.equal(pageAndBindingFormat(project), 40);
  assert.ok(projectSchema.safeParse(project).success);
  assert.ok(!projectSchema.safeParse({ ...project, schemaVersion: 39 }).success);
  assert.deepEqual(gameRuntimeProblems(project), []);
});

test('旧单角色组件只合并展示，读取不改动原标识、顺序、参数和启停', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '旧角色声音');
  const first = addGameRuntimeBuiltin(project, object.id, 'characterVolume');
  first.builtin!.fields.characterVolume = { source: 'parameter', parameterId: 'volume_a', inheritPlayerValue: true };
  const second = addGameRuntimeBuiltin(project, object.id, 'characterVolume');
  second.enabled = false;
  const before = structuredClone(project);
  assert.equal(gameRuntimeDisplayComponents(object).length, 1);
  assert.deepEqual(gameRuntimeVolumeRows(object).map(row => row.enabled), [true, false]);
  assert.deepEqual(project, before);
  assert.equal(project.schemaVersion, 38);
  const root = ensureGameRuntimeUiObject(project, object.id);
  const inventory = buildUiObjectInventory(project, project.gameRuntime!.pageId!, project.ui.customPages.find(page => page.id === project.gameRuntime!.pageId)!.components);
  assert.equal(inventory.get(root.id)?.summary, '角色音量管理');
});

test('批量添加跳过其他对象与停用行，超过32角色不生成32张卡', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '列表');
  const other = addGameRuntimeObject(project, '已有');
  const legacy = addGameRuntimeBuiltin(project, other.id, 'characterVolume');
  legacy.enabled = false;
  addGameRuntimeVolumeRows(project, object, project.characters.map(character => character.id));
  assert.equal(object.components.length, 1);
  assert.equal(gameRuntimeVolumeRows(object).length, 39);
  assert.equal(availableGameRuntimeVolumeCharacters(project).length, 0);
  addGameRuntimeVolumeRows(project, object, ['actor_2', 'actor_2']);
  assert.equal(gameRuntimeVolumeRows(object).length, 39);
  assert.deepEqual(gameRuntimeProblems(project), []);
});

test('绑定、清空、移除和启停列表行不删除参数，支持单次撤销重做', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '列表');
  addGameRuntimeVolumeRows(project, object, ['actor_0', 'actor_1']);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const row = gameRuntimeVolumeRows(object)[0];
  history.commit('关联音量', draft => editGameRuntimeVolumeRow(draft.gameRuntime!.objects[0], row, entry => { entry.binding = { source: 'parameter', parameterId: 'volume_a' }; }), { separate: true });
  assert.deepEqual(parameterPreferenceSource(history.getProject(), 'volume_a'), { preference: 'characterVolume', characterId: 'actor_0' });
  history.undo();
  assert.equal(parameterPreferenceSource(history.getProject(), 'volume_a'), undefined);
  history.redo();
  history.commit('删行', draft => removeGameRuntimeVolumeRow(draft.gameRuntime!.objects[0], row), { separate: true });
  assert.equal(gameRuntimeVolumeRows(history.getProject().gameRuntime!.objects[0]).length, 1);
  assert.ok(history.getProject().variables.some(variable => variable.id === 'volume_a'));
  history.undo();
  assert.equal(gameRuntimeVolumeRows(history.getProject().gameRuntime!.objects[0]).length, 2);
});

test('列表与旧组件使用相同音量执行入口，逐行停用和重复控制有诊断', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '列表');
  addGameRuntimeVolumeRows(project, object, ['actor_0', 'actor_1']);
  const rows = gameRuntimeVolumeRows(object);
  editGameRuntimeVolumeRow(object, rows[0], entry => { entry.binding = { source: 'parameter', parameterId: 'volume_a' }; });
  editGameRuntimeVolumeRow(object, rows[1], entry => { entry.enabled = false; });
  assert.deepEqual(gameRuntimeSlots(project).map(slot => slot.characterId), ['actor_0']);
  assert.match(createGameRuntimeComponents(project), /volume_a/);
  const second = addGameRuntimeObject(project, '重复');
  const component = addGameRuntimeBuiltin(project, second.id, 'characterVolume');
  component.builtin!.characterId = 'actor_0';
  component.builtin!.fields.characterVolume = { source: 'constant', value: .5 };
  assert.ok(gameRuntimeProblems(project).some(problem => /已经由/.test(problem.message)));
  component.enabled = false;
  assert.deepEqual(gameRuntimeProblems(project), []);
});

test('列表角色与参数依赖随资源分享重映射，保留音量和条目启停', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '列表');
  addGameRuntimeVolumeRows(project, object, ['actor_0']);
  editGameRuntimeVolumeRow(object, gameRuntimeVolumeRows(object)[0], entry => { entry.binding = { source: 'parameter', parameterId: 'volume_a' }; });
  const plan = planResourceShare(project, ['gameRuntime:game_runtime']);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.data);
  assert.deepEqual(plan.data.body.characters?.map(character => character.id), ['actor_0']);
  assert.deepEqual(plan.data.body.variables?.map(variable => variable.id), ['volume_a']);
  const imported = mergeResourceShare(fixture(), plan.data).project;
  const row = gameRuntimeVolumeRows(imported.gameRuntime!.objects[0])[0];
  assert.notEqual(row.characterId, 'actor_0');
  assert.ok(row.binding?.source === 'parameter' && row.binding.parameterId !== 'volume_a');
  assert.deepEqual(gameRuntimeProblems(imported), []);
  assert.ok(projectSchema.safeParse(imported).success);
});

test('对象层级开关可恢复旧常驻停用状态，保留各行启停', () => {
  const project = fixture(), object = addGameRuntimeObject(project, '列表');
  addGameRuntimeVolumeRows(project, object, ['actor_0']);
  const root = ensureGameRuntimeUiObject(project, object.id);
  object.enabled = false;
  const original = structuredClone(object.components);
  assert.equal(setGameRuntimeUiActive(project, root.id, true), true);
  assert.equal(object.enabled, undefined);
  assert.equal(root.active, undefined);
  setGameRuntimeUiActive(project, root.id, false);
  assert.equal(root.active, false);
  assert.deepEqual(object.components, original);
});
