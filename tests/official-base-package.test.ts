import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildOfficialBasePackage, createOfficialBaseAuthoring, officialBaseComponentIds, officialBasePackageMetadata, officialBaseStandalonePrefabIds } from '../scripts/lib/official-base-package-content';
import { compileBehaviorScript, evaluateBehaviorScriptTransaction, type ScriptHost, type ScriptValue } from '../src/core/behavior-script';
import { packageContents } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { createProject, projectSchema, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { uiBehaviorDefinitionProblem } from '../src/core/ui-behavior-definition';
import { uiComponentRouteNodeProblems } from '../src/core/ui-behavior-route-data';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { managedUiListProblems } from '../src/core/ui-managed-list';
import { builtinUiPages, uiQuickButtons } from '../src/core/ui-page-catalog';
import { instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { systemPrefabParts, systemPrefabSourceId, systemUiPrefabs, systemUiPrefabSource } from '../src/core/ui-system-prefabs';
import { validateProject } from '../src/core/validate';

test('内置1.1提供3个实际逻辑组件和20个完整预制体，不重复包装属性来源', () => {
  const source = buildOfficialBasePackage();
  assert.deepEqual(source, buildOfficialBasePackage());
  assert.equal(source.manifest.id, 'studio.base');
  assert.equal(source.manifest.version, '1.1.0');
  assert.equal(source.manifest.name, officialBasePackageMetadata.name);
  assert.deepEqual(source.manifest.dependencies, []);
  assert.equal(source.manifest.bindings.length, 12);
  assert.ok(source.manifest.bindings.every(binding => binding.access === 'readWrite' && source.project.variables.some(variable => variable.id === binding.id)));
  assert.deepEqual(source.manifest.files, []);
  assert.deepEqual(source.project.assets, []);
  assert.equal(source.manifest.provides.filter(item => item.kind === 'component').length, 3);
  assert.equal(source.manifest.provides.filter(item => item.kind === 'prefab').length, 20);
  assert.ok(source.manifest.provides.every(item => item.kind === 'component' || item.kind === 'prefab'));
  assert.deepEqual(projectSchema.parse(source.project), source.project);
  assert.deepEqual(packageContents(source).problems, []);
  assert.deepEqual(validateProject(source.project).filter(issue => issue.severity === 'error'), []);
  assert.equal(source.manifest.project, createHash('sha256').update(JSON.stringify(source.project, null, 2) + '\n').digest('hex'));
});

test('官方组件包含可编辑页面功能接线和有状态脚本，不以空蓝图包装功能', () => {
  const { project } = createOfficialBaseAuthoring();
  for (const graph of project.blueprints) {
    assert.ok(graph.componentDefinition?.version === 2, graph.name);
    assert.equal(uiBehaviorDefinitionProblem(graph), undefined, graph.name);
    if (graph.script) {
      assert.equal(graph.script.language, 'vns-ts');
      assert.equal(graph.script.version, 2);
      assert.ok(graph.componentDefinition?.state?.length);
      assert.ok(graph.componentDefinition?.events?.length);
      assert.match(graph.script.source, /setState\(/);
      assert.match(graph.script.source, /setText\(/);
      assert.match(graph.script.source, /emitMessage\(/);
    } else {
      assert.ok(graph.nodes.some(node => node.type === 'getInput'));
      assert.ok(graph.nodes.some(node => node.type === 'uiComponentRoute'));
      assert.equal(graph.links.length, graph.exposedInputs.length);
      assert.deepEqual(uiComponentRouteNodeProblems(graph), []);
    }
    assert.equal(graph.native, undefined);
  }
  assert.deepEqual(project.blueprints.map(graph => graph.id), ['studio_dialogue_display', 'studio_click_counter', 'studio_countdown']);
  const confirmation = project.ui.prefabs!.find(prefab => prefab.id === 'studio_system_confirmationwindow')!;
  assert.ok(confirmation.components.every(component => !component.controller && !component.scriptBehaviors));
  assert.deepEqual(confirmation.components.filter(component => component.kind === 'button').map(component => component.action), ['confirmYes', 'confirmNo']);
});

test('官方预制体保留既有来源身份，快捷按钮和名单模板、查看器均能拆改，已撤下页面不重新提供', () => {
  const { project } = createOfficialBaseAuthoring();
  for (const source of project.ui.prefabs!) {
    assert.deepEqual(uiPrefabProblems(project, source), [], source.name);
    assert.ok(source.components.every(component => component.objectRoot || component.objectId));
    assert.ok(source.components.every(component => !component.controller && !component.template));
    assert.deepEqual(source.graphs, []);
  }
  for (const item of systemUiPrefabs) for (const part of systemPrefabParts(item.id)) {
    assert.ok(project.ui.prefabs!.some(prefab => prefab.id === systemPrefabSourceId(part)), part);
  }
  for (const [page, descriptor] of Object.entries(builtinUiPages)) if (descriptor.authoringRetired) {
    assert.equal(project.ui.prefabs!.some(prefab => prefab.id === `studio_system_${page.toLowerCase()}`), false, page);
  }
  const quick = project.ui.prefabs!.find(prefab => prefab.id === systemPrefabSourceId('quickMenu'))!;
  assert.deepEqual(quick.components.filter(component => component.kind === 'button').map(component => component.action), uiQuickButtons.map(([action]) => action));
  for (const kind of ['gallery', 'music', 'voice'] as const) {
    const source = project.ui.prefabs!.find(prefab => prefab.id === officialBaseStandalonePrefabIds[kind])!;
    const host = source.components.find(component => component.id === source.rootId)!;
    const list = host.scriptBehaviors?.find(behavior => behavior.builtin?.list)?.builtin?.list;
    assert.ok(list);
    assert.equal(list.kind, kind);
    assert.deepEqual(list.items, []);
    assert.deepEqual(managedUiListProblems(project, host, list, source.components), []);
    assert.ok(source.components.some(component => component.id === list.templateRootId && component.objectRoot));
    assert.ok(source.components.some(component => component.id === list.slots.label && component.kind === 'text'));
    if (kind === 'voice') assert.ok(source.components.some(component => component.id === list.slots.slider && component.kind === 'preference'));
    if (kind === 'gallery') {
      assert.ok(source.components.some(component => component.id === list.chrome.viewerImage && component.kind === 'image'));
      assert.ok(source.components.some(component => component.id === list.chrome.close && component.kind === 'button'));
    }
  }
});

test('已有标题、对白、确认框和设置布局转为组件后，实际解析出的功能与外观保持一致', () => {
  const { project } = createOfficialBaseAuthoring();
  const visible = (components: UiComponent[]) => JSON.parse(JSON.stringify(components.map(({ controller: _controller, scriptBehaviors: _behaviors, ...component }) => component)));
  for (const part of ['main', 'say', 'preferences', 'confirmationWindow'] as const) {
    const pageId = part === 'confirmationWindow' ? 'ui:messageBox' : `ui:${part}`;
    const original = systemUiPrefabSource(project, part, pageId);
    const updated = project.ui.prefabs!.find(prefab => prefab.id === original.id)!;
    const before = resolveUiControllerPage(project, original.components, pageId);
    const after = resolveUiControllerPage(project, updated.components, pageId);
    assert.deepEqual(before.problems, [], part);
    assert.deepEqual(after.problems, [], part);
    assert.deepEqual(visible(after.components), visible(before.components), part);
  }
});

function instance(graph: BlueprintGraph) {
  assert.ok(graph.script && graph.componentDefinition?.version === 2);
  const state: Record<string, ScriptValue> = Object.fromEntries((graph.componentDefinition.state ?? []).map(field => [field.id, structuredClone(field.initial)]));
  let text = '';
  const messages: { name: string; value?: ScriptValue }[] = [];
  const host: ScriptHost = {
    getState: id => state[id],
    capabilities: {
      components: { label: { write: ['text'] } },
      state: Object.fromEntries((graph.componentDefinition.state ?? []).map(field => [field.id, { type: field.type, itemType: field.itemType }])),
      messages: Object.fromEntries((graph.componentDefinition.messages ?? []).map(message => [message.name, { type: message.payloadType }])),
    },
  };
  return {
    state, messages, text: () => text,
    run(functionName: string, inputs: Record<string, ScriptValue>) {
      const program = compileBehaviorScript(graph.script!.source, { version: 2, functionName });
      const result = evaluateBehaviorScriptTransaction(program, { ...inputs, target: 'label' }, host);
      for (const write of result.journal.stateWrites) state[write.id] = structuredClone(write.value);
      for (const write of result.journal.writes) if (write.componentId === 'label' && write.property === 'text') text = String(write.value);
      messages.push(...result.journal.messages);
      return result.journal;
    },
  };
}

test('倒计时私有状态按实例隔离，归零只发一次消息；计数按配置增减并能重新显示初始化', () => {
  const { project } = createOfficialBaseAuthoring();
  const countdown = project.blueprints.find(graph => graph.id === officialBaseComponentIds.countdown)!;
  const short = instance(countdown), long = instance(countdown);
  short.run('initialize', { seconds: 2 }); long.run('initialize', { seconds: 4 });
  short.run('tick', { seconds: 2 }); long.run('tick', { seconds: 4 });
  assert.equal(short.text(), '1'); assert.equal(long.text(), '3');
  short.run('tick', { seconds: 2 });
  assert.deepEqual(short.run('tick', { seconds: 2 }), { writes: [], stateWrites: [], variableWrites: [], messages: [] });
  assert.deepEqual(short.messages, [{ name: 'studio.countdown.finished', value: 0 }]);
  assert.equal(long.state.remaining, 3);
  const counter = instance(project.blueprints.find(graph => graph.id === officialBaseComponentIds.counter)!);
  counter.run('initialize', { initial: 7, step: -2 }); counter.run('increment', { initial: 7, step: -2 });
  assert.equal(counter.text(), '5');
  assert.deepEqual(counter.messages, [{ name: 'studio.counter.changed', value: 5 }]);
  counter.run('initialize', { initial: 10, step: 1 });
  assert.equal(counter.state.count, 10);
});

test('从官方包复制预制体时连同定义重映射，两次实例目标独立，改副本不会改包', () => {
  const source = buildOfficialBasePackage(), before = structuredClone(source);
  const share = planResourceShare(source.project, [`prefab:${officialBaseStandalonePrefabIds.counter}`]);
  assert.deepEqual(share.problems, []);
  assert.ok(share.data);
  assert.deepEqual(share.data.systemPages, []);
  assert.equal(share.data.body.blueprints?.length, 1);
  const result = mergeResourceShare(createProject('可编辑副本'), share.data), project = result.project;
  assert.equal(project.blueprints.length, 1);
  assert.notEqual(project.blueprints[0].id, officialBaseComponentIds.counter);
  const copied = project.ui.prefabs![0];
  assert.notEqual(copied.id, officialBaseStandalonePrefabIds.counter);
  assert.equal(copied.components[0].scriptBehaviors?.[0].graphId, project.blueprints[0].id);
  assert.ok(project.extensions?.credits?.some(credit => credit.id === 'studio.base' && credit.version === '1.1.0'));
  const first = instantiateUiPrefab(project, copied.id, 'ui:main', {});
  const second = instantiateUiPrefab(project, copied.id, 'ui:main', {});
  const behavior = (id: string) => project.ui.components.find(component => component.id === id)!.scriptBehaviors![0];
  assert.notDeepEqual(behavior(first).inputs.target, behavior(second).inputs.target);
  assert.notEqual(behavior(first).eventSources?.on_click, behavior(second).eventSources?.on_click);
  copied.name = '我修改的计数器';
  project.blueprints[0].script!.source = project.blueprints[0].script!.source.replace(' + step', ' + step * 2');
  assert.deepEqual(source, before);
});

test('基础包走普通扩展安装而不改写作品已有页面，源包与调用方数据保持不变', () => {
  const source = buildOfficialBasePackage();
  const project = createProject('原有作品');
  project.ui.components.push({ id: 'authored_title', kind: 'text', page: 'main', text: '保留原稿', x: .1, y: .1, width: .8, height: .1 });
  project.ui.pages = { main: { layout: 'custom' } };
  project.variables.push(...structuredClone(source.project.variables));
  const original = structuredClone(project);
  const plan = planExtension(project, { kind: 'install', packageId: source.manifest.id, bindings: Object.fromEntries(source.manifest.bindings.map(binding => [binding.id, binding.id])) }, source);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.canApply, true);
  assert.ok(plan.candidate);
  assert.deepEqual(plan.candidate.ui.components, original.ui.components);
  assert.deepEqual(plan.candidate.ui.pages, original.ui.pages);
  assert.equal(plan.candidate.extensions?.installed[0].id, 'studio.base');
  assert.deepEqual(project, original);
});
