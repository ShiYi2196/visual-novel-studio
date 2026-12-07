import assert from 'node:assert/strict';
import test from 'node:test';
import { legacySceneInteractionCallFixture, sceneCallIds, sceneCallText, sceneInteractionCallFixture } from '../scripts/lib/scene-interaction-call-fixture';
import { sceneOwnedClickPlan } from '../src/core/blueprint-interaction';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { gamePresetCall, removeGamePreset } from '../src/core/game-presets';
import { applyInvestigationScene, duplicateInvestigationScene, readInvestigationScene } from '../src/core/investigation-scene';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { flowInvestigationAuthoringFormat, sceneInteractionProjectFormat } from '../src/core/project-format';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { duplicateScenePoint, editScenePointOperations, scenePointOperations } from '../src/core/scene-point-operations';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { validateProject } from '../src/core/validate';
import { expectCandidate, sha256 } from './helpers/extension-packages';

const ids = sceneCallIds, text = sceneCallText;
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error');

function harness(project: Project) {
  const page = project.ui.customPages.find(page => page.id === ids.page)!;
  const node = project.nodes.find(node => node.id === ids.call);
  assert.ok(node?.kind === 'minigame');
  const { inputs, preset } = gamePresetCall(project, node);
  const events: UiPreviewEvent[] = [];
  const view = () => previewUiLogic(project, page.components, page.id, {}, events, { host: 'story', pageInputs: inputs, trace: true });
  const click = (pointId: string) => {
    const binding = preset.scene!.bindings.points.find(point => point.id === pointId)!;
    events.push({kind:'click', componentId:binding.buttonId});
    return view();
  };
  const advance = () => {
    const playing = view().storyPlayback;
    assert.ok(playing);
    events.push({kind:'storyAdvance', pageInstance:playing.pageInstance});
    return view();
  };
  return { click, advance, view, inputs, page, node };
}

test('玩法实参覆盖剧情位置默认值，播放后恢复同一页面实例并且只执行一次余步', () => {
  const project = sceneInteractionCallFixture(), { click, view, advance, inputs } = harness(project);
  assert.deepEqual(errors(project), []);
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(project.schemaVersion, sceneInteractionProjectFormat);
  assert.deepEqual(inputs, { [ids.detailInput]: ids.detailB, [ids.exitInput]: ids.departure });
  const instance = view().layers[0].instance;
  const first = click(ids.note);
  assert.equal(first.storyData.dialogue, text.detailB);
  assert.equal(first.variables[ids.visited], 0);
  assert.equal(advance().storyData.dialogue, text.detailBSecond);
  const returned = advance();
  assert.equal(returned.storyPlayback, undefined);
  assert.equal(returned.layers[0].instance, instance);
  assert.equal(returned.variables[ids.visited], 1);
  assert.equal(view().variables[ids.visited], 1);
});

test('跳转关闭场景并停止尾步；未选段落终止步骤，过期段落拒绝启动场景', () => {
  const project = sceneInteractionCallFixture(), { click, node } = harness(project);
  const jumped = click(ids.door);
  assert.equal(jumped.storyData.dialogue, text.departure);
  assert.ok(!jumped.layers.some(layer => layer.pageId === ids.page));
  assert.equal(jumped.variables[ids.tail], 0);
  node.presetInputs = { [ids.detailInput]: '' };
  const empty = harness(project).click(ids.note);
  assert.equal(empty.storyPlayback, undefined);
  assert.equal(empty.variables[ids.visited], 0);
  assert.equal(empty.incomplete, true);
  assert.match(empty.trace?.entries.map(entry => entry.reason ?? '').join('\n') ?? '', /剧情目标段落/);
  for (const target of ['missing', 'detail_return']) {
    node.presetInputs = { [ids.detailInput]: target };
    assert.throws(() => gamePresetCall(project, node), /剧情段落不存在/);
  }
});

test('本地复制重映射私有方案、页面输入来源和节点归属，保留本作品段落引用', () => {
  const project = sceneInteractionCallFixture();
  const original = scenePointOperations(project, ids.preset, ids.note);
  const copied = duplicateInvestigationScene(project, ids.preset, '另一间信号室');
  const target = scenePointOperations(project, copied.id, ids.note);
  assert.ok(original.plan && original.operation && target.plan && target.operation && target.graph);
  assert.notEqual(copied.pageId, ids.page);
  assert.notEqual(target.plan.id, original.plan.id);
  assert.notEqual(target.operation.id, original.operation.id);
  assert.notEqual(target.binding?.buttonId, original.binding?.buttonId);
  assert.equal(sceneOwnedClickPlan(project, target.graph, target.operation)?.id, target.plan.id);
  assert.equal(sceneOwnedClickPlan(project, { ...target.graph, id: 'different_graph' }, target.operation), undefined);
  const operation = target.plan.steps[0];
  assert.ok(operation.kind === 'playStory');
  assert.deepEqual(operation.target?.base, { kind:'pageInput', pageId:copied.pageId, parameterId:ids.detailInput });
  assert.equal(project.ui.pageInterfaces![copied.pageId].inputs.find(port => port.id === ids.detailInput)?.defaultValue, ids.detailA);
  assert.deepEqual(errors(project), []);
});

test('分享拒绝本作品段落默认值，移除默认值后可安装整套私有步骤和编辑页', () => {
  const project = sceneInteractionCallFixture();
  const denied = planResourceShare(project, [`gamePreset:${ids.preset}`], false);
  assert.match(denied.problems.join('\n'), /便签旧记录.*不能随资源包跨作品导入/);
  for (const port of project.ui.pageInterfaces![ids.page].inputs) delete port.defaultValue;
  const portable = planResourceShare(project, [`editorPage:${ids.editorPage}`], false);
  assert.deepEqual(portable.problems, []);
  assert.ok(portable.data);
  const merged = mergeResourceShare(createProject('接收场景资源'), portable.data).project;
  const metadata = { id:'tests.scene-point-operations', name:'场景步骤模板', version:'1.0.0', author:'测试', license:'允许使用' };
  const built = buildExtension(project, { pages: [], blueprints: [], gamePresets: [], editorPages: [ids.editorPage] }, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  const manifest = { ...built.manifest, project: sha256(JSON.stringify(built.project)) };
  const recipient = createProject('安装场景模板');
  const bindings = Object.fromEntries(manifest.bindings.map(binding => {
    const source = project.variables.find(variable => variable.id === binding.id)!;
    const id = 'local_' + binding.id;
    recipient.variables.push({ ...source, id });
    return [binding.id, id];
  }));
  const installed = expectCandidate(planExtension(recipient, { kind:'install', packageId:metadata.id, bindings }, { project:built.project, manifest }));
  for (const imported of [merged, installed]) {
    const editorPage = imported.editorPages?.[0], preset = imported.gamePresets?.find(preset => preset.id === editorPage?.presetIds[0]);
    assert.ok(editorPage && preset);
    assert.notEqual(preset.id, ids.preset);
    assert.equal(preset.editorPageId, editorPage.id);
    assert.deepEqual(readInvestigationScene(imported, preset).points.map(point => point.id), [ids.note, ids.door]);
    const point = scenePointOperations(imported, preset.id, ids.note);
    assert.ok(point.graph && point.operation && point.plan);
    assert.equal(point.plan.reusable, undefined);
    assert.equal(sceneOwnedClickPlan(imported, point.graph, point.operation)?.id, point.plan.id);
    const step = point.plan.steps[0];
    assert.ok(step.kind === 'playStory');
    assert.deepEqual(step.target?.base, { kind:'pageInput', pageId:preset.pageId, parameterId:ids.detailInput });
    assert.deepEqual(errors(imported), []);
  }
});

test('旧版调查场景保持格式与点击行为', () => {
  const project = legacySceneInteractionCallFixture();
  assert.equal(project.schemaVersion, flowInvestigationAuthoringFormat);
  assert.equal(project.gamePresets?.[0].scene?.version, 1);
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.deepEqual(errors(project), []);
  const old = harness(project).click(ids.note);
  assert.equal(old.storyPlayback, undefined);
  assert.equal(old.variables[ids.visited], 0);
  assert.ok(old.components.some(entry => entry.component.text === '便签夹在航线图后。'));
});

test('复制单点保留操作并独立归属，删除只清理副本私有操作且不破坏来源', () => {
  const project = sceneInteractionCallFixture(), original = scenePointOperations(project, ids.preset, ids.note);
  const copied = duplicateScenePoint(project, ids.preset, ids.note), next = scenePointOperations(project, ids.preset, copied);
  assert.ok(original.plan && next.plan && next.binding && next.graph && next.operation);
  assert.notEqual(next.plan.id, original.plan.id);
  assert.notEqual(next.binding.buttonId, original.binding?.buttonId);
  assert.deepEqual(next.plan.steps, original.plan.steps);
  assert.equal(sceneOwnedClickPlan(project, next.graph, next.operation)?.id, next.plan.id);
  const draft = readInvestigationScene(project, project.gamePresets!.find(preset => preset.id === ids.preset)!);
  applyInvestigationScene(project, { ...draft, points: draft.points.filter(point => point.id !== copied) }, ids.preset);
  assert.ok(!project.ui.clickPlans?.some(plan => plan.id === next.plan!.id));
  assert.ok(project.ui.clickPlans?.some(plan => plan.id === original.plan!.id));
  assert.deepEqual(errors(project), []);
});

test('锁定与共用操作拒绝修改且保持原工程；删除场景不遗留失效的私有执行节点', () => {
  const project = sceneInteractionCallFixture(), point = scenePointOperations(project, ids.preset, ids.note);
  assert.ok(point.button && point.plan && point.preset);
  point.button.editor = { locked: true };
  let before = structuredClone(project);
  assert.throws(() => editScenePointOperations(project, ids.preset, ids.note, plan => { plan.steps = []; }), /锁定/);
  assert.deepEqual(project, before);
  delete point.button.editor;
  point.plan.reusable = true;
  before = structuredClone(project);
  assert.throws(() => editScenePointOperations(project, ids.preset, ids.note, plan => { plan.steps = []; }), /共用/);
  assert.deepEqual(project, before);
  delete point.plan.reusable;
  project.nodes = project.nodes.filter(node => node.id !== ids.call);
  delete project.editorPages;
  before = structuredClone(project);
  assert.throws(() => removeGamePreset(project, ids.preset), /仍管理互动点/);
  assert.deepEqual(project, before);
  const legacy = legacySceneInteractionCallFixture();
  legacy.nodes = legacy.nodes.filter(node => node.id !== ids.call);
  removeGamePreset(legacy, ids.preset);
  assert.equal(legacy.gamePresets, undefined);
});
