import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildExtension } from '../src/core/extension-authoring';
import { gamePresetCall } from '../src/core/game-presets';
import { applyInvestigationScene, makeInvestigationSceneDraft, readInvestigationScene } from '../src/core/investigation-scene';
import { createProject, newNode, projectSchema, type UiComponent } from '../src/core/model';
import { flowInvestigationAuthoringFormat, pageAndBindingFormat, projectContentVersionProblem, withAuthorWorkflowFormat } from '../src/core/project-format';
import { investigationSceneAuthor, sceneInvestigationAssets, sceneInvestigationPackage, sceneInvestigationPresetId, sceneInvestigationPresetIds } from '../scripts/lib/investigation-scene-sample';
import { investigationPresetId } from '../scripts/lib/tide-archive-investigation';
import { bundledSource, expectCandidate, install, sha256 } from './helpers/extension-packages';

function buildInvestigationSample() {
  const hashes = Object.fromEntries(Object.entries(sceneInvestigationAssets).map(([name, create]) => [name, createHash('sha256').update(create()).digest('hex')]));
  return buildExtension(investigationSceneAuthor(), { pages: [], blueprints: [], gamePresets: sceneInvestigationPresetIds }, sceneInvestigationPackage, hashes);
}

test('调查场景格式按实际使用提升，普通工程保持原版本', () => {
  const original = createProject();
  assert.ok(original.schemaVersion < flowInvestigationAuthoringFormat);
  assert.equal(withAuthorWorkflowFormat(original).schemaVersion, original.schemaVersion);
  const next = structuredClone(original);
  const preset = applyInvestigationScene(next, makeInvestigationSceneDraft());
  assert.equal(next.schemaVersion, flowInvestigationAuthoringFormat);
  assert.equal(pageAndBindingFormat(next), flowInvestigationAuthoringFormat);
  assert.equal(readInvestigationScene(next, preset).points.length, 2);
  assert.match(projectContentVersionProblem({ ...next, schemaVersion: 33 }) ?? '', /格式 34/);
  assert.equal(projectSchema.safeParse(next).success, true);
});

test('独立滚动条在页面中使用才要求新版', () => {
  const project = createProject();
  const root: UiComponent = { id: 'test_scroll_root', page: 'main', kind: 'panel', text: '', objectRoot: true, x: .1, y: .1, width: .3, height: .1 };
  project.ui.components.push(root);
  root.scriptBehaviors = [{ id: 'scroll_mount', graphId: '', event: 'show', inputs: {}, builtin: { type: 'ui.scrollbar', version: 1, fields: {} } }];
  assert.equal(pageAndBindingFormat(project), flowInvestigationAuthoringFormat);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, flowInvestigationAuthoringFormat);
  delete root.scriptBehaviors;
  assert.ok(pageAndBindingFormat(project) < flowInvestigationAuthoringFormat);
});

test('新版调查示例包含原创底图和三个可编辑互动点，打包身份稳定', () => {
  const source = investigationSceneAuthor(), preset = source.gamePresets!.find(item => item.id === sceneInvestigationPresetId)!;
  const draft = readInvestigationScene(source, preset);
  assert.equal(draft.points.length, 3);
  assert.equal(draft.backgroundAssetId, 'tide_room');
  assert.equal(draft.points.filter(point => point.interaction === 'complete').length, 1);
  const first = buildInvestigationSample(), second = buildInvestigationSample();
  assert.deepEqual(first.problems, []);
  assert.deepEqual(first, second);
  assert.deepEqual(first.manifest?.provides.map(item => item.id), sceneInvestigationPresetIds);
  assert.equal(first.files?.length, 1);
  assert.ok(first.project && projectSchema.safeParse(first.project).success);
});

test('从随附 1.1 升级时原剧情继续使用旧表单，新调查场景拥有独立页面', () => {
  const release = bundledSource('studio.tide-archive-1.1.0');
  const existing = expectCandidate(install(createProject('保留旧调查的作品'), release));
  const previous = existing.extensions!.installed[0];
  const legacyId = previous.idMap[investigationPresetId];
  const call = newNode('minigame', existing.scenes[0].id);
  assert.ok(call.kind === 'minigame');
  existing.variables.push({ id: 'clue_for_story', type: 'string', name: '剧本线索', initial: '', persistent: false });
  Object.assign(call, { template: 'preset', presetId: legacyId, presetInputs: { heading: '自订标题', first_x: .15, first_clue: '剧本自行设置的线索' }, presetOutputs: { clue: 'clue_for_story' } });
  const start = existing.nodes.find(node => node.kind === 'start');
  assert.ok(start);
  Object.assign(call, { success: start.next, cancel: start.next });
  start.next = call.id;
  existing.nodes.push(call);
  const originalCall = gamePresetCall(existing, call);
  const originalPage = existing.ui.customPages.find(page => page.id === originalCall.pageId);
  const originalGraph = existing.blueprints.filter(graph => graph.uiPageId === originalCall.pageId);
  const built = buildInvestigationSample();
  assert.deepEqual(built.problems, []);
  assert.ok(built.manifest && built.project);
  const incoming = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const updated = expectCandidate(install(existing, incoming));
  const active = updated.extensions!.installed[0], oldCall = gamePresetCall(updated, call);
  assert.equal(active.version, '1.2.0');
  for (const [sourceId, targetId] of Object.entries(previous.idMap)) assert.equal(active.idMap[sourceId], targetId, sourceId);
  assert.match(oldCall.preset.name, /旧版表单/);
  assert.equal(oldCall.pageId, originalCall.pageId);
  assert.deepEqual(oldCall.inputs, originalCall.inputs);
  assert.deepEqual(oldCall.outputs, originalCall.outputs);
  assert.deepEqual(oldCall.preset.editorLayout, originalCall.preset.editorLayout);
  assert.deepEqual(updated.ui.pageInterfaces?.[oldCall.pageId], existing.ui.pageInterfaces?.[oldCall.pageId]);
  assert.deepEqual(updated.ui.customPages.find(page => page.id === oldCall.pageId), originalPage);
  assert.deepEqual(updated.blueprints.filter(graph => graph.uiPageId === oldCall.pageId), originalGraph);
  const next = updated.gamePresets!.find(preset => preset.id === active.idMap[sceneInvestigationPresetId]);
  assert.ok(next && next.pageId !== oldCall.pageId);
  assert.equal(readInvestigationScene(updated, next).points.length, 3);
});
