import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { addGameRuntimeObject } from '../src/core/game-runtime';
import { attachGameRuntimeBlueprint, createGameRuntimeBlueprint, createGameRuntimeParameter } from '../src/core/game-runtime-blueprint-authoring';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { storyParametersId } from '../src/core/parameter-sets';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function makeProject() {
  const project = createProject('常驻组件');
  project.nodes.find(node => node.kind === 'passage')!.lines[0].text = '钟楼的指针开始转动。';
  return project;
}

function preview(project: Project, seconds: number) {
  const result = previewUiLogic(project, [], 'ui:main', {}, [{ kind: 'advance', seconds }], { timed: true, trace: true });
  assert.equal(result.incomplete, false);
  return result.variables;
}

test('空白常驻蓝图只创建启动入口，多个宿主可以复用同一个定义', () => {
  const project = makeProject();
  const first = addGameRuntimeObject(project, '大厅');
  const second = addGameRuntimeObject(project, '钟楼');
  const { graph, component, variableId } = createGameRuntimeBlueprint(project, first.id, 'blueprint');
  assert.equal(graph.name, '常驻蓝图');
  assert.equal(graph.nodes.length, 1);
  assert.equal(component.behavior.event, 'show');
  assert.equal(variableId, undefined);
  assert.deepEqual(project.variables, []);
  const other = attachGameRuntimeBlueprint(project, second.id, graph.id);
  assert.notEqual(other.id, component.id);
  assert.equal(other.behavior.graphId, graph.id);
  assert.equal(project.blueprints.length, 1);
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const result = compileGodotStory(parsed, {}, 'start');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.book.componentHost?.instances.map(instance => instance.id), [component.id, other.id]);
});

test('常驻画布新建计时器只挂到常驻对象，秒数参数和执行连线可保存并实际运行', () => {
  const project = makeProject();
  const { object, root } = addGameRuntimeUiObject(project, '钟楼');
  const { graph, variableId, component } = createGameRuntimeBlueprint(project, object.id, 'timer');
  assert.ok(variableId);
  assert.equal(graph.name, '常驻计时器');
  assert.deepEqual(graph.links.map(link => [link.fromPinId, link.toPinId]), [['exec', 'exec_in'], ['elapsed', 'value']]);
  assert.equal(root.scriptBehaviors?.length ?? 0, 0);
  assert.deepEqual(object.components, [component]);
  assert.deepEqual(component.behavior.inputs.seconds, { source: 'variable', variableId, access: 'readWrite' });
  const parsed = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const variable = parsed.variables.find(item => item.id === variableId)!;
  assert.equal(variable.name, '计时秒数');
  assert.equal(variable.parameterSetId, storyParametersId);
  assert.equal(variable.persistent, false);
  assert.equal(variable.resetWithSettings, false);
  const original = structuredClone(parsed);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const result = compileGodotStory(parsed, {}, 'clock');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.book.componentHost?.instances[0].fields.seconds.id, variableId);
  assert.equal(preview(parsed, .75)[variableId], 0);
  assert.equal(preview(parsed, 2.5)[variableId], 2);
  assert.deepEqual(parsed, original);
});

test('重复新建独立命名与授权，修改间隔后仍写入秒数，停用一个不影响另一个', () => {
  const project = makeProject();
  const object = addGameRuntimeObject(project, '时钟');
  const first = createGameRuntimeBlueprint(project, object.id, 'timer');
  const second = createGameRuntimeBlueprint(project, object.id, 'timer');
  assert.ok(first.variableId && second.variableId);
  assert.notEqual(first.variableId, second.variableId);
  assert.equal(second.graph.name, '常驻计时器 2');
  assert.deepEqual(project.variables.map(variable => variable.name), ['计时秒数', '计时秒数 2']);
  const definition = second.graph.componentDefinition;
  assert.ok(definition?.version === 2 && definition.events?.[0]);
  definition.events[0].intervalSeconds = .5;
  const values = preview(project, 1.75);
  assert.equal(values[first.variableId], 1);
  assert.equal(values[second.variableId], 1.5);
  object.components[0].enabled = false;
  const disabled = preview(project, 1.75);
  assert.equal(disabled[first.variableId], 0);
  assert.equal(disabled[second.variableId], 1.5);
  delete definition.capabilities;
  assert.ok(compileGodotStory(project, {}, 'denied').diagnostics.length > 0);
});

test('复用同一张蓝图时单独创建参数，错误宿主和已有绑定不写入任何数据', () => {
  const project = makeProject();
  const first = addGameRuntimeObject(project, '甲');
  const second = addGameRuntimeObject(project, '乙');
  const { graph, variableId } = createGameRuntimeBlueprint(project, first.id, 'timer');
  assert.ok(variableId);
  const copy = attachGameRuntimeBlueprint(project, second.id, graph.id);
  assert.ok(validateProject(project).some(issue => issue.severity === 'error' && issue.message.includes('计时秒数')));
  const create = (owner: string) => createGameRuntimeParameter(project, owner, copy.id, graph.id, 'seconds');
  assert.throws(() => create(first.id), /已变化/);
  const another = create(second.id);
  assert.notEqual(another, variableId);
  assert.deepEqual(project.variables.map(item => item.name), ['计时秒数', '计时秒数 2']);
  const before = structuredClone(project);
  assert.throws(() => create(second.id), /已有绑定/);
  assert.deepEqual(project, before);
  const compiled = compileGodotStory(projectSchema.parse(project), {}, 'two');
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.book.componentHost?.instances.map(mount => mount.fields.seconds.id), [variableId, another]);
  first.enabled = false;
  const values = preview(project, 1.25);
  assert.equal(values[variableId], 0);
  assert.equal(values[another], 1);
});

test('按声明新建文字和开关，保留只读权限，缺少能力声明时拒绝创建', () => {
  const project = makeProject();
  const owner = addGameRuntimeObject(project, '信息');
  const { graph, component } = createGameRuntimeBlueprint(project, owner.id, 'blueprint');
  const definition = graph.componentDefinition;
  assert.ok(definition?.version === 2);
  graph.exposedInputs = [blueprintPin('text', '文字', 'input', 'string'), blueprintPin('flag', '开关', 'input', 'string')];
  definition.fields = { text: { type: 'variable', variableType: 'string', access: 'read' }, flag: { type: 'variable', variableType: 'boolean', access: 'readWrite' } };
  const create = (fieldId: string) => createGameRuntimeParameter(project, owner.id, component.id, graph.id, fieldId);
  assert.throws(() => create('flag'), /权限/);
  assert.equal(project.variables.length, 0);
  definition.capabilities = { variables: [{ fieldId: 'text', access: 'read' }, { fieldId: 'flag', access: 'readWrite' }] };
  const textId = create('text');
  const flagId = create('flag');
  assert.deepEqual(component.behavior.inputs, { text: { source: 'variable', variableId: textId, access: 'read' }, flag: { source: 'variable', variableId: flagId, access: 'readWrite' } });
  assert.deepEqual(project.variables.map(item => [item.type, item.initial]), [['string', ''], ['boolean', false]]);
  assert.deepEqual(compileGodotStory(projectSchema.parse(project), {}, 'fields').diagnostics, []);
});

test('丢失宿主、失效定义、页面事件与容量限制均不会遗留资源或挂载', () => {
  const project = makeProject();
  const owner = addGameRuntimeObject(project, '大厅');
  const graph = createBlueprintGraph('function', '页面操作');
  graph.componentDefinition = { version: 2, events: [{ id: 'click', event: 'click', entryNodeId: graph.nodes[0].id }] };
  project.blueprints.push(graph);
  const original = structuredClone(project);
  assert.throws(() => createGameRuntimeBlueprint(project, 'missing', 'timer'), /常驻对象已不存在/);
  assert.throws(() => attachGameRuntimeBlueprint(project, owner.id, 'missing'), /定义已不存在/);
  assert.throws(() => attachGameRuntimeBlueprint(project, owner.id, graph.id), /页面组件/);
  assert.deepEqual(project, original);
  for (let index = 1; index < 256; index++) project.blueprints.push(createBlueprintGraph('function', `已有蓝图 ${index}`));
  const full = structuredClone(project);
  assert.throws(() => createGameRuntimeBlueprint(project, owner.id, 'timer'), /蓝图数量/);
  assert.deepEqual(project, full);
  project.blueprints = [];
  const { graph: definition } = createGameRuntimeBlueprint(project, owner.id, 'blueprint');
  for (let index = 1; index < 32; index++) attachGameRuntimeBlueprint(project, owner.id, definition.id);
  const filled = structuredClone(project);
  assert.throws(() => createGameRuntimeBlueprint(project, owner.id, 'timer'), /组件数量/);
  assert.throws(() => attachGameRuntimeBlueprint(project, owner.id, definition.id), /组件数量/);
  assert.deepEqual(project, filled);
});
