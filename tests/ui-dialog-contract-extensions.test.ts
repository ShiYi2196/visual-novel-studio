import assert from 'node:assert/strict';
import test from 'node:test';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents, packagePageInterface } from '../src/core/extension-package';
import { projectExtensionsSchema } from '../src/core/extension-state';
import { adoptedPage, extensionResourceModified, planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, type Project, type UiPageInterface, type UiPageParameter } from '../src/core/model';
import { editableDialogProjectFormat, pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { collectReferences, projectIdentities, projectShape, referenceContext, rewriteReferences } from '../src/core/project-references';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { parseResourceShareData } from '../src/core/resource-share-data';
import { defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { compatibleDataDialogContracts, dataDialogTransferContract, dataDialogTransferContractSchema } from '../src/core/ui-interaction-transfer';
import { uiPageInterface } from '../src/core/ui-page-interface';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { adopt, control, expectCandidate, graphOf, install, packageSource, pageGraphOf, pageProject, restore, sha256 } from './helpers/extension-packages';

const address = defaultConfirmationPageId, packageId = 'contract.editable-dialog', resourceId = 'dialog_page';
const parameter = (id: string, direction: UiPageParameter['direction'], dataType: 'string' | 'boolean'): UiPageParameter => ({
  id, name: id, direction, dataType, required: false, defaultValue: dataType === 'string' ? '' : false,
});
const emptyContract = (): UiPageInterface => ({ version: 1, inputs: [], outputs: [], confirmationAdapter: { version: 1 } });
const contract = (): UiPageInterface => ({ version: 1,
  inputs: [parameter('prompt', 'input', 'string')], outputs: [parameter('approved', 'output', 'boolean')],
  confirmationAdapter: { version: 1, messageInputId: 'prompt', confirmedOutputId: 'approved' },
  dialogActions: [{ id: 'confirm', label: '确定', role: 'accept' }, { id: 'cancel', label: '取消', role: 'cancel' }],
});

function offered(definition: UiPageInterface | undefined, id = packageId, version = '1.0.0') {
  const project = pageProject([control('caption', 'messageBox', 'text', { text: '确认内容' })]);
  if (definition) project.ui.pageInterfaces = { [address]: structuredClone(definition) };
  if (definition?.confirmationAdapter) requireProjectFormat(project, editableDialogProjectFormat);
  return packageSource(id, version, project, [{ kind: 'page', id: resourceId, name: '确认布局', slot: 'messageBox' }]);
}

function customDialog(definition = contract()): Project {
  const project = pageProject([control('open_dialog', 'main', 'button', { text: '打开', action: 'start', confirmBeforeClick: { pageId: 'dialog' } })]);
  project.ui.customPages = [{ id: 'dialog', name: '可编辑弹窗', modal: true, opening: { ...uiPageOpeningPresets.dialog.value },
    components: [control('prompt', 'custom', 'text', { text: 'prompt' })] }];
  project.ui.pageInterfaces = { dialog: structuredClone(definition) };
  requireProjectFormat(project, editableDialogProjectFormat);
  return project;
}

function customSource(project: Project, version = '1.0.0'): ExtensionSource {
  const built = buildExtension(project, { pages: ['main'], blueprints: [] }, { id: packageId, name: '可编辑确认包', version, author: '测试', license: 'CC0' }, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

test('空的现代系统接口能打包、采用、保存和解除关联，不隐式补回固定端口', () => {
  const source = offered(emptyContract());
  assert.deepEqual(packagePageInterface(source.project, 'messageBox'), emptyContract());
  assert.deepEqual(packageContents(source).problems, []);
  for (const existing of [false, true]) {
    const target = createProject();
    if (existing) target.ui.pageInterfaces = { [address]: emptyContract() };
    const installed = expectCandidate(install(target, source)), taken = adopt(installed, packageId, resourceId);
    assert.deepEqual(uiPageInterface(taken, address), emptyContract());
    assert.equal(taken.extensions!.adoptions[0].interfaceChanges?.confirmationAdapter, existing ? undefined : true);
    assert.equal(extensionResourceModified(taken, packageId, resourceId), false);
    const reopened = projectSchema.parse(JSON.parse(JSON.stringify(taken)));
    assert.equal(reopened.schemaVersion, editableDialogProjectFormat);
    assert.deepEqual(reopened.ui.pageInterfaces?.[address], emptyContract());
    assert.deepEqual(restore(reopened, packageId, resourceId).ui.pageInterfaces, installed.ui.pageInterfaces);
    for (const copy of [installed, reopened]) {
      const kept = expectCandidate(planExtension(copy, { kind: 'detach', packageId }));
      assert.deepEqual(uiPageInterface(kept, address), emptyContract());
    }
    const removed = expectCandidate(planExtension(restore(taken, packageId, resourceId), { kind: 'remove', packageId }));
    assert.deepEqual(removed.ui.pageInterfaces, target.ui.pageInterfaces);
  }
});

test('采用沿用兼容映射和作品名称，两个显式映射冲突时原子拒绝', () => {
  const source = offered(contract()), target = createProject();
  const local = contract(); local.inputs[0].name = '本作提示';
  target.ui.pageInterfaces = { [address]: local };
  const installed = expectCandidate(install(target, source)), taken = adopt(installed, packageId, resourceId);
  assert.deepEqual(taken.ui.pageInterfaces?.[address], local);
  assert.equal(taken.extensions!.adoptions[0].interfaceChanges?.confirmationAdapter, undefined);
  assert.equal(extensionResourceModified(taken, packageId, resourceId), false);
  const resource = taken.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
  assert.deepEqual(adoptedPage(taken, resource, taken.extensions!.adoptions[0]).pageInterface, local);
  for (const adapter of [{ version: 1 as const }, { version: 1 as const, messageInputId: 'alternate', confirmedOutputId: 'approved' }]) {
    const conflicting = structuredClone(installed);
    conflicting.ui.pageInterfaces![address].inputs.push(parameter('alternate', 'input', 'string'));
    conflicting.ui.pageInterfaces![address].confirmationAdapter = adapter;
    const before = structuredClone(conflicting), denied = planExtension(conflicting, { kind: 'adopt', packageId, resourceId });
    assert.equal(denied.canApply, false);
    assert.match(denied.problems.join(' '), /确认调用映射.*不兼容/);
    assert.deepEqual(conflicting, before);
  }
});

test('页面自带的提交结果事件随恢复收起，扩展内完整契约快照不阻挡恢复旧页', () => {
  const source = offered(emptyContract()), project = source.project;
  project.ui.components.push(control('accept', 'messageBox', 'button', { text: '确定' }));
  pageGraphOf(project, 'dialog_events', '弹窗事件', [
    { id: 'click', type: 'eventClick', properties: { pageId: address, componentId: 'accept' } },
    { id: 'finish', type: 'finishDataDialog', properties: { pageId: address, actionId: 'confirm' } },
  ], [['click', 'exec', 'finish', 'exec_in']], address);
  const installed = expectCandidate(install(createProject(), packageSource(packageId, '1.0.0', project, source.manifest.provides)));
  const taken = adopt(installed, packageId, resourceId), restored = restore(taken, packageId, resourceId);
  assert.equal(restored.ui.pageInterfaces?.[address], undefined);
  assert.deepEqual(restored.blueprints, installed.blueprints);
  const resource = restored.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
  assert.deepEqual(resource.baseline.pageInterface, emptyContract());
  assert.deepEqual(uiPageInterface(adopt(restored, packageId, resourceId), address), emptyContract());
});

test('更新可替换扩展自有映射，空接口和退回旧版包都保留现代模式', () => {
  const taken = adopt(expectCandidate(install(createProject(), offered(contract()))), packageId, resourceId);
  const changed = contract(); changed.inputs = [parameter('heading', 'input', 'string')]; changed.confirmationAdapter!.messageInputId = 'heading';
  const updated = expectCandidate(install(taken, offered(changed, packageId, '2.0.0')));
  assert.deepEqual(uiPageInterface(updated, address), changed);
  assert.equal(extensionResourceModified(updated, packageId, resourceId), false);
  const emptied = expectCandidate(install(updated, offered(emptyContract(), packageId, '3.0.0')));
  assert.deepEqual(uiPageInterface(emptied, address), emptyContract());
  assert.equal(emptied.extensions!.adoptions[0].interfaceChanges?.confirmationAdapter, true);
  const legacy = expectCandidate(install(emptied, offered(undefined, packageId, '4.0.0')));
  assert.deepEqual(uiPageInterface(legacy, address), emptyContract());
  assert.equal(legacy.extensions!.adoptions[0].interfaceChanges, undefined);
  assert.deepEqual(uiPageInterface(restore(legacy, packageId, resourceId), address), emptyContract());
});

test('共用映射的方案转交所有权，既有现代声明不会因最后一个扩展恢复而丢失', () => {
  const target = createProject(), other = 'contract.second-dialog';
  target.ui.instances = [{ id: 'night', name: '夜间', components: [] }, { id: 'day', name: '白天', components: [] }];
  target.ui.activeInstanceId = 'night';
  const both = expectCandidate(install(expectCandidate(install(target, offered(emptyContract()))), offered(emptyContract(), other)));
  const first = adopt(both, packageId, resourceId); first.ui.activeInstanceId = 'day';
  const second = adopt(first, other, resourceId); second.ui.activeInstanceId = 'night';
  const restored = restore(second, packageId, resourceId);
  assert.deepEqual(uiPageInterface(restored, address), emptyContract());
  assert.deepEqual(restored.extensions!.adoptions[0].interfaceChanges, { inputs: [], outputs: [], confirmationAdapter: true, created: true });
  restored.ui.activeInstanceId = 'day';
  assert.equal(restore(restored, other, resourceId).ui.pageInterfaces?.[address], undefined);

  const authored = createProject(); authored.ui.pageInterfaces = { [address]: emptyContract() };
  const local = adopt(expectCandidate(install(authored, offered({ ...emptyContract(), inputs: [parameter('message', 'input', 'string')] }))), packageId, resourceId);
  assert.deepEqual(uiPageInterface(restore(local, packageId, resourceId), address), emptyContract());
});

test('本地改映射到新增端口后，恢复稿与再次采用保留完整可编辑契约', () => {
  const taken = adopt(expectCandidate(install(createProject(), offered(contract()))), packageId, resourceId);
  const current = taken.ui.pageInterfaces![address];
  current.inputs.push(parameter('local_prompt', 'input', 'string'));
  current.confirmationAdapter!.messageInputId = 'local_prompt';
  assert.equal(extensionResourceModified(taken, packageId, resourceId), true);
  const restored = restore(taken, packageId, resourceId);
  const resource = restored.extensions!.installed[0].resources.find(item => item.kind === 'page')!;
  assert.equal(resource.local?.pageInterface?.confirmationAdapter?.messageInputId, 'local_prompt');
  assert.ok(resource.local?.pageInterface?.inputs.some(port => port.id === 'local_prompt'));
  assert.equal(restored.ui.pageInterfaces![address].confirmationAdapter!.messageInputId, 'local_prompt');
  const retaken = adopt(restored, packageId, resourceId);
  assert.equal(retaken.ui.pageInterfaces![address].confirmationAdapter!.messageInputId, 'local_prompt');
  const detached = expectCandidate(planExtension(retaken, { kind: 'detach', packageId }));
  assert.equal(detached.ui.pageInterfaces![address].confirmationAdapter!.messageInputId, 'local_prompt');
});

test('恢复页面时，仍被确认蓝图使用的映射与关联端口一同留在作品', () => {
  const taken = adopt(expectCandidate(install(createProject(), offered(contract()))), packageId, resourceId);
  graphOf(taken, 'retained_confirmation', '保留确认调用', [{ id: 'confirm', type: 'confirmMessage', properties: { pageId: address, message: '继续吗？' } }]);
  const restored = restore(taken, packageId, resourceId);
  assert.deepEqual(restored.ui.pageInterfaces?.[address]?.confirmationAdapter, contract().confirmationAdapter);
  assert.deepEqual(restored.ui.pageInterfaces?.[address]?.inputs, contract().inputs);
  assert.deepEqual(restored.ui.pageInterfaces?.[address]?.outputs, contract().outputs);
});

test('自定义弹窗跨包和资源分享保持结构化端口映射，不误绑同名对象或变量', () => {
  const project = customDialog();
  project.variables.push({ id: 'approved', name: '无关作品参数', type: 'boolean', initial: false, persistent: false });
  const source = customSource(project), target = createProject();
  target.ui.components.push(control('prompt', 'main', 'text', { text: '原作对象' }));
  target.ui.customPages.push({ id: 'dialog', name: '原作页面', modal: true, components: [] });
  const installed = expectCandidate(install(target, source)), ids = installed.extensions!.installed[0].idMap;
  const page = installed.ui.customPages.find(item => item.id === ids.dialog)!;
  assert.notEqual(page.id, 'dialog'); assert.notEqual(page.components[0].id, 'prompt');
  assert.equal(page.components[0].text, 'prompt');
  assert.equal(ids.approved, undefined);
  assert.deepEqual(installed.ui.pageInterfaces![page.id], contract());
  const context = referenceContext(projectIdentities(installed), installed.variables, installed);
  const refs = collectReferences(installed, projectShape, context).filter(ref => ref.path[0] === 'ui' && ref.path.includes('confirmationAdapter'));
  assert.deepEqual(refs.map(ref => [ref.kind, ref.id, ref.owner]), [
    ['pageInput', 'prompt', { kind: 'page', id: page.id }], ['pageOutput', 'approved', { kind: 'page', id: page.id }],
  ]);
  const renamed = rewriteReferences(installed, projectShape, ref => ref.kind === 'pageInput' && ref.id === 'prompt' && ref.owner?.id === page.id ? 'renamed_prompt' : undefined, context);
  assert.equal(renamed.ui.pageInterfaces![page.id].confirmationAdapter!.messageInputId, 'renamed_prompt');
  assert.equal(renamed.ui.pageInterfaces![page.id].inputs[0].id, 'renamed_prompt');
  assert.equal(renamed.ui.components[0].id, 'prompt');
  const share = planResourceShare(installed, ['ui-page:' + page.id]);
  assert.deepEqual(share.problems, []); assert.ok(share.data);
  const packed = parseResourceShareData(JSON.parse(JSON.stringify(share.data)));
  const merged = mergeResourceShare(installed, packed), copy = merged.project.ui.customPages.at(-1)!;
  assert.notEqual(copy.id, page.id);
  assert.deepEqual(merged.project.ui.pageInterfaces![copy.id], contract());
  assert.equal(copy.components[0].text, 'prompt');
});

test('蓝图分享文本携带确认映射，同端口异映射的目标弹窗不能静默接入', () => {
  const source = customDialog(), graph = graphOf(source, 'caller', '弹窗调用', [{ id: 'open', type: 'openDataDialog', properties: { pageId: 'dialog' } }]);
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(source, graph, ['open'])));
  assert.equal(fragment.version, 7);
  assert.deepEqual(fragment.interaction.dialogs[0].confirmationAdapter, contract().confirmationAdapter);
  const target = structuredClone(source), targetGraph = target.blueprints.find(item => item.id === graph.id)!;
  target.id = 'other_project';
  assert.deepEqual(reviewBlueprintFragmentPaste(target, targetGraph, fragment, new Map()).conflicts, []);
  target.ui.pageInterfaces!.dialog.confirmationAdapter = { version: 1 };
  assert.ok(reviewBlueprintFragmentPaste(target, targetGraph, fragment, new Map()).conflicts.some(problem => problem.includes('契约') || problem.includes('角色已改变')));
  assert.equal(compatibleDataDialogContracts(fragment.interaction.dialogs[0], dataDialogTransferContract(target, 'dialog')!), false);
});

test('自定义弹窗更新保留调用映射约束，按钮、蓝图和系统路由都不能暗中改义', () => {
  const original = contract(); original.inputs.push(parameter('alternate', 'input', 'string'));
  const project = customDialog(original), first = customSource(project), installed = expectCandidate(install(createProject(), first));
  const pageId = installed.extensions!.installed[0].idMap.dialog;
  project.ui.pageInterfaces!.dialog.confirmationAdapter!.messageInputId = 'alternate';
  const incoming = customSource(project, '2.0.0');
  assert.equal(expectCandidate(install(installed, incoming)).ui.pageInterfaces![pageId].confirmationAdapter!.messageInputId, 'alternate');
  for (const kind of ['button', 'graph', 'system', 'data']) {
    const work = structuredClone(installed);
    if (kind === 'button') work.ui.components.push(control('retained_button', 'main', 'button', { text: '保留调用', action: 'start', confirmBeforeClick: { pageId } }));
    else if (kind === 'system') work.ui.confirmation = { routes: { quit: { pageId } } };
    else graphOf(work, 'retained_graph', '保留调用', [{ id: 'retained_call', type: kind === 'graph' ? 'confirmMessage' : 'openDataDialog', properties: { pageId } }]);
    const before = structuredClone(work), denied = install(work, incoming);
    assert.equal(denied.canApply, false);
    assert.match(denied.problems.join(' '), /确认调用映射.*保留的调用/);
    assert.deepEqual(work, before);
  }
});

test('资源包替换系统布局时也检查保留系统确认的映射，而非只比较端口类型', () => {
  const definition = contract(); definition.inputs.push(parameter('alternate', 'input', 'string'));
  const project = offered(definition).project, target = createProject();
  target.ui.pageInterfaces = { [address]: structuredClone(definition) };
  project.ui.pageInterfaces![address].confirmationAdapter!.messageInputId = 'alternate';
  const share = planResourceShare(project, ['ui-page:' + address]);
  assert.deepEqual(share.problems, []); assert.ok(share.data);
  assert.equal(mergeResourceShare(target, share.data, { replaceSystemPages: true }).project.ui.pageInterfaces![address].confirmationAdapter!.messageInputId, 'alternate');
  target.ui.confirmation = { routes: { quit: { pageId: address } } };
  const before = structuredClone(target);
  assert.throws(() => mergeResourceShare(target, share.data!, { replaceSystemPages: true }), /确认调用映射.*保留的调用/);
  assert.deepEqual(target, before);
});

test('映射的未知字段、保留标识、失效类型和伪造所有权在传递与扩展记录中拒绝', () => {
  const valid = dataDialogTransferContract(customDialog(), 'dialog')!;
  for (const adapter of [{ version: 2 }, { version: 1, callback: 'prompt' }, { version: 1, messageInputId: 'constructor' },
    { version: 1, messageInputId: 'prototype' }, { version: 1, messageInputId: 'missing' }, { version: 1, confirmedOutputId: 'prompt' }]) {
    assert.equal(dataDialogTransferContractSchema.safeParse({ ...valid, confirmationAdapter: adapter }).success, false);
  }
  for (const id of ['constructor', 'prototype', '__proto__']) {
    assert.equal(dataDialogTransferContractSchema.safeParse({ ...valid, inputs: [parameter(id, 'input', 'string')],
      confirmationAdapter: { version: 1, messageInputId: id, confirmedOutputId: 'approved' } }).success, false);
  }
  assert.equal(dataDialogTransferContractSchema.safeParse({ ...valid, outputs: [parameter('approved', 'output', 'string')] }).success, false);
  const taken = adopt(expectCandidate(install(createProject(), offered(emptyContract()))), packageId, resourceId);
  const corrupt = structuredClone(taken.extensions!);
  const resource = corrupt.installed[0].resources.find(item => item.kind === 'page')!;
  Object.assign(resource.baseline.pageInterface!.confirmationAdapter!, { unexpected: true });
  assert.equal(projectExtensionsSchema.safeParse(corrupt).success, false);
  delete resource.baseline.pageInterface!.confirmationAdapter;
  assert.equal(projectExtensionsSchema.safeParse(corrupt).success, false);
  const share = planResourceShare(customDialog(), ['ui-page:dialog']);
  assert.deepEqual(share.problems, []); assert.ok(share.data);
  const invalid = structuredClone(share.data);
  Object.assign(invalid.body.ui!.pageInterfaces!.dialog.confirmationAdapter!, { callback: 'button_handler' });
  assert.throws(() => parseResourceShareData(invalid), /内容无效/);
  const reserved = structuredClone(share.data);
  reserved.body.ui!.pageInterfaces!.dialog.inputs[0].id = 'constructor';
  reserved.body.ui!.pageInterfaces!.dialog.confirmationAdapter!.messageInputId = 'constructor';
  assert.throws(() => mergeResourceShare(createProject(), reserved), /标识|内容无效/);
});

test('系统固定端口的跨包豁免只适用于旧接口，现代同名端口与缺失端口都不能冒用', () => {
  const modern: UiPageInterface = { version: 1, inputs: [parameter('message', 'input', 'string')], outputs: [parameter('confirmed', 'output', 'boolean')],
    confirmationAdapter: { version: 1, messageInputId: 'message', confirmedOutputId: 'confirmed' } };
  for (const direction of ['inputs', 'outputs'] as const) {
    const portId = direction === 'inputs' ? 'message' : 'confirmed';
    const sourceFor = (definition?: UiPageInterface) => {
      const project = pageProject([control('foreign_message', 'main', 'text', direction === 'inputs' ? { propertyControls: {
        text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: address, parameterId: portId } } },
      } } : {})]);
      if (definition) project.ui.pageInterfaces = { [address]: structuredClone(definition) };
      if (direction === 'outputs') project.ui.clickPlans = [{ id: 'confirm_result', name: '读取确认结果', version: 1, reusable: true,
        steps: [{ id: 'ask', kind: 'dialog', pageId: address, passActionId: 'confirm' }],
        outputs: [{ id: 'accepted', name: '已确认', type: 'boolean', value: { version: 1, type: 'boolean', base: { kind: 'stepOutput', stepId: 'ask', outputId: portId } } }],
      }];
      requireProjectFormat(project, pageAndBindingFormat(project));
      return packageSource(packageId, '1.0.0', project, direction === 'inputs'
        ? [{ kind: 'page', id: 'caller_page', name: '调用页', slot: 'main' }]
        : [{ kind: 'clickPlan', id: 'confirm_result', name: '读取确认结果' }]);
    };
    assert.deepEqual(packageContents(sourceFor()).problems, []);
    for (const definition of [modern, emptyContract()]) {
      const issues = packageContents(sourceFor(definition)).problems;
      assert.ok(issues.some(problem => problem.includes(`“${portId}”在所属资源“${address}”中不存在或不能一起分享`)), issues.join('；'));
    }
  }
});

test('收紧固定端口豁免后，旧接口与现代空接口仍允许默认确认和取消动作', () => {
  for (const definition of [undefined, emptyContract()]) {
    const initial = offered(definition), project = initial.project;
    pageGraphOf(project, 'fallback_actions', '默认弹窗动作', [
      { id: 'accept_result', type: 'finishDataDialog', properties: { pageId: address, actionId: 'confirm' } },
      { id: 'cancel_result', type: 'finishDataDialog', properties: { pageId: address, actionId: 'cancel' } },
    ], [], address);
    requireProjectFormat(project, pageAndBindingFormat(project));
    const source = packageSource(packageId, '1.0.0', project, initial.manifest.provides);
    assert.deepEqual(packageContents(source).problems, []);
    assert.deepEqual(dataDialogTransferContract(project, address)?.actions.map(action => action.id), ['confirm', 'cancel']);
  }
});
