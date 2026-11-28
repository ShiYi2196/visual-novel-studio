import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type UiComponent } from '../src/core/model';
import { uiControllerActionLabel, uiControllerChoices, uiControllerRouteKey, uiControllerStageAssignment, uiControllerTargetMatches, resolveUiControllerPage } from '../src/core/ui-controller-routes';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';

function component(id: string, fields: Partial<UiComponent> = {}): UiComponent {
  return { id, page: 'say', kind: 'text', text: id, x: .2, y: .2, width: .4, height: .3, ...fields };
}

function owner(id: string, page: UiComponent['page'], ...routes: UiControllerRoute[]): UiComponent {
  return component(id, { page, kind: 'panel', objectRoot: true, controller: { version: 1, routes } });
}

test('page choices advertise system roles only for their own pages and match typed parameters', () => {
  const project = createProject('页面控制器');
  project.ui.disabledPages = ['gallery'];
  project.variables.push(
    { id: 'amount', name: '进度', type: 'number', initial: .3, persistent: false },
    { id: 'note', name: '记录', type: 'string', source: 'historyDialogue', initial: '台词', persistent: false },
    { id: 'photo', name: '照片', type: 'asset', initial: '', persistent: false },
  );
  const keys = (page: UiComponent['page']) => uiControllerChoices(project, page).map(choice => choice.key);
  const say = keys('say');
  assert.ok(say.includes('text:dialogue'));
  assert.ok(say.includes('stage'));
  assert.ok(say.includes('input:amount'));
  assert.ok(say.includes('display:value:amount'));
  assert.ok(say.includes('display:text:note'));
  assert.ok(say.includes('display:asset:photo'));
  assert.ok(!say.includes('input:note'));
  assert.ok(!say.includes('preference:musicVolume'));
  assert.ok(!say.includes('action:gallery'));
  assert.ok(!say.includes('action:confirmYes'));
  assert.ok(!say.includes('view:choiceList'));
  assert.ok(keys('choice').includes('view:choiceList'));
  assert.ok(keys('messageBox').includes('action:confirmYes'));
  assert.ok(keys('messageBox').includes('action:confirmNo'));
  assert.ok(keys('messageBox').includes('text:confirmation'));
  assert.ok(!keys('messageBox').includes('view:messageBox'));
  assert.ok(keys('preferences').includes('preference:musicVolume'));
  assert.equal(uiControllerRouteKey({ kind: 'text', binding: 'dialogue', targetId: 'other' }), 'text:dialogue');
});

test('native dialogue moves to the configured text without mutating or removing the previous object', () => {
  const project = createProject('页面控制器');
  const previous = component('old_words', { binding: 'dialogue', text: '' });
  const words = component('new_words', { objectId: 'words', x: 0, y: 0, width: 1, height: 1 });
  const parent = component('words', { kind: 'panel', objectRoot: true });
  const controller = owner('control', 'say', { kind: 'text', binding: 'dialogue', targetId: words.id });
  const original = [controller, previous, parent, words];
  const saved = structuredClone(original);
  const resolved = resolveUiControllerPage(project, original);
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.components[1].binding, undefined);
  assert.equal(resolved.components[3].binding, 'dialogue');
  assert.equal(resolved.components[3].objectId, parent.id);
  assert.deepEqual(original, saved);
  assert.deepEqual(resolveUiControllerPage(project, [previous, parent, words]).components, [previous, parent, words]);
});

test('controller can target components on its own object without making the object a target', () => {
  const project = createProject('页面控制器');
  const words = component('words', { objectId: 'control', x: 0, y: 0, width: 1, height: 1 });
  const button = component('button', { kind: 'button', objectId: 'control' });
  const controller = owner('control', 'say', { kind: 'text', binding: 'dialogue', targetId: words.id }, { kind: 'action', action: 'history', targetId: button.id });
  const components = [controller, words, button];
  assert.ok(uiControllerTargetMatches(project, controller.controller!.routes[0], words, components));
  assert.ok(uiControllerTargetMatches(project, controller.controller!.routes[1], button, components));
  const resolved = resolveUiControllerPage(project, components);
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.components[1].binding, 'dialogue');
  assert.equal(resolved.components[2].action, 'history');
  project.variables.push({ id: 'shown', name: '显示', type: 'boolean', initial: true, persistent: false });
  const self = owner('control', 'say', { kind: 'display', property: 'visible', parameterId: 'shown', targetId: controller.id });
  assert.match(resolveUiControllerPage(project, [self]).problems[0].message, /不能将自身所在的空对象作为目标/);
});

test('same system role or target property rejects competing routes without selecting a winner', () => {
  const project = createProject('页面控制器');
  project.variables.push({ id: 'caption', name: '字幕', type: 'string', initial: '字幕', persistent: false });
  const first = component('first', { binding: 'speaker' }), second = component('second');
  const control = owner('control', 'say', { kind: 'text', binding: 'speaker', targetId: first.id });
  const other = owner('other', 'say', { kind: 'text', binding: 'speaker', targetId: second.id }, { kind: 'display', property: 'text', parameterId: 'caption', targetId: second.id });
  const original = [first, second, control, other];
  const resolved = resolveUiControllerPage(project, original);
  assert.deepEqual(resolved.components, original);
  assert.deepEqual(new Set(resolved.problems.map(problem => `${problem.ownerId}:${problem.routeIndex}`)), new Set(['control:0', 'other:0', 'other:1']));
  assert.ok(resolved.problems.some(problem => problem.message.includes('系统角色')));
  assert.ok(resolved.problems.some(problem => problem.message.includes('目标属性')));
});

test('simple static button defaults may be overridden; direct property and parameterized action settings are not lost', () => {
  const project = createProject('页面控制器');
  const button = component('button', { kind: 'button', action: 'return', page: 'main' });
  const existingAction = component('existing', { kind: 'button', action: 'blueprint', blueprintId: 'existing_graph', page: 'main' });
  const text = component('heading', { page: 'main', propertyControls: { text: { mode: 'follow', parameterId: 'title' } } });
  const controller = owner('control', 'main',
    { kind: 'action', action: 'quit', targetId: button.id },
    { kind: 'action', action: 'quit', targetId: existingAction.id },
    { kind: 'text', binding: 'title', targetId: text.id },
  );
  const components = [controller, button, existingAction, text];
  assert.ok(uiControllerTargetMatches(project, controller.controller!.routes[2], text, components));
  const resolved = resolveUiControllerPage(project, components);
  assert.deepEqual(resolved.problems.map(problem => problem.routeIndex), [1, 2]);
  assert.equal(resolved.components[1].action, 'quit');
  assert.equal(resolved.components[2], existingAction);
  assert.equal(resolved.components[3], text);
  assert.equal(button.action, 'return');
});

test('controller click routes own callable blueprints and fixed settings independent of button defaults', () => {
  const project = createProject('页面控制器');
  const graph = createBlueprintGraph('function', '开始演出');
  const required = createBlueprintGraph('function', '需要实参');
  required.exposedInputs.push({ id: 'count', name: '数量', direction: 'input', dataType: 'number', required: true });
  const eventOnly = { ...createBlueprintGraph('ui', '只有页面事件'), nodes: [] };
  const timeline = { ...createBlueprintGraph('effect', '时间轴预设'), timelineComponent: true };
  project.blueprints.push(graph, required, eventOnly, timeline);
  project.characters.push({ id: 'hero', name: '小雨', color: '#ffffff', expressions: [] });
  const graphButton = component('play', { page: 'main', kind: 'button', action: 'return', preference: 'fullscreen', preferenceValue: true });
  const preferenceButton = component('volume', { page: 'main', kind: 'button', blueprintId: graph.id });
  const play = { kind: 'action', action: 'blueprint', blueprintId: graph.id, targetId: graphButton.id } as const;
  const volume = { kind: 'action', action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: .37, characterId: 'hero', targetId: preferenceButton.id } as const;
  const choices = uiControllerChoices(project, 'main');
  assert.deepEqual(choices.filter(choice => choice.route.kind === 'action' && choice.route.action === 'blueprint').map(choice => choice.key), [uiControllerRouteKey(play)]);
  assert.ok(choices.some(choice => choice.key === uiControllerRouteKey({ ...volume, preferenceValue: 0 })));
  assert.notEqual(uiControllerRouteKey(volume), uiControllerRouteKey({ ...volume, preferenceValue: .5 }));
  assert.notEqual(uiControllerRouteKey(volume), uiControllerRouteKey({ ...volume, characterId: undefined }));
  assert.match(uiControllerActionLabel(project, volume), /小雨.*37%/);
  const controller = owner('control', 'main', play, volume);
  const components = [controller, graphButton, preferenceButton];
  const saved = structuredClone(components);
  const resolved = resolveUiControllerPage(project, components);
  assert.deepEqual(resolved.problems, []);
  const [, playProjection, volumeProjection] = resolved.components;
  assert.equal(playProjection.action, 'blueprint');
  assert.equal(playProjection.blueprintId, graph.id);
  assert.ok(!('preference' in playProjection));
  assert.equal(volumeProjection.action, 'setPlayerPreference');
  assert.equal(volumeProjection.preference, 'characterVolume');
  assert.equal(volumeProjection.preferenceCharacterId, 'hero');
  assert.equal(volumeProjection.preferenceValue, .37);
  assert.ok(!('blueprintId' in volumeProjection));
  assert.deepEqual(components, saved);
  for (const [blueprintId, message] of [['missing', /已不存在/], [required.id, /必填输入/], [eventOnly.id, /事件开始节点/], [timeline.id, /时间轴预设/]] as const) {
    assert.match(resolveUiControllerPage(project, [owner('control', 'main', { ...play, blueprintId }), graphButton]).problems[0].message, message);
  }
  assert.match(resolveUiControllerPage(project, [owner('control', 'main', { ...volume, characterId: 'deleted' }), preferenceButton]).problems[0].message, /角色音量目标/);
  assert.match(resolveUiControllerPage(project, [owner('control', 'main', { ...volume, preferenceValue: 2 }), preferenceButton]).problems[0].message, /有效的玩家设置和固定值/);
});

test('direct parameterized button actions allow equivalent routing but reject different graph, character or fixed value', () => {
  const project = createProject('页面控制器');
  const graph = createBlueprintGraph('function', '既有蓝图'), another = createBlueprintGraph('function', '另一个蓝图');
  project.blueprints.push(graph, another);
  project.characters.push({ id: 'hero', name: '小雨', color: '#ffffff', expressions: [] });
  const button = component('button', { kind: 'button', page: 'main', action: 'blueprint', blueprintId: graph.id });
  const sliderPreset = component('volume', { kind: 'button', page: 'main', action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: .2, preferenceCharacterId: 'hero' });
  const play = { kind: 'action', action: 'blueprint', blueprintId: graph.id, targetId: button.id } as const;
  const set = { kind: 'action', action: 'setPlayerPreference', preference: 'characterVolume', preferenceValue: .2, characterId: 'hero', targetId: sliderPreset.id } as const;
  assert.deepEqual(resolveUiControllerPage(project, [owner('control', 'main', play, set), button, sliderPreset]).problems, []);
  for (const route of [{ ...play, blueprintId: another.id }, { ...set, preferenceValue: .5 }, { ...set, characterId: undefined }]) {
    const result = resolveUiControllerPage(project, [owner('control', 'main', route), button, sliderPreset]);
    assert.match(result.problems[0].message, /不同的带参数点击操作/);
    assert.equal(result.components[1], button);
    assert.equal(result.components[2], sliderPreset);
  }
});

test('input routing can be moved between unbound components while old targets remain inert', () => {
  const project = createProject('页面控制器');
  project.variables.push(
    { id: 'alias', name: '署名', type: 'string', initial: '玩家', persistent: false },
    { id: 'amount', name: '数量', type: 'number', initial: 1, persistent: false },
  );
  let controller = owner('control', 'say', { kind: 'input', parameterId: 'alias', targetId: 'input_a' });
  const inputObject = component('input_box', { objectRoot: true, kind: 'panel' });
  const first = component('input_a', { kind: 'preference', objectId: inputObject.id, input: { maxLength: 60 }, nativeSlot: 'extra' });
  const second = component('input_b', { kind: 'preferenceChoice', objectId: inputObject.id });
  const existing = component('counter', { kind: 'preference', parameterId: 'amount' });
  const current = () => resolveUiControllerPage(project, [controller, inputObject, first, second, existing]);
  const initial = current();
  assert.deepEqual(initial.problems, []);
  assert.equal(initial.components[2].parameterId, 'alias');
  assert.equal(initial.components[2].input?.maxLength, 60);
  assert.equal(initial.components[3].kind, 'panel');
  assert.equal(initial.components[3].nativeSlot, undefined);
  controller = owner('control', 'say', { kind: 'input', parameterId: 'alias', targetId: second.id }, { kind: 'input', parameterId: 'alias', targetId: existing.id });
  const reassigned = current();
  assert.match(reassigned.problems[0].message, /已有直接变量绑定/);
  assert.equal(reassigned.components[2].kind, 'panel');
  assert.equal(reassigned.components[3].parameterId, 'alias');
  assert.equal(first.kind, 'preference');
  assert.equal(first.parameterId, undefined);
  assert.equal(reassigned.components[4], existing);
  assert.equal(resolveUiControllerPage(project, [inputObject, first]).components[1].kind, 'panel');
});

test('preference routing chooses the correct player setting and keeps disabled native placeholders out of input', () => {
  const project = createProject('页面控制器');
  project.characters.push({ id: 'voice', name: '白灯', color: '#ffffff', expressions: [] });
  const inputObject = component('input_box', { page: 'preferences', kind: 'panel', objectRoot: true });
  const value = component('gain', { page: 'preferences', objectId: inputObject.id, kind: 'preference', controlRange: { min: 0, max: 50, step: 1 } });
  const controller = owner('control', 'preferences', { kind: 'preference', preference: 'characterVolume', characterId: 'voice', targetId: value.id });
  const resolved = resolveUiControllerPage(project, [controller, inputObject, value]);
  assert.deepEqual(resolved.problems, []);
  assert.equal(resolved.components[2].preference, 'characterVolume');
  assert.equal(resolved.components[2].preferenceCharacterId, 'voice');
  assert.equal(resolved.components[2].nativeSlot, 'preferences:characterVolume');
  assert.equal(resolved.components[2].controlRange, undefined);
  assert.ok(!uiControllerTargetMatches(project, { kind: 'preference', preference: 'fullscreen' }, value, [inputObject, value]));
  assert.ok(!uiControllerTargetMatches(project, { kind: 'preference', preference: 'characterVolume', characterId: 'missing' }, value, [inputObject, value]));
});

test('unconnected input projects to an inert panel without discarding authored settings', () => {
  const project = createProject('页面控制器');
  const object = component('input_box', { kind: 'panel', objectRoot: true });
  const input = component('input', {
    kind: 'preference', objectId: object.id, nativeSlot: 'extra', x: .14, y: .23, width: .51, height: .32,
    controlRange: { min: 0, max: 10, step: 1 }, slider: { showLabel: false },
    selector: { options: [{ label: '一', value: 1 }] }, input: { maxLength: 30 }, readOnly: true,
    propertyControls: { numberValue: { mode: 'follow', parameterId: 'number' }, visible: { mode: 'follow', parameterId: 'shown' } },
  });
  const before = structuredClone(input);
  const { components, problems } = resolveUiControllerPage(project, [object, input]);
  const panel = components[1];
  assert.deepEqual(problems, []);
  assert.equal(panel.kind, 'panel');
  assert.equal(panel.nativeSlot, undefined);
  for (const key of ['controlRange', 'selector', 'slider', 'input', 'readOnly']) assert.ok(!Object.hasOwn(panel, key), key);
  assert.deepEqual(panel.propertyControls, { visible: input.propertyControls?.visible });
  assert.deepEqual([panel.objectId, panel.x, panel.y, panel.width, panel.height], [object.id, .14, .23, .51, .32]);
  assert.deepEqual(input, before);
});

test('display routing follows correct fields and repeated data does not leak outside its record', () => {
  const project = createProject('页面控制器');
  project.variables.push(
    { id: 'caption', name: '文字', type: 'string', initial: '字幕', persistent: false },
    { id: 'fill', name: '进度', type: 'number', initial: .25, persistent: false },
    { id: 'shown', name: '可见', type: 'boolean', initial: true, persistent: false },
    { id: 'clip', name: '视频', type: 'asset', assetKind: 'video', initial: '', persistent: false },
    { id: 'record', name: '记录', type: 'string', source: 'historyDialogue', initial: '对白', persistent: false },
  );
  const label = component('label'), fill = component('progress', { kind: 'progress' }), video = component('video', { kind: 'video' });
  const list = component('list', { kind: 'panel' }), row = component('row', { kind: 'panel', parentId: list.id, repeat: { source: 'history' } });
  const record = component('record_words', { parentId: row.id }), outside = component('outside');
  const controller = owner('control', 'say',
    { kind: 'display', property: 'text', parameterId: 'caption', targetId: label.id },
    { kind: 'display', property: 'value', parameterId: 'fill', targetId: fill.id },
    { kind: 'display', property: 'visible', parameterId: 'shown', targetId: fill.id },
    { kind: 'display', property: 'asset', parameterId: 'clip', targetId: video.id },
    { kind: 'display', property: 'text', parameterId: 'record', targetId: record.id },
    { kind: 'display', property: 'text', parameterId: 'record', targetId: outside.id },
  );
  const resolved = resolveUiControllerPage(project, [controller, label, fill, video, list, row, record, outside]);
  assert.deepEqual(resolved.problems.map(problem => problem.routeIndex), [5]);
  assert.deepEqual(resolved.components[1].propertyControls, { text: { mode: 'follow', parameterId: 'caption' } });
  assert.deepEqual(resolved.components[2].propertyControls, { value: { mode: 'follow', parameterId: 'fill' }, visible: { mode: 'follow', parameterId: 'shown' } });
  assert.equal(resolved.components[3].assetParameterId, 'clip');
  assert.equal(resolved.components[6].propertyControls?.text.parameterId, 'record');
  assert.equal(resolved.components[7], outside);
});

test('system region accepts ordinary panels and same-kind old hosts, not duplicate or repeated hosts', () => {
  const project = createProject('页面控制器');
  const panel = component('panel', { page: 'choice', kind: 'panel', list: { itemHeight: 80 }, style: { background: '#112233' } });
  const previous = component('previous', { page: 'choice', kind: 'choiceList', list: { itemHeight: 50 } });
  let controller = owner('control', 'choice', { kind: 'view', view: 'choiceList', targetId: panel.id });
  const resolved = resolveUiControllerPage(project, [controller, panel]);
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(resolved.components[1], { ...panel, kind: 'choiceList' });
  assert.match(resolveUiControllerPage(project, [controller, panel, previous]).problems[0].message, /请选择它作为联动目标/);
  controller = owner('control', 'choice', { kind: 'view', view: 'choiceList', targetId: previous.id });
  assert.deepEqual(resolveUiControllerPage(project, [controller, panel, previous]).problems, []);
  const repeated = component('row', { page: 'choice', kind: 'panel', parentId: panel.id, repeat: { source: 'choices' } });
  assert.match(resolveUiControllerPage(project, [controller, panel, previous, repeated]).problems[0].message, /按相同数据重复/);
  controller = owner('control', 'choice', { kind: 'view', view: 'choiceList', targetId: panel.id });
  assert.match(resolveUiControllerPage(project, [controller, panel, { ...repeated, repeat: { source: 'history' } }]).problems[0].message, /重复行.*容器/);
  const box = { ...panel, page: 'messageBox' as const };
  const confirmation = owner('confirm', 'messageBox', { kind: 'view', view: 'messageBox', targetId: box.id });
  assert.match(resolveUiControllerPage(project, [confirmation, box]).problems[0].message, /分别连接/);
});

test('projected list and other input may not compete on one object, but nested objects stay independent', () => {
  const project = createProject('页面控制器');
  project.variables.push({ id: 'amount', name: '数量', type: 'number', initial: 1, persistent: false });
  const choice = { page: 'choice' as const }, frame = component('frame', { ...choice, kind: 'panel', objectRoot: true });
  const panel = component('panel', { ...choice, kind: 'panel', objectId: frame.id });
  const button = component('button', { ...choice, kind: 'button', objectId: frame.id });
  const input = component('input', { ...choice, kind: 'preference', objectId: frame.id });
  const route = { kind: 'view', view: 'choiceList', targetId: panel.id } as const;
  const control = owner('control', 'choice', route);
  const blocked = resolveUiControllerPage(project, [control, frame, panel, button]);
  assert.match(blocked.problems[0].message, /已有接收输入/);
  assert.equal(blocked.components[2].kind, 'panel');
  const multiple = owner('control', 'choice', route, { kind: 'input', parameterId: 'amount', targetId: input.id });
  const conflicting = resolveUiControllerPage(project, [multiple, frame, panel, input]);
  assert.deepEqual(conflicting.problems.map(problem => problem.routeIndex), [0, 1]);
  assert.ok(conflicting.problems.every(problem => problem.message.includes('多份输入')));
  const nested = component('nested', { ...choice, kind: 'panel', objectRoot: true, parentId: frame.id });
  const independent = resolveUiControllerPage(project, [control, frame, panel, nested, { ...button, objectId: nested.id }]);
  assert.deepEqual(independent.problems, []);
  assert.equal(independent.components[2].kind, 'choiceList');
});

test('stage helper and page resolver share one valid stage target and reject duplicate or nonstatic assignments', () => {
  const project = createProject('页面控制器');
  const stage = component('stage', { kind: 'panel', objectRoot: true });
  const otherTarget = component('other_target', { kind: 'panel', objectRoot: true });
  const control = owner('control', 'say', { kind: 'stage', targetId: stage.id });
  const others = owner('others', 'say', { kind: 'stage', targetId: otherTarget.id });
  assert.deepEqual(uiControllerStageAssignment([control, stage]), { owner: control, targetId: stage.id });
  assert.equal(resolveUiControllerPage(project, [control, stage]).stageObjectId, stage.id);
  assert.equal(uiControllerStageAssignment([control, stage, others, otherTarget]), undefined);
  assert.equal(resolveUiControllerPage(project, [control, stage, others, otherTarget]).problems.length, 2);
  const rotated = { ...stage, layout: { version: 1, rotation: -15 } } satisfies UiComponent;
  assert.equal(uiControllerStageAssignment([control, rotated]), undefined);
  assert.match(resolveUiControllerPage(project, [control, rotated]).problems[0].message, /旋转/);
  assert.match(resolveUiControllerPage(project, [control]).problems[0].message, /目标不存在/);
  assert.match(resolveUiControllerPage(project, [control, { ...stage, page: 'main' }]).problems[0].message, /不在当前页面/);
  const self = owner('self', 'say', { kind: 'stage', targetId: 'self' });
  assert.equal(uiControllerStageAssignment([self]), undefined);
  assert.match(resolveUiControllerPage(project, [self]).problems[0].message, /其他对象/);
});
