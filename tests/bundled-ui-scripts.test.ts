import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { migrateBundledUiObjects } from '../scripts/lib/bundled-ui-objects';
import { migrateBundledSettingsScripts } from '../scripts/lib/bundled-ui-scripts';
import { extensionFixtureDirectory } from '../scripts/lib/retired-extension-fixtures';
import { templateFixtureDirectory } from '../scripts/lib/retired-template-fixtures';
import { wayfarerKitMetadata, wayfarerKitProject } from '../scripts/lib/wayfarer-kit';
import { wayfarerSettingsIds, wayfarerSettingsScripts } from '../scripts/lib/wayfarer-settings';
import { buildExtension } from '../src/core/extension-authoring';
import { projectSchema, uiPrefabInternalIds, type Project, type UiComponent } from '../src/core/model';
import { uiBehaviorDefinitionProblem } from '../src/core/ui-behavior-definition';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { buildUiObjectInventory } from '../src/core/ui-object-inventory';
import { instantiateUiPrefab } from '../src/core/ui-prefab';
import { inspectUiBehaviorBindings } from '../src/core/ui-script-behaviors';

const ids = wayfarerSettingsIds;
function shipped(folder: string) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const [kind, id] = folder.split('/');
  const directory = kind === 'extensions' ? extensionFixtureDirectory(root, id) : templateFixtureDirectory(root, id);
  return projectSchema.parse(JSON.parse(readFileSync(path.join(directory, 'project.vns.json'), 'utf8')));
}

function intermediate() {
  let previous: Project | undefined;
  wayfarerKitProject(project => { previous = structuredClone(project); });
  assert.ok(previous);
  return migrateBundledUiObjects(previous);
}

function mounts(project: Project) {
  return [project.ui.components, ...project.ui.customPages.map(page => page.components), ...(project.ui.instances ?? []).map(scheme => scheme.components),
    ...(project.ui.prefabs ?? []).map(prefab => prefab.components), ...(project.ui.prefabInstances ?? []).map(instance => instance.baseline.components)]
    .flatMap(parts => parts.flatMap(part => (part.scriptBehaviors ?? []).map(script => ({ parts, part, script }))));
}

test('随附和退役样本的页面、方案、预制体及实例都只挂载具名组件，定义不携带任何行的目标', () => {
  const scripts = wayfarerSettingsScripts();
  for (const folder of ['templates/studio-neutral', 'templates/studio-wayfarer', 'templates/studio-martial-growth', 'templates/aihong',
    'extensions/studio.neutral', 'extensions/studio.wayfarer', 'extensions/studio.wayfarer-kit', 'extensions/studio.martial-growth', 'extensions/studio.attribute-check']) {
    const project = shipped(folder), all = mounts(project);
    assert.deepEqual(all.filter(({ part, script }) => !part.objectRoot || !script.definition).map(({ script }) => script.id), [], folder);
    const known = all.filter(({ script }) => scripts.some(item => item.graph.id === script.graphId));
    const withSettings = ['templates/studio-wayfarer', 'templates/studio-martial-growth', 'extensions/studio.wayfarer-kit'].includes(folder);
    assert.equal(known.length, withSettings ? 13 : 0, folder);
    for (const { parts, part, script } of known) {
      const expected = scripts.find(item => item.graph.id === script.graphId)!, graph = project.blueprints.find(item => item.id === script.graphId)!;
      assert.equal(graph.name, expected.componentName); assert.deepEqual(graph.script, expected.graph.script);
      assert.deepEqual(graph.exposedInputs, expected.graph.exposedInputs); assert.deepEqual(graph.exposedOutputs, expected.graph.exposedOutputs);
      assert.deepEqual(graph.componentDefinition, { version: 1, targets: expected.targets }); assert.equal(uiBehaviorDefinitionProblem(graph), undefined);
      for (const pin of graph.exposedInputs.filter(pin => pin.dataType === 'component')) assert.equal(pin.defaultValue, '');
      const page = parts.filter(peer => peer.page === part.page);
      const checked = inspectUiBehaviorBindings(project, page, [part]); assert.deepEqual(checked.problems, []);
      const binding = checked.bindings.find(item => item.behavior.id === script.id); assert.ok(binding);
      assert.equal(binding.source.id, script.event === 'show' ? part.id : script.sourceId);
      const target = script.inputs.target; assert.ok(target.source === 'component' && page.find(peer => peer.id === target.componentId)?.kind === 'text');
    }
    if (!withSettings) continue;
    const format = project.blueprints.find(graph => graph.id === ids.format); assert.ok(format?.script && !format.componentDefinition);
    const readers = project.blueprints.filter(graph => graph.id === ids.refresh || graph.id === 'martial_night_wayfarer_settings_refresh_0');
    for (const graph of readers) assert.deepEqual(graph.nodes.filter(node => node.type === 'callFunction').map(node => node.properties.graphId).sort(), [ids.show, ids.show, ids.settingShow, ids.settingShow].sort());
    for (const row of project.ui.prefabInstances!.filter(instance => instance.prefabId === ids.prefab)) {
      assert.deepEqual(row.baseline.graphs, []); assert.deepEqual(Object.keys(row.ids).sort(), uiPrefabInternalIds(row.baseline).sort());
    }
  }
});

test('共享源码和名称随定义生效；新增实例的滑条和读数仍是自己的，同页另一行不受重接线影响', () => {
  const project = shipped('templates/studio-wayfarer'), prefab = project.ui.prefabs!.find(item => item.id === ids.prefab)!, initialCount = project.blueprints.length;
  const root = instantiateUiPrefab(project, prefab.id, 'ui:preferences', {}), fresh = project.ui.prefabInstances!.find(instance => instance.rootId === root)!;
  const sound = project.ui.prefabInstances!.find(instance => instance.id === ids.sound)!;
  assert.equal(project.blueprints.length, initialCount);
  const page = project.ui.components.filter(part => part.page === 'preferences'), graph = project.blueprints.find(item => item.id === ids.show)!;
  const source = prefab.components.find(part => part.scriptBehaviors?.some(script => script.graphId === ids.show))!;
  const placedShow = (row: typeof fresh) => page.find(part => part.id === row.ids[source.id])!.scriptBehaviors!.find(script => script.graphId === ids.show)!;
  const first = placedShow(sound), second = placedShow(fresh);
  assert.notEqual(first.id, second.id); assert.notDeepEqual(first.inputs.slider, second.inputs.slider); assert.notDeepEqual(first.inputs.target, second.inputs.target);
  const oldTarget = structuredClone(first.inputs.target); assert.ok(oldTarget.source === 'component');
  const newTarget: UiComponent = { kind: 'text', page: 'preferences', id: 'extra_readout', objectId: root, text: '未写入', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(newTarget); second.inputs.target = { source: 'component', componentId: newTarget.id };
  graph.name = '音量显示 · 改名'; graph.script!.source = graph.script!.source.replace('静音', '无声');
  project.playerDefaults = { musicVolume: 0, soundVolume: 0 };
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project))), parts = reopened.ui.components.filter(part => part.page === 'preferences');
  const inventory = buildUiObjectInventory(reopened, 'ui:preferences', parts);
  for (const row of [fresh, sound]) assert.ok(inventory.get(row.ids[source.id])?.entries.some(entry => entry.kind === 'customComponent' && entry.name === graph.name));
  assert.deepEqual(first.inputs.target, oldTarget);
  const preview = previewUiLogic(reopened, parts, 'ui:preferences', {}, []); assert.equal(preview.incomplete, false);
  for (const id of [newTarget.id, oldTarget.componentId]) assert.equal(preview.components.find(row => row.component.id === id)?.component.text, '无声');
  const built = buildExtension(reopened, { pages: [], blueprints: [], prefabs: [prefab.id] }, wayfarerKitMetadata, {});
  assert.deepEqual(built.problems, []); assert.deepEqual(built.project?.blueprints.map(graph => graph.id).sort(), [ids.show, ids.changed].sort());
  assert.deepEqual(built.project?.ui.prefabs?.[0].graphs, []);
});

test('从已对象化的中间稿迁移，编号和源文决定定义身份，保留作者改名、独立字段及旧事件覆盖', () => {
  const project = intermediate(), sound = project.ui.prefabInstances!.find(instance => instance.id === ids.sound)!;
  const copy = sound.ids.wayfarer_volume_row_part_6;
  project.blueprints.find(graph => graph.id === copy)!.name = '音效行专用标题';
  const old = mounts(project).filter(({ script }) => !script.definition); assert.equal(old.length, 13);
  const report = migrateBundledSettingsScripts(project); assert.equal(report.definitions.size, 4); assert.equal(report.retiredCopies.size, 4);
  assert.equal(project.blueprints.some(graph => graph.id === copy), false);
  const next = mounts(project);
  for (const { part, script } of old) {
    const candidates = next.filter(item => item.script.id === script.id && item.part.id === part.objectId);
    assert.ok(candidates.length && candidates.every(item => item.script.event === script.event));
    for (const { script: mounted } of candidates) {
      assert.ok(mounted.definition);
      for (const [id, input] of Object.entries(script.inputs)) assert.deepEqual(mounted.inputs[id], input.source === 'self' ? { source: 'component', componentId: part.id } : input);
      assert.equal(mounted.sourceId, script.event === 'show' ? undefined : part.id);
      if (script.graphId === copy) assert.equal(mounted.name, '音效行专用标题');
    }
  }
  const snapshot = structuredClone(project); assert.equal(migrateBundledSettingsScripts(project).definitions.size, 0); assert.deepEqual(project, snapshot);
});

test('不按同名推测来源；即使脚本只多一个换行、公开字段不同或事件副本无来源，整份候选也不改', () => {
  const original = intermediate();
  for (const modify of [
    (project: Project) => { project.ui.prefabs![0].graphs[0].script!.source += '\n'; },
    (project: Project) => { project.ui.prefabInstances![0].baseline.graphs[0].exposedInputs[0].name = '自定义字段名'; },
    (project: Project) => { const graph = project.blueprints.find(graph => graph.id === 'wayfarer_sound_row_part_6')!; graph.script!.source += '\n'; },
    (project: Project) => { const script = project.ui.components.flatMap(part => part.scriptBehaviors ?? []).find(script => script.graphId === ids.settingShow)!; const graph = project.blueprints.find(graph => graph.id === script.graphId)!; project.blueprints.push({ ...graph, id: 'author_same_name' }); script.graphId = 'author_same_name'; },
    (project: Project) => { project.blueprints = project.blueprints.filter(graph => graph.id !== ids.settingShow); },
  ]) {
    const project = structuredClone(original); modify(project); const before = structuredClone(project);
    assert.throws(() => migrateBundledSettingsScripts(project), /不能合并|不会合并|不能凭名称合并|不能凭标识补写/);
    assert.deepEqual(project, before);
  }
});
