import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { renameComponentEventId, removeComponentEvent } from '../src/core/component-v2-authoring';
import { createComponentRuntimeSnapshot } from '../src/core/component-v2-state';
import { buildExtension } from '../src/core/extension-authoring';
import { blueprintGraphSchema, createProject, type UiComponent } from '../src/core/model';
import { uiInteractionProjectFormat } from '../src/core/project-format';
import { prepareUiActionModuleScript } from '../src/core/ui-action-module-execution';
import { createUiActionModule, resolveUiActionModuleInputs, uiActionModuleEntry, uiActionModuleInputPorts, uiActionModuleOptions, uiActionModuleOutputPorts, uiActionModuleProblem, uiActionModuleResult, updateUiActionModule } from '../src/core/ui-action-module';
import { uiClickLiteral } from '../src/core/ui-click-steps-authoring';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { expectCandidate, install, sha256 } from './helpers/extension-packages';

function actor(id: string, kind: UiComponent['kind'], page: UiComponent['page'] = 'main'): UiComponent {
  return { id, page, kind, x: .1, y: .1, width: .5, height: .1, text: '未修改' };
}

test('新建两种动作模块，只有显式创建升版，蓝图默认连通到明确放行', () => {
  const project = createProject('动作模块'), originalVersion = project.schemaVersion;
  assert.deepEqual(uiActionModuleOptions(project), []);
  assert.equal(project.schemaVersion, originalVersion);
  const blueprintId = createUiActionModule(project, 'blueprint'), scriptId = createUiActionModule(project, 'script');
  assert.equal(project.schemaVersion, uiInteractionProjectFormat);
  const blueprint = project.blueprints.find(graph => graph.id === blueprintId)!;
  const definition = uiActionModuleEntry(blueprint);
  assert.ok(definition?.entryNodeId);
  const output = blueprint.nodes.find(node => node.type === 'setOutput')!;
  assert.equal(output.properties.value, true);
  assert.ok(output.pins.some(pin => pin.id === 'value' && pin.dataType === 'boolean'));
  assert.ok(blueprint.links.some(link => link.fromNodeId === definition.entryNodeId && link.toNodeId === output.id));
  for (const graph of project.blueprints.filter(graph => graph.actionModule)) {
    assert.equal(uiActionModuleProblem(graph), undefined);
    assert.equal(graph.exposedOutputs.find(pin => pin.id === graph.actionModule!.passOutputId)?.defaultValue, undefined);
    assert.deepEqual(blueprintGraphSchema.parse(JSON.parse(JSON.stringify(graph))).actionModule, graph.actionModule);
  }
  assert.deepEqual(uiActionModuleOptions(project).map(option => [option.id, option.group, option.implementation]), [[blueprintId, 'local', 'blueprint'], [scriptId, 'local', 'script']]);
});

test('蓝图放行是明确的布尔返回，独立的已声明结果类型与默认值被保留', () => {
  const project = createProject('返回端口'), id = createUiActionModule(project, 'blueprint');
  const graph = project.blueprints.find(graph => graph.id === id)!;
  graph.exposedOutputs.push(blueprintPin('text', '反馈', 'output', 'string', '完成'), blueprintPin('motion', '窗口变换', 'output', 'uiTransform'));
  assert.equal(uiActionModuleOutputPorts(graph).find(port => port.id === 'allow')?.required, true);
  const placement = { x: 0.5, opacity: 1 }, result = uiActionModuleResult(graph, { allow: true, motion: placement });
  assert.deepEqual(result, { allow: true, outputs: { allow: true, text: '完成', motion: placement } });
  assert.notStrictEqual(result.outputs.motion, placement);
  assert.deepEqual(uiActionModuleResult(graph, { allow: false, text: '已停止' }), { allow: false, outputs: { allow: false, text: '已停止' } });
  assert.throws(() => uiActionModuleResult(graph, {}), /缺失或类型不符/);
  assert.throws(() => uiActionModuleResult(graph, { allow: 'true' }), /缺失或类型不符/);
  assert.throws(() => uiActionModuleResult(graph, { allow: true, stale: true }), /未声明/);
  assert.throws(() => uiActionModuleResult(graph, { allow: true, motion: { private: true } }), /缺失或类型不符/);
  assert.throws(() => updateUiActionModule(project, id, { passOutputId: 'text' }), /开关输出/);
  updateUiActionModule(project, id, { passOutputId: undefined });
  assert.equal(uiActionModuleOutputPorts(graph).find(port => port.id === 'allow')?.required, false);
  assert.deepEqual(uiActionModuleResult(graph, {}), { allow: true, outputs: { text: '完成' } });
  const allow = graph.exposedOutputs.find(pin => pin.id === 'allow')!;
  allow.defaultValue = true;
  updateUiActionModule(project, id, { passOutputId: 'allow' });
  assert.equal(allow.defaultValue, undefined);
  assert.throws(() => uiActionModuleResult(graph, {}), /缺失或类型不符/);
  graph.exposedInputs.push(blueprintPin('picture', '提示素材', 'input', 'asset', 'not_an_asset_id!'));
  assert.match(uiActionModuleProblem(graph) ?? '', /输入“提示素材”的默认值与声明类型不符/);
});

test('更改动作事件标识原子重绑，仍在使用的入口不可直接移除', () => {
  const project = createProject('入口保护'), id = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(graph => graph.id === id)!;
  if (graph.componentDefinition?.version !== 2) assert.fail('需要第二版组件');
  graph.componentDefinition.events!.push({ id: 'show', event: 'show', scriptFunction: 'on_click' });
  renameComponentEventId(project, id, 'click', 'gate_click');
  assert.equal(graph.actionModule?.eventId, 'gate_click');
  const before = structuredClone(graph);
  assert.throws(() => removeComponentEvent(project, id, 'gate_click'), /动作模块入口/);
  assert.deepEqual(graph, before);
  updateUiActionModule(project, id, { eventId: 'show' });
  removeComponentEvent(project, id, 'gate_click');
  assert.equal(uiActionModuleEntry(graph)?.id, 'show');
  graph.script!.source += '\nfunction wrong(): number { return 1; }';
  graph.componentDefinition.events!.push({ id: 'wrong', event: 'click', scriptFunction: 'wrong' });
  updateUiActionModule(project, id, { eventId: 'wrong' });
  assert.match(uiActionModuleProblem(graph) ?? '', /所选执行函数的返回类型与公开输出不一致/);
});

test('两类动作模块作为组件跨作品安装，保留放行契约并按实际扩展来源分组', () => {
  const project = createProject('模块扩展来源');
  const modules = ['blueprint', 'script'].map(implementation => createUiActionModule(project, implementation as 'blueprint' | 'script'));
  const target = createProject('新作品');
  const local = createUiActionModule(target, 'blueprint');
  target.blueprints.find(graph => graph.id === local)!.name = '本地拦截';
  const release = buildExtension(project, { pages: [], blueprints: [], components: modules }, {
    id: 'example.click-modules', name: '动作模块示例', version: '1.0.0', author: '测试', license: 'CC0',
  }, {});
  assert.deepEqual(release.problems, []);
  assert.ok(release.project && release.manifest);
  const installed = expectCandidate(install(target, { project: release.project, manifest: { ...release.manifest, project: sha256(JSON.stringify(release.project)) } }));
  const installedIds = installed.extensions!.installed[0].idMap;
  const options = uiActionModuleOptions(installed);
  assert.equal(options.length, modules.length + 1);
  assert.equal(options.find(option => option.id === local)?.group, 'local');
  assert.deepEqual(options.filter(option => option.group === 'extension').map(option => option.id).sort(), modules.map(id => installedIds[id]).sort());
  assert.ok(options.every(option => !option.problem));
  for (const id of modules) assert.deepEqual(installed.blueprints.find(graph => graph.id === installedIds[id])?.actionModule, project.blueprints.find(graph => graph.id === id)?.actionModule);
});

function configuredScript() {
  const project = createProject('受限动作模块'), id = createUiActionModule(project, 'script');
  const graph = project.blueprints.find(graph => graph.id === id)!;
  if (graph.componentDefinition?.version !== 2 || !graph.script) assert.fail('需要第二版受限脚本');
  const button = actor('button_owner', 'button'), target = actor('target_caption', 'text'), other = actor('other_caption', 'text', 'pause');
  const peers = [button, target];
  project.ui.components = [...peers, other];
  project.variables.push({ id: 'points', name: '经验', type: 'number', initial: 5, persistent: false });
  graph.script.source = `function on_click(target: component, score: string, amount: number): boolean {
    const count = getStateNumber("count") + amount;
    setState("count", count);
    setText(target, "次数 " + String(count));
    setVariable("score", getVariableNumber("score") + amount);
    emitMessage("动作已完成", count);
    return amount > 2;
  }`;
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(graph.script.source, { version: 2 })));
  delete graph.exposedOutputs[0].defaultValue;
  graph.exposedInputs.find(pin => pin.id === 'score')!.required = true;
  delete graph.exposedInputs.find(pin => pin.id === 'score')!.defaultValue;
  delete graph.exposedInputs.find(pin => pin.id === 'amount')!.defaultValue;
  graph.componentDefinition.fields = { target: { type: 'component', targetKind: 'text' }, score: { type: 'variable', variableType: 'number', access: 'readWrite' }, amount: { type: 'number', min: 1, max: 9, defaultValue: 3 } };
  graph.componentDefinition.capabilities = { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'score', access: 'readWrite' }], emits: ['动作已完成'] };
  graph.componentDefinition.state = [{ id: 'count', name: '次数', type: 'number', initial: 0 }];
  graph.componentDefinition.messages = [{ name: '动作已完成', payloadType: 'number' }];
  return { project, graph, button, target, other, peers };
}

test('模块实参校验范围、默认值、未知实参、变量引用和当前页控件身份', () => {
  const { project, graph, button, target, other, peers } = configuredScript();
  assert.equal(uiActionModuleProblem(graph), undefined);
  const inputs = { target: target.id, score: 'points' };
  assert.deepEqual(uiActionModuleInputPorts(graph).map(port => [port.id, port.type, port.defaultValue]), [['target', 'component', undefined], ['score', 'variable', undefined], ['amount', 'number', 3]]);
  assert.deepEqual(resolveUiActionModuleInputs(project, graph, inputs, peers, button), { ...inputs, amount: 3 });
  for (const [supplied, message] of [
    [{ ...inputs, amount: 10 }, /不能大于/], [{ ...inputs, amount: '7' }, /类型无效/],
    [{ ...inputs, target: other.id }, /当前页面/], [{ ...inputs, target: button.id }, /组件类型/],
    [{ ...inputs, score: '' }, /缺少必填值/], [{ ...inputs, score: 'unknown' }, /变量不存在/],
    [{ ...inputs, removed: '' }, /已不存在/],
  ] as const) assert.throws(() => resolveUiActionModuleInputs(project, graph, supplied, [...peers, other], button), message);
});

test('准备脚本事务不会提交写入或挂载；重复调用相互隔离，false 仅中止后续步骤', () => {
  const { project, graph, button, target, peers } = configuredScript();
  const before = structuredClone(project), snapshot = createComponentRuntimeSnapshot();
  const host = { identity: { pageId: 'ui:main', pageToken: 'main_1', hostId: button.id, mountId: 'click_1' }, isAlive: () => true, getVariable: () => 5 };
  const result = prepareUiActionModuleScript(project, graph, { target: target.id, score: 'points' }, peers, button, snapshot, host);
  assert.equal(result.allow, true);
  assert.deepEqual(result.outputs, { result: true });
  assert.deepEqual(result.groups, [{ id: target.id, assignments: [{ property: 'text', value: '次数 3', writeMode: 'override' }] }]);
  assert.deepEqual(result.variables, { points: 8 });
  assert.deepEqual([...result.writableVariables], ['points']);
  assert.deepEqual(result.snapshot.instances, {});
  assert.deepEqual(result.snapshot.messages, [{ sequence: 1, pageId: 'ui:main', pageToken: 'main_1', name: '动作已完成', payload: 3, sender: { hostId: button.id, mountId: 'click_1' } }]);
  const again = prepareUiActionModuleScript(project, graph, { target: target.id, score: 'points', amount: 1 }, peers, button, result.snapshot, { ...host, identity: { ...host.identity, mountId: 'click_2' } });
  assert.deepEqual(again.outputs, { result: false });
  assert.equal(again.allow, false);
  assert.deepEqual(again.snapshot.messages.map(message => message.payload), [3, 1]);
  assert.deepEqual(again.snapshot.instances, {});
  assert.deepEqual(project, before);
  assert.deepEqual(snapshot, createComponentRuntimeSnapshot());
});

test('脚本事务在后段失败、权限不足或租约过期时不公布已有更改', () => {
  const { project, graph, button, target, peers } = configuredScript();
  const snapshot = createComponentRuntimeSnapshot(), input = { target: target.id, score: 'points' };
  let alive = true;
  const host = { identity: { pageId: 'ui:main', pageToken: 'main_1', hostId: button.id, mountId: 'click_1' }, isAlive: () => alive, getVariable: () => { alive = false; return 5; } };
  const run = () => prepareUiActionModuleScript(project, graph, input, peers, button, snapshot, host);
  assert.throws(run, /同步组件执行预算|原按钮所在页面/);
  assert.equal(alive, false);
  const live = { ...host, isAlive: () => true, getVariable: () => 5 };
  graph.script!.source = graph.script!.source.replace('return amount > 2;', 'return amount / 0 > 2;');
  assert.throws(() => prepareUiActionModuleScript(project, graph, input, peers, button, snapshot, live), /除数不能为 0/);
  if (graph.componentDefinition?.version !== 2) assert.fail();
  graph.componentDefinition.capabilities!.variables![0].access = 'read';
  assert.throws(() => prepareUiActionModuleScript(project, graph, input, peers, button, snapshot, live), /未声明变量字段/);
  assert.deepEqual(snapshot, createComponentRuntimeSnapshot());
  assert.equal(target.text, '未修改');
  assert.equal(project.variables.find(variable => variable.id === 'points')?.initial, 5);
  assert.throws(() => compileBehaviorScript('function on_click(): boolean { return await fetch("example.invalid"); }', { version: 2 }), /未声明|不支持|需要/);
});

test('步骤拒绝脚本宿主返回的无效资源标识，不提交已准备的写入', () => {
  const { project, graph, button, target, peers } = configuredScript();
  if (graph.componentDefinition?.version !== 2 || !graph.script) assert.fail('需要第二版受限脚本');
  const lookup = createBlueprintGraph('function', '查询素材标识');
  lookup.exposedOutputs = [blueprintPin('value', '素材', 'output', 'asset')];
  project.blueprints.push(lookup);
  graph.componentDefinition.capabilities!.functions = [lookup.id];
  updateUiActionModule(project, graph.id, { passOutputId: undefined });
  graph.script.source = `function on_click(target: component, score: string, amount: number): asset {
    setText(target, "待提交");
    return callBlueprintAsset("${lookup.id}");
  }`;
  graph.exposedOutputs = behaviorScriptPins(compileBehaviorScript(graph.script.source, { version: 2 })).exposedOutputs;
  const snapshot = createComponentRuntimeSnapshot(), inputs = { target: target.id, score: 'points' };
  const host = {
    identity: { pageId: 'ui:main', pageToken: 'main_1', hostId: button.id, mountId: 'click_1' }, isAlive: () => true,
    callBlueprint: () => 'constructor',
  };
  assert.throws(() => prepareUiActionModuleScript(project, graph, inputs, peers, button, snapshot, host), /结果“结果”缺失或类型不符/);
  const valid = prepareUiActionModuleScript(project, graph, inputs, peers, button, snapshot, { ...host, callBlueprint: () => '' });
  assert.deepEqual(valid.outputs, { result: '' });
  assert.equal(valid.allow, true);
  assert.equal(valid.groups[0]?.assignments[0]?.value, '待提交');
  assert.equal(target.text, '未修改');
  assert.deepEqual(snapshot, createComponentRuntimeSnapshot());
});

test('点击预演使用选定脚本入口，重复点击从初始状态开始，放行结果可传给后序步骤', () => {
  const { project, graph, button, target, peers } = configuredScript();
  if (graph.componentDefinition?.version !== 2 || !graph.script) assert.fail('需要第二版受限脚本');
  const alternate = `function proceed(target: component, score: string, amount: number): boolean {
    const count = getStateNumber("count") + 1;
    setState("count", count);
    setText(target, "指定入口 " + String(count));
    setVariable("score", getVariableNumber("score") + amount);
    return true;
  }`;
  const denial = graph.script.source.replace('return amount > 2;', 'return false;');
  graph.script.source = `${denial}\n${alternate}`;
  graph.componentDefinition.events!.push({ id: 'alternate', event: 'click', scriptFunction: 'proceed' });
  updateUiActionModule(project, graph.id, { eventId: 'alternate' });
  project.ui.instances = [];
  delete project.ui.activeInstanceId;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.variables.push({ id: 'passed', name: '后序步骤已运行', type: 'boolean', initial: false, persistent: false });
  button.scriptBehaviors = [{ id: 'mount_plan', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'button_plan' } } }];
  project.ui.clickPlans = [{ version: 1, id: 'button_plan', name: '动作模块测试', steps: [
    { id: 'check', kind: 'module', graphId: graph.id, inputs: { target: uiClickLiteral('component', target.id), score: uiClickLiteral('variable', 'points') } },
    { id: 'capture', kind: 'setVariable', variableId: 'passed', value: { version: 1, type: 'boolean', base: { kind: 'stepOutput', stepId: 'check', outputId: 'result' } } },
  ] }];
  const click = { kind: 'click', componentId: button.id } as const;
  const view = (count: number) => previewUiLogic(project, peers, 'ui:main', {}, Array.from({ length: count }, () => click), { host: 'title', timed: true });
  const caption = (result: ReturnType<typeof view>) => result.components.find(row => row.component.id === target.id)?.component.text;
  const allowed = view(2);
  assert.equal(allowed.incomplete, false);
  assert.equal(allowed.variables.points, 11);
  assert.equal(allowed.variables.passed, true);
  assert.equal(caption(allowed), '指定入口 1');
  assert.deepEqual(allowed.componentRuntime.instances, {});

  updateUiActionModule(project, graph.id, { eventId: 'click' });
  const stopped = view(1);
  assert.equal(stopped.incomplete, false);
  assert.equal(stopped.variables.points, 8);
  assert.equal(stopped.variables.passed, false);
  assert.equal(caption(stopped), '次数 3');
  assert.deepEqual(stopped.componentRuntime.instances, {});

  graph.script.source = `${denial.replace('return false;', 'return 1 / (amount - amount) > 0;')}\n${alternate}`;
  const failed = view(1);
  assert.equal(failed.incomplete, true);
  assert.equal(failed.variables.points, 5);
  assert.equal(failed.variables.passed, false);
  assert.equal(caption(failed), '未修改');
  assert.deepEqual(failed.componentRuntime, createComponentRuntimeSnapshot());
});

test('蓝图动作模块同时放行和返回文字，下一步骤读取本次结果而非默认值', () => {
  const project = createProject('蓝图动作模块'), graphId = createUiActionModule(project, 'blueprint');
  const graph = project.blueprints.find(item => item.id === graphId)!;
  const allow = graph.nodes.find(node => node.type === 'setOutput')!, output = blueprintNodeDefaults('setOutput', 2);
  graph.exposedOutputs.push(blueprintPin('remark', '处理回执', 'output', 'string', '默认回执'));
  output.properties = { outputId: 'remark', value: '本次已处理' };
  graph.nodes.push(output);
  graph.links.push({ id: 'flow_remark', fromNodeId: allow.id, fromPinId: 'exec_out', toNodeId: output.id, toPinId: 'exec_in' });
  const button = actor('button_owner', 'button');
  button.scriptBehaviors = [{ id: 'mount_plan', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'button_plan' } } }];
  project.ui.instances = [];
  delete project.ui.activeInstanceId;
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  project.ui.components = [button];
  project.variables.push({ id: 'remark', name: '回执', type: 'string', initial: '未处理', persistent: false });
  project.ui.clickPlans = [{ version: 1, id: 'button_plan', name: '蓝图动作模块测试', steps: [
    { id: 'process', kind: 'module', graphId },
    { id: 'capture', kind: 'setVariable', variableId: 'remark', value: { version: 1, type: 'string', base: { kind: 'stepOutput', stepId: 'process', outputId: 'remark' } } },
  ] }];
  synchronizeBlueprintSignatures(project);
  const view = () => previewUiLogic(project, [button], 'ui:main', {}, [{ kind: 'click', componentId: button.id }], { host: 'title', timed: true });
  const allowed = view();
  assert.equal(allowed.incomplete, false);
  assert.equal(allowed.variables.remark, '本次已处理');
  assert.deepEqual(allowed.componentRuntime.instances, {});
  graph.links.shift();
  const failed = view();
  assert.equal(failed.incomplete, true);
  assert.equal(failed.variables.remark, '未处理');
  assert.deepEqual(failed.componentRuntime.instances, {});
});
