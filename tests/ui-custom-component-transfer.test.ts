import test from 'node:test';
import assert from 'node:assert/strict';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { buildExtension } from '../src/core/extension-authoring';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { createProject, projectSchema, type BlueprintGraph, type UiComponent } from '../src/core/model';
import { componentV2ProjectFormat } from '../src/core/project-format';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { hideInheritedUiObject, removeUiObject } from '../src/core/ui-hierarchy-edit';
import { insertUiObject, uiObjectRoot } from '../src/core/ui-objects';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { expectCandidate, install, packageSource, sha256 } from './helpers/extension-packages';

function fixture() {
  const project = createProject('自定义组件复制');
  project.schemaVersion = componentV2ProjectFormat;
  const source = 'function update(text: component): void { setText(text, "更新"); }';
  const graph: BlueprintGraph = { id: 'update_text', name: '更新文字组件', kind: 'function', nodes: [], links: [],
    script: { language: 'vns-ts', version: 2, source }, ...behaviorScriptPins(compileBehaviorScript(source, { version: 2 })),
    componentDefinition: { version: 2, targets: { text: 'text' } } };
  project.ui.pages = { main: { layout: 'custom' }, pause: { layout: 'custom' } };
  const owner = insertUiObject(project, 'ui:main', undefined, { name: '装载对象' });
  const triggerRoot = insertUiObject(project, 'ui:main', undefined, { parentId: owner.id, name: '触发按钮' });
  const labelRoot = insertUiObject(project, 'ui:main', undefined, { parentId: owner.id, name: '目标文字' });
  const sharedRect = { x: 0, y: 0, width: 1, height: 1 };
  const trigger: UiComponent = { ...sharedRect, id: 'trigger', page: 'main', kind: 'button', objectId: triggerRoot.id, text: '更新' };
  const label: UiComponent = { ...sharedRect, id: 'text', page: 'main', kind: 'text', objectId: labelRoot.id, text: '目标文字' };
  project.ui.components.push(trigger, label);
  owner.scriptBehaviors = [{ version: 2, id: 'update_instance', name: '此处文字', graphId: graph.id, definition: true,
    event: 'click', sourceId: trigger.id, inputs: { text: { source: 'component', componentId: label.id } } }];
  project.blueprints = [graph];
  return { project, owner, triggerRoot, trigger, label, graph };
}

function verifyCopy(project: ReturnType<typeof createProject>, rootId: string, graphId: string) {
  const root = project.ui.components.find(item => item.id === rootId)!, behavior = root.scriptBehaviors![0];
  const source = project.ui.components.find(item => item.id === behavior.sourceId);
  const input = behavior.inputs.text;
  assert.equal(behavior.graphId, graphId);
  assert.equal(behavior.name, '此处文字');
  assert.equal(root.objectRoot, true);
  assert.ok(source?.kind === 'button');
  assert.equal(uiObjectRoot(project.ui.components, source.id)?.parentId, rootId);
  assert.ok(input?.source === 'component');
  const target = project.ui.components.find(item => item.id === input.componentId);
  assert.ok(target?.kind === 'text');
  assert.equal(uiObjectRoot(project.ui.components, target.id)?.parentId, rootId);
  assert.notEqual(source.objectId, target.objectId);
  return behavior;
}

test('custom component copy remaps internal targets and trigger but not its public pin or definition', () => {
  const { project, owner, graph } = fixture();
  const [root] = pasteUiSelection(project, captureUiSelection(project, 'ui:main', [owner.id]), 'ui:pause');
  const copied = verifyCopy(project, root, graph.id);
  assert.notEqual(copied.id, owner.scriptBehaviors![0].id);
  assert.notEqual(copied.sourceId, owner.scriptBehaviors![0].sourceId);
  assert.deepEqual(Object.keys(copied.inputs), ['text']);
  assert.equal(projectSchema.parse(project).schemaVersion, componentV2ProjectFormat);
});

test('deleting, hiding and cross-page cutting a remaining custom component trigger are refused atomically', () => {
  const { project, triggerRoot, trigger } = fixture();
  project.ui.instances = [{ id: 'other', name: '继承方案', components: [] }];
  const before = structuredClone(project);
  assert.throws(() => removeUiObject(project, triggerRoot.id), /组件“装载对象”仍引用“更新”/);
  assert.deepEqual(project, before);
  const cut = captureUiSelection(project, 'ui:main', [trigger.id], { cut: true });
  assert.deepEqual(cut.roots, [triggerRoot.id]);
  assert.throws(() => pasteUiSelection(project, cut, 'ui:pause'), /装载对象.*的组件还在使用所选控件/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'other';
  const inherited = structuredClone(project);
  assert.throws(() => hideInheritedUiObject(project, triggerRoot.id), /自定义组件.*触发来源/);
  assert.equal(project.ui.instances[0].hiddenComponentIds, undefined);
  assert.deepEqual(project, inherited);
});

test('copy retains settings for a missing definition but capturing a shareable prefab reports what to recover', () => {
  const { project, owner, graph } = fixture();
  project.blueprints = [];
  const [root] = pasteUiSelection(project, captureUiSelection(project, 'ui:main', [owner.id]), 'ui:main');
  assert.equal(verifyCopy(project, root, graph.id).definition, true);
  assert.throws(() => createUiPrefab(project, 'ui:main', [root], '缺失包'), /缺少定义.*恢复对应扩展/);
  assert.equal(project.ui.prefabs?.length ?? 0, 0);
});

test('prefab instances and a copied prefab instance share one definition with independent attachments', () => {
  const { project, owner, graph } = fixture();
  const prefab = createUiPrefab(project, 'ui:main', [owner.id], '通用文字组件卡');
  assert.equal(prefab.graphs.length, 0);
  const first = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const second = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const [third] = pasteUiSelection(project, captureUiSelection(project, 'ui:main', [first]), 'ui:main');
  const instances = [first, second, third].map(root => verifyCopy(project, root, graph.id));
  assert.equal(new Set(instances.map(item => item.id)).size, 3);
  assert.equal(new Set(instances.map(item => item.sourceId)).size, 3);
  assert.equal(project.blueprints.length, 1);
});

test('extension carries prefab and shared definition, updates compatibly, and can recover a missing definition without modifying attachment data', () => {
  const { project, owner, graph } = fixture();
  const prefab = createUiPrefab(project, 'ui:main', [owner.id], '可分享组件卡');
  const packageId = 'transfer.custom-component';
  const release = (version: string) => {
    const built = buildExtension(project, { pages: [], blueprints: [], prefabs: [prefab.id] }, { id: packageId, name: '组件包', version, author: '测试', license: '允许使用' }, {});
    assert.deepEqual(built.problems, []);
    assert.ok(built.manifest && built.project);
    return { manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) }, project: built.project };
  };
  let consumer = expectCandidate(install(createProject('接收工程'), release('1.0.0')));
  const definitionId = consumer.blueprints[0].id, installedPrefab = consumer.ui.prefabs![0];
  const target = instantiateUiPrefab(consumer, installedPrefab.id, 'ui:main', {});
  const original = verifyCopy(consumer, target, definitionId);
  assert.deepEqual(consumer.blueprints[0].componentDefinition?.targets, { text: 'text' });
  assert.equal(consumer.schemaVersion, componentV2ProjectFormat);
  graph.description = '新版，只改变说明';
  const compatible = release('1.0.1');
  consumer = expectCandidate(install(consumer, compatible));
  assert.deepEqual(verifyCopy(consumer, target, definitionId), original);
  assert.equal(consumer.blueprints[0].description, graph.description);
  graph.componentDefinition = { version: 2 };
  const incompatible = install(consumer, release('1.0.2'));
  assert.equal(incompatible.canApply, false);
  assert.match(incompatible.problems.join('；'), /接口已经改变/);
  assert.equal(planExtension(consumer, { kind: 'remove', packageId }).canApply, false);
  const detached = expectCandidate(planExtension(consumer, { kind: 'detach', packageId }));
  assert.deepEqual(verifyCopy(detached, target, definitionId), original);
  consumer.blueprints = [];
  const recovered = expectCandidate(install(consumer, compatible));
  assert.equal(recovered.blueprints[0].id, definitionId);
  assert.deepEqual(verifyCopy(recovered, target, definitionId), original);
});

test('a declarative route remaps its work parameter but keeps the public pin and target enum stable', () => {
  const { project, graph } = fixture();
  const source = 'function display(text: component): void { return; }';
  graph.script = { language: 'vns-ts', version: 2, source };
  Object.assign(graph, behaviorScriptPins(compileBehaviorScript(source, { version: 2 })));
  graph.componentDefinition!.routes = { text: { kind: 'display', property: 'text', parameterId: 'text' } };
  project.variables.push({ id: 'text', name: '来源正文', type: 'string', initial: '', persistent: false });
  const built = buildExtension(project, { pages: [], blueprints: [graph.id] }, { id: 'transfer.custom-route', name: '声明联动包', version: '1.0.0', author: '测试', license: '允许使用' }, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.manifest && built.project);
  const consumer = createProject('接收工程');
  consumer.variables.push({ id: 'recipient_text', name: '接收正文', type: 'string', initial: '另一份', persistent: false });
  const installed = expectCandidate(install(consumer, { manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) }, project: built.project },
    { bindings: { text: 'recipient_text' } }));
  assert.deepEqual(installed.blueprints[0].componentDefinition, { version: 2, targets: { text: 'text' }, routes: { text: { kind: 'display', property: 'text', parameterId: 'recipient_text' } } });
});

test('same-name same-ID definitions from different packages stay distinct during install, upgrade and removal', () => {
  const title = '同名定义'.repeat(30), callName = '同名调用';
  const { project: origin, graph: template } = fixture();
  const author = (id: string, version: string, text: string, withPage = false) => {
    const project = structuredClone(origin), graph = project.blueprints[0];
    Object.assign(graph, { name: title, callName, script: { ...graph.script!, source: `function update(text: component): void { setText(text, "${text}"); }` } });
    return packageSource(id, version, project, [{ kind: 'blueprint', id: graph.id, name: title },
      ...(withPage ? [{ kind: 'page' as const, id: 'page_main', name: '独立页面', slot: 'main' as const }] : [])]);
  };
  const receiver = createProject('接收工程'), first = author('transfer.first', '1.0.0', '甲'), second = author('transfer.second', '1.0.0', '乙', true);
  receiver.blueprints.push({ ...structuredClone(template), id: 'local_blueprint', name: '本地蓝图', callName });
  const local = structuredClone(receiver.blueprints[0]);
  let mixed = expectCandidate(install(expectCandidate(install(receiver, first)), second));
  mixed = expectCandidate(planExtension(mixed, { kind: 'adopt', packageId: second.manifest.id, resourceId: 'page_main' }));
  const definition = (project: typeof mixed, id: string) => project.blueprints.find(graph => graph.id === project.extensions?.installed.find(pkg => pkg.id === id)?.idMap[template.id])!;
  const firstGraph = definition(mixed, first.manifest.id), secondGraph = definition(mixed, second.manifest.id);
  assert.notEqual(firstGraph.id, secondGraph.id);
  assert.equal(firstGraph.name, title);
  assert.notEqual(secondGraph.name, title);
  assert.equal(secondGraph.name.length, 120);
  assert.notEqual(firstGraph.callName, secondGraph.callName);
  assert.notEqual(secondGraph.callName, callName);
  assert.match(firstGraph.script!.source, /甲/);
  assert.match(secondGraph.script!.source, /乙/);
  const binding = mixed.ui.components.find(component => component.scriptBehaviors?.length)!.scriptBehaviors![0];
  assert.equal(binding.graphId, secondGraph.id);
  assert.equal(extensionResourceModified(mixed, second.manifest.id, template.id), false);
  const removed = expectCandidate(planExtension(mixed, { kind: 'remove', packageId: first.manifest.id }));
  assert.ok(!removed.blueprints.some(graph => graph.id === firstGraph.id));
  assert.deepEqual(definition(removed, second.manifest.id), secondGraph);
  const updated = expectCandidate(install(removed, author(second.manifest.id, '1.0.1', '乙新版', true)));
  const updatedGraph = definition(updated, second.manifest.id);
  assert.equal(updatedGraph.id, secondGraph.id);
  assert.equal(updatedGraph.name, secondGraph.name);
  assert.equal(updatedGraph.callName, secondGraph.callName);
  assert.match(updatedGraph.script!.source, /乙新版/);
  assert.deepEqual(updated.ui.components.find(component => component.scriptBehaviors?.length)!.scriptBehaviors![0], binding);
  assert.deepEqual(updated.blueprints.find(graph => graph.id === local.id), local);
  assert.equal(extensionResourceModified(updated, second.manifest.id, template.id), false);
});
