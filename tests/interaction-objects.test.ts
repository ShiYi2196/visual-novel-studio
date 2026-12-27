import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultShowCharacter } from '../src/core/character-presets';
import { insertCreatorInteraction } from '../src/core/creator-interaction';
import { insertInteractionBlueprint } from '../src/core/interaction-blueprint';
import { interactionObjectFor, interactionPreviewObjects } from '../src/core/interaction-object-preview';
import { interactionActorBounds, interactionObjectRect } from '../src/core/interaction-objects';
import { bindStageHotspot } from '../src/core/interaction-stage-edit';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createAuthoringProject, type Project, type Scene } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { interactionObjectProjectFormat, sceneInteractionObjectProjectFormat } from '../src/core/project-format';
import { currentScriptText } from '../src/core/script-text';
import { stageEditedProject } from '../src/core/stage-edit';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { createVisualObject } from '../src/core/visual-object';
import { compileGodotStory } from '../src/runtime/godot-story';

const canvas = { width: 1000, height: 500 };
const camera = { zoom: 1, rotation: 0, x: 0, y: 0 };
const portrait = { kind: 'image' as const, id: 'portrait', name: '立绘', path: 'portrait.png', width: 300, height: 400,
  visibleBounds: { x: 50, y: 100, width: 200, height: 200 } };
const actorTarget = { kind: 'actor' as const, characterId: 'friend', instanceId: '2' };
const propTarget = { kind: 'visual' as const, instanceId: 'book' };

function interaction(project: Project) {
  const node = project.nodes.find(item => item.kind === 'interaction');
  assert.ok(node);
  return node;
}

function fixture() {
  const project = createAuthoringProject('点击对象');
  const passage = project.nodes.find(item => item.kind === 'passage')!;
  project.assets.push(portrait);
  project.characters.push({ id: 'friend', name: '阿宁', color: '#abc123', expressions: [{ id: 'smile', name: '日常', assetId: 'portrait' }] });
  const actor = defaultShowCharacter({ characterId: 'friend', expressionId: 'smile', instanceId: '2', lifetime: 'persistent', transition: 'none', presetId: undefined, x: .25 });
  const book = { ...createVisualObject('text'), name: '书信', instanceId: 'book', width: .2, height: .2, persistent: true };
  book.keyframes[0].x = .8;
  passage.lines = [{ id: 'first', text: '你看见那封信了吗？', actions: [actor, book] }];
  insertCreatorInteraction(project, passage.id);
  const node = interaction(project);
  return { project, node, passage, actor, book };
}

test('立绘按图底中点和非透明范围计算，缩放、镜头旋转和裁切使用实际像素比例', () => {
  const bounds = interactionActorBounds(canvas, portrait);
  assert.deepEqual(bounds, { x: -100, y: -300, width: 200, height: 200 });
  const pose = { x: .5, y: 1, scale: 1, rotation: 0 };
  const rect = interactionObjectRect(canvas, pose, bounds, camera)!;
  assert.deepEqual(Object.values(rect).map(value => Math.round(value * 100)), [40, 40, 20, 40]);
  const rotated = interactionObjectRect(canvas, { ...pose, scale: .5 }, bounds, { ...camera, rotation: 90, zoom: 2 })!;
  assert.deepEqual(Object.values(rotated).map(value => Math.round(value * 100)), [10, 30, 20, 40]);
  assert.equal(interactionObjectRect(canvas, { ...pose, x: 0 }, bounds, camera)?.width, .1);
  const corner = { ...pose, x: -.06, y: -.12, rotation: 45 };
  assert.equal(interactionObjectRect(canvas, corner, { x: -50, y: -50, width: 100, height: 100 }, camera), undefined);
  for (const changes of [{ visible: false }, { opacity: 0 }, { x: -1 }, { scaleX: 0 }, { scale: 0 }]) {
    assert.equal(interactionObjectRect(canvas, { ...pose, ...changes }, bounds, camera), undefined);
  }
});

test('舞台绑定对象和取消跟随都能文本回读，保留手绘位置、点击蓝图与原后文', () => {
  const { project, node } = fixture();
  const area = node.hotspots[0];
  const reply = area.target;
  const call = insertInteractionBlueprint(project, { nodeId: node.id, hotspotId: area.id, expectedTarget: reply });
  const original = structuredClone(area);
  project.scriptText = currentScriptText(projectToText(project));
  const result = stageEditedProject(project, draft => bindStageHotspot(draft, interaction(draft), area, actorTarget));
  assert.ok(result);
  assert.equal(result.project.schemaVersion, interactionObjectProjectFormat);
  const parsed = applyTextScript(result.project, result.source);
  assert.deepEqual(parsed.issues.filter(item => item.severity === 'error'), []);
  const updated = interaction(parsed.project);
  assert.deepEqual(updated.hotspots[0], { ...original, objectTarget: actorTarget });
  bindStageHotspot(parsed.project, updated, original, propTarget);
  assert.deepEqual(updated.hotspots[0].objectTarget, actorTarget);
  const restored = stageEditedProject(parsed.project, draft => bindStageHotspot(draft, interaction(draft), updated.hotspots[0]));
  assert.ok(restored);
  assert.deepEqual(interaction(restored.project).hotspots[0], original);
  const target = restored.project.nodes.find(item => item.id === call.nodeId);
  assert.ok(target?.kind === 'passage' && target.next === reply);
});

test('互动自动参考只允许仍在场的指定实例和可见道具触发，保留独立的在场条件', () => {
  const { project, node, passage, actor, book } = fixture();
  const [talk, read] = node.hotspots;
  bindStageHotspot(project, node, talk, actorTarget);
  bindStageHotspot(project, node, read, propTarget);
  const snapshot = () => interactionPreviewObjects(project, linePreviewSnapshot(project, { nodeId: node.id }).after);
  assert.ok(interactionObjectFor(snapshot(), actorTarget)?.rect);
  assert.ok(interactionObjectFor(snapshot(), propTarget)?.rect);
  assert.ok(previewRoute(project, talk.target!));
  assert.ok(previewRoute(project, read.target!));
  passage.lines[0].actions.push({ ...actor, instanceId: undefined });
  actor.lifetime = 'line';
  assert.equal(interactionObjectFor(snapshot(), actorTarget), undefined);
  assert.equal(previewRoute(project, talk.target!), undefined);
  read.characterId = 'friend';
  assert.ok(previewRoute(project, read.target!));
  book.keyframes[0].opacity = 0;
  assert.equal(previewRoute(project, read.target!), undefined);
  book.keyframes[0].opacity = 1;
  passage.lines[0].actions.push({ kind: 'hideVisual', instanceId: 'book', wait: false });
  assert.equal(interactionObjectFor(snapshot(), propTarget), undefined);
  assert.equal(previewRoute(project, read.target!), undefined);
});

function sceneFixture() {
  const { project, node, passage } = fixture();
  Object.assign(project, { width: 1280, height: 720 });
  const scene = project.scenes.find(item => item.id === node.sceneId)!;
  const sail = { id: 'sail', name: '斜帆', x: -40, y: 0, parentId: 'boat', overrides: { width: 64, height: 16, rotation: -45, scale: .75 } };
  scene.objects = [{ id: 'boat', name: '小船', x: 600, y: 300, overrides: { rotation: 90, scale: 2 } }, sail];
  const target = { kind: 'scene', sceneId: scene.id, entityId: sail.id } as const;
  return { project, node, passage, scene, target };
}

test('斜帆热区继承父级旋转与缩放，按镜头裁切，并让预演经过画面内的互动分支', () => {
  const { project, node, passage, target } = sceneFixture();
  bindStageHotspot(project, node, node.hotspots[0], target);
  assert.equal(project.schemaVersion, sceneInteractionObjectProjectFormat);
  const destination = node.hotspots[0].target!;
  const stage = linePreviewSnapshot(project, { nodeId: node.id }).after;
  const area = () => interactionObjectFor(interactionPreviewObjects(project, stage, node.sceneId), target)?.rect;
  const extent = (64 + 16) * 1.5 / Math.sqrt(2);
  function pixels(rect: NonNullable<ReturnType<typeof area>>) {
    return [rect.x * 1280, rect.y * 720, rect.width * 1280, rect.height * 720].map(value => Number(value.toFixed(3)) || 0);
  }
  const expectedExtent = Number(extent.toFixed(3));
  assert.deepEqual(pixels(area()!), [557.574, 177.574, expectedExtent, expectedExtent]);
  assert.ok(previewRoute(project, destination)?.decisions.some(decision => decision.selected === 'hotspot:' + node.hotspots[0].id));

  stage.camera.x = -600 / 1280;
  assert.deepEqual(pixels(area()!), [0, 203.029, 42.426, 59.397]);
  passage.lines[0].actions.push({ kind: 'camera', x: -.75, y: 0, zoom: 1, rotation: 0, duration: 0, easing: 'linear', wait: false });
  stage.camera.x = -.75;
  assert.equal(area(), undefined);
  assert.equal(previewRoute(project, destination), undefined);
  assert.equal(interactionObjectFor(interactionPreviewObjects(project, stage, 'another_scene'), target), undefined);
});

test('场景运行书保留实体目标，删除和跨场景都报告原互动节点并可重新绑定', () => {
  const { project, node, passage, scene, target } = sceneFixture();
  const hotspot = node.hotspots[0];
  const other: Scene = { id: 'other_scene', chapterId: scene.chapterId, name: '另一场景', objects: [{ id: 'other_sail', name: '同名斜帆', x: 100, y: 100, overrides: {} }] };
  project.scenes.push(other);
  bindStageHotspot(project, node, hotspot, { kind: 'scene', sceneId: other.id, entityId: 'other_sail' });
  assert.equal(hotspot.objectTarget, undefined);
  bindStageHotspot(project, node, hotspot, target);
  const compile = () => compileGodotStory(project, { entryId: passage.id }, 'sceneInteraction');
  const compiled = compile();
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.book.nodes[node.id]?.hotspots?.[0], { ...hotspot, objectTarget: target });

  const sail = scene.objects!.pop()!;
  const issuesAtHotspot = () => [...validateProject(project), ...compile().diagnostics]
    .filter(issue => issue.nodeId === node.id && issue.severity === 'error' && issue.message.includes(hotspot.name));
  const missing = issuesAtHotspot();
  assert.equal(missing.length, 2);
  assert.ok(missing.every(issue => issue.message.includes('已不存在')));
  other.objects!.push({ ...sail, parentId: undefined });
  const moved = issuesAtHotspot();
  assert.equal(moved.length, 2);
  assert.ok(moved.every(issue => issue.message.includes('属于其他场景')));
  hotspot.objectTarget = { ...target, sceneId: other.id };
  assert.ok(issuesAtHotspot().every(issue => issue.message.includes('属于其他场景')));
  bindStageHotspot(project, node, hotspot, { kind: 'scene', sceneId: scene.id, entityId: 'boat' });
  assert.deepEqual(issuesAtHotspot(), []);
});
