import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintVariableMappingGroups, mapBlueprintFragmentVariables, reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import type { BlueprintStateScope } from '../src/core/blueprint-state';
import { createProject, type BlueprintNode, type BlueprintPin, type Variable } from '../src/core/model';

function fixture() {
  const project = createProject(), graph = createBlueprintGraph('function', '变量映射');
  project.blueprints = [graph]; project.variables = [];
  return { project, graph };
}
type Fixture = ReturnType<typeof fixture>;
function state(type: 'getVariable' | 'setVariable', id: string, scope: BlueprintStateScope, dataType: BlueprintPin['dataType'] = 'number', pageId?: string) {
  const node = blueprintNodeDefaults(type);
  node.properties = { scope, variableId: id };
  node.pins.find(pin => pin.id === 'value')!.dataType = dataType;
  if (pageId) { node.properties.pageId = pageId; node.pins.push(blueprintPin('pageId', '页面', 'input', 'ui', pageId)); }
  return node;
}
function capture(source: Fixture, ...nodes: BlueprintNode[]) {
  return captureBlueprintFragment(source.project, source.graph, nodes.map(node => node.id));
}
const numberVariable = (id: string, name = id, persistent = false): Variable => ({ id, name, type: 'number', initial: 12, persistent });
const localNumber = (id: string, name = id) => ({ id, name, type: 'number' as const, initial: 3 });
function groupFor(groups: ReturnType<typeof blueprintVariableMappingGroups>, node: BlueprintNode) {
  const group = groups.find(group => group.nodeIds.includes(node.id));
  assert.ok(group, `缺少节点“${node.name}”的变量分组`); return group;
}

test('一个显式选择替换整组读写；同名不同 ID 不合并、映射不串联，不替换节点正文', () => {
  const source = fixture(), target = fixture();
  source.project.variables = [numberVariable('mood', '好感度'), numberVariable('alternate', '好感度')];
  target.project.variables = [numberVariable('alternate', '好感度'), numberVariable('score'), numberVariable('device', '好感度', true), { id: 'flag', name: '好感度', type: 'boolean', initial: false, persistent: false }];
  const reader = state('getVariable', 'mood', 'project'), writer = state('setVariable', 'mood', 'project'), other = state('getVariable', 'alternate', 'project');
  writer.properties.value = 0;
  const comment = blueprintNodeDefaults('comment'); comment.properties.text = 'mood，alternate 和好感度';
  source.graph.nodes.push(reader, writer, other, comment);
  assert.equal(connectBlueprintPins(source.graph, reader.id, 'value', writer.id, 'value'), undefined);
  const fragment = capture(source, reader, writer, other, comment), before = structuredClone({ source, target, fragment });
  const groups = blueprintVariableMappingGroups(target.project, target.graph, fragment), shared = groupFor(groups, reader), distinct = groupFor(groups, other);
  assert.equal(groups.length, 2); assert.equal(shared.name, '好感度'); assert.equal(distinct.name, shared.name);
  assert.deepEqual(new Set(shared.nodeIds), new Set([reader.id, writer.id])); assert.notEqual(shared.key, distinct.key);
  assert.deepEqual(shared.options.map(option => option.value).sort(), ['alternate', 'score']);
  assert.deepEqual(mapBlueprintFragmentVariables(target.project, target.graph, fragment, new Map()), fragment);
  const mapped = mapBlueprintFragmentVariables(target.project, target.graph, fragment, new Map([[shared.key, 'alternate'], [distinct.key, 'score']]));
  assert.deepEqual(mapped.nodes.map(node => node.properties.variableId), ['alternate', 'alternate', 'score', undefined]);
  assert.equal(mapped.nodes[1].properties.value, 0); assert.deepEqual(mapped.nodes[3], comment); assert.deepEqual(mapped.links, fragment.links);
  assert.deepEqual({ source, target, fragment }, before);
});

test('作品、本机和调用局部变量的寿命不可交换，局部候选只来自当前图', () => {
  const source = fixture(), target = fixture(), sibling = createBlueprintGraph('function', '另一张图');
  source.project.variables = [numberVariable('count'), numberVariable('device_count', '计数', true)]; source.graph.localVariables = [localNumber('count')];
  target.project.variables = [numberVariable('story'), numberVariable('device', '计数', true)];
  target.graph.localVariables = [localNumber('local')]; sibling.localVariables = [localNumber('sibling')]; target.project.blueprints.push(sibling);
  const story = state('getVariable', 'count', 'project'), player = state('getVariable', 'device_count', 'player'), local = state('getVariable', 'count', 'call');
  source.graph.nodes.push(story, player, local);
  const fragment = capture(source, story, player, local), groups = blueprintVariableMappingGroups(target.project, target.graph, fragment);
  assert.equal(groups.length, 3);
  for (const [node, expected] of [[story, 'story'], [player, 'device'], [local, 'local']] as const) {
    assert.deepEqual(groupFor(groups, node).options.map(option => option.value), [expected]);
  }
  const legacy = structuredClone(fragment); delete legacy.nodes[0].properties.scope;
  target.project.variables.push(numberVariable('count', '恰好同标识', true));
  const legacyGroups = blueprintVariableMappingGroups(target.project, target.graph, legacy);
  assert.ok(!legacyGroups.some(group => group.nodeIds.includes(story.id) && group.options.length));
  assert.deepEqual(mapBlueprintFragmentVariables(target.project, target.graph, legacy, new Map()), legacy);
});

test('页面和变量组成完整地址；选择目标页会同时更新静态备用值，不重定向动态页面线', () => {
  const source = fixture(), target = fixture(); source.graph.uiPageId = 'ui:main'; target.graph.uiPageId = 'ui:save';
  source.project.ui.pageVariables = { 'ui:main': [localNumber('count')], 'ui:preferences': [localNumber('count')] };
  target.project.ui.pageVariables = { 'ui:main': [localNumber('total')], 'ui:save': [localNumber('total')], 'ui:history': [localNumber('disabled_only')] };
  target.project.ui.disabledPages = ['history'];
  const main = state('getVariable', 'count', 'page', 'number', 'ui:main'), settings = state('getVariable', 'count', 'page', 'number', 'ui:preferences');
  const dynamic = state('setVariable', 'count', 'page', 'number', 'ui:preferences'), page = blueprintNodeDefaults('literal');
  page.pins[0].dataType = 'ui'; page.properties.value = 'ui:main';
  source.graph.nodes.push(main, settings, dynamic, page);
  assert.equal(connectBlueprintPins(source.graph, page.id, 'value', dynamic.id, 'pageId'), undefined);
  const fragment = capture(source, main, settings, dynamic, page), groups = blueprintVariableMappingGroups(target.project, target.graph, fragment);
  const mainGroup = groupFor(groups, main), settingsGroup = groupFor(groups, settings);
  assert.notEqual(mainGroup.key, settingsGroup.key); assert.ok(!groups.some(group => group.nodeIds.includes(dynamic.id) && group.options.length));
  const choices = mainGroup.options.filter(option => option.id === 'total');
  assert.equal(choices.length, 2); assert.equal(new Set(choices.map(option => option.value)).size, 2);
  assert.ok(!mainGroup.options.some(option => option.id === 'disabled_only'));
  const destination = choices.find(option => option.pageId === 'ui:save'); assert.ok(destination);
  const mapped = mapBlueprintFragmentVariables(target.project, target.graph, fragment, new Map([[mainGroup.key, destination.value]]));
  assert.equal(mapped.nodes[0].properties.variableId, 'total'); assert.equal(mapped.nodes[0].properties.pageId, 'ui:save');
  assert.equal(mapped.nodes[0].pins.find(pin => pin.id === 'pageId')?.defaultValue, 'ui:save');
  assert.deepEqual(mapped.nodes.slice(1), fragment.nodes.slice(1)); assert.deepEqual(mapped.links, fragment.links);
});

test('确认时重新核对每个目标；未知来源、已删除或变更类型的选项不能部分成功', () => {
  const source = fixture(), target = fixture(); source.project.variables = [numberVariable('first'), numberVariable('second')];
  target.project.variables = [numberVariable('left'), numberVariable('right')];
  const first = state('getVariable', 'first', 'project'), second = state('setVariable', 'second', 'project'); source.graph.nodes.push(first, second);
  const fragment = capture(source, first, second), groups = blueprintVariableMappingGroups(target.project, target.graph, fragment);
  const choices = new Map([[groupFor(groups, first).key, 'left'], [groupFor(groups, second).key, 'right']]);
  const original = structuredClone(fragment);
  assert.throws(() => mapBlueprintFragmentVariables(target.project, target.graph, fragment, new Map([...choices, ['missing_group', 'left']])));
  target.project.variables.pop();
  for (const changed of [undefined, { id: 'right', name: '变为文字', type: 'string' as const, initial: '0', persistent: false }]) {
    if (changed) target.project.variables.push(changed);
    const before = structuredClone(target.project);
    assert.throws(() => mapBlueprintFragmentVariables(target.project, target.graph, fragment, choices));
    assert.deepEqual(target.project, before); assert.deepEqual(fragment, original);
  }
});

test('素材变量只能换成相同媒体种类；旧片段缺少种类时不按目标猜测', () => {
  const source = fixture(), target = fixture();
  const media = (id: string, assetKind: 'image' | 'audio' | 'video'): Variable => ({ id, name: id, type: 'asset', assetKind, initial: '', persistent: false });
  source.project.variables = [media('texture', 'image')]; target.project.variables = [media('portrait', 'image'), media('music', 'audio'), media('texture', 'video')];
  const reader = state('getVariable', 'texture', 'project', 'asset'); source.graph.nodes.push(reader);
  const fragment = capture(source, reader), group = groupFor(blueprintVariableMappingGroups(target.project, target.graph, fragment), reader);
  assert.deepEqual(group.options.map(option => option.value), ['portrait']);
  const mapped = mapBlueprintFragmentVariables(target.project, target.graph, fragment, new Map([[group.key, 'portrait']]));
  assert.equal(mapped.nodes[0].properties.variableId, 'portrait');
  const legacy = parseBlueprintFragment(JSON.stringify({ ...fragment, version: 1, assetVariableKinds: undefined }));
  assert.ok(!blueprintVariableMappingGroups(target.project, target.graph, legacy).some(row => row.nodeIds.includes(reader.id) && row.options.length));
  assert.throws(() => mapBlueprintFragmentVariables(target.project, target.graph, legacy, new Map([[group.key, 'portrait']])));
});

test('核对按变量归组，选定后仍显示独立的缺失素材并保持原片段', () => {
  const source = fixture(), target = fixture();
  source.project.variables.push(numberVariable('sender', '好感度')); target.project.variables.push(numberVariable('recipient', '亲密度'));
  const read = state('getVariable', 'sender', 'project'), write = state('setVariable', 'sender', 'project'), sound = blueprintNodeDefaults('playSound');
  sound.properties.assetId = 'door_sound'; source.graph.nodes.push(read, write, sound);
  const fragment = capture(source, read, write, sound), original = structuredClone(fragment);
  const preview = reviewBlueprintFragmentPaste(target.project, target.graph, fragment, new Map());
  assert.equal(preview.needsReview, true); assert.equal(preview.groups.length, 1); assert.equal(preview.groups[0].readCount, 1); assert.equal(preview.groups[0].writeCount, 1);
  assert.match(preview.groups[0].currentLabel, /没有/); assert.equal(preview.warnings.length, 1); assert.match(preview.warnings[0], /door_sound.*不存在/);
  const selected = new Map([[preview.groups[0].key, 'recipient']]);
  const approved = reviewBlueprintFragmentPaste(target.project, target.graph, fragment, selected);
  assert.notEqual(approved.reviewKey, preview.reviewKey); assert.deepEqual(approved.warnings, preview.warnings);
  assert.deepEqual(fragment, original); assert.equal(approved.fragment.nodes[2].properties.assetId, 'door_sound');
  target.project.variables[0].name = '敌意';
  assert.notEqual(reviewBlueprintFragmentPaste(target.project, target.graph, fragment, selected).reviewKey, approved.reviewKey);
  target.project.variables[0].persistent = true;
  assert.throws(() => reviewBlueprintFragmentPaste(target.project, target.graph, fragment, selected), /失效|不兼容/);
});

test('含写入的变量组不提供只读游戏数据，保留原引用时明确提示', () => {
  const work = fixture();
  work.project.variables = [
    { id: 'read_only', name: '正在快进', type: 'boolean', initial: false, persistent: false, source: 'skipping' },
    { id: 'writable', name: '作品开关', type: 'boolean', initial: false, persistent: false },
  ];
  const reader = state('getVariable', 'read_only', 'project', 'boolean'), writer = state('setVariable', 'read_only', 'project', 'boolean');
  work.graph.nodes.push(reader, writer);
  const fragment = capture(work, reader, writer);
  const preview = reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map());
  const group = groupFor(preview.groups, reader);
  assert.equal(group.writeCount, 1);
  assert.deepEqual(group.options.map(option => option.value), ['writable']);
  assert.equal(preview.needsReview, true);
  assert.match(preview.warnings.join('\n'), /保留原引用.*正在快进.*不能写入/);
  assert.equal(preview.fragment.nodes[1].properties.variableId, 'read_only');
  assert.throws(() => reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map([[group.key, 'read_only']])), /失效|不兼容/);

  const choices = new Map([[group.key, 'writable']]);
  const mapped = reviewBlueprintFragmentPaste(work.project, work.graph, fragment, choices);
  assert.deepEqual(mapped.warnings, []);
  assert.deepEqual(mapped.fragment.nodes.map(node => node.properties.variableId), ['writable', 'writable']);
  work.project.variables[1].source = 'autoForward';
  assert.throws(() => reviewBlueprintFragmentPaste(work.project, work.graph, fragment, choices), /失效|不兼容/);
});

test('读取组可以使用全局游戏数据，但不提供仅限列表行的数据', () => {
  const work = fixture();
  work.project.variables = [
    { id: 'global_data', name: '有说话人', type: 'boolean', initial: false, persistent: false, source: 'hasSpeaker' },
    { id: 'row_data', name: '记录有说话人', type: 'boolean', initial: false, persistent: false, source: 'historyHasSpeaker' },
  ];
  const global = state('getVariable', 'global_data', 'project', 'boolean'), row = state('getVariable', 'row_data', 'project', 'boolean');
  work.graph.nodes.push(global, row);
  const valid = reviewBlueprintFragmentPaste(work.project, work.graph, capture(work, global), new Map());
  assert.equal(valid.needsReview, false);
  assert.deepEqual(valid.warnings, []);

  const fragment = capture(work, row), preview = reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map());
  const group = groupFor(preview.groups, row);
  assert.deepEqual(group.options.map(option => option.value), ['global_data']);
  assert.equal(preview.needsReview, true);
  assert.match(preview.warnings.join('\n'), /保留原引用.*记录有说话人.*列表行/);
  assert.throws(() => reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map([[group.key, 'row_data']])), /失效|不兼容/);
  const mapped = reviewBlueprintFragmentPaste(work.project, work.graph, fragment, new Map([[group.key, 'global_data']]));
  assert.deepEqual(mapped.warnings, []);
  assert.equal(mapped.fragment.nodes[0].properties.variableId, 'global_data');
});
