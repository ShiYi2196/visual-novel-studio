import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { captureUiControllerLogic, mergeUiControllerLogic, parseUiControllerLogic, serializeUiControllerLogic, uiControllerDependencyKey, uiControllerLogicCandidates } from '../src/core/ui-controller-sharing';
import { uiControllerRouteLimit, uiControllerSchema, type UiController } from '../src/core/ui-controller-schema';

test('legacy controllers still parse; only true target-free declarations can become open slots', () => {
  assert.deepEqual(uiControllerSchema.parse({ version: 1, routes: [] }), { version: 1, routes: [] });
  assert.equal(uiControllerSchema.safeParse({ version: 1, routes: [], openSlots: [{ kind: 'action', action: 'quit' }] }).success, true);
  assert.equal(uiControllerSchema.safeParse({ version: 1, routes: [], openSlots: [{ kind: 'action', action: 'quit', targetId: 'button' }] }).success, false);
  assert.equal(uiControllerSchema.safeParse({ version: 1, routes: [], openSlots: [{ kind: 'action', action: 'blueprint' }] }).success, false);
  assert.equal(uiControllerSchema.safeParse({ version: 1, routes: Array.from({ length: uiControllerRouteLimit }, () => ({ kind: 'action', action: 'quit', targetId: 'button' })), openSlots: [{ kind: 'action', action: 'quit' }] }).success, false);
});

test('open slots are inert and cannot claim the native role connected elsewhere', () => {
  const project = createProject();
  const size = { x: 0, y: 0, width: .4, height: .2, text: '' };
  const open: UiComponent = { ...size, id: 'open', page: 'main', kind: 'panel', objectRoot: true, controller: { version: 1, routes: [], openSlots: [{ kind: 'text', binding: 'title' }] } };
  const active: UiComponent = { ...size, id: 'active', page: 'main', kind: 'panel', objectRoot: true, controller: { version: 1, routes: [{ kind: 'text', binding: 'title', targetId: 'label' }] } };
  const label: UiComponent = { ...size, id: 'label', page: 'main', kind: 'text', objectId: active.id };
  const { components, problems } = resolveUiControllerPage(project, [open, active, label]);
  assert.deepEqual(problems, []);
  assert.equal(components.find(item => item.id === label.id)?.binding, 'title');
});

test('logic text strips target IDs and values, requires explicit typed mapping even for equal names or IDs', () => {
  const sender = createProject(), receiver = createProject();
  sender.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0.4123, persistent: false });
  receiver.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0.1, persistent: false },
    { id: 'local_score', name: '分数', type: 'number', initial: 0.2, persistent: true },
    { id: 'other_score', name: '另一分数', type: 'number', initial: 0.3, persistent: false });
  const source: UiController = { version: 1, routes: [{ kind: 'input', parameterId: 'score', targetId: 'private_slider' }], openSlots: [{ kind: 'display', parameterId: 'score', property: 'value' }] };
  const text = serializeUiControllerLogic(captureUiControllerLogic(sender, 'main', source));
  assert.doesNotMatch(text, /targetId|private_slider|0\.4123/);
  const logic = parseUiControllerLogic('```json\n' + text + '\n```');
  assert.deepEqual(logic.dependencies, [{ kind: 'variable', id: 'score', name: '分数', scope: 'project', type: 'number' }]);
  const current: UiController = { version: 1, routes: [{ kind: 'action', action: 'quit', targetId: 'exit' }], openSlots: [{ kind: 'text', binding: 'title' }] };
  const before = structuredClone(current), key = uiControllerDependencyKey('variable', 'score');
  assert.throws(() => mergeUiControllerLogic(receiver, 'main', current, logic, new Map()), /明确选择/);
  assert.throws(() => mergeUiControllerLogic(receiver, 'main', current, logic, new Map([[key, 'local_score']])), /兼容/);
  assert.deepEqual(mergeUiControllerLogic(receiver, 'say', current, logic, new Map([[key, 'other_score']])).openSlots?.slice(1), [{ kind: 'input', parameterId: 'other_score' }, { kind: 'display', parameterId: 'other_score', property: 'value' }]);
  const result = mergeUiControllerLogic(receiver, 'main', current, logic, new Map([[key, 'other_score']]));
  assert.deepEqual(current, before);
  assert.deepEqual(result.routes, before.routes);
  assert.deepEqual(result.openSlots, [{ kind: 'text', binding: 'title' }, { kind: 'input', parameterId: 'other_score' }, { kind: 'display', parameterId: 'other_score', property: 'value' }]);
  assert.deepEqual(mergeUiControllerLogic(receiver, 'main', undefined, logic, new Map([[key, 'other_score']])).routes, []);
});

test('malformed, incomplete, or conflicting logic is rejected as a whole', () => {
  const project = createProject();
  const controller: UiController = { version: 1, routes: [], openSlots: [{ kind: 'text', binding: 'title' }] };
  const logic = captureUiControllerLogic(project, 'main', controller);
  assert.throws(() => parseUiControllerLogic('{'), /JSON/);
  assert.throws(() => parseUiControllerLogic(JSON.stringify({ ...logic, version: 2 })), /不支持/);
  assert.throws(() => parseUiControllerLogic(JSON.stringify({ ...logic, slots: [{ kind: 'input', parameterId: 'missing' }] })), /缺少部分依赖/);
  assert.throws(() => parseUiControllerLogic(JSON.stringify({ ...logic, slots: [{ kind: 'text', binding: 'title', targetId: 'label' }] })), /内容无效/);
  assert.throws(() => mergeUiControllerLogic(project, 'main', controller, logic, new Map()), /相同的系统专用槽位/);
  assert.deepEqual(controller.openSlots, [{ kind: 'text', binding: 'title' }]);
});

test('page ports require explicit matching direction and type on the receiving page', () => {
  const sender = createProject(), receiver = createProject();
  const senderId = 'sender_page', receiverId = 'receiver_page';
  sender.ui.pageInterfaces = { [senderId]: { version: 1,
    inputs: [{ id: 'shared_port', name: '本次分数', direction: 'input', dataType: 'number', required: false, defaultValue: 0.8123 }],
    outputs: [{ id: 'shared_port', name: '是否接受', direction: 'output', dataType: 'boolean', required: false, defaultValue: false }],
  } };
  receiver.ui.pageInterfaces = { [receiverId]: { version: 1,
    inputs: [
      { id: 'local_input', name: '接收分数', direction: 'input', dataType: 'number', required: false },
      { id: 'wrong_type', name: '接收描述', direction: 'input', dataType: 'string', required: false },
    ],
    outputs: [
      { id: 'local_output', name: '是否同意', direction: 'output', dataType: 'boolean', required: false },
      { id: 'wrong_direction', name: '返回分数', direction: 'output', dataType: 'number', required: false },
    ],
  }, elsewhere: sender.ui.pageInterfaces[senderId] };
  const controller: UiController = { version: 1, routes: [{ kind: 'pageInput', pageId: senderId, parameterId: 'shared_port', property: 'value', targetId: 'old_gauge' }],
    openSlots: [{ kind: 'pageOutput', pageId: senderId, parameterId: 'shared_port' }] };
  const text = serializeUiControllerLogic(captureUiControllerLogic(sender, 'custom', controller, senderId));
  assert.doesNotMatch(text, /targetId|old_gauge|0\.8123|defaultValue/);
  const logic = parseUiControllerLogic(text);
  const inputKey = uiControllerDependencyKey('pageInput', 'shared_port', senderId), outputKey = uiControllerDependencyKey('pageOutput', 'shared_port', senderId);
  const mapping = new Map([[inputKey, 'local_input'], [outputKey, 'local_output']]);
  const before = structuredClone(receiver);
  assert.deepEqual(logic.dependencies.map(dependency => uiControllerLogicCandidates(receiver, 'custom', logic, dependency, receiverId).map(item => item.id)), [['local_input'], ['local_output']]);
  assert.throws(() => mergeUiControllerLogic(receiver, 'custom', undefined, logic, new Map([[outputKey, 'local_output']]), receiverId), /明确选择/);
  assert.throws(() => mergeUiControllerLogic(receiver, 'custom', undefined, logic, new Map([[inputKey, 'wrong_direction'], [outputKey, 'local_output']]), receiverId), /兼容/);
  assert.throws(() => mergeUiControllerLogic(receiver, 'custom', undefined, logic, mapping, 'missing_page'), /兼容/);
  assert.throws(() => parseUiControllerLogic(JSON.stringify({ ...logic, dependencies: logic.dependencies.map(dependency => dependency.kind === 'pageInput' ? { ...dependency, type: 'string' } : dependency) })), /类型与显示属性不兼容/);
  assert.deepEqual(mergeUiControllerLogic(receiver, 'custom', undefined, logic, mapping, receiverId), { version: 1, routes: [], openSlots: [
    { kind: 'pageInput', pageId: receiverId, parameterId: 'local_input', property: 'value' },
    { kind: 'pageOutput', pageId: receiverId, parameterId: 'local_output' },
  ] });
  assert.deepEqual(receiver, before);
});
