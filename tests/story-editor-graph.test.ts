import test from 'node:test';
import assert from 'node:assert/strict';
import { connectNode, targets } from '../src/core/model';
import { projectStoryGraph, storyChapterNodeId, storyNodeScope, storyScopeBreadcrumbs, storyScopeKey, validStoryScope, type StoryGraphScope } from '../src/core/story-graph';
import { createStoryGroup, storyGroupNodeId, storySceneNodeId } from '../src/core/story-groups';
import { readStoryFlowSession, saveStoryFlowSession, saveStoryFlowView } from '../src/renderer/story-flow-session';
import { storyGroupsFixture } from './fixtures/story-groups';

const chapterScope = { kind: 'chapter', chapterId: 'chapter_one' } as const;

function twoChapterStory() {
  const project = storyGroupsFixture();
  project.chapters.push({ id: 'chapter_two', name: '第二章' }, { id: 'empty_chapter', name: '待写章节' });
  project.scenes.find(scene => scene.id === 'common')!.chapterId = 'chapter_two';
  return project;
}

function localPosition(view: ReturnType<typeof projectStoryGraph>, id: string, position = view.viewPositions.get(id)!) {
  const offset = view.positionOffsets.get(id) ?? { x: 0, y: 0 };
  return { x: position.x - offset.x, y: position.y - offset.y };
}

test('a larger passage expands its scene bounds without moving the authored node or rewriting its routes', () => {
  const project = twoChapterStory(), before = structuredClone(project);
  const standard = projectStoryGraph(project, chapterScope, [], undefined, { passageCardSizes: new Map() });
  const passage = project.nodes.find(node => node.id === 'night')!;
  const size = { width: 1200, height: 1000 };
  const resized = projectStoryGraph(project, chapterScope, [], undefined, { passageCardSizes: new Map([[passage.id, size]]) });
  const region = (view: typeof resized) => view.sceneFrames.find(frame => frame.sceneId === passage.sceneId)!;
  assert.ok(region(resized).height > region(standard).height);
  assert.ok(region(resized).width > region(standard).width);
  assert.deepEqual(localPosition(resized, passage.id), localPosition(standard, passage.id));
  const position = resized.viewPositions.get(passage.id)!;
  assert.ok(position.x + size.width <= region(resized).position.x + region(resized).width);
  assert.ok(position.y + size.height <= region(resized).position.y + region(resized).height);
  assert.deepEqual(standard.wires, resized.wires);
  assert.deepEqual(project, before);
});

test('story overview projects one chapter card with real cross-chapter exits and no internal wires', () => {
  const project = twoChapterStory();
  const first = storyChapterNodeId('chapter_one'), second = storyChapterNodeId('chapter_two');
  project.gameFlow = { schemaVersion: 1, beforeTitle: { repeat: 'launch', revision: '1', steps: [] }, beforeNewGame: [], positions: { [first]: { x: 450, y: 280 } } };
  const diagnostic = { severity: 'error', message: '出口问题', nodeId: 'leave_story' } as const;
  const view = projectStoryGraph(project, { kind: 'content' }, [diagnostic]);
  const cards = view.containers.filter(card => card.kind === 'chapter');
  assert.deepEqual(cards.map(card => card.id), [first, second, storyChapterNodeId('empty_chapter')]);
  assert.deepEqual(cards[0].scope, chapterScope);
  assert.deepEqual(cards[0].position, { x: 450, y: 280 });
  assert.deepEqual(view.viewPositions.get(first), cards[0].position);
  assert.equal(cards[0].containsEntry, true);
  assert.deepEqual(cards[0].issues, [diagnostic]);
  assert.deepEqual(cards[2].inputs, []);
  assert.deepEqual(view.stories, []);
  assert.deepEqual(view.sceneFrames, []);
  assert.equal(view.wires.some(wire => wire.id === 'leave_story:next'), false);
  const call = view.wires.find(wire => wire.id === 'remember:target')!;
  assert.deepEqual([call.source, call.target, call.sourceHandle, call.targetHandle], [first, second, 'out:remember:target', 'in:memory']);
  assert.deepEqual([call.storySource, call.storyPort, call.storyTarget, call.readonly], ['remember', 'target', 'memory', false]);
  assert.equal(view.wires.find(wire => wire.id === 'memory_return:returnCall')?.readonly, true);
  assert.equal(view.wires.find(wire => wire.id === 'story:entry')?.target, first);
});

test('chapters expose real passage nodes, root groups and exact cross-scene and cross-chapter wire identities', () => {
  const project = twoChapterStory();
  const inner = createStoryGroup(project, { name: '内层', sceneId: 'station', nodeIds: ['stay_story'], groupIds: [] });
  const outer = createStoryGroup(project, { name: '外层', sceneId: 'station', nodeIds: ['choice', 'leave_story'], groupIds: [inner.id] });
  const outerId = storyGroupNodeId(outer.id);
  const view = projectStoryGraph(project, chapterScope);
  assert.deepEqual(view.sceneFrames.map(frame => frame.id), [storySceneNodeId('station'), storySceneNodeId('port')]);
  assert.deepEqual(view.stories.map(node => node.id), ['opening', 'night', 'end', 'port_story', 'remember', 'back_to_station']);
  assert.equal(view.containers.find(card => card.id === outerId)?.sceneId, 'station');
  assert.equal(view.containers.some(card => card.groupId === inner.id), false);
  assert.equal(view.owner.get('stay_story'), outerId);
  assert.equal(view.wires.some(wire => wire.id === 'choice:stay'), false);
  const leave = view.wires.find(wire => wire.id === 'leave_story:next')!;
  assert.deepEqual([leave.source, leave.target, leave.sourceHandle, leave.targetHandle], [outerId, 'port_story', 'out:leave_story:next', 'in']);
  assert.deepEqual([leave.storySource, leave.storyPort, leave.storyTarget], ['leave_story', 'next', 'port_story']);
  const back = view.wires.find(wire => wire.id === 'back_to_station:target')!;
  assert.deepEqual([back.target, back.targetHandle, back.storyTarget], [outerId, 'in:stay_story', 'stay_story']);
  const call = view.wires.find(wire => wire.id === 'remember:target')!;
  assert.deepEqual([call.storySource, call.storyPort, call.storyTarget], ['remember', 'target', 'memory']);
  assert.equal(view.containers.find(card => card.id === call.target)?.targetNodeId, 'memory');
});

test('a collapsed scene hides only internal edges and still projects its real entry and output pins', () => {
  const project = twoChapterStory();
  const group = createStoryGroup(project, { name: '车站选择', sceneId: 'station', nodeIds: ['choice', 'leave_story'], groupIds: [] });
  project.nodes = project.nodes.map(node => node.id === 'stay_story' ? connectNode(node, 'next') : node);
  const options = { collapsedSceneIds: new Set(['station']) };
  const view = projectStoryGraph(project, chapterScope, [], undefined, options);
  const station = storySceneNodeId('station');
  const folded = view.containers.find(card => card.id === station)!;
  assert.equal(folded.kind, 'scene');
  assert.equal(folded.sceneId, 'station');
  assert.equal(folded.containsEntry, true);
  assert.equal(view.sceneFrames.some(frame => frame.id === station), false);
  assert.equal(view.containers.some(card => card.groupId === group.id), false);
  assert.equal(view.stories.some(node => node.sceneId === 'station'), false);
  assert.equal(view.wires.some(wire => wire.id === 'opening:next'), false);
  assert.deepEqual(folded.inputs.map(port => port.id), ['in:stay_story', 'in:opening', 'choose']);
  assert.deepEqual(folded.outputs.map(port => port.id), ['out:leave_story:next', 'out:stay_story:next', 'out:end:returnTitle']);
  const leave = view.wires.find(wire => wire.id === 'leave_story:next')!;
  assert.deepEqual([leave.source, leave.target, leave.storySource, leave.storyPort, leave.storyTarget], [station, 'port_story', 'leave_story', 'next', 'port_story']);
  assert.equal(view.wires.some(wire => wire.id === 'stay_story:next'), false);
  assert.equal(view.wires.find(wire => wire.id === 'end:returnTitle')?.readonly, true);
  const legacy = projectStoryGraph(project, folded.scope!, [], undefined, options);
  assert.deepEqual(legacy.sceneFrames, []);
  assert.deepEqual(legacy.viewPositions.get('opening'), { x: 20, y: 180 });
  assert.deepEqual(legacy.positionOffsets.get(storyGroupNodeId(group.id)), { x: 0, y: 0 });
  assert.deepEqual(storyNodeScope(project, 'leave_story'), { kind: 'scene', sceneId: 'station', groupId: group.id });
});

test('folding a scene reserves its expanded group bounds without moving later automatic regions', () => {
  const project = twoChapterStory();
  createStoryGroup(project, { name: '完整车站', sceneId: 'station', nodeIds: project.nodes.filter(node => node.sceneId === 'station').map(node => node.id), groupIds: [] });
  const before = structuredClone(project);
  const expanded = projectStoryGraph(project, chapterScope);
  const folded = projectStoryGraph(project, chapterScope, [], undefined, { collapsedSceneIds: new Set(['station']) });
  const station = storySceneNodeId('station'), harbor = storySceneNodeId('port');
  assert.deepEqual(folded.viewPositions.get(station), expanded.viewPositions.get(station));
  assert.deepEqual(folded.sceneFrames.find(frame => frame.id === harbor), expanded.sceneFrames.find(frame => frame.id === harbor));
  assert.deepEqual(folded.viewPositions.get('port_story'), expanded.viewPositions.get('port_story'));
  assert.deepEqual(folded.viewPositions.get('story:ref:chapter:chapter_one:out:memory'), expanded.viewPositions.get('story:ref:chapter:chapter_one:out:memory'));
  assert.deepEqual(project, before);
});

test('chapter projection separates repeated coordinates and keeps unrelated positions stable after edits', () => {
  const project = twoChapterStory();
  const opening = project.nodes.find(node => node.id === 'opening')!;
  const port = project.nodes.find(node => node.id === 'port_story')!;
  port.x = opening.x; port.y = opening.y;
  const before = structuredClone(project);
  const original = projectStoryGraph(project, chapterScope);
  const [station, harbor] = original.sceneFrames;
  assert.deepEqual(project, before);
  assert.notDeepEqual(original.viewPositions.get(port.id), original.viewPositions.get(opening.id));
  assert.ok(station.position.y + station.height < harbor.position.y);
  assert.ok(station.width >= 340);
  assert.deepEqual(localPosition(original, opening.id), { x: opening.x, y: opening.y });
  assert.deepEqual(localPosition(original, port.id), { x: port.x, y: port.y });

  project.scenes[0].name += '改名';
  opening.name += '改名';
  if (opening.kind === 'passage') opening.lines[0].text = '新词'.repeat(4000);
  const renamed = projectStoryGraph(project, chapterScope);
  assert.deepEqual(renamed.viewPositions, original.viewPositions);
  assert.deepEqual(renamed.positionOffsets, original.positionOffsets);

  const positions = Object.fromEntries(original.sceneFrames.map(frame => [frame.id, localPosition(original, frame.id)]));
  project.gameFlow = { schemaVersion: 1, beforeTitle: { repeat: 'launch', revision: '1', steps: [] }, beforeNewGame: [], positions };
  const display = original.viewPositions.get(opening.id)!;
  const dragged = { x: display.x - 180, y: display.y - 180 };
  Object.assign(opening, localPosition(original, opening.id, dragged));
  const moved = projectStoryGraph(project, chapterScope);
  assert.deepEqual(moved.viewPositions.get(opening.id), dragged);
  assert.deepEqual(moved.viewPositions.get('night'), original.viewPositions.get('night'));
  assert.deepEqual(moved.viewPositions.get(port.id), original.viewPositions.get(port.id));
  assert.deepEqual(project.nodes.map(targets), before.nodes.map(targets));

  const point = moved.viewPositions.get(harbor.id)!;
  const movedFrame = { x: point.x + 125, y: point.y + 48 };
  positions[harbor.id] = localPosition(moved, harbor.id, movedFrame);
  const movedScene = projectStoryGraph(project, chapterScope);
  const harborNode = moved.viewPositions.get(port.id)!;
  assert.deepEqual(movedScene.sceneFrames.find(frame => frame.id === harbor.id)?.position, movedFrame);
  assert.deepEqual(movedScene.viewPositions.get(port.id), { x: harborNode.x + 125, y: harborNode.y + 48 });
  assert.deepEqual(movedScene.viewPositions.get(opening.id), dragged);
  const folded = projectStoryGraph(project, chapterScope, [], undefined, { collapsedSceneIds: new Set(['port']) });
  assert.deepEqual(folded.viewPositions.get(harbor.id), movedFrame);
  assert.deepEqual(localPosition(folded, harbor.id), positions[harbor.id]);
});

test('chapter routes validate and editor sessions store their scopes independently of the game flow', () => {
  const project = twoChapterStory();
  const legacy: StoryGraphScope = { kind: 'scene', sceneId: 'station' };
  const group = createStoryGroup(project, { name: '入口', sceneId: 'station', nodeIds: ['opening'], groupIds: [] });
  const groupScope = { ...legacy, groupId: group.id };
  assert.equal(storyScopeKey(chapterScope), 'chapter:chapter_one');
  assert.deepEqual(validStoryScope(project, chapterScope), chapterScope);
  assert.deepEqual(validStoryScope(project, { kind: 'chapter', chapterId: 'missing' }), { kind: 'content' });
  assert.deepEqual(storyScopeBreadcrumbs(project, chapterScope).map(crumb => crumb.name), ['流程图', '游戏内容', '第一章']);
  assert.deepEqual(storyScopeBreadcrumbs(project, groupScope).map(crumb => crumb.name), ['流程图', '游戏内容', '第一章 / 车站', '入口']);
  assert.deepEqual(storyScopeBreadcrumbs(project, groupScope, undefined, true).at(-2)?.scope, chapterScope);

  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } });
  try {
    const game = readStoryFlowSession(project);
    const edition = readStoryFlowSession(project, 'editor');
    assert.deepEqual(game.scope, { kind: 'game' });
    assert.deepEqual(edition.scope, { kind: 'content' });
    game.scope = legacy; edition.scope = chapterScope;
    edition.selectedStoryId = 'opening'; edition.selectedLineId = 'opening_line';
    const savedView = { viewport: { x: -120, y: 56, zoom: .85 }, selectedIds: ['opening'] };
    saveStoryFlowView(edition, savedView);
    saveStoryFlowSession(project.id, game);
    saveStoryFlowSession(project.id, edition, 'editor');
    assert.deepEqual(readStoryFlowSession(project).scope, legacy);
    assert.deepEqual(readStoryFlowSession(project).views, {});
    assert.deepEqual(readStoryFlowSession(project, 'editor').scope, chapterScope);
    assert.equal(readStoryFlowSession(project, 'editor').selectedLineId, 'opening_line');
    assert.deepEqual(readStoryFlowSession(project, 'editor').views[storyScopeKey(chapterScope)], savedView);
    project.chapters.shift();
    assert.deepEqual(readStoryFlowSession(project, 'editor').scope, { kind: 'content' });
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
