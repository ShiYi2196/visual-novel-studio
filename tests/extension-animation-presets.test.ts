import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { buildExtension, draftExtension, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionResourceModified, planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { uiAnimationPresetProjectFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import type { UiAnimationPreset } from '../src/core/ui-animation-presets';
import { createUiPrefab, instantiateUiPrefab, uiPrefabProblems } from '../src/core/ui-prefab';
import { adopt, control, expectCandidate, graphOf, install, objectControls, objectPageProject, pageGraphOf, sayControls, sha256 } from './helpers/extension-packages';

const metadata = { id: 'transfer.animation-presets', name: '动画预设扩展', author: '作者', license: 'CC0', version: '1.0.0' };
const official = 'builtin_fade_out';
const motion: UiAnimationPreset = { id: 'card_motion', name: '卡片进场', duration: .5, tracks: [
  { property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: .5, value: 1, easing: 'easeout' }] },
] };
const archived = { ...motion, id: 'archived_motion', name: '原来的卡片进场' };
const spare = { ...motion, id: 'unshared_motion', name: '没使用的曲线' };
const presetOnly: ExtensionSelection = { pages: [], blueprints: [], animationPresets: [motion.id] };
const presetNodes = (graph: BlueprintGraph) => graph.nodes.filter(node => node.type === 'playUiAnimationPreset');
const presetCalls = (graph: BlueprintGraph) => presetNodes(graph).map(node => node.properties.presetId);
function onClickAnimation(project: Project, id: string, componentId: string, presetId = motion.id, pageId = 'ui:main', targetId = componentId) {
  const graph = pageGraphOf(project, id, id, [
    { id: `${id}_click`, type: 'eventClick', properties: { componentId } },
    { id: `${id}_play`, type: 'playUiAnimationPreset', properties: { presetId, componentId: targetId, wait: false } },
    { id: `${id}_official`, type: 'playUiAnimationPreset', properties: { presetId: official, componentId: targetId, wait: false } },
  ], [[`${id}_click`, 'exec', `${id}_play`, 'exec_in'], [`${id}_play`, 'exec_out', `${id}_official`, 'exec_in']], pageId);
  graph.uiInstanceId = 'base';
  return graph;
}

function release(project: Project, selection: ExtensionSelection, version = metadata.version, id = metadata.id): ExtensionSource {
  const built = buildExtension(project, selection, { ...metadata, id, version }, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}

function componentDefinition(project: Project) {
  const graph = graphOf(project, 'motion_component', '可复用卡片动画组件', [
    { id: 'shown', type: 'event' },
    { id: 'read_target', type: 'getInput', properties: { inputId: 'target' } },
    { id: 'play_motion', type: 'playUiAnimationPreset', properties: { presetId: motion.id } },
  ], [], { exposedInputs: [blueprintPin('target', '目标按钮', 'input', 'component')] });
  graph.componentDefinition = { version: 2, fields: { target: { type: 'component', targetKind: 'button' } },
    events: [{ id: 'show_card', event: 'show', entryNodeId: 'shown' }], capabilities: { objects: [{ fieldId: 'target', access: 'write' }] } };
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, 'shown', 'exec', 'play_motion', 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, 'read_target', 'value', 'play_motion', 'componentId'), undefined);
  return graph;
}

function animatedPrefabProject() {
  const button = control('card_button', 'main', 'button', { parentId: 'card_root', text: '播放曲线' });
  const root = control('card_root', 'main', 'panel', { objectRoot: true, name: '卡片对象' });
  const project = objectPageProject([root, button]);
  project.ui.animationPresets = structuredClone([motion, archived, spare]);
  const graph = onClickAnimation(project, 'card_click', button.id, archived.id, 'ui:main', root.id);
  const component = componentDefinition(project);
  root.scriptBehaviors = [{ id: 'card_behavior', version: 2, definition: true, graphId: component.id, event: 'show', inputs: { target: { source: 'component', componentId: button.id } } }];
  const prefab = createUiPrefab(project, 'ui:main', [root.id], '动效卡片');
  const instanceRoot = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const instance = project.ui.prefabInstances!.find(entry => entry.rootId === instanceRoot)!;
  const live = projectGraphs(project).find(item => item.id === instance.ids[prefab.graphs[0].id])!;
  for (const item of [graph, prefab.graphs[0], live]) presetNodes(item)[0].properties.presetId = motion.id;
  prefab.revision++;
  return { project, graph, live, component, prefab, instance };
}

test('扩展分别从组件、预制体、页面闭合曲线依赖；官方免携带、仅实例还原记录使用的曲线不丢失', () => {
  const { project, graph, live, component, prefab, instance } = animatedPrefabProject();
  const before = structuredClone(project);
  for (const [selection, expected] of [
    [{ pages: [], blueprints: [], components: [component.id] }, [motion.id]],
    [{ pages: [], blueprints: [], prefabs: [prefab.id] }, [motion.id]],
    [{ pages: ['main'], blueprints: [] }, [archived.id, motion.id]],
  ] satisfies [ExtensionSelection, string[]][]) {
    const source = release(project, selection), contents = packageContents(source);
    assert.deepEqual(contents.problems, []);
    assert.deepEqual(contents.resources.filter(resource => resource.kind === 'animationPreset').map(resource => resource.id).sort(), expected);
    assert.deepEqual(source.project.ui.animationPresets!.map(preset => preset.id).sort(), expected);
    assert.equal(source.project.schemaVersion, uiAnimationPresetProjectFormat);
    assert.equal(source.manifest.files.length, 0);
  }
  assert.deepEqual(project, before);

  const source = release(project, { pages: ['main'], blueprints: [], components: [component.id], prefabs: [prefab.id], animationPresets: [motion.id] });
  const installed = expectCandidate(install(createProject('新作品'), source));
  const ids = installed.extensions!.installed[0].idMap;
  const adopted = adopt(installed, metadata.id, 'page_main');
  const received = adopted.ui.prefabInstances!.find(entry => entry.id === ids[`page_main/instance/${instance.id}`]);
  assert.ok(received);
  assert.deepEqual(adopted.ui.animationPresets!.map(item => item.id).sort(), [ids[archived.id], ids[motion.id]].sort());
  assert.deepEqual(presetCalls(projectGraphs(adopted).find(item => item.id === ids[component.id])!), [ids[motion.id]]);
  assert.deepEqual(presetCalls(projectGraphs(adopted).find(item => item.id === ids[`page_main/graph/${graph.id}`])!), [ids[motion.id], official]);
  assert.deepEqual(presetCalls(projectGraphs(adopted).find(item => item.id === ids[`page_main/graph/${live.id}`])!), [ids[motion.id], official]);
  assert.deepEqual(presetCalls(adopted.ui.prefabs!.find(entry => entry.id === ids[prefab.id])!.graphs[0]), [ids[motion.id], official]);
  assert.equal(received.prefabId, ids[prefab.id]);
  assert.deepEqual(presetCalls(received.baseline.graphs[0]), [ids[archived.id], official]);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(adopted))).schemaVersion, uiAnimationPresetProjectFormat);
  const [copiedRoot] = pasteUiSelection(adopted, captureUiSelection(adopted, 'ui:main', [received.rootId]), 'ui:preferences');
  const copy = adopted.ui.prefabInstances!.find(entry => entry.rootId === copiedRoot)!;
  assert.notEqual(copy.rootId, received.rootId);
  assert.deepEqual(presetCalls(copy.baseline.graphs[0]), [ids[archived.id], official]);
  assert.deepEqual(presetCalls(projectGraphs(adopted).find(item => item.id === copy.ids[copy.baseline.graphs[0].id])!), [ids[motion.id], official]);
  assert.equal(adopted.ui.animationPresets!.length, 2);
});

test('自定义曲线可单独分享，保留同名本地预设和本地改稿，明确选用新版才覆盖', () => {
  const project = createProject(); project.ui.animationPresets = [structuredClone(motion)];
  const initial = release(project, presetOnly);
  assert.deepEqual(initial.manifest.provides, [{ kind: 'animationPreset', id: motion.id, name: motion.name }]);
  assert.match(draftExtension(project, { ...presetOnly, animationPresets: [official] }, metadata).problems.join(' '), /找不到.*自定义界面动画预设/);
  assert.match(draftExtension(project, { ...presetOnly, animationPresets: [motion.id, motion.id] }, metadata).problems.join(' '), /不能重复/);
  const target = createProject(); target.schemaVersion = uiAnimationPresetProjectFormat;
  target.ui.animationPresets = [{ ...structuredClone(motion), duration: 2 }];
  const installed = expectCandidate(install(target, initial)), id = installed.extensions!.installed[0].idMap[motion.id];
  const imported = (work: Project) => work.ui.animationPresets!.find(preset => preset.id === id)!;
  assert.notEqual(id, motion.id);
  assert.equal(imported(installed).name, `${motion.name} 2`);
  assert.deepEqual(installed.ui.animationPresets![0], target.ui.animationPresets[0]);
  assert.equal(extensionResourceModified(installed, metadata.id, motion.id), false);
  assert.equal(install(installed, initial).changed, false);

  imported(installed).duration = .8;
  assert.equal(extensionResourceModified(installed, metadata.id, motion.id), true);
  project.ui.animationPresets[0].duration = 1;
  const second = release(project, presetOnly, '2.0.0'), keeping = install(installed, second), kept = expectCandidate(keeping);
  assert.match(keeping.impacts.join(' '), /保留本地修改/);
  assert.equal(imported(kept).duration, .8);
  const replaced = expectCandidate(install(kept, second, { useIncoming: [motion.id] }));
  assert.equal(imported(replaced).duration, 1);
  assert.equal(imported(replaced).name, `${motion.name} 2`);
  assert.equal(extensionResourceModified(replaced, metadata.id, motion.id), false);
  const detached = expectCandidate(planExtension(replaced, { kind: 'detach', packageId: metadata.id }));
  assert.deepEqual(detached.ui.animationPresets, replaced.ui.animationPresets);
  assert.deepEqual(detached.extensions!.installed, []);
  assert.ok(detached.extensions!.credits!.some(credit => credit.id === metadata.id && credit.resourceIds.includes(id)));
});

test('同批升级或卸载仅检查留下的引用，保留蓝图和恢复前页面挡住悬空预设', () => {
  const project = createProject(); project.ui.animationPresets = [structuredClone(motion)];
  const component = componentDefinition(project);
  const selection = { pages: [], blueprints: [], components: [component.id] };
  const initial = release(project, selection);
  const target = objectPageProject(sayControls());
  const installed = expectCandidate(install(target, initial));
  const presetId = installed.extensions!.installed[0].idMap[motion.id];
  const command = { kind: 'remove' as const, packageId: metadata.id };
  const clean = expectCandidate(planExtension(installed, command));
  assert.equal(clean.ui.animationPresets, undefined);
  assert.deepEqual(projectGraphs(clean), []);

  presetNodes(component)[0].properties.presetId = official;
  const next = release(project, selection, '2.0.0');
  const upgraded = expectCandidate(install(installed, next));
  assert.equal(upgraded.ui.animationPresets, undefined);
  assert.deepEqual(presetCalls(projectGraphs(upgraded)[0]), [official]);

  const external = structuredClone(installed);
  const [owner, button] = objectControls(control('local_trigger', 'say', 'button', { text: '本地按钮' }));
  external.ui.components.push(owner, button);
  onClickAnimation(external, 'local_story', button.id, presetId, 'ui:say');
  const onlyPrefab = structuredClone(external);
  createUiPrefab(onlyPrefab, 'ui:say', [owner.id], '自己保留的动画按钮');
  onlyPrefab.blueprints = onlyPrefab.blueprints.filter(graph => graph.id !== 'local_story');
  const other = release(objectPageProject(sayControls('另一份页面')), { pages: ['say'], blueprints: [] }, metadata.version, 'transfer.backup-page');
  const setAside = adopt(expectCandidate(install(external, other)), other.manifest.id, 'page_say');
  assert.ok(!projectGraphs(setAside).some(graph => graph.id === 'local_story'));
  assert.ok(setAside.extensions!.adoptions[0].previous.logic?.graphs.some(graph => graph.id === 'local_story'));
  for (const work of [external, onlyPrefab, setAside]) {
    const before = structuredClone(work);
    for (const plan of [planExtension(work, command), install(work, next)]) {
      assert.equal(plan.canApply, false);
      assert.equal(plan.candidate, undefined);
      assert.match(plan.problems.join(' '), /界面动画预设.*仍被蓝图、预制体或还原记录引用/);
    }
    assert.deepEqual(work, before);
  }
  const textOnly = structuredClone(installed);
  textOnly.ui.components.find(item => item.id === 'note')!.text = presetId;
  assert.equal(expectCandidate(planExtension(textOnly, command)).ui.components.find(item => item.id === 'note')!.text, presetId);
});

test('制作预制体或包时缺少作者曲线会给出明确提示而不是退回官方曲线', () => {
  const { project, prefab } = animatedPrefabProject();
  project.ui.animationPresets = [structuredClone(archived)];
  assert.match(uiPrefabProblems(project, prefab).join(' '), /界面动画预设.*card_motion.*已不存在/);
  assert.match(draftExtension(project, { pages: ['main'], blueprints: [] }, metadata).problems.join(' '), /界面动画预设.*card_motion.*不存在/);
});
