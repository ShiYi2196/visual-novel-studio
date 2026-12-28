import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { storyObjectsFixture } from '../scripts/lib/story-objects-fixture';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { blueprintNodeDefaults, blueprintPin } from '../src/core/blueprint';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { editableComponentMounts, hasComponentMounts } from '../src/core/component-mounts';
import { addGameRuntimeObject } from '../src/core/game-runtime';
import { attachGameRuntimeBlueprint } from '../src/core/game-runtime-blueprint-authoring';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { changeParameterKind, parameterUsages, removeParameter } from '../src/core/parameter-usages';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { pageAndBindingFormat, storyObjectsProjectFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat } from '../src/core/project-format';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { attachStoryObjectBlueprint, copyStoryObjectComponent, createStoryObjectBlueprint, createStoryObjectParameter, removeStoryObjectComponent, retargetStoryObject } from '../src/core/story-object-authoring';
import { createStoryObjectLink, storyObjectLinks } from '../src/core/story-object-link';
import { maxStoryComponents, maxStoryObjects, storyObjectKey } from '../src/core/story-object-schema';
import { addSceneObject } from '../src/core/scene-world';
import { storyObjectBehaviorDispatch, storyObjectDefinitions, storyObjectOptions, storyObjectProblems } from '../src/core/story-objects';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { linePreviewSnapshot, storyObjectTrace } from '../src/core/line-preview';
import { storyObjectTraceLimit } from '../src/core/story-object-trace';
import { previewRoute } from '../src/core/preview-route';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { parseProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function prepare() {
  const project = createProject('教室里的钟');
  const line = project.nodes.find(node => node.kind === 'passage')!.lines[0];
  const clock = createVisualObject('text');
  clock.name = '钟';
  line.text = '放学了。';
  line.actions.push(clock);
  const scene = { kind: 'scene', sceneId: project.scenes[0].id } as const;
  const visual = { kind: 'visual', instanceId: clock.instanceId } as const;
  return { project, scene, visual, line };
}

function aihong() {
  return storyObjectsFixture(projectSchema.parse(JSON.parse(readFileSync(new URL('../resources/templates/aihong/project.vns.json', import.meta.url), 'utf8'))));
}

test('挂载才启用格式 53，撤销一步恢复原图、参数、宿主和版本，保存后可重读', () => {
  const { project, scene } = prepare();
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const before = structuredClone(project);
  assert.ok(pageAndBindingFormat(project) < storyObjectsProjectFormat);
  history.commit('添加在场计时器', draft => { createStoryObjectBlueprint(draft, scene, 'timer'); }, { separate: true });
  const created = history.project;
  assert.equal(created.schemaVersion, storyObjectsProjectFormat);
  assert.equal(created.variables.length, 1);
  assert.equal(created.blueprints.length, 1);
  assert.equal(created.storyObjects?.[0].components.length, 1);
  assert.equal(created.gameRuntime, undefined);
  const outdated = { ...created, schemaVersion: 52 as const };
  assert.equal(projectDraftSchema.safeParse(outdated).success, false);
  assert.throws(() => parseProject(outdated), UnsupportedProjectFormatError);
  assert.equal(withAuthorWorkflowFormat(outdated).schemaVersion, storyObjectsProjectFormat);
  const saved = parseProject(JSON.parse(JSON.stringify(created))).project;
  assert.deepEqual(saved.storyObjects, created.storyObjects);
  history.undo();
  assert.deepEqual(history.project, before);
  history.redo();
  assert.deepEqual(history.project.storyObjects, created.storyObjects);
});

test('场景和道具复用同一图，创建独立参数，引用能定位、替换和移除', () => {
  const { project, visual, scene } = prepare();
  const first = createStoryObjectBlueprint(project, scene, 'timer');
  const second = attachStoryObjectBlueprint(project, visual, first.graph.id);
  assert.ok(first.variableId);
  assert.equal(storyObjectProblems(project)[0]?.objectId, second.object.id);
  const variableId = createStoryObjectParameter(project, second.object.id, second.behavior.id, first.graph.id, 'seconds');
  assert.notEqual(first.variableId, variableId);
  assert.deepEqual(storyObjectProblems(project), []);
  assert.deepEqual(parameterUsages(project, variableId).map(usage => usage.location), [{ kind: 'storyObject', objectId: second.object.id, componentId: second.behavior.id }]);
  assert.throws(() => createStoryObjectParameter(project, second.object.id, second.behavior.id, first.graph.id, 'seconds'), /已有绑定/);
  assert.throws(() => changeParameterKind(project, variableId, 'boolean'), /组件/);
  assert.throws(() => removeParameter(project, variableId), /组件/);
  removeParameter(project, variableId, first.variableId);
  assert.deepEqual(second.behavior.inputs.seconds, first.behavior.inputs.seconds);
  assert.equal(blueprintUsages(project, first.graph.id).filter(item => item.location.kind === 'storyObject').length, 2);
  assert.equal(editableComponentMounts(project, first.graph.id).length, 2);
  assert.throws(() => setUiBehaviorDefinition(project, first.graph.id, false), /挂载/);
  removeStoryObjectComponent(project, first.object.id, first.behavior.id);
  assert.ok(hasComponentMounts(project, first.graph.id));
  removeStoryObjectComponent(project, second.object.id, second.behavior.id);
  assert.equal(project.storyObjects, undefined);
  assert.equal(hasComponentMounts(project, first.graph.id), false);
  assert.equal(project.blueprints.length, 1);
  assert.equal(project.variables.length, 1);
});

test('复制授予读写的参数时保留列表顺序和字段间关联，按值读取跟随副本，常量与只读参数保持原值', () => {
  const { project, scene, visual } = prepare();
  const { object, behavior, graph, variableId } = createStoryObjectBlueprint(project, scene, 'timer');
  assert.ok(variableId && graph.componentDefinition?.fields);
  project.variables[0].initial = 15;
  project.variables.push({ id: 'speed', name: '速度', type: 'number', initial: 3, persistent: false });
  graph.exposedInputs.push(blueprintPin('values', '时间列表', 'input', 'list'), blueprintPin('peek', '读秒', 'input', 'number'),
    blueprintPin('caption', '显示文字', 'input', 'string'), blueprintPin('rate', '倍率', 'input', 'number'));
  graph.componentDefinition.fields.values = { type: 'list', itemType: 'variable', variableType: 'number', access: 'readWrite' };
  behavior.inputs.values = { source: 'list', itemType: 'variable', values: [variableId, variableId], access: 'readWrite' };
  behavior.inputs.peek = { source: 'parameter', parameterId: variableId };
  behavior.inputs.caption = { source: 'constant', value: variableId };
  behavior.inputs.rate = { source: 'parameter', parameterId: 'speed' };
  behavior.enabled = false;
  const source = { objectId: object.id, componentId: behavior.id, graphId: graph.id };
  const before = structuredClone(behavior);
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('复制在场计时器', draft => { copyStoryObjectComponent(draft, source, visual); }, { separate: true });
  const saved = parseProject(JSON.parse(JSON.stringify(history.project))).project;
  assert.equal(saved.variables.length, 3);
  const independent = saved.variables[2];
  assert.equal(independent.initial, 15);
  assert.notEqual(independent.id, variableId);
  const copy = saved.storyObjects![1].components[0];
  assert.notEqual(copy.id, source.componentId);
  assert.equal(copy.enabled, false);
  assert.deepEqual(copy.inputs, { ...before.inputs, seconds: { source: 'variable', variableId: independent.id, access: 'readWrite' },
    values: { source: 'list', itemType: 'variable', values: [independent.id, independent.id], access: 'readWrite' },
    peek: { source: 'parameter', parameterId: independent.id } });
  assert.deepEqual(saved.storyObjects![0].components[0], before);
  history.undo();
  assert.deepEqual(history.project, project);
  history.redo();
  assert.deepEqual(history.project.storyObjects, saved.storyObjects);
  const shared = copyStoryObjectComponent(saved, source, visual, 'shared');
  assert.equal(saved.variables.length, 3);
  assert.equal(shared.object.components.length, 2);
  assert.deepEqual(shared.behavior.inputs, before.inputs);
  assert.notEqual(shared.behavior.inputs.values, saved.storyObjects![0].components[0].inputs.values);
});

test('已有联动的接收组件复制到场景实体后独立计数，其他组件与两端原有连线保留', () => {
  const { project: initial, scene, visual } = prepare();
  const entity = { ...scene, entityId: 'lamp' };
  const project = addSceneObject(initial, scene.sceneId, { id: entity.entityId, name: '灯' });
  const { sender, receiver, variableId } = createStoryObjectLink(project, { event: 'show', operation: 'increment', sender: visual, receiver: scene });
  const existing = createStoryObjectBlueprint(project, entity, 'presence');
  const source = { objectId: receiver.object.id, componentId: receiver.behavior.id, graphId: receiver.graph.id };
  const { object, behavior } = copyStoryObjectComponent(project, source, entity);
  assert.equal(object.id, existing.object.id);
  assert.equal(object.components[0], existing.behavior);
  assert.deepEqual(storyObjectLinks(project, visual)[0].peers.map(peer => peer.mountId), [source.componentId, behavior.id]);
  assert.equal(storyObjectLinks(project, entity)[0].peers[0].mountId, sender.behavior.id);
  assert.deepEqual(storyObjectProblems(project), []);
  const binding = behavior.inputs.result;
  assert.ok(binding.source === 'variable' && binding.variableId !== variableId);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const sample = () => linePreviewSnapshot(project, { nodeId: passage.id, lineId: passage.lines[0].id }).context.variables;
  const values = sample();
  assert.deepEqual([values[variableId], values[binding.variableId]], [1, 1]);
  behavior.enabled = false;
  const disabled = sample();
  assert.deepEqual([disabled[variableId], disabled[binding.variableId]], [1, 0]);
});

test('失效来源、同一目标、错误权限、缺失参数及容量冲突均不会留下参数或半个挂载', () => {
  const { project, scene, visual } = prepare();
  const { object, behavior, graph } = createStoryObjectBlueprint(project, scene, 'timer');
  const source = { objectId: object.id, componentId: behavior.id, graphId: graph.id };
  const reject = (action: () => void, match: RegExp) => {
    const before = structuredClone(project);
    assert.throws(action, match);
    assert.deepEqual(project, before);
  };
  const copy = () => copyStoryObjectComponent(project, source, visual);
  reject(() => copyStoryObjectComponent(project, source, scene), /另一个/);
  reject(() => copyStoryObjectComponent(project, { ...source, graphId: 'stale' }, visual), /已变化/);
  reject(() => copyStoryObjectComponent(project, source, { ...visual, instanceId: 'gone' }), /已不存在/);
  const input = behavior.inputs.seconds;
  assert.ok(input.source === 'variable');
  input.access = 'read';
  reject(copy, /允许修改/);
  input.access = 'readWrite';
  behavior.inputs.orphan = { source: 'variable', variableId: 'removed', access: 'readWrite' };
  reject(copy, /参数已不存在/);
  delete behavior.inputs.orphan;
  const other = attachStoryObjectBlueprint(project, visual, graph.id);
  for (let i = 1; i < maxStoryComponents; i++) other.object.components.push({ ...other.behavior, id: 'copy_' + i });
  reject(copy, /组件数量已达上限/);
  for (let i = 2; i < maxStoryObjects; i++) project.storyObjects!.push({ ...object, id: 'owner_' + i,
    target: { kind: 'scene', sceneId: 'other_' + i }, components: [{ ...behavior, id: 'other_' + i }] });
  project.scenes.push({ ...project.scenes[0], id: 'last' });
  reject(() => copyStoryObjectComponent(project, source, { kind: 'scene', sceneId: 'last' }), /对象数量已达上限/);
});

test('引用改名跟随角色、场景、参数和组件定义，具名位置换人时互相隔离', () => {
  const project = aihong();
  const first = { kind: 'actor', characterId: 'ai_voice_wangsheng' } as const;
  const shared = attachStoryObjectBlueprint(project, { ...first, instanceId: '1' }, 'runtime_counter');
  assert.equal(shared.object.components.length, 2);
  assert.equal(project.storyObjects?.length, 5);
  assert.equal(storyObjectKey(shared.object.target), storyObjectKey(first));
  const named = { ...first, instanceId: 'left' };
  assert.notEqual(storyObjectKey(named), storyObjectKey({ ...named, characterId: 'other' }));
  for (const [kind, id] of [['character', first.characterId], ['graph', 'runtime_counter'], ['variable', 'current_first'], ['scene', project.scenes[0].id]] as const) {
    const target = { kind, id };
    assert.ok(scopedReferenceUses(project, target).some(reference => reference.path[0] === 'storyObjects'));
    const renamed = rewriteScopedProjectIdentity(project, target, `new_${kind}`);
    assert.ok(scopedReferenceUses(renamed, { kind, id: `new_${kind}` }).some(reference => reference.path[0] === 'storyObjects'));
  }
});

test('失效目标保留修复入口，已有挂载可移除，不能对已删除目标创建半成品', () => {
  const { project, visual, line } = prepare();
  const { object, behavior } = createStoryObjectBlueprint(project, visual, 'blueprint');
  line.actions = [];
  const issue = validateProject(project).find(item => item.code === 'storyObject.component');
  assert.equal(issue?.storyObjectId, object.id);
  assert.equal(storyObjectOptions(project).find(option => storyObjectKey(option.target) === storyObjectKey(visual))?.missing, true);
  assert.equal(storyObjectBehaviorDispatch(project).entries.size, 0);
  const before = structuredClone(project);
  assert.throws(() => createStoryObjectBlueprint(project, visual, 'timer'), /已不存在/);
  assert.throws(() => attachStoryObjectBlueprint(project, visual, 'missing'), /已不存在/);
  assert.deepEqual(project, before);
  removeStoryObjectComponent(project, object.id, behavior.id);
  assert.deepEqual(storyObjectProblems(project), []);
});

test('重复标识、重复目标、页面来源和空挂载在读取前被拒绝', () => {
  const { project, scene } = prepare();
  const { object, behavior } = createStoryObjectBlueprint(project, scene, 'blueprint');
  const reject = (change: (copy: Project) => void) => {
    const copy = structuredClone(project);
    change(copy);
    assert.equal(projectSchema.safeParse(copy).success, false);
  };
  reject(copy => { copy.storyObjects!.push({ ...object, id: 'duplicate', components: [{ ...behavior, id: 'another' }] }); });
  reject(copy => { copy.storyObjects![0].components.push(behavior); });
  reject(copy => { copy.storyObjects![0].components[0].sourceId = 'page_button'; });
  reject(copy => { copy.storyObjects![0].components = []; });
  reject(copy => { addGameRuntimeObject(copy, '冲突', () => behavior.id); });
  assert.equal(projectSchema.safeParse(project).success, true);
});

test('页面操作、未知图和越权参数阻止派发，停用的组件不进入运行表', () => {
  const { project, scene, visual } = prepare();
  const { graph, behavior } = createStoryObjectBlueprint(project, scene, 'timer');
  const seconds = behavior.inputs.seconds;
  assert.ok(seconds.source === 'variable');
  seconds.access = 'read';
  assert.ok(storyObjectProblems(project).length);
  assert.equal(storyObjectBehaviorDispatch(project).entries.size, 0);
  seconds.access = 'readWrite';
  behavior.enabled = false;
  assert.equal(compileGodotStory(project, {}, 'disabled').book.componentHost, undefined);
  behavior.enabled = true;
  graph.nodes.push(blueprintNodeDefaults('delay', graph.nodes.length));
  assert.equal(storyObjectDefinitions(project).length, 0);
  assert.throws(() => attachStoryObjectBlueprint(project, visual, graph.id), /在场组件/);
  assert.equal(storyObjectBehaviorDispatch(project).entries.size, 0);
  behavior.graphId = 'missing';
  assert.match(storyObjectProblems(project)[0].message, /已不存在/);
});

test('没有自定义事件列表时也不能把页面点击挂在剧情对象上', () => {
  const { project, scene } = prepare();
  const { graph, behavior } = createStoryObjectBlueprint(project, scene, 'blueprint');
  delete graph.componentDefinition!.events;
  behavior.event = 'click';
  assert.match(storyObjectProblems(project)[0].message, /不能使用页面事件/);
  assert.equal(storyObjectBehaviorDispatch(project).entries.size, 0);
});

test('同一对象最多挂载 32 个实例，拒绝额外创建时库和参数保持原样', () => {
  const { project, scene } = prepare();
  const first = createStoryObjectBlueprint(project, scene, 'blueprint');
  for (let index = 1; index < 32; index++) attachStoryObjectBlueprint(project, scene, first.graph.id);
  const before = structuredClone(project);
  assert.throws(() => createStoryObjectBlueprint(project, scene, 'timer'), /上限/);
  assert.deepEqual(project, before);
});

test('《哀鸿》普通剧情即使没有常驻画布，也为王生双实例、字条、两处场景编译共享程序', () => {
  const project = aihong();
  assert.equal(project.gameRuntime, undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const before = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'onstage');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, before);
  const host = book.componentHost!;
  assert.equal(host.instances.length, 7);
  assert.equal(Object.keys(host.programs).length, 3);
  assert.equal(book.nodes.courtyard_gate?.sceneId, 'courtyard');
  const target = (suffix: string) => host.instances.find(instance => instance.id === `onstage_${suffix}`)?.target;
  assert.equal(target('scene')?.kind, 'scene');
  assert.equal(target('note')?.kind, 'visual');
  const first = target('first'), second = target('second');
  assert.ok(first?.kind === 'actor' && second?.kind === 'actor');
  assert.equal(first.characterId, second.characterId);
  assert.notEqual(first.stageId, second.stageId);
  assert.equal(second.instanceId, '2');
});

test('常驻宿主与在场宿主可共用程序，各自保留授权和事件表', () => {
  const { project, visual } = prepare();
  const timer = createStoryObjectBlueprint(project, visual, 'timer');
  const clock = addGameRuntimeObject(project, '钟楼');
  const persistent = attachGameRuntimeBlueprint(project, clock.id, timer.graph.id);
  persistent.behavior!.inputs = structuredClone(timer.behavior.inputs);
  const { book, diagnostics } = compileGodotStory(project, {}, 'shared');
  assert.deepEqual(diagnostics, []);
  const host = book.componentHost!;
  assert.equal(Object.keys(host.programs).length, 1);
  assert.equal(host.instances.length, 2);
  assert.equal(host.instances[0].target, undefined);
  assert.deepEqual(host.instances[1].target, { ...visual, stageId: `stage:visual:${visual.instanceId}` });
  assert.notEqual(host.instances[0].state, host.instances[1].state);
  assert.notEqual(host.instances[0].events, host.instances[1].events);
  assert.ok(projectDraftSchema.safeParse(project).success);
  project.storyObjects![0].components[0].id = clock.id;
  for (const schema of [projectDraftSchema, projectSchema]) {
    const parsed = schema.safeParse(project);
    assert.ok(!parsed.success && parsed.error.issues.some(issue => issue.message.includes('与常驻对象冲突')));
  }
});

test('重新指定缺失道具可保留挂载 ID 和授权，拒绝覆盖另一个目标', () => {
  const { project, scene, visual, line } = prepare();
  const reference = createStoryObjectBlueprint(project, visual, 'presence');
  createStoryObjectBlueprint(project, scene, 'timer');
  const replacement = createVisualObject('solid');
  line.actions = [replacement];
  const before = structuredClone(project);
  assert.throws(() => retargetStoryObject(project, reference.object.id, scene), /已有在场组件/);
  assert.deepEqual(project, before);
  retargetStoryObject(project, reference.object.id, { kind: 'visual', instanceId: replacement.instanceId });
  assert.deepEqual(storyObjectProblems(project), []);
  assert.deepEqual(project.storyObjects![0].components, before.storyObjects![0].components);
  assert.equal(project.storyObjects![0].id, reference.object.id);
});

test('在场开关驱动跨场景的第一个条件，预览从头重建时不重放入场，消息订阅随场景关闭', () => {
  const project = aihong();
  const route = previewRoute(project, 'after_banquet');
  assert.ok(route && !route.incomplete);
  assert.equal(route.nodes.at(-2)?.id, 'courtyard_gate');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const sample = (lineId: string, nodeId = passage.id) => {
    const result = linePreviewSnapshot(project, { nodeId, lineId });
    assert.equal(result.context.incomplete, false, lineId);
    return result.context.variables;
  };
  assert.equal(sample('banquet').message_sum, 41);
  assert.equal(sample('reflection').message_sum, 61);
  assert.equal(sample('parting').exits_first, 1);
  assert.equal(sample('return_once').current_first, 10);
  assert.equal(sample('empty').exits_first, 2);
  const final = sample('courtyard_last', 'after_banquet');
  assert.equal(final.message_sum, 101);
  assert.equal(final.current_yard, 40);
  assert.equal(final.exits_scene, 1);
  assert.equal(final.exits_second, 1);
  assert.equal(sample('reflection').message_sum, 61);
});

test('预演记录区分实例、私有状态、消息来源和入口，不修改工程', () => {
  const project = aihong();
  const before = JSON.stringify(project);
  const nodeId = project.nodes.find(node => node.kind === 'passage')!.id;
  const object = (mountId: string) => project.storyObjects!.find(owner => owner.components.some(component => component.id === mountId))!;
  const first = object('onstage_first'), scene = object('onstage_scene');
  const selected = { nodeId, lineId: 'reflection' };
  const active = storyObjectTrace(project, selected, first.id)!;
  assert.equal(active.incomplete, false);
  assert.deepEqual(active.active, ['onstage_first']);
  assert.equal(active.records.length, 1);
  const entered = active.records[0];
  assert.equal(entered.lineId, 'banquet');
  assert.equal(entered.entryNodeId, 'counter_show');
  assert.deepEqual(entered.sent, ['counter.ready']);
  assert.ok(entered.changes.some(change => change.kind === 'state' && change.id === 'base' && change.before === '0' && change.after === '10'));
  assert.ok(entered.changes.some(change => change.kind === 'variable' && change.id === 'current_first' && change.name === '王生当前值' && change.after === '10'));
  const messages = storyObjectTrace(project, selected, scene.id)!.records.filter(record => record.event === 'message');
  assert.deepEqual(messages.map(record => record.sourceHostId), [scene.id, first.id, object('onstage_note').id, object('onstage_second').id]);
  assert.deepEqual(messages.map(record => record.changes.find(change => change.id === 'message_sum')?.after), ['1', '11', '41', '61']);
  const returned = storyObjectTrace(project, { nodeId, lineId: 'empty' }, first.id)!;
  assert.deepEqual(returned.records.map(record => record.event), ['show', 'hide', 'show', 'hide']);
  assert.deepEqual(returned.active, []);
  assert.deepEqual(storyObjectTrace(project, selected, first.id), active);
  assert.equal(storyObjectTrace(project, { nodeId, lineId: 'deleted' }, first.id), undefined);
  assert.equal(storyObjectTrace(project, selected, 'missing'), undefined);
  assert.equal(JSON.stringify(project), before);
});

test('预演保留最近一批定时事件，能解释授权缺失且不回写作品', () => {
  const { project, scene, line } = prepare();
  const timer = createStoryObjectBlueprint(project, scene, 'timer');
  const selected = { nodeId: project.nodes.find(node => node.kind === 'passage')!.id, lineId: line.id };
  const duration = storyObjectTraceLimit + 3;
  line.actions = [{ kind: 'pause', seconds: duration }];
  const source = JSON.stringify(project);
  const trace = storyObjectTrace(project, selected, timer.object.id)!;
  assert.equal(trace.records.length, storyObjectTraceLimit);
  assert.equal(trace.dropped, 3);
  assert.equal(trace.records[0].count, 4);
  assert.equal(trace.records.at(-1)?.elapsed, duration);
  assert.equal(trace.records.at(-1)?.at, duration);
  assert.equal(JSON.stringify(project), source);
  timer.behavior.inputs = {};
  const failed = storyObjectTrace(project, selected, timer.object.id)!;
  assert.equal(failed.incomplete, true);
  assert.ok(failed.error);
  assert.deepEqual(failed.records, []);
  timer.behavior.enabled = false;
  const disabled = storyObjectTrace(project, selected, timer.object.id)!;
  assert.equal(disabled.error, undefined);
  assert.deepEqual(disabled.active, []);
});

test('预演记录按所选分支追踪到汇合处，其他候选路径不影响记录或参数', () => {
  const { project, line, visual } = prepare();
  const { object } = createStoryObjectBlueprint(project, visual, 'presence');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const start = project.nodes.find(node => node.kind === 'start')!;
  const shared = { ...passage, id: 'shared', name: '会合', lines: [{ id: 'last', text: '再见。', actions: [] }] };
  start.next = 'pick';
  passage.next = shared.id;
  const action = line.actions[0];
  assert.ok(action.kind === 'visual');
  action.persistent = true;
  project.nodes.push(shared, { id: 'pick', kind: 'choice', x: 200, y: 100, sceneId: passage.sceneId, name: '去向', prompt: '', choices: [
    { id: 'through', text: '经过教室', target: passage.id }, { id: 'skip', text: '走廊', target: shared.id },
  ] });
  const selected = { nodeId: shared.id, lineId: 'last' };
  const trace = (which: string) => storyObjectTrace(project, { ...selected, routeChoices: { 'pick:0': which } }, object.id)!;
  const visible = trace('through'), hidden = trace('skip');
  assert.equal(visible.records[0].lineId, line.id);
  assert.equal(visible.records[0].changes[0].before, '假');
  assert.equal(visible.records[0].changes[0].after, '真');
  assert.deepEqual(hidden.records, []);
  assert.deepEqual(hidden.active, []);
  assert.match(hidden.routeNote, /走廊/);
  assert.deepEqual(trace('through'), visible);
});

test('常驻计时参与普通剧情的首个条件，禁用时冻结，再启用接着计时', () => {
  const project = godotComponentsFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const start = project.nodes.find(node => node.kind === 'start')!;
  start.next = 'check';
  project.nodes.push({ kind: 'condition', id: 'check', x: 5, y: 4, sceneId: passage.sceneId, name: '检查报时', yes: passage.id, no: passage.next,
    condition: { kind: 'compare', variableId: 'message_sum', operator: 'eq', value: 30 } });
  passage.lines[0].actions = [{ kind: 'pause', seconds: .75 }];
  assert.equal(previewRoute(project, passage.id)?.incomplete, false);
  const { context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: passage.lines[0].id });
  const { variables, storyObjects } = context;
  assert.ok(storyObjects);
  assert.deepEqual([variables.value_a, variables.value_b, variables.message_sum], [11, 21, 30]);
  variables.active_b = false;
  storyObjects.action(context, { kind: 'pause', seconds: 2 }, () => undefined);
  assert.deepEqual([variables.value_a, variables.value_b], [15, 21]);
  variables.active_b = true;
  storyObjects.action(context, { kind: 'pause', seconds: .25 }, () => undefined);
  assert.deepEqual([variables.value_a, variables.value_b], [16, 22]);
  assert.equal(variables.message_sum, 30);
  assert.equal(context.incomplete, false);
});

test('同一张图可在常驻和在场域同时运行，同名消息只交给各自的订阅者', () => {
  const project = godotComponentsFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const scene = { kind: 'scene', sceneId: passage.sceneId } as const;
  const local = attachStoryObjectBlueprint(project, scene, 'runtime_listener');
  const counter = attachStoryObjectBlueprint(project, scene, 'runtime_counter');
  const field = (id: string) => {
    project.variables.push({ id, name: id, type: 'number', initial: 0, persistent: false });
    return { source: 'variable', variableId: id, access: 'readWrite' } as const;
  };
  local.behavior.inputs = { sum: field('local_sum'), last: field('local_last') };
  counter.behavior.inputs = { seed: { source: 'constant', value: 7 }, current: field('local_current'), exits: field('local_exit') };
  passage.lines[0].actions = [{ kind: 'pause', seconds: .5 }];
  const selected = { nodeId: passage.id, lineId: passage.lines[0].id };
  const { variables, incomplete } = linePreviewSnapshot(project, selected).context;
  assert.equal(incomplete, false);
  assert.deepEqual([variables.local_current, variables.local_sum, variables.local_last], [8, 7, 7]);
  assert.deepEqual([variables.message_sum, variables.message_last, variables.value_a], [30, 20, 11]);
  const trace = storyObjectTrace(project, selected, local.object.id)!;
  assert.deepEqual(trace.records.map(record => record.event), ['show', 'message', 'timer']);
  assert.deepEqual(trace.records.map(record => record.at), [0, 0, .5]);
});

test('静态预览只累计作者写明的等待，临时道具到期后停止，重新进入从零计时', () => {
  const { project, visual, line } = prepare();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const action = line.actions[0];
  assert.ok(action.kind === 'visual');
  action.duration = 1.4;
  const timer = createStoryObjectBlueprint(project, visual, 'timer');
  const flag = createStoryObjectBlueprint(project, visual, 'presence');
  const clock = timer.variableId!, visible = flag.variableId!;
  line.actions.push({ kind: 'pause', seconds: .6 });
  passage.lines.push({ id: 'second', text: '再等一下。', actions: [{ kind: 'pause', seconds: .5 }] },
    { id: 'third', text: '钟消失了。', actions: [{ kind: 'pause', seconds: 6 }] },
    { id: 'fourth', text: '重新挂起。', actions: [{ ...action, persistent: true }, { kind: 'pause', seconds: 2.25 }] });
  const inspect = (lineId: string) => {
    const { context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId });
    assert.equal(context.incomplete, false);
    return [context.variables[clock], context.variables[visible]];
  };
  assert.deepEqual(inspect(line.id), [0, true]);
  assert.deepEqual(inspect('second'), [1, true]);
  assert.deepEqual(inspect('third'), [1, false]);
  assert.deepEqual(inspect('fourth'), [2, true]);
  assert.ok(project.variables.every(variable => !variable.initial));
});

test('本句时间轴按触发先后更新开关和计时，分支试算不会共用状态', () => {
  const { project, visual, line } = prepare();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const action = line.actions[0];
  assert.ok(action.kind === 'visual');
  const sheet = createLinePerformance();
  const track = addLineTrack(sheet, 'image');
  putLineCue(sheet, track.id, .25, { ...action, persistent: true });
  putLineCue(sheet, track.id, 1.6, { kind: 'hideVisual', instanceId: visual.instanceId });
  line.actions = [sheet, { kind: 'pause', seconds: 1.3 }];
  const timer = createStoryObjectBlueprint(project, visual, 'timer');
  const flag = createStoryObjectBlueprint(project, visual, 'presence');
  const { context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: line.id });
  assert.equal(context.incomplete, false);
  assert.equal(context.variables[timer.variableId!], 1);
  assert.equal(context.variables[flag.variableId!], true);
  const at = (milliseconds: number) => {
    const preview = context.storyObjects!;
    const values = preview.sampleVariables(preview.sampleIndex(milliseconds), context.variables);
    return [values[timer.variableId!], values[flag.variableId!]];
  };
  assert.deepEqual(at(0), [0, false]);
  assert.deepEqual(at(250), [0, true]);
  assert.deepEqual(at(1249), [0, true]);
  assert.deepEqual(at(1250), [1, true]);
  assert.deepEqual(at(1600), [1, false]);
  assert.deepEqual(at(500), [0, true]);
  const branch = { ...context, variables: { ...context.variables }, storyObjects: context.storyObjects!.fork() };
  branch.storyObjects.finishLine(branch, false, 3);
  assert.equal(branch.variables[flag.variableId!], false);
  assert.equal(context.variables[flag.variableId!], true);
  assert.notDeepEqual(branch.storyObjects.signature(), context.storyObjects!.signature());
});

test('快进对白补执行剩余触发点，不把未播放的时间计入在场秒数，切背景时释放道具', () => {
  const { project, visual, line } = prepare();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const action = line.actions[0];
  assert.ok(action.kind === 'visual');
  const sheet = createLinePerformance();
  const track = addLineTrack(sheet, 'image');
  putLineCue(sheet, track.id, 0, { ...action, persistent: true });
  putLineCue(sheet, track.id, 4, { kind: 'hideVisual', instanceId: visual.instanceId });
  line.actions = [sheet, { kind: 'pause', seconds: 1.2 }];
  const timer = createStoryObjectBlueprint(project, visual, 'timer');
  const flag = createStoryObjectBlueprint(project, visual, 'presence');
  const { context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: line.id });
  const preview = context.storyObjects!;
  preview.finishLine(context, false, 1.2);
  assert.equal(context.variables[timer.variableId!], 1);
  assert.equal(context.variables[flag.variableId!], false);
  preview.action(context, { ...action, persistent: true }, () => undefined);
  assert.equal(context.variables[flag.variableId!], true);
  preview.action(context, { kind: 'background', assetId: 'hall', transition: 'none', duration: 0, wait: false }, () => undefined);
  assert.equal(context.variables[flag.variableId!], false);
  assert.equal(context.incomplete, false);
});
