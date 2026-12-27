import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { blueprintNodeDefaults } from '../src/core/blueprint';
import { gamePresetCall } from '../src/core/game-presets';
import { applyInvestigationScene, duplicateInvestigationScene, investigationSceneOutputIds, makeInvestigationPoint, makeInvestigationSceneDraft,
  maxInvestigationPoints, readInvestigationScene } from '../src/core/investigation-scene';
import { createProject, newNode, projectSchema } from '../src/core/model';
import { projectReferences } from '../src/core/project-references';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { validateProject } from '../src/core/validate';
import { expectCandidate, sha256 } from './helpers/extension-packages';

function fixture() {
  const project = createProject('调查作品');
  project.assets.push({ id: 'quay_image', name: '现场', kind: 'image', path: 'assets/quay.png' });
  const draft = makeInvestigationSceneDraft('码头调查');
  assert.deepEqual(draft.points.map(point => [point.name, point.content, point.result]), [['互动点 1', '', ''], ['互动点 2', '', '']]);
  draft.backgroundAssetId = 'quay_image';
  Object.assign(draft.points[0], { display: 'image', assetId: 'quay_image', content: '船已靠岸', result: '靠岸' });
  Object.assign(draft.points[1], { display: 'hidden', interaction: 'complete', content: '登船离开', result: '登船' });
  const preset = applyInvestigationScene(project, draft);
  const bindings = preset.scene!.bindings;
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  const graph = project.blueprints.find(item => item.id === bindings.graphId)!;
  return { project, draft, preset, bindings, page, graph };
}

test('调查场景生成可编辑页面和事件，剧情调用沿用文字结果契约', () => {
  const { project, draft, preset, bindings, page, graph } = fixture();
  assert.deepEqual(readInvestigationScene(project, preset), draft);
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const interaction = bindings.points[1];
  assert.equal(page.components.find(component => component.id === interaction.imageId)?.visible, false);
  assert.equal(page.components.find(component => component.id === interaction.textId)?.visible, false);
  assert.ok(page.components.some(component => component.id === interaction.buttonId && component.visible !== false));
  assert.equal(bindings.points[0].closeNodeId, undefined);
  assert.equal(graph.nodes.find(node => node.id === interaction.closeNodeId)?.properties.reason, 'completed');
  const waiting = graph.nodes.find(node => node.id === interaction.waitingNodeId);
  assert.equal(waiting?.type, 'confirmMessage');
  assert.equal(waiting?.properties.message, draft.points[1].content);
  assert.deepEqual(graph.links.filter(link => link.fromNodeId === waiting?.id).map(link => link.fromPinId), ['yes']);
  const cancel = graph.nodes.find(node => node.type === 'eventClick' && node.properties.componentId === bindings.cancelId)!;
  const closeCancel = graph.links.find(link => link.fromNodeId === cancel.id)!.toNodeId;
  assert.equal(graph.nodes.find(node => node.id === closeCancel)?.properties.reason, 'cancelled');
  const outputs = investigationSceneOutputIds;
  project.variables.push({ id: 'saved_clue', name: '线索', type: 'string', initial: '', persistent: false });
  const story = newNode('minigame', project.scenes[0].id); assert.ok(story.kind === 'minigame');
  Object.assign(story, { template: 'preset', presetId: preset.id, presetOutputs: { [outputs.clue]: 'saved_clue' } });
  assert.equal(gamePresetCall(project, story).outputs[0].variable.id, 'saved_clue');
  assert.ok(projectReferences(project).some(ref => ref.kind === 'graphNode' && ref.role === 'use' && ref.owner?.id === graph.id && ref.id === interaction.eventId));
  for (const id of [bindings.completeId, bindings.cancelId]) {
    const button = page.components.find(component => component.id === id)!;
    const root = page.components.find(component => component.id === button.objectId)!;
    const members = page.components.filter(component => component.objectId === root.id);
    assert.equal(button.text, '');
    assert.deepEqual(members.map(component => component.kind), ['image', 'text', 'button']);
    assert.ok(root.y + root.height <= .93, '底部调查按钮为默认游戏快捷菜单留出空间');
  }
});

test('场景交互新建使用通用名称，旧场景标题与结果端口保持兼容', () => {
  const project = createProject('场景交互');
  const draft = makeInvestigationSceneDraft(), preset = applyInvestigationScene(project, draft);
  assert.equal(draft.name, '互动场景');
  const contract = project.ui.pageInterfaces![preset.pageId];
  assert.equal(contract.outputs.find(output => output.id === investigationSceneOutputIds.clue)?.name, '返回内容');
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  assert.ok(page.components.some(component => component.text === '完成互动'));
  const label = page.components.find(component => component.text === '取消互动')!;
  label.text = '退出调查';
  contract.outputs[0].name = '取得的线索';
  const edited = readInvestigationScene(project, preset);
  edited.points[0].content = '点击后展示物品详情';
  applyInvestigationScene(project, edited, preset.id);
  assert.ok(project.ui.customPages.find(item => item.id === preset.pageId)!.components.some(component => component.text === '退出调查'));
  assert.equal(project.ui.pageInterfaces![preset.pageId].outputs[0].name, '取得的线索');
  assert.equal(readInvestigationScene(project, project.gamePresets!.find(item => item.id === preset.id)!).points[0].content, '点击后展示物品详情');
});

test('场景从实际位置和文字回读，保存保留作者对象及其他事件', () => {
  const { project, preset, bindings, page, graph } = fixture();
  const root = page.components.find(component => component.id === bindings.points[0].objectId)!;
  root.x = .25;
  const extra = { ...root, id: 'custom_object', name: '作者对象' };
  page.components.push(extra);
  const comment = blueprintNodeDefaults('comment'); graph.nodes.push(comment);
  const edited = readInvestigationScene(project, preset);
  assert.equal(edited.points[0].x, .25);
  edited.points[0].content = '改过的互动文字';
  edited.points[0].interaction = 'complete';
  edited.points.splice(1, 1, makeInvestigationPoint(2));
  const updated = applyInvestigationScene(project, edited, preset.id);
  assert.deepEqual(readInvestigationScene(project, updated), edited);
  assert.deepEqual(project.ui.customPages.find(item => item.id === page.id)?.components.find(component => component.id === extra.id), extra);
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id)?.nodes.find(node => node.id === comment.id), comment);
  assert.equal(updated.scene!.bindings.points[0].objectId, root.id);
  assert.ok(updated.scene!.bindings.points[0].closeNodeId);
  assert.equal(project.ui.customPages.find(item => item.id === page.id)?.components.some(component => component.id === bindings.points[1].objectId), false);
});

test('越界、重复、超量以及仍带作者组件的删点均不部分写入', () => {
  const { project, draft, preset, bindings, page } = fixture();
  const member = page.components.find(component => component.id === bindings.points[0].textId)!;
  page.components.push({ ...member, id: 'author_added', name: '额外说明' });
  const before = structuredClone(project);
  assert.throws(() => applyInvestigationScene(project, { ...draft, points: draft.points.slice(1) }, preset.id), /作者添加/);
  assert.throws(() => applyInvestigationScene(project, { ...draft, points: [draft.points[0], draft.points[0]] }, preset.id), /不能重复/);
  assert.throws(() => applyInvestigationScene(project, { ...draft, points: [{ ...draft.points[0], x: .99 }] }, preset.id), /范围内/);
  assert.throws(() => applyInvestigationScene(project, { ...draft, points: Array.from({ length: maxInvestigationPoints + 1 }, (_, index) => makeInvestigationPoint(index)) }, preset.id), /互动区尺寸/);
  assert.deepEqual(project, before);
});

test('完成型互动只在有阅读内容时等待，并可清除内容保留同一个完成出口', () => {
  const { project, draft, preset, bindings } = fixture();
  const completing = bindings.points[1];
  draft.points[1].content = '';
  const updated = applyInvestigationScene(project, draft, preset.id);
  const next = updated.scene!.bindings.points[1];
  assert.equal(next.waitingNodeId, undefined);
  assert.equal(next.closeNodeId, completing.closeNodeId);
  const graph = project.blueprints.find(item => item.id === bindings.graphId)!;
  assert.equal(graph.nodes.some(node => node.id === completing.waitingNodeId), false);
  assert.ok(graph.links.some(link => link.fromNodeId === next.eventId && link.toNodeId === next.detailNodeId));
  assert.deepEqual(readInvestigationScene(project, updated), draft);
});

test('在扩展中作品间迁移调查场景，再复制到本机页面独立编辑', () => {
  const { project, draft, preset } = fixture();
  const metadata = { id: 'tests.investigation-scene', name: '码头调查扩展', version: '1.0.0', author: '测试作者', license: '允许使用' };
  const built = buildExtension(project, { pages: [], blueprints: [], gamePresets: [preset.id] }, metadata, { 'assets/quay.png': sha256('现场图片') });
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  const source = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const installed = expectCandidate(planExtension(createProject('接收作品'), { kind: 'install', packageId: metadata.id }, source));
  const imported = installed.gamePresets![0], read = readInvestigationScene(installed, imported);
  assert.equal(read.backgroundAssetId, installed.extensions!.installed[0].idMap.quay_image);
  assert.deepEqual(read.points.map(point => [point.id, point.interaction, point.result]), draft.points.map(point => [point.id, point.interaction, point.result]));
  assert.throws(() => applyInvestigationScene(installed, read, imported.id), /扩展提供/);
  const duplicate = duplicateInvestigationScene(installed, imported.id, '独立现场');
  assert.notEqual(duplicate.pageId, imported.pageId);
  assert.notEqual(duplicate.scene!.bindings.graphId, imported.scene!.bindings.graphId);
  assert.notEqual(duplicate.scene!.bindings.points[0].buttonId, imported.scene!.bindings.points[0].buttonId);
  const edited = readInvestigationScene(installed, duplicate); edited.points[0].result = '独立线索';
  applyInvestigationScene(installed, edited, duplicate.id);
  assert.equal(readInvestigationScene(installed, imported).points[0].result, read.points[0].result);
});

test('复制本地调查场景保留自定义对象的布局和页面图的额外节点', () => {
  const { project, preset, page, graph } = fixture();
  const authorLabel = { ...page.components.find(component => component.id === preset.scene!.bindings.titleId)!, id: 'extra_message', text: '自定义文字' };
  page.components.push(authorLabel);
  const comment = blueprintNodeDefaults('comment');
  graph.nodes.push(comment);
  const original = structuredClone(project);
  const copy = duplicateInvestigationScene(project, preset.id, '本地副本');
  const copiedPage = project.ui.customPages.find(item => item.id === copy.pageId)!;
  const copiedGraph = project.blueprints.find(item => item.id === copy.scene!.bindings.graphId)!;
  const copiedLabel = copiedPage.components.find(component => component.text === authorLabel.text)!;
  assert.notEqual(copiedLabel.id, authorLabel.id);
  assert.equal(copiedLabel.width, authorLabel.width);
  const copiedComment = copiedGraph.nodes.find(node => node.type === 'comment')!;
  assert.notEqual(copiedComment.id, comment.id);
  assert.deepEqual({ ...copiedComment, id: comment.id }, comment);
  assert.deepEqual(readInvestigationScene(project, copy).points, readInvestigationScene(project, preset).points);
  assert.deepEqual(project.ui.customPages.find(item => item.id === preset.pageId), original.ui.customPages.find(item => item.id === preset.pageId));
  assert.deepEqual(project.blueprints.find(item => item.id === graph.id), original.blueprints.find(item => item.id === graph.id));
});

test('分享调查场景会收集专属页面、事件图与底图，并在导入时重映射全部绑定', () => {
  const { project, draft, preset, graph } = fixture();
  const plan = planResourceShare(project, [`gamePreset:${preset.id}`], false);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.data);
  assert.deepEqual(plan.data.body.ui?.customPages?.map(item => item.id), [preset.pageId]);
  assert.deepEqual(plan.data.body.blueprints?.map(item => item.id), [graph.id]);
  assert.deepEqual(plan.data.missingAssets.map(item => item.id), ['quay_image']);
  const target = createProject('接收分享的作品');
  target.assets.push({ id: 'local_picture', name: '本地图片', kind: 'image', path: 'assets/local.png' });
  const merged = mergeResourceShare(target, plan.data, { assetMappings: { quay_image: 'local_picture' } });
  const received = merged.project.gamePresets![0];
  assert.notEqual(received.pageId, preset.pageId);
  assert.notEqual(received.scene!.bindings.graphId, graph.id);
  assert.notEqual(received.scene!.bindings.points[0].eventId, preset.scene!.bindings.points[0].eventId);
  const expected = structuredClone(draft);
  expected.backgroundAssetId = 'local_picture';
  expected.points[0].assetId = 'local_picture';
  assert.deepEqual(readInvestigationScene(merged.project, received), expected);
});
