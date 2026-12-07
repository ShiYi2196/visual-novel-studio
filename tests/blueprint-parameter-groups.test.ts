import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/model';
import { blueprintParameterGroups } from '../src/renderer/blueprint-parameter-groups';
import { moveParameter, renameParameterSet } from '../src/core/parameter-sets';

function fixture() {
  const project = createProject();
  project.parameterSets = [{ id: 'inventory', name: '背包属性', kind: 'story' }, { id: 'empty', name: '空参数集', kind: 'story' }];
  project.variables = [
    { id: 'gold', name: '金币', type: 'number', initial: 10, persistent: false, parameterSetId: 'inventory' },
    { id: 'unlocked', name: '解锁', type: 'boolean', initial: false, persistent: true, parameterSetId: 'inventory' },
    { id: 'chapter', name: '章节进度', type: 'number', initial: 0, persistent: false },
    { id: 'volume', name: '音量', type: 'number', initial: 1, persistent: true, parameterSetId: 'parameters_game' },
  ];
  return project;
}

test('reference groups follow parameter sets and preserve IDs, order and independent persistence', () => {
  const project = fixture(), before = structuredClone(project);
  const groups = blueprintParameterGroups(project, project.variables, '');
  assert.deepEqual(groups.map(group => [group.set.id, group.variables.map(variable => variable.id)]), [
    ['parameters_story', ['chapter']], ['parameters_game', ['volume']], ['inventory', ['gold', 'unlocked']],
  ]);
  assert.equal(groups[2].variables[0], project.variables[0]);
  assert.equal(groups[2].variables[1].persistent, true);
  assert.deepEqual(project, before);
});

test('search matches group names or individual parameters and retains total count', () => {
  const project = fixture();
  assert.deepEqual(blueprintParameterGroups(project, project.variables, ' 背包 ').map(group => [group.set.id, group.variables.length, group.total]), [['inventory', 2, 2]]);
  assert.deepEqual(blueprintParameterGroups(project, project.variables, '金币').map(group => [group.set.id, group.variables.map(variable => variable.id), group.total]), [['inventory', ['gold'], 2]]);
  assert.deepEqual(blueprintParameterGroups(project, project.variables, '不存在'), []);
});

test('rename and move regroup by current definitions without changing variable identity', () => {
  const project = fixture();
  renameParameterSet(project, 'inventory', '旅行背包');
  moveParameter(project, 'gold', 'parameters_story');
  const groups = blueprintParameterGroups(project, project.variables, '');
  assert.deepEqual(groups[0].variables.map(variable => variable.id), ['gold', 'chapter']);
  assert.equal(groups[2].set.name, '旅行背包');
  assert.deepEqual(groups[2].variables.map(variable => variable.id), ['unlocked']);
});

test('distinct parameter-set identities never merge merely because names match', () => {
  const project = fixture();
  project.parameterSets![1].name = '背包属性';
  project.variables[1].parameterSetId = 'empty';
  assert.deepEqual(blueprintParameterGroups(project, project.variables, '背包').map(group => [group.set.id, group.variables.map(variable => variable.id)]), [['inventory', ['gold']], ['empty', ['unlocked']]]);
});
