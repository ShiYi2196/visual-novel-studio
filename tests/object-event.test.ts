import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, blueprintPin, callablePins, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { applyBlueprintInterfaceChange, inspectBlueprintInterfaceChange } from '../src/core/blueprint-interface';
import { blueprintFromPerformance, performanceFromText } from '../src/core/blueprint-authoring';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { blueprintTraceView } from '../src/core/blueprint-trace-view';
import { defaultShowCharacter } from '../src/core/character-presets';
import { linePlaybackPlan, linePreviewSnapshot, sampleLinePlayback } from '../src/core/line-preview';
import { createMediaVisual, isSimpleMediaVisual } from '../src/core/media-command';
import { actionSchema, createProject, projectSchema, type BlueprintValue, type Project, type StageAction } from '../src/core/model';
import { bindObjectEvent, objectEventLabel, unbindObjectEvent } from '../src/core/object-event';
import { expandObjectEvent, isObjectEventAction } from '../src/core/object-event-actions';
import { currentObjectEventLocation, objectEventTraceInputs, objectEventTraceSource } from '../src/core/object-event-trace';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { objectActionEventProjectFormat, objectEventInputsProjectFormat, pageAndBindingFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat } from '../src/core/project-format';
import { rewriteScopedProjectIdentity, scopedReferenceUses } from '../src/core/project-references';
import { currentScriptText } from '../src/core/script-text';
import { expandStageActions } from '../src/core/stage-action-expansion';
import { moveStageActor, setStageAction, stageEditedProject } from '../src/core/stage-edit';
import { objectEventBlueprintCandidate, storyEventBlueprintCandidate, storyEventBlueprintProblem } from '../src/core/story-event-blueprint';
import { applyTextScript, expandStageAction, linePerformanceText, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { parseProject } from '../src/desktop/project-store';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { compileGodotStory } from '../src/runtime/godot-story';

function passageOf(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage;
}

function fixture() {
  const project = createProject('站台上的纸条');
  const passage = passageOf(project), line = passage.lines[0];
  project.assets.push({ id: 'portrait', name: '旅人立绘', kind: 'image', path: 'portrait.png', width: 400, height: 800 });
  project.characters.push({ id: 'traveler', name: '旅人', color: '#ffcc88', expressions: [{ id: 'normal', name: '日常', assetId: 'portrait' }] });
  project.variables.push({ id: 'clues', name: '线索', type: 'number', initial: 0, persistent: false });
  line.speakerId = 'traveler';
  line.text = '快看那张纸条。';
  const portrait = defaultShowCharacter({ instanceId: '2', transition: 'none' });
  const note = createVisualObject('text');
  Object.assign(note, { name: '纸条', text: '下一班车', persistent: true, instanceId: 'note' });
  line.actions = [portrait, { kind: 'pause', seconds: .1 }, note];
  const graphs = [3, 8].map(value => {
    const graph = createBlueprintGraph('function', `记录线索 ${value}`);
    const mark = blueprintNodeDefaults('setVariable');
    mark.properties = { variableId: 'clues', value };
    mark.pins.find(pin => pin.id === 'value')!.dataType = 'number';
    graph.nodes.push(mark);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
    project.blueprints.push(graph);
    return graph;
  });
  const selection = { nodeId: passage.id, lineId: line.id };
  const request = (index: number) => ({ ...selection, index, expected: structuredClone(line.actions[index]), expectedSpeakerId: line.speakerId });
  return { project, line, passage, portrait, graphs, selection, request };
}

function parameterFixture() {
  const base = fixture();
  const graph = base.graphs[0];
  graph.exposedInputs.push(blueprintPin('amount', '分数', 'input', 'number', 11), blueprintPin('flag', '解锁', 'input', 'boolean', true), blueprintPin('hint', '提示', 'input', 'string', '默认提示'));
  const read = blueprintNodeDefaults('getInput');
  read.properties.inputId = 'amount';
  read.pins[0].dataType = 'number';
  graph.nodes.push(read);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', graph.nodes[1].id, 'value'), undefined);
  return { ...base, graph, graphId: graph.id };
}

test('同一张图可按指令独立传参，零、关和空文字与未填的默认值分开', () => {
  const { project, line, graph, graphId, selection, request } = parameterFixture();
  bindObjectEvent(project, { ...request(0), graphId });
  assert.equal(project.schemaVersion, 51);
  const values = { amount: 0, flag: false, hint: '' };
  bindObjectEvent(project, { ...request(2), graphId, inputs: values });
  assert.equal(project.schemaVersion, objectEventInputsProjectFormat);
  assert.equal(pageAndBindingFormat(project), 52);
  assert.equal(projectDraftSchema.safeParse({ ...project, schemaVersion: 51 }).success, false);
  assert.throws(() => parseProject({ ...project, schemaVersion: 51 }), UnsupportedProjectFormatError);
  const note = line.actions[2];
  assert.ok(note.kind === 'visual');
  assert.notEqual(note.afterBlueprintInputs, values);
  assert.deepEqual(note.afterBlueprintInputs, values);
  assert.deepEqual(blueprintUsages(project, graphId).map(item => item.inputs), [undefined, values]);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.equal(linePreviewSnapshot(project, selection, 1).context.variables.clues, 11);
  assert.equal(linePreviewSnapshot(project, selection).context.variables.clues, 0);
  const { book, diagnostics } = compileGodotStory(project, {}, 'event_values');
  assert.deepEqual(diagnostics, []);
  const calls = book.nodes[selection.nodeId]?.lines?.[0].actions.filter(item => item.kind === 'blueprint');
  assert.deepEqual(calls?.map(item => item.inputs), [undefined, values]);
  const saved = parseProject(JSON.parse(JSON.stringify(project))).project;
  assert.deepEqual(passageOf(saved).lines[0].actions.find(item => item.kind === 'visual')?.afterBlueprintInputs, values);
  graph.exposedInputs[0].defaultValue = 9;
  assert.equal(linePreviewSnapshot(project, selection, 1).context.variables.clues, 9);
  assert.equal(linePreviewSnapshot(project, selection).context.variables.clues, 0);
  setStageAction(project, selection, { ...note, name: '手写纸条', afterBlueprintId: undefined, afterBlueprintInputs: undefined });
  assert.deepEqual(line.actions.find(item => item.kind === 'visual')?.afterBlueprintInputs, values);
});

test('Godot 断点按原始下标区分同图不同对象，普通调用、场景入口和效果内部不冒充本句指令', () => {
  const { project, graphId, line, selection, request } = parameterFixture();
  bindObjectEvent(project, { ...request(0), graphId, inputs: { amount: 2 } });
  bindObjectEvent(project, { ...request(2), graphId, inputs: { amount: 0, flag: false, hint: '' } });
  const nested = { kind: 'hideVisual', instanceId: 'letter', afterBlueprintId: graphId } as const;
  project.effects.push({ id: 'hide_letter', name: '收信', commands: [], actions: [nested] });
  project.scenes[0].entryActions = [nested];
  line.actions.splice(1, 0, { kind: 'effect', effectId: 'hide_letter' });
  line.actions.push({ kind: 'blueprint', blueprintId: graphId });
  const { book, diagnostics } = compileGodotStory(project, {}, 'origin');
  assert.deepEqual(diagnostics, []);
  const calls = book.nodes[selection.nodeId]?.lines?.[0].actions.filter(item => item.kind === 'blueprint');
  const first = { ...selection, actionIndex: 0 }, second = { ...selection, actionIndex: 3 };
  assert.deepEqual(calls?.map(call => 'objectEvent' in call ? call.objectEvent : undefined), [first, undefined, second, undefined]);
  const frame = { id: 3, graphId, objectEvent: second };
  const source = objectEventTraceSource(project, frame);
  assert.ok(source);
  assert.match(source.label, /纸条/);
  assert.deepEqual(objectEventTraceInputs(project, source).map(input => [input.label, input.override]), [['0', true], ['否', true], ['空文字', true]]);
  const actor = objectEventTraceSource(project, { ...frame, objectEvent: first });
  assert.ok(actor);
  assert.deepEqual(objectEventTraceInputs(project, actor).map(input => input.override), [true, false, false]);
  const view = blueprintTraceView(project);
  assert.match(view.searchable({ kind: 'node', sequence: 1, time: 0, stack: [frame, { id: 4, parentId: 3, graphId: 'child' }] }), /纸条/);
  assert.equal(objectEventTraceSource(project, { ...frame, graphId: 'gone' }), undefined);
  assert.equal(objectEventTraceSource(project, { ...frame, parentId: 2 }), undefined);
  const edited = structuredClone(project), target = passageOf(edited).lines[0];
  assert.deepEqual(currentObjectEventLocation(project, edited, frame), second);
  target.speakerId = undefined;
  assert.equal(currentObjectEventLocation(project, edited, frame), undefined);
  target.speakerId = line.speakerId;
  target.actions.shift();
  assert.equal(currentObjectEventLocation(project, edited, frame), undefined);
});

test('绑定校验实际参数，必填、过期接口和无效资源均不破坏原绑定', () => {
  const { project, graph, graphId, request, line } = parameterFixture();
  graph.exposedInputs.push({ ...blueprintPin('who', '调查人', 'input', 'character'), required: true });
  assert.ok(objectEventBlueprintCandidate(graph));
  assert.ok(!storyEventBlueprintCandidate(graph));
  const oldPins = structuredClone(graph.exposedInputs);
  graph.exposedInputs[0].name = '奖励分数';
  const before = structuredClone(project);
  const invalid: Record<string, BlueprintValue>[] = [{}, { who: '' }, { who: 'gone' }, { who: 'traveler', amount: '0' }, { who: 'traveler', amount: Infinity }, { who: 'traveler', unused: true }];
  for (const inputs of invalid) {
    assert.throws(() => bindObjectEvent(project, { ...request(2), graphId, inputs }), /调查人|奖励分数|移除/);
    assert.deepEqual(project, before);
  }
  const inputs = { who: 'traveler', amount: 5 };
  assert.throws(() => bindObjectEvent(project, { ...request(2), graphId, inputs, expectedPins: oldPins }), /参数已改变/);
  assert.deepEqual(project, before);
  bindObjectEvent(project, { ...request(2), graphId, inputs });
  graph.exposedInputs[0].dataType = 'boolean';
  const issue = validateProject(project).find(item => item.lineId === line.id && item.message.includes('对象事件'));
  assert.match(issue?.message ?? '', /奖励分数.*开关/);
});

test('参数控制的分支仅在实际调用依赖页面时阻止绑定', () => {
  const { project, graphs, request } = fixture();
  const graph = createBlueprintGraph('function', '根据开关执行');
  graphs[0].requiredCapabilities = ['page'];
  const condition = blueprintNodeDefaults('getInput'), branch = blueprintNodeDefaults('branch');
  graph.exposedInputs.push(blueprintPin('open', '打开页面', 'input', 'boolean', true));
  condition.properties.inputId = 'open';
  condition.pins[0].dataType = 'boolean';
  const call = { ...blueprintNodeDefaults('callFunction'), properties: { graphId: graphs[0].id }, pins: callablePins(graphs[0]) };
  graph.nodes.push(condition, branch, call);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', branch.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, condition.id, 'value', branch.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'true', call.id, 'exec_in'), undefined);
  project.blueprints.push(graph);
  assert.match(storyEventBlueprintProblem(project, graph) ?? '', /页面事件/);
  assert.equal(storyEventBlueprintProblem(project, graph, { open: false }), undefined);
  bindObjectEvent(project, { ...request(2), graphId: graph.id, inputs: { open: false } });
  const before = structuredClone(project);
  assert.throws(() => bindObjectEvent(project, { ...request(2), graphId: graph.id, inputs: undefined }), /页面事件/);
  assert.deepEqual(project, before);
});

test('更改蓝图接口前能看见对象事件，改名保留值，确认删除才清理参数', () => {
  const { project, graphId, line, request, selection } = parameterFixture();
  bindObjectEvent(project, { ...request(2), graphId, inputs: { flag: false } });
  const note = line.actions[2];
  assert.ok(note.kind === 'visual');
  applyBlueprintInterfaceChange(project, graphId, { kind: 'update', direction: 'input', pinId: 'flag', patch: { name: '点亮' } });
  assert.deepEqual(note.afterBlueprintInputs, { flag: false });
  const change = { kind: 'remove', direction: 'input', pinId: 'flag' } as const;
  const plan = inspectBlueprintInterfaceChange(project, graphId, change);
  assert.equal(plan.requiresConfirmation, true);
  assert.deepEqual(plan.impacts.find(item => item.kind === 'removedValue')?.location, { kind: 'story', ...selection, actionIndex: 2 });
  assert.throws(() => applyBlueprintInterfaceChange(project, graphId, change), /查看最新影响/);
  applyBlueprintInterfaceChange(project, graphId, change, plan.confirmationKey);
  assert.equal(note.afterBlueprintId, graphId);
  assert.ok(!Object.hasOwn(note, 'afterBlueprintInputs'));
});

test('同值的文字和素材按参数类型分别重写，参数只在目标蓝图内改名', () => {
  const { project, graph, graphId, request, graphs } = parameterFixture();
  for (const target of graphs) target.exposedInputs.push(blueprintPin('art', '封面', 'input', 'asset'));
  bindObjectEvent(project, { ...request(0), graphId: graphs[1].id, inputs: { art: 'portrait' } });
  bindObjectEvent(project, { ...request(2), graphId, inputs: { art: 'portrait', hint: 'portrait' } });
  const rewritten = rewriteScopedProjectIdentity(project, { kind: 'asset', id: 'portrait' }, 'new_art');
  const renamed = rewriteScopedProjectIdentity(rewritten, { kind: 'graphInput', id: 'art', owner: { kind: 'graph', id: graph.id } }, 'cover');
  const actions = passageOf(renamed).lines[0].actions;
  assert.deepEqual(actions.find(item => item.kind === 'show')?.afterBlueprintInputs, { art: 'new_art' });
  assert.deepEqual(actions.find(item => item.kind === 'visual')?.afterBlueprintInputs, { cover: 'new_art', hint: 'portrait' });
});

test('一次恢复所有默认值可撤销，重选不丢参数，换图或解绑不残留', () => {
  const { project, graphId, request, line, graphs } = parameterFixture();
  const inputs = { amount: 2, flag: false };
  bindObjectEvent(project, { ...request(2), graphId, inputs });
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  history.commit('恢复对象事件默认参数', draft => { bindObjectEvent(draft, { ...request(2), graphId, inputs: undefined }); }, { separate: true });
  const read = () => passageOf(history.project).lines[0].actions.find(item => item.kind === 'visual')?.afterBlueprintInputs;
  assert.equal(read(), undefined);
  history.undo();
  assert.deepEqual(read(), inputs);
  history.redo();
  assert.equal(read(), undefined);
  const note = line.actions[2];
  assert.ok(note.kind === 'visual');
  bindObjectEvent(project, { ...request(2), graphId });
  assert.deepEqual(note.afterBlueprintInputs, inputs);
  const stale = request(2);
  bindObjectEvent(project, { ...request(2), graphId: graphs[1].id });
  assert.equal(note.afterBlueprintInputs, undefined);
  assert.throws(() => bindObjectEvent(project, { ...stale, graphId, inputs }), /已改变/);
  bindObjectEvent(project, { ...request(2), graphId, inputs });
  unbindObjectEvent(project, request(2));
  assert.equal(note.afterBlueprintInputs, undefined);
  assert.equal(actionSchema.safeParse({ ...note, afterBlueprintInputs: inputs }).success, false);
});

test('对象事件只触发于本条指令后，原动画与后文的顺序、来源和运行快照保持独立', () => {
  const { project, line, selection, request, graphs, portrait } = fixture();
  assert.match(objectEventLabel(project, line, portrait, 0), /旅人.*第 2 个/);
  for (const [position, graph] of graphs.entries()) bindObjectEvent(project, { ...request(position * 2), graphId: graph.id });
  const before = structuredClone(line.actions);
  assert.deepEqual([0, 1, 2, 3].map(count => linePreviewSnapshot(project, selection, count).context.variables.clues), [0, 3, 3, 8]);
  const expanded = expandStageActions(project, line.actions);
  assert.deepEqual(expanded.problems, []);
  assert.deepEqual(expanded.actions.map(action => action.kind), ['show', 'blueprint', 'pause', 'visual', 'blueprint']);
  assert.deepEqual(expanded.actions.flatMap(expandObjectEvent), expanded.actions);
  assert.deepEqual(line.actions.flatMap(action => expandStageAction(project, action)), expanded.actions);
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  const { book, diagnostics } = compileGodotStory(project, {}, 'events');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(Object.keys(book.programs).sort(), graphs.map(graph => graph.id).sort());
  assert.deepEqual(book.nodes[selection.nodeId]?.lines?.[0].actions.map(action => action.kind), ['show', 'blueprint', 'pause', 'visual', 'blueprint']);
  assert.deepEqual(line.actions, before);
});

test('首次使用才升级格式，引用可定位、可改名，保存和复杂演出文本往返保留绑定', () => {
  const { project, line, selection, graphs, request } = fixture();
  assert.ok(pageAndBindingFormat(project) < objectActionEventProjectFormat);
  const graphId = bindObjectEvent(project, { ...request(2), graphId: graphs[0].id });
  assert.equal(project.schemaVersion, 51);
  const outdated = { ...project, schemaVersion: 50 as const };
  assert.throws(() => parseProject(outdated), UnsupportedProjectFormatError);
  assert.equal(projectDraftSchema.safeParse(outdated).success, false);
  assert.equal(withAuthorWorkflowFormat(outdated).schemaVersion, 51);
  const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const parsed = applyTextScript(restored, projectToText(restored));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(passageOf(parsed.project).lines[0].actions, passageOf(restored).lines[0].actions);
  assert.equal(passageOf(parsed.project).lines[0].actions.find(action => action.kind === 'visual')?.afterBlueprintId, graphId);
  assert.deepEqual(blueprintUsages(restored, graphId).map(usage => usage.location), [{ kind: 'story', ...selection, actionIndex: 2 }]);
  const target = { kind: 'graph' as const, id: graphId };
  assert.equal(scopedReferenceUses(restored, target).filter(item => item.path.at(-1) === 'afterBlueprintId').length, 1);
  const rewritten = rewriteScopedProjectIdentity(restored, target, 'record_note');
  assert.equal(passageOf(rewritten).lines[0].actions.find(action => action.kind === 'visual')?.afterBlueprintId, 'record_note');
});

test('简单指令的文本事件紧跟原指令，可封装、可局部解绑，不可单独悬空或重复', () => {
  const { project, passage, line, request, graphs } = fixture();
  line.actions = [{ kind: 'hideVisual', instanceId: 'note' }];
  bindObjectEvent(project, { ...request(0), graphId: graphs[0].id });
  const rows = linePerformanceText(project, passage, line);
  assert.equal(rows.length, 2);
  assert.match(rows[1], /^@对象事件：记录线索 3【/);
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(passageOf(parsed.project).lines[0].actions, line.actions);
  assert.ok(applyTextScript(project, source.replace(rows[0], '')).issues.some(issue => issue.message.includes('对象事件')));
  assert.ok(applyTextScript(project, source.replace(rows[1], rows[1] + '\n' + rows[1])).issues.some(issue => issue.message.includes('对象事件')));
  const wrapped = blueprintFromPerformance(project, performanceFromText(project, rows.join('\n')));
  assert.deepEqual(wrapped.nodes.map(node => node.type), ['event', 'savedAction', 'callFunction']);
  assert.equal(wrapped.nodes[2].properties.graphId, graphs[0].id);
  project.scriptText = currentScriptText(source);
  const changed = stageEditedProject(project, draft => unbindObjectEvent(draft, request(0)));
  assert.ok(changed);
  assert.ok(!changed.source.includes('@对象事件'));
  assert.ok(changed.source.includes(rows[0]));
  assert.equal(changed.project.blueprints.length, project.blueprints.length);
});

test('简洁媒体指令和对象事件分别保留两行，图片指令不会被事件遮掉', () => {
  const { project, line, graphs, request, passage } = fixture();
  line.actions = [createMediaVisual('text', '下一班车')];
  bindObjectEvent(project, { ...request(0), graphId: graphs[0].id });
  assert.ok(line.actions[0].kind === 'visual' && isSimpleMediaVisual(line.actions[0]));
  const rows = linePerformanceText(project, passage, line);
  assert.equal(rows.length, 2);
  assert.match(rows[0], /下一班车/);
  assert.match(rows[1], /^@对象事件/);
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(passageOf(parsed.project).lines[0].actions, line.actions);
});

test('修改舞台指令保留本次绑定，另一道具、另一角色实例和重新出场各自独立', () => {
  const { project, line, selection, request, graphs } = fixture();
  const note = createMediaVisual('text', '旧内容', { instanceId: 'note' });
  const motion: StageAction = { kind: 'playActorMotion', characterId: 'traveler', wait: false, motion: { source: 'inline', duration: 1, curves: {} } };
  for (const source of [note, { kind: 'hideVisual' as const, instanceId: 'note' }, motion]) {
    line.actions = [structuredClone(source)];
    const graphId = bindObjectEvent(project, { ...request(0), graphId: graphs[0].id });
    const other = { ...source, instanceId: source.kind === 'playActorMotion' ? '2' : 'other' };
    setStageAction(project, selection, other);
    const updated = source.kind === 'visual' ? { ...source, text: '新内容' } : { ...source, wait: true };
    setStageAction(project, selection, updated);
    assert.deepEqual(line.actions, [{ ...updated, afterBlueprintId: graphId }, other]);
  }
  line.actions = [structuredClone(note), { kind: 'hideVisual', instanceId: 'note' }];
  bindObjectEvent(project, { ...request(0), graphId: graphs[0].id });
  setStageAction(project, selection, note);
  assert.deepEqual(line.actions.flatMap(expandObjectEvent).map(item => item.kind), ['visual', 'blueprint', 'hideVisual', 'visual']);
});

test('编辑角色入场中途的姿势后，事件仍遵守原有等待设置且只调用一次', () => {
  for (const wait of [true, false]) {
    const { project, line, selection, graphs, request } = fixture();
    line.actions = [{ kind: 'show', characterId: 'traveler', expressionId: 'normal', x: .5, y: 1, layer: 10, scale: 1, transition: 'dissolve', duration: 2, wait }];
    const graphId = bindObjectEvent(project, { ...request(0), graphId: graphs[0].id });
    moveStageActor(project, selection, 'traveler', { x: .7 }, 1000);
    const parsed = applyTextScript(project, projectToText(project));
    assert.deepEqual(parsed.issues, []);
    const actions = passageOf(parsed.project).lines[0].actions.flatMap(expandObjectEvent);
    assert.equal(actions.length, 2);
    assert.ok(actions[0].kind === 'show' && actions[0].wait === wait);
    assert.deepEqual(actions[1], { kind: 'blueprint', blueprintId: graphId });
    const preview = linePreviewSnapshot(parsed.project, selection);
    const plan = linePlaybackPlan(preview.before, preview.actions, parsed.project);
    assert.equal(plan.dialogueAt, wait ? 2000 : 0);
    assert.equal(sampleLinePlayback(preview.before, plan, 1000).state.actors.get('traveler')?.x, .7);
  }
});

test('新建与绑定同一次撤销，过期对象、无效蓝图和无关指令不会产生部分修改', () => {
  const { project, line, graphs, request } = fixture();
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const selected = request(0);
  history.commit('新建对象事件', draft => { bindObjectEvent(draft, selected); }, { separate: true });
  assert.equal(history.project.blueprints.length, project.blueprints.length + 1);
  const edited = history.project;
  history.undo();
  assert.equal(history.project, project);
  history.redo();
  assert.equal(history.project, edited);
  graphs[0].requiredCapabilities = ['page'];
  const before = structuredClone(project);
  assert.throws(() => bindObjectEvent(project, { ...selected, graphId: graphs[0].id }), /独立执行/);
  assert.throws(() => bindObjectEvent(project, { ...selected, expectedSpeakerId: 'other' }), /已改变/);
  assert.throws(() => bindObjectEvent(project, request(1)), /已改变/);
  assert.deepEqual(project, before);
  bindObjectEvent(project, { ...selected, graphId: graphs[1].id });
  assert.throws(() => unbindObjectEvent(project, selected), /已改变/);
  project.blueprints.pop();
  assert.ok(validateProject(project).some(issue => issue.lineId === line.id && issue.message.includes('对象事件')));
  unbindObjectEvent(project, request(0));
  assert.deepEqual(line.actions, passageOf(before).lines[0].actions);
});

test('隐藏、移动和角色动画也能触发，事件计入执行步数上限，轨道内拒绝嵌套事件', () => {
  const { project, portrait } = fixture();
  const commands: StageAction[] = [
    portrait, { kind: 'hide', characterId: 'traveler', transition: 'none' },
    { kind: 'hideVisual', instanceId: 'note' }, createVisualObject('text'),
    { kind: 'playActorMotion', characterId: 'traveler', wait: false, motion: { source: 'preset', id: 'jump' } },
    { kind: 'animate', characterId: 'traveler', wait: true, repeat: false, keyframes: [{ x: .6, y: .5, rotation: 0, scale: 1, opacity: 1, duration: 1, easing: 'linear' }] },
  ];
  for (const command of commands) {
    const action = actionSchema.parse({ ...command, afterBlueprintId: 'mark' });
    assert.ok(isObjectEventAction(action));
    assert.equal(action.afterBlueprintId, 'mark');
    assert.deepEqual(expandObjectEvent(action)[1], { kind: 'blueprint', blueprintId: 'mark' });
  }
  const owner = { ...portrait, afterBlueprintId: 'mark' };
  const limited = expandStageActions(project, [...Array<StageAction>(1023).fill({ kind: 'pause', seconds: 0 }), owner]);
  assert.equal(limited.actions.length, 1023);
  assert.match(limited.problems[0], /1024/);
  assert.equal(actionSchema.safeParse({ kind: 'linePerformance', id: 'sheet', name: '演出', waitForEnd: false,
    tracks: [{ id: 'track', name: '角色', kind: 'actor' }], cues: [{ id: 'cue', trackId: 'track', at: 0, action: owner }] }).success, false);
});
