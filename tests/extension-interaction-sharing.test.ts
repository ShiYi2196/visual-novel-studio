import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { blueprintNodeDefaults, synchronizeBlueprintNodeValuePins } from '../src/core/blueprint';
import { buildExtension, draftExtension, shareableComponents, uiActionAdditionSources, type ExtensionSelection } from '../src/core/extension-authoring';
import { createExtensionDevelopmentProject, developmentSettingsFromSource } from '../src/core/extension-development';
import { packageContents } from '../src/core/extension-package';
import { extensionResourceModified, planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { uiInteractionProjectFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { createUiActionModule } from '../src/core/ui-action-module';
import { uiClickLiteral } from '../src/core/ui-click-steps-authoring';
import type { UiClickPlan } from '../src/core/ui-interaction-stack-schema';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { adopt, control, expectCandidate, install, pageGraphOf, pageProject, sha256 } from './helpers/extension-packages';

const metadata = { id: 'transfer.button-interaction', name: '多结果购买步骤', version: '1.0.0', author: '作者', license: 'CC0' };
const sound = { id: 'paper_sound', name: '纸张音效', kind: 'audio' as const, path: 'assets/paper.ogg' };
const hashes = { [sound.path]: sha256('paper-sound') };
const selection: ExtensionSelection = { pages: ['main'], blueprints: [], clickPlans: ['purchase_flow'] };

function mount(button: UiComponent, id: string, plan: UiClickPlan) {
  button.scriptBehaviors = [{ id, event: 'click', inputs: {}, graphId: '', builtin: { version: 1, type: 'clickSteps', fields: { plan: plan.id } } }];
}

function fixture() {
  const trigger = control('open_offer', 'main', 'button', { text: '打开购买选项', propertyControls: {
    opacity: { mode: 'follow', stack: { version: 1, type: 'number', base: { kind: 'variable', variableId: 'intensity' },
      modifiers: [{ id: 'limit', kind: 'clamp', min: .1, max: 1 }] } },
  } });
  const project = pageProject([trigger]);
  project.assets.push(sound);
  project.variables.push({ id: 'intensity', name: '透明度来源', type: 'number', initial: .8, persistent: false });
  project.ui.animationPresets = [{ id: 'paper_shake', name: '纸张晃动', duration: .5, tracks: [{ property: 'x', keys: [{ time: .5, value: .05, easing: 'linear' }] }] }];
  const accept = control('buy_item', 'custom', 'button', { text: '购买' }), decline = control('do_not_buy', 'custom', 'button', { text: '取消', action: 'confirmNo' });
  project.ui.customPages = [{ id: 'offer', name: '购买选项', modal: true, opening: { ...uiPageOpeningPresets.dialog.value }, components: [accept, decline] }];
  project.ui.pageInterfaces = { offer: { version: 1, inputs: [{ id: 'price', name: '价格', direction: 'input', dataType: 'number', required: true }],
    outputs: [{ id: 'receipt', name: '回执', direction: 'output', dataType: 'number', required: false, defaultValue: 0 }], dialogActions: [
      { id: 'buy', label: '购买', role: 'accept' }, { id: 'later', label: '留到下次', role: 'other' }, { id: 'dismiss', label: '取消', role: 'cancel' },
    ] } };
  const moduleId = createUiActionModule(project, 'script');
  const closing: UiClickPlan = { id: 'buy_and_return', name: '提交回执', version: 1, steps: [{ id: 'finish', kind: 'finishDialog', actionId: 'buy',
    outputs: { receipt: { version: 1, type: 'number', base: { kind: 'pageInput', pageId: 'offer', parameterId: 'price' } } } }] };
  const nested: UiClickPlan = { id: 'settle_purchase', name: '购买流程', version: 1, reusable: true,
    inputs: [{ id: 'cost', name: '金额', type: 'number' }], steps: [
      { id: 'ask', kind: 'dialog', pageId: 'offer', passActionId: 'buy', inputs: { price: { version: 1, type: 'number', base: { kind: 'planInput', inputId: 'cost' } } } },
      { id: 'dispatch', kind: 'module', graphId: moduleId },
      { id: 'tone', kind: 'sound', asset: { version: 1, type: 'asset', base: { kind: 'resource', resource: 'asset', id: sound.id } } },
      { id: 'animate', kind: 'animation', presetId: 'paper_shake' },
    ], outputs: [{ id: 'total', name: '支付金额', type: 'number', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'ask', outputId: 'receipt' } } }] };
  const plan: UiClickPlan = { id: 'purchase_flow', name: '启动购买', version: 1, reusable: true, steps: [
    { id: 'settle', kind: 'plan', planId: nested.id, inputs: { cost: uiClickLiteral('number', 12) } },
  ], outputs: [{ id: 'total', name: '支付金额', type: 'number', value: { version: 1, type: 'number', base: { kind: 'stepOutput', stepId: 'settle', outputId: 'total' } } }] };
  project.ui.clickPlans = [plan, nested, closing, { id: 'unused_steps', name: '不应携带', version: 1, reusable: true, steps: [] }];
  mount(trigger, 'trigger_steps', plan);
  mount(accept, 'accept_steps', closing);
  return { project, plan, nested, closing, moduleId };
}

function release(project: Project, selected = selection, version = metadata.version): ExtensionSource {
  const built = buildExtension(project, selected, { ...metadata, version }, hashes);
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

test('扩展闭合多结果弹窗、点击步骤、受限动作模块和动态属性依赖，局部标识保留', () => {
  const { project, plan, nested, closing, moduleId } = fixture(), before = structuredClone(project);
  assert.equal(shareableComponents(project).find(item => item.id === moduleId)?.actionModule, true);
  const source = release(project);
  assert.deepEqual(project, before);
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.resources.filter(item => item.kind === 'clickPlan').map(item => item.id).sort(), [plan.id, nested.id, closing.id].sort());
  assert.ok(contents.resources.some(item => item.kind === 'blueprint' && item.id === moduleId));
  assert.ok(contents.resources.some(item => item.kind === 'gamePage' && item.id === 'offer'));
  assert.deepEqual(contents.bindings, [{ id: 'intensity', name: '透明度来源', type: 'number', access: 'read' }]);
  assert.equal(source.manifest.files.length, 1);
  assert.equal(source.project.schemaVersion, uiInteractionProjectFormat);
  assert.deepEqual(developmentSettingsFromSource(source)?.selection.clickPlans, [plan.id]);
  const development = createExtensionDevelopmentProject(source, 'independent_development');
  assert.deepEqual(development.project.ui.clickPlans, source.project.ui.clickPlans);
  assert.equal(development.project.id, 'independent_development');

  const target = createProject('目标作品');
  target.variables.push({ id: 'local_intensity', name: '当前作品的透明度', type: 'number', initial: .6, persistent: false });
  const incoming = expectCandidate(install(target, source, { bindings: { intensity: 'local_intensity' } }));
  const ids = incoming.extensions!.installed[0].idMap;
  const installed = adopt(incoming, metadata.id, 'page_main');
  const livePlan = installed.ui.clickPlans!.find(item => item.id === ids[plan.id])!;
  assert.deepEqual(livePlan.steps, [{ ...plan.steps[0], planId: ids[nested.id] }]);
  assert.deepEqual(livePlan.outputs, plan.outputs);
  const liveNested = installed.ui.clickPlans!.find(item => item.id === ids[nested.id])!;
  assert.deepEqual(liveNested.steps, [
    { ...nested.steps[0], pageId: ids.offer }, { ...nested.steps[1], graphId: ids[moduleId] },
    { ...nested.steps[2], asset: { version: 1, type: 'asset', base: { kind: 'resource', resource: 'asset', id: ids[sound.id] } } },
    { ...nested.steps[3], presetId: ids.paper_shake },
  ]);
  const liveClosing = installed.ui.clickPlans!.find(item => item.id === ids[closing.id])!;
  assert.deepEqual(liveClosing.steps, [{ id: 'finish', kind: 'finishDialog', actionId: 'buy', outputs: {
    receipt: { version: 1, type: 'number', base: { kind: 'pageInput', pageId: ids.offer, parameterId: 'price' } },
  } }]);
  assert.deepEqual(installed.ui.pageInterfaces?.[ids.offer], project.ui.pageInterfaces?.offer);
  assert.equal(installed.ui.customPages.find(page => page.id === ids.offer)?.components.find(item => item.id === ids['offer/control/buy_item'])?.scriptBehaviors?.[0].builtin?.fields.plan, ids[closing.id]);
  const button = installed.ui.components.find(item => item.id === ids['page_main/control/open_offer'])!;
  assert.equal(button.scriptBehaviors?.[0].builtin?.fields.plan, ids[plan.id]);
  assert.deepEqual(button.propertyControls?.opacity?.stack?.base, { kind: 'variable', variableId: 'local_intensity' });
  assert.equal(projectGraphs(installed).find(item => item.id === ids[moduleId])?.actionModule?.passOutputId, 'result');
  const catalog = uiActionAdditionSources(installed);
  assert.equal(catalog.plans.find(item => item.item.id === livePlan.id)?.source, 'extension');
  assert.equal(catalog.modules.find(item => item.item.id === ids[moduleId])?.extensionId, metadata.id);
  assert.equal(extensionResourceModified(installed, metadata.id, plan.id), false);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(installed))).schemaVersion, uiInteractionProjectFormat);
  livePlan.description = '目标作品的本地修改';
  assert.equal(extensionResourceModified(installed, metadata.id, plan.id), true);
});

test('同批更新可迁移内部输出；同名不同类型的结果不能静默改掉保留调用', () => {
  const { project, plan, nested } = fixture();
  const selected: ExtensionSelection = { pages: [], blueprints: [], clickPlans: [plan.id] };
  const initial = release(project, selected), target = createProject();
  const installed = expectCandidate(install(target, initial));
  const ids = installed.extensions!.installed[0].idMap;
  const original = structuredClone(installed);
  const oldDialog = project.ui.pageInterfaces!.offer;
  oldDialog.outputs[0] = { ...oldDialog.outputs[0], dataType: 'string', defaultValue: '无回执' };
  const send = project.ui.clickPlans!.find(item => item.id === 'buy_and_return')!.steps[0];
  if (send.kind !== 'finishDialog') throw new Error('测试应包含提交弹窗的步骤。');
  send.outputs = { receipt: uiClickLiteral('string', '已购买') };
  for (const changed of [plan, nested]) {
    const port = changed.outputs![0];
    port.type = 'string'; port.value.type = 'string';
  }
  const next = release(project, selected, '2.0.0');
  const migrated = expectCandidate(install(installed, next));
  assert.equal(migrated.ui.clickPlans!.find(item => item.id === ids[plan.id])!.outputs![0].type, 'string');
  assert.equal(migrated.ui.pageInterfaces![ids.offer].outputs[0].dataType, 'string');
  assert.deepEqual(installed, original);

  const external = structuredClone(installed);
  const graph = pageGraphOf(external, 'retained_call', '保留的页面调用', [], [], 'ui:main');
  const call = blueprintNodeDefaults('runClickPlan'); call.properties.planId = ids[plan.id]; graph.nodes.push(call);
  synchronizeBlueprintNodeValuePins(external, graph, call);
  assert.equal(call.pins.find(pin => pin.id === 'out_total')?.dataType, 'number');
  const before = structuredClone(external), refused = install(external, next);
  assert.equal(refused.canApply, false);
  assert.equal(refused.candidate, undefined);
  assert.match(refused.problems.join(' '), /点击步骤.*契约已改变.*保留的调用/);
  assert.deepEqual(external, before);
  const removed = planExtension(external, { kind: 'remove', packageId: metadata.id });
  assert.equal(removed.canApply, false);
  assert.match(removed.problems.join(' '), /点击步骤.*引用/);
  assert.deepEqual(external, before);
});

test('组件事件来源匹配所属蓝图的局部编号，不能借用其他组件的事件', () => {
  const button = control('trigger', 'main', 'button', { text: '执行' }), project = pageProject([button]);
  const firstId = createUiActionModule(project, 'script'), secondId = createUiActionModule(project, 'script');
  const first = project.blueprints.find(graph => graph.id === firstId)!, second = project.blueprints.find(graph => graph.id === secondId)!;
  delete first.actionModule; delete second.actionModule;
  if (second.componentDefinition?.version !== 2) assert.fail('测试需要组件第二版。');
  second.componentDefinition.events![0].id = 'second_event';
  button.scriptBehaviors = [{ id: 'mount', version: 2, definition: true, event: 'click', graphId: firstId, inputs: {}, eventSources: { click: button.id } }];
  const selected: ExtensionSelection = { pages: ['main'], blueprints: [], components: [firstId, secondId] };
  const installed = expectCandidate(install(createProject(), release(project, selected)));
  const ids = installed.extensions!.installed[0].idMap;
  const applied = adopt(installed, metadata.id, 'page_main');
  const mount = applied.ui.components.find(item => item.id === ids['page_main/control/trigger'])?.scriptBehaviors?.[0];
  assert.equal(mount?.graphId, ids[firstId]);
  assert.deepEqual(mount?.eventSources, { click: ids['page_main/control/trigger'] });

  button.scriptBehaviors[0].eventSources = { second_event: button.id };
  const before = structuredClone(project);
  const refused = draftExtension(project, selected, metadata);
  assert.ok(refused.problems.some(message => message.includes('组件事件“second_event”在所属资源“' + firstId + '”')));
  assert.deepEqual(project, before);
});

test('动作模块接口可随内部计划同批迁移，但保留的本地或外部调用必须先改', () => {
  const project = createProject(), moduleId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(item => item.id === moduleId)!;
  const plan: UiClickPlan = { id: 'run_check', name: '调用动作', version: 1, reusable: true, steps: [{ id: 'check', kind: 'module', graphId: moduleId }],
    outputs: [{ id: 'result', name: '动作结果', type: 'boolean', value: { version: 1, type: 'boolean', base: { kind: 'stepOutput', stepId: 'check', outputId: 'result' } } }] };
  project.ui.clickPlans = [plan];
  const selected: ExtensionSelection = { pages: [], blueprints: [], components: [moduleId], clickPlans: [plan.id] };
  const installed = expectCandidate(install(createProject(), release(project, selected)));
  const ids = installed.extensions!.installed[0].idMap;

  graph.script!.source = 'function on_click(): number { return 42; }';
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script!.source, { version: 2 })));
  delete graph.actionModule!.passOutputId;
  plan.outputs![0].type = 'number'; plan.outputs![0].value.type = 'number';
  const next = release(project, selected, '2.0.0');
  for (const source of [next, { ...next, manifest: { ...next.manifest, provides: [...next.manifest.provides].reverse() } }]) {
    const upgraded = expectCandidate(install(installed, source));
    assert.equal(upgraded.ui.clickPlans!.find(item => item.id === ids[plan.id])!.outputs![0].type, 'number');
    assert.equal(upgraded.blueprints.find(item => item.id === ids[moduleId])!.exposedOutputs[0].dataType, 'number');
  }

  const edited = structuredClone(installed);
  edited.ui.clickPlans![0].description = '保留此本地版本';
  const external = structuredClone(installed);
  external.ui.clickPlans!.push({ id: 'local_call', name: '我的动作调用', version: 1, steps: [{ id: 'check', kind: 'module', graphId: ids[moduleId] }] });
  for (const work of [edited, external]) {
    const before = structuredClone(work), refused = install(work, next);
    assert.equal(refused.canApply, false);
    assert.equal(refused.candidate, undefined);
    assert.match(refused.problems.join(' '), /动作模块.*契约已改变.*保留的调用/);
    assert.deepEqual(work, before);
  }
  assert.equal(install(edited, next, { useIncoming: [plan.id] }).canApply, true);
});

test('保留改稿不能通过嵌套预设与动作模块沿用已收回的变量写入权限', () => {
  const project = createProject(), moduleId = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(item => item.id === moduleId)!;
  if (!graph.script || graph.componentDefinition?.version !== 2) assert.fail('测试需要第二版脚本动作模块。');
  graph.script.source = 'function on_click(score: string): boolean { setVariable("score", getVariableNumber("score") + 1); return true; }';
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script.source, { version: 2 })));
  graph.exposedInputs[0].required = true;
  delete graph.exposedInputs[0].defaultValue; delete graph.exposedOutputs[0].defaultValue;
  graph.componentDefinition.fields = { score: { type: 'variable', variableType: 'number', access: 'readWrite' } };
  graph.componentDefinition.capabilities = { variables: [{ fieldId: 'score', access: 'readWrite' }] };
  const score = { id: 'score', name: '积分', type: 'number' as const, initial: 1, persistent: false };
  project.variables.push(score);
  const child: UiClickPlan = { id: 'writer', name: '更新指定积分', version: 1, reusable: true, inputs: [{ id: 'target', name: '目标积分', type: 'variable' }], steps: [
    { id: 'write', kind: 'module', graphId: moduleId, inputs: { score: { version: 1, type: 'variable', base: { kind: 'planInput', inputId: 'target' } } } },
  ] };
  const parent: UiClickPlan = { id: 'summary', name: '积分摘要', version: 1, reusable: true, steps: [
    { id: 'update', kind: 'plan', planId: child.id, inputs: { target: { version: 1, type: 'variable', base: { kind: 'resource', resource: 'variable', id: score.id } } } },
  ], outputs: [{ id: 'balance', name: '当前积分', type: 'number', value: { version: 1, type: 'number', base: { kind: 'variable', variableId: score.id } } }] };
  project.ui.clickPlans = [parent, child];
  const selected: ExtensionSelection = { pages: [], blueprints: [], clickPlans: [parent.id, child.id] };
  const source = release(project, selected), target = createProject();
  assert.equal(source.manifest.bindings[0].access, 'readWrite');
  target.variables.push({ ...score, id: 'local_score' });
  const installed = expectCandidate(install(target, source, { bindings: { score: 'local_score' } }));
  const local = installed.ui.clickPlans!.find(item => item.id === installed.extensions!.installed[0].idMap[parent.id])!;
  local.description = '本地修改';

  parent.steps = [];
  const next = release(project, selected, '2.0.0'), before = structuredClone(installed);
  assert.equal(next.manifest.bindings[0].access, 'read');
  const refused = install(installed, next);
  assert.equal(refused.canApply, false);
  assert.match(refused.problems.join(' '), /积分摘要.*本地改稿仍使用旧版的参数或写入权限/);
  assert.equal(refused.candidate, undefined);
  assert.deepEqual(installed, before);

  const replaced = expectCandidate(install(installed, next, { useIncoming: [parent.id] }));
  assert.deepEqual(replaced.ui.clickPlans!.find(item => item.id === local.id)?.steps, []);
  assert.equal(replaced.extensions!.installed[0].manifest.bindings[0].access, 'read');
});

test('未来步骤版本不能被旧读者过滤后安装，也不能从作者工程丢字段重做', () => {
  const { project, plan } = fixture();
  const source = release(project), target = createProject(), original = structuredClone(target);
  const future = structuredClone(source);
  Object.assign(future.project.ui.clickPlans!.find(item => item.id === plan.id)!, { version: 2, futureField: '必须保留' });
  const snapshot = structuredClone(future);
  const refused = install(target, future);
  assert.equal(refused.canApply, false);
  assert.equal(refused.candidate, undefined);
  assert.match(refused.problems.join(' '), /点击步骤.*不兼容/);
  assert.deepEqual(future, snapshot);
  assert.deepEqual(target, original);
  Object.assign(plan, { version: 2, futureField: '必须保留' });
  const before = structuredClone(project);
  assert.match(draftExtension(project, selection, metadata).problems.join(' '), /点击步骤.*不兼容/);
  assert.deepEqual(project, before);
});
