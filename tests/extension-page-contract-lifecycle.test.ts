import assert from 'node:assert/strict';
import test from 'node:test';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { adoptedPage, extensionResourceModified, planExtension } from '../src/core/extensions';
import { editGameFlowSteps } from '../src/core/game-flow-graph';
import { gameFlowStepSchema } from '../src/core/game-flow-schema';
import { createProject, type Project, type UiPageInterface, type UiPageParameter } from '../src/core/model';
import { requireProjectFormat, uiControllerReuseProjectFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { uiControllerPageInputs, uiControllerPageOutput } from '../src/core/ui-controller-page-ports';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { uiPageInterfaceUsages } from '../src/core/ui-page-interface';
import { adopt, control, expectCandidate, graphOf, install, packageSource, pageProject, restore, sayControls, sayPage } from './helpers/extension-packages';

const slot = 'ui:say', page = 'say_page', packageId = 'book.ports';
const data: UiPageParameter = { id: 'speaker', name: '称呼', direction: 'input', dataType: 'string', required: false, defaultValue: '' };
const result: UiPageParameter = { id: 'heard', name: '听完', direction: 'output', dataType: 'boolean', required: false, defaultValue: false };
const shape = (inputs: UiPageParameter[] = [data], outputs: UiPageParameter[] = [result]): UiPageInterface => ({ version: 1, inputs, outputs });
const definition = (project: Project) => project.ui.pageInterfaces?.[slot];
function offered(contract?: UiPageInterface, id = packageId, version = '1.0.0') {
  const project = pageProject(sayControls(), project => { if (contract) project.ui.pageInterfaces = { [slot]: contract }; });
  return packageSource(id, version, project, [sayPage()]);
}
const apply = { kind: 'adopt' as const, packageId, resourceId: page };
const removing = { kind: 'remove' as const, packageId };
const detaching = { kind: 'detach' as const, packageId };

test('install defers page contracts; adoption reuses matching identities and restore only removes new, unused ports', () => {
  const blank = createProject(), mine = { ...data, name: '本作称谓' }, another = { ...data, id: 'season', name: '季节', defaultValue: '冬' };
  blank.ui.pageInterfaces = { [slot]: shape([another, mine], []) };
  const installed = expectCandidate(install(blank, offered(shape())));
  assert.deepEqual(installed.ui, blank.ui);
  const plan = planExtension(installed, apply), adopted = expectCandidate(plan);
  assert.match(plan.impacts.join(), /所有界面方案共用/);
  assert.deepEqual(definition(adopted), shape([another, mine], [result]));
  assert.deepEqual(adopted.extensions!.adoptions[0].interfaceChanges, { inputs: [], outputs: [result.id] });
  const resource = adopted.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
  assert.deepEqual(adoptedPage(adopted, resource, adopted.extensions!.adoptions[0]).pageInterface, shape([mine], [result]));
  assert.equal(extensionResourceModified(adopted, packageId, page), false);
  const restored = restore(adopted, packageId, page);
  assert.deepEqual(restored, installed);
  assert.deepEqual(expectCandidate(planExtension(restored, removing)).ui, blank.ui);
  for (const existing of [undefined, shape([], [])]) {
    const work = createProject();
    if (existing) work.ui.pageInterfaces = { [slot]: existing };
    const first = expectCandidate(install(work, offered(shape())));
    assert.deepEqual(restore(adopt(first, packageId, page), packageId, page), first);
  }
});

test('a stable identity cannot silently acquire another direction, type, obligation or default; captions cannot bind identities', () => {
  const source = offered(shape());
  const conflicts: [UiPageInterface, RegExp][] = [
    [shape([{ ...data, id: 'own_name' }], []), /同名但编号不同/],
    [shape([{ ...data, dataType: 'number', defaultValue: 0 }], []), /不兼容/],
    [shape([{ ...data, required: true }], []), /不兼容/],
    [shape([{ ...data, defaultValue: '一人' }], []), /不兼容/],
    [shape([], [{ ...data, direction: 'output' }]), /方向/],
    [{ ...shape(), version: 77 }, /版本/],
    [{ ...shape(), recovery: '' }, /恢复记录/],
  ];
  for (const [current, reason] of conflicts) {
    const blank = createProject(); blank.ui.pageInterfaces = { [slot]: current };
    const installed = expectCandidate(install(blank, source)), before = structuredClone(installed), refused = planExtension(installed, apply);
    assert.equal(refused.canApply, false); assert.match(refused.problems.join(), reason);
    assert.deepEqual(installed, before); assert.equal(refused.candidate, undefined);
  }
});

test('adoption and restoration refresh only derived page pins; authored references and locally edited ports stay with the work', () => {
  const work = createProject(), controls = pageProject(sayControls());
  const original = graphOf(work, 'notice', '页面关闭通知', [{ id: 'closed', type: 'eventPage', properties: { pageId: slot, phase: 'closed' } }], [], { kind: 'ui' });
  original.uiPageId = slot;
  synchronizeBlueprintSignatures(work);
  controls.ui.pageInterfaces = { [slot]: shape() };
  const installed = expectCandidate(install(work, packageSource(packageId, '1.0.0', controls, [sayPage()])));
  const taken = adopt(installed, packageId, page);
  assert.ok(projectGraphs(taken).find(graph => graph.id === original.id)!.nodes[0].pins.some(pin => pin.id === 'out_heard'));
  assert.equal(extensionResourceModified(taken, packageId, page), false);
  assert.deepEqual(restore(taken, packageId, page), installed, 'a generated, unconnected pin is not an authored use');

  const edited = structuredClone(taken);
  definition(edited)!.outputs[0].name = '本地返回名称';
  graphOf(edited, 'incoming', '读称呼', [{ id: 'enter', type: 'event' }, { id: 'read', type: 'getPageInput', properties: { pageId: slot, parameterId: data.id } }]);
  synchronizeBlueprintSignatures(edited);
  const restored = restore(edited, packageId, page);
  assert.deepEqual(definition(restored), shape([data], [{ ...result, name: '本地返回名称' }]));
  assert.ok(projectGraphs(restored).some(graph => graph.id === 'incoming'));
});

test('independent schemes sharing the same definition transfer ownership, including who first created the interface', () => {
  const other = 'book.alternate', work = createProject();
  work.ui.instances = [{ id: 'night', name: '夜', components: [] }, { id: 'day', name: '昼', components: [] }];
  work.ui.activeInstanceId = 'night';
  const first = expectCandidate(install(work, offered(shape()))), both = expectCandidate(install(first, offered(shape(), other)));
  const night = adopt(both, packageId, page); night.ui.activeInstanceId = 'day';
  const day = adopt(night, other, page); day.ui.activeInstanceId = 'night';
  const stayed = restore(day, packageId, page);
  assert.deepEqual(definition(stayed), shape());
  assert.deepEqual(stayed.extensions!.adoptions[0].interfaceChanges, { inputs: [data.id], outputs: [result.id], created: true });
  stayed.ui.activeInstanceId = 'day';
  assert.equal(definition(restore(stayed, other, page)), undefined);
});

for (const open of [false, true]) test(`restoring an adopted page preserves shared controller ${open ? 'open slots' : 'routes'} in a sibling scheme`, () => {
  const unusedInput = { ...data, id: 'unused_input', name: '未接输入' }, unusedOutput = { ...result, id: 'unused_output', name: '未接结果' };
  const work = createProject();
  work.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }, { id: 'day', name: '昼间方案', components: sayControls(), pages: { say: { layout: 'custom' } } }];
  work.ui.activeInstanceId = 'night';
  const taken = adopt(expectCandidate(install(work, offered(shape([data, unusedInput], [result, unusedOutput])))), packageId, page);
  const sibling = taken.ui.instances!.find(scheme => scheme.id === 'day')!;
  const input = { kind: 'pageInput' as const, pageId: slot, parameterId: data.id, property: 'text' as const };
  const output = { kind: 'pageOutput' as const, pageId: slot, parameterId: result.id };
  if (!open) sibling.components.push(control('answer_root', 'say', 'panel', { objectRoot: true }), control('answer', 'say', 'preferenceChoice', { objectId: 'answer_root', x: 0, y: 0, width: 1, height: 1 }));
  sibling.components.push(control('ports', 'say', 'panel', { name: '共享端口控制器', objectRoot: true, controller: open
    ? { version: 1, routes: [], openSlots: [input, output] }
    : { version: 1, routes: [{ ...input, targetId: 'note' }, { ...output, targetId: 'answer' }] } }));
  requireProjectFormat(taken, uiControllerReuseProjectFormat);
  const before = structuredClone(taken), plan = planExtension(taken, { ...apply, kind: 'restore' }), restored = expectCandidate(plan);
  assert.deepEqual(definition(restored), shape());
  assert.deepEqual(restored.extensions!.adoptions, []);
  assert.deepEqual(taken, before);
  assert.match(plan.impacts.join(), /昼间方案.*共享端口控制器/);
  const restoredSibling = restored.ui.instances!.find(scheme => scheme.id === 'day')!;
  assert.deepEqual(restoredSibling, sibling);
  for (const [direction, parameter] of [['inputs', data], ['outputs', result]] as const) {
    const references = uiPageInterfaceUsages(restored, slot, direction, parameter.id).filter(use => use.kind === 'controller');
    assert.deepEqual(references.map(use => [use.schemeId, use.open]), [['day', open]]);
  }
  if (!open) {
    const resolved = resolveUiControllerPage(restored, restoredSibling.components, slot);
    assert.deepEqual(resolved.problems, []);
    assert.equal(uiControllerPageInputs(resolved.components.find(item => item.id === 'note'))?.text?.parameterId, data.id);
    assert.equal(uiControllerPageOutput(resolved.components.find(item => item.id === 'answer'))?.parameterId, result.id);
  }
});

test('upgrading or restoring a page does not retain ports used only by its outgoing controller', () => {
  const owner = control('ports', 'say', 'panel', { objectRoot: true, controller: { version: 1, routes: [
    { kind: 'pageInput', pageId: slot, parameterId: data.id, property: 'text', targetId: 'note' },
  ], openSlots: [{ kind: 'pageOutput', pageId: slot, parameterId: result.id }] } });
  const source = pageProject([...sayControls(), owner], project => {
    project.ui.pageInterfaces = { [slot]: shape() };
    requireProjectFormat(project, uiControllerReuseProjectFormat);
  });
  const work = createProject(), taken = adopt(expectCandidate(install(work, packageSource(packageId, '1.0.0', source, [sayPage()]))), packageId, page);
  assert.equal(definition(restore(taken, packageId, page)), undefined);
  assert.equal(definition(expectCandidate(install(taken, offered(undefined, packageId, '2.0.0')))), undefined);
});

test('restore keeps explicit empty arguments, result links and flow inputs, not unused pins on the same node', () => {
  const address = 'ui:preferences', flowInput = { ...data, id: 'flow_title', name: '流程标题' };
  const unusedInput = { ...data, id: 'unused', name: '未用输入' }, unusedOutput = { ...result, id: 'ignored', name: '未用返回' };
  const source = pageProject([control('caption', 'preferences', 'text')], project => { project.ui.pageInterfaces = { [address]: shape([data, flowInput, unusedInput], [result, unusedOutput]) }; });
  const extension = packageSource(packageId, '1.0.0', source, [{ kind: 'page', slot: 'preferences', id: 'settings', name: '设置' }]);
  const taken = adopt(expectCandidate(install(createProject(), extension)), packageId, 'settings');
  const caller = graphOf(taken, 'caller', '打开设置', [{ id: 'start', type: 'event' }, { id: 'open', type: 'showUiPage', properties: { pageId: address, wait: true, arg_speaker: '' } }, { id: 'check', type: 'branch' }],
    [['start', 'exec', 'open', 'exec_in'], ['open', 'exec_out', 'check', 'exec_in'], ['open', 'out_heard', 'check', 'condition']]);
  synchronizeBlueprintSignatures(taken);
  const step = gameFlowStepSchema.parse({ id: 'initial', kind: 'page', pageId: address, inputs: { flow_title: '开始前' } });
  editGameFlowSteps(taken, 'beforeNewGame').push(step);
  const restored = restore(taken, packageId, 'settings'), saved = projectGraphs(restored).find(graph => graph.id === caller.id)!;
  assert.deepEqual(restored.ui.pageInterfaces?.[address], shape([data, flowInput], [result]));
  assert.equal(saved.nodes.find(node => node.id === 'open')!.properties.arg_speaker, '');
  assert.ok(saved.links.some(link => link.fromPinId === 'out_heard'));
  assert.deepEqual(restored.gameFlow!.beforeNewGame, [step]);
  const shared = structuredClone(taken), contract = shape([data, flowInput, unusedInput], [result, unusedOutput]);
  shared.ui.pageInterfaces!['ui:history'] = structuredClone(contract);
  graphOf(shared, 'gate', '借设置页的接口打开历史', [{ id: 'enter', type: 'event' }, { id: 'open_history', type: 'showUiPage', properties: { pageId: 'ui:history', interfacePageId: address } }]);
  synchronizeBlueprintSignatures(shared);
  assert.deepEqual(restore(shared, packageId, 'settings').ui.pageInterfaces?.[address], contract);
});

test('switching two layouts in one slot restores the first interface before adopting the next', () => {
  const other = 'book.alternate', next = { ...data, id: 'alternate', name: data.name };
  const installed = expectCandidate(install(expectCandidate(install(createProject(), offered(shape()))), offered(shape([next], []), other)));
  const first = adopt(installed, packageId, page), second = adopt(first, other, page);
  assert.deepEqual(definition(second), shape([next], []));
  assert.deepEqual(restore(second, other, page), installed);
  const used = structuredClone(first);
  graphOf(used, 'reader', '保留第一个参数', [{ id: 'enter', type: 'event' }, { id: 'read', type: 'getPageInput', properties: { pageId: slot, parameterId: data.id } }]);
  const refused = planExtension(used, { ...apply, packageId: other });
  assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /同名但编号不同/);
  assert.deepEqual(definition(used), shape());
  assert.deepEqual(used.extensions!.adoptions.map(item => item.packageId), [packageId]);
});

test('an adopted page follows compatible updates, replacing its own unused definitions without overwriting the work', () => {
  const version = '2.0.0', first = offered(shape()), work = createProject();
  const taken = adopt(expectCandidate(install(work, first)), packageId, page), extra = { ...data, id: 'mine', name: '作品参数' };
  definition(taken)!.inputs.push(extra);
  const next = offered(shape([{ ...data, defaultValue: '新的默认' }], [{ ...result, id: 'finished', name: '完成' }]), packageId, version);
  const updated = expectCandidate(install(taken, next));
  assert.equal(extensionResourceModified(updated, packageId, page), false);
  assert.deepEqual(definition(updated)!.inputs, [extra, { ...data, defaultValue: '新的默认' }]);
  assert.deepEqual(updated.extensions!.adoptions[0].interfaceChanges, { inputs: [data.id], outputs: ['finished'], created: true });
  assert.deepEqual(definition(restore(updated, packageId, page)), shape([extra], []));

  const linked = structuredClone(taken);
  graphOf(linked, 'reader', '作品自己的调用', [{ id: 'enter', type: 'event' }, { id: 'read', type: 'getPageInput', properties: { pageId: slot, parameterId: data.id } }]);
  synchronizeBlueprintSignatures(linked);
  const refused = install(linked, next, { useIncoming: [page] });
  assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /不兼容/);
  assert.equal(definition(linked)!.inputs[0].defaultValue, '');

  const dropped = expectCandidate(install(linked, offered(undefined, packageId, version)));
  assert.deepEqual(definition(dropped), shape([data, extra], []));
  assert.deepEqual(definition(restore(dropped, packageId, page)), definition(dropped));
});

test('an upgrade cannot change an input default used implicitly by a blueprint or game flow opening the page', () => {
  const address = 'ui:preferences', settings = 'settings';
  const source = (version: string, value: string) => packageSource(packageId, version,
    pageProject([control('caption', 'preferences', 'text')], project => { project.ui.pageInterfaces = { [address]: shape([{ ...data, defaultValue: value }], []) }; }),
    [{ kind: 'page', slot: 'preferences', id: settings, name: '设置' }]);
  const adopted = adopt(expectCandidate(install(createProject(), source('1.0.0', '旧称谓'))), packageId, settings), update = source('2.0.0', '新称谓');
  for (const via of ['blueprint', 'flow']) {
    const work = structuredClone(adopted);
    if (via === 'flow') editGameFlowSteps(work, 'beforeNewGame').push(gameFlowStepSchema.parse({ id: 'settings_entry', kind: 'page', pageId: address }));
    else graphOf(work, 'caller', '打开设置', [{ id: 'start', type: 'event' }, { id: 'open', type: 'showUiPage', properties: { pageId: address, wait: true } }], [['start', 'exec', 'open', 'exec_in']]);
    synchronizeBlueprintSignatures(work);
    const before = structuredClone(work), refused = install(work, update, { useIncoming: [settings] });
    assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /不兼容/); assert.deepEqual(work, before);
  }
});

test('detaching keeps a shared public definition for an independent copy, but rejects an incompatible dormant copy', () => {
  const work = createProject(), installed = expectCandidate(install(work, offered(shape())));
  for (const project of [installed, adopt(installed, packageId, page)]) {
    const kept = expectCandidate(planExtension(project, detaching));
    assert.deepEqual(definition(kept), shape());
    assert.equal(kept.extensions!.installed.length, 0); assert.equal(kept.extensions!.adoptions.length, 0);
  }
  const incompatible = structuredClone(installed);
  incompatible.ui.pageInterfaces = { [slot]: shape([{ ...data, defaultValue: '不同' }], []) };
  const refused = planExtension(incompatible, detaching);
  assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /不兼容/);
  assert.deepEqual(incompatible.ui.instances, installed.ui.instances);
  assert.deepEqual(definition(expectCandidate(planExtension(incompatible, removing))), definition(incompatible));
});

test('detaching an active page keeps the work’s captions but never enshrines an unreadable or incomplete interface', () => {
  const taken = adopt(expectCandidate(install(createProject(), offered(shape()))), packageId, page);
  definition(taken)!.inputs[0].name = '本作称谓';
  assert.deepEqual(definition(expectCandidate(planExtension(taken, detaching))), definition(taken));
  for (const broken of [undefined, { ...shape(), version: 77 }, { ...shape(), recovery: '原定义' }, shape([], [result]), shape([data], [])]) {
    const work = structuredClone(taken);
    if (broken) work.ui.pageInterfaces![slot] = broken; else delete work.ui.pageInterfaces![slot];
    const before = structuredClone(work), refused = planExtension(work, detaching);
    assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /缺失|不受支持|恢复记录/);
    assert.deepEqual(work, before); assert.equal(refused.candidate, undefined);
  }
});
