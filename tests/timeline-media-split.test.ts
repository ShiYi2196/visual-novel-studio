import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudioClip } from '../src/core/audio-clip';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { createProject, type StageAction, type VisualObject } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { projectGraphs } from '../src/core/project-resources';
import { editTimelineProject } from '../src/core/timeline-edit-validation';
import { splitTimelineMedia, timelineMediaSplitReason } from '../src/core/timeline-media-split';
import { createVisualObject, videoFadeGain, videoPlaybackState, visualPose } from '../src/core/visual-object';

function audioFixture() {
  return { ...createAudioClip('tone', '河畔节拍', 12, 'music'), duration: 6, offset: .75, fadeIn: .25, fadeOut: .5, volume: .65 };
}

function videoFixture(): VisualObject {
  return { ...createVisualObject('video', 'movie'), duration: 6, sourceDuration: 8, mediaOffset: .5, fadeIn: .5, fadeOut: 1, volume: .42, imageFit: 'contain' };
}

function fixture(action: StageAction, extra: { action: StageAction; at: number; trackId: string }[] = []) {
  const project = createProject();
  project.assets.push({ id: 'tone', name: '节拍', kind: 'audio', path: 'tone.wav' }, { id: 'movie', name: '短片', kind: 'video', path: 'movie.webm' }, { id: 'background', name: '背景', kind: 'image', path: 'sky.png' });
  const graph = blueprintFromPerformance(project, [action, ...extra.map(item => item.action)]);
  project.blueprints = [graph];
  const [media, ...others] = graph.nodes.slice(1);
  const tracks = [{ id: 'media', name: '媒体' }, { id: 'overlay', name: '叠加' }];
  const model = performanceTimeline(project, graph);
  const positions = [{ at: 2, trackId: 'media' }, ...extra];
  arrangePerformanceTimeline(project, graph, model.clips.map((clip, index) => ({ ...clip, at: positions[index].at, trackId: positions[index].trackId })), tracks);
  return { project, graph, media, others };
}

test('audio split preserves the source in-point, outer fades, neighboring placements, and unrelated connections', () => {
  const original = audioFixture();
  const preceding = { ...audioFixture(), duration: 2 }, following = { ...audioFixture(), duration: 1 };
  const { project, graph, media, others } = fixture(original, [
    { action: preceding, at: 0, trackId: 'media' },
    { action: following, at: 8, trackId: 'media' },
    { action: { ...createVisualObject('solid'), duration: 4 }, at: 3.25, trackId: 'overlay' },
  ]);
  const overlay = others[2];
  overlay.x += 32;
  const literal = blueprintNodeDefaults('literal'); literal.properties.value = .75; literal.pins[0].dataType = 'number'; graph.nodes.push(literal);
  assert.equal(connectBlueprintPins(graph, literal.id, 'value', overlay.id, 'object_width'), undefined);
  const overlayLink = graph.links.find(link => link.fromNodeId === literal.id)!;
  media.properties.clip_volume = .3;
  const model = performanceTimeline(project, graph);
  assert.equal(timelineMediaSplitReason(project, graph, model, media.id, 5.125), undefined);

  const rightId = editTimelineProject(project, graph.id, (draft, target) => splitTimelineMedia(draft, target, media.id, 5.125));
  const edited = projectGraphs(project).find(item => item.id === graph.id)!;
  const result = performanceTimeline(project, edited);
  assert.deepEqual(result.clips.filter(clip => clip.nodeId !== media.id && clip.nodeId !== rightId), model.clips.filter(clip => clip.nodeId !== media.id));
  assert.deepEqual(result.tracks, model.tracks);
  assert.equal(result.until, model.until);
  assert.deepEqual(edited.nodes.find(node => node.id === overlay.id), overlay);
  assert.deepEqual(edited.links.find(link => link.id === overlayLink.id), overlayLink);
  assert.deepEqual(result.clips.filter(clip => clip.nodeId === media.id || clip.nodeId === rightId), [
    { nodeId: media.id, at: 2, duration: 3.125, trackId: 'media' },
    { nodeId: rightId, at: 5.125, duration: 2.875, trackId: 'media' },
  ]);
  const left = result.actionsByNode.get(media.id)![0], right = result.actionsByNode.get(rightId)![0];
  assert.equal(left.kind, 'audioClip'); assert.equal(right.kind, 'audioClip');
  assert.deepEqual(left, { ...original, duration: 3.125, fadeOut: 0, volume: .3 });
  assert.deepEqual(right, { ...original, instanceId: right.instanceId, duration: 2.875, offset: 3.875, fadeIn: 0, volume: .3 });
  assert.notEqual(right.instanceId, left.instanceId);
});

test('video split within the tail wait retains the position, pose and fade envelope at and across the cut', () => {
  const original = videoFixture(); original.keyframes[0].rotation = 20;
  const { project, graph, media } = fixture(original);
  const originalTail = graph.nodes.find(node => node.id === graph.timeline?.tailNodeId)!;
  const at = 4.75;
  const rightId = splitTimelineMedia(project, graph, media.id, at), result = performanceTimeline(project, graph);
  assert.strictEqual(graph.nodes.find(node => node.id === originalTail.id), originalTail);
  assert.deepEqual(result.clips.map(clip => [clip.trackId, clip.at, clip.duration]), [['media', 2, 2.75], ['media', 4.75, 3.25]]);
  assert.equal(result.until, 8);
  const left = result.actionsByNode.get(media.id)![0], right = result.actionsByNode.get(rightId)![0];
  assert.equal(left.kind, 'visual'); assert.equal(right.kind, 'visual');
  assert.equal(left.instanceId, original.instanceId);
  assert.notEqual(right.instanceId, left.instanceId);
  assert.deepEqual([left.mediaOffset, right.mediaOffset, left.fadeIn, left.fadeOut, right.fadeIn, right.fadeOut], [.5, 3.25, .5, 0, 0, 1]);
  assert.equal(left.imageFit, 'contain'); assert.equal(right.volume, .42);
  for (const seconds of [0, .125, 2.625, 2.75, 2.875, 5.5, 5.875, 6]) {
    const fromLeft = seconds < left.duration;
    const part: VisualObject = fromLeft ? left : right;
    const elapsed: number = fromLeft ? seconds : seconds - left.duration;
    assert.deepEqual(videoPlaybackState(part, elapsed, 8), videoPlaybackState(original, seconds, 8));
    assert.deepEqual(visualPose(part, elapsed), visualPose(original, seconds));
    assert.equal(videoFadeGain(part, elapsed), videoFadeGain(original, seconds));
  }
});

test('a split at a fade boundary and another clip start adds no extra wait', () => {
  const original = audioFixture();
  const { project, graph, media, others } = fixture(original, [{ action: createVisualObject('solid'), at: 2.25, trackId: 'overlay' }]);
  const waits = graph.nodes.filter(node => node.type === 'delay');
  const right = splitTimelineMedia(project, graph, media.id, 2.25);
  assert.deepEqual(graph.nodes.filter(node => node.type === 'delay'), waits);
  const model = performanceTimeline(project, graph);
  assert.deepEqual(model.clips.filter(clip => clip.at === 2.25).map(clip => clip.nodeId), [right, others[0].id]);
  assert.equal(model.clips.find(clip => clip.nodeId === media.id)?.duration, .25);
});

test('invalid positions and clips controlled by blueprint inputs reject atomically', () => {
  const { project, graph, media } = fixture(audioFixture());
  const model = performanceTimeline(project, graph), authored = rawSavedBlueprintAction(media);
  for (const [at, reason] of [[1, /内部/], [2, /内部/], [8, /内部/], [NaN, /内部/], [2.125, /淡入或淡出/], [7.75, /淡入或淡出/]] as const) {
    const before = structuredClone(project);
    assert.match(timelineMediaSplitReason(project, graph, model, media.id, at) ?? '', reason);
    assert.equal(timelineMediaSplitReason(project, graph, model, media.id, at, authored), timelineMediaSplitReason(project, graph, model, media.id, at));
    assert.throws(() => splitTimelineMedia(project, graph, media.id, at), reason);
    assert.deepEqual(project, before);
  }
  exposePerformanceInputs(graph, [{ nodeId: media.id, pinId: 'clip_assetId', name: '音频来源', defaultValue: 'tone', dataType: 'asset' }]);
  const before = structuredClone(project);
  assert.throws(() => splitTimelineMedia(project, graph, media.id, 5), /蓝图连线/);
  assert.deepEqual(project, before);
});

test('only equivalent static local media are eligible for splitting', () => {
  for (const [action, reason] of [
    [{ ...videoFixture(), loop: true }, /循环/],
    [{ ...videoFixture(), duration: 0, persistent: true }, /持续显示/],
    [{ ...videoFixture(), curves: { opacity: [{ at: 0, value: .2, easing: 'linear' }] } }, /关键帧/],
    [{ ...videoFixture(), ripple: { strength: .4, speed: 1 } }, /效果/],
    [{ ...videoFixture(), visualTransitions: { enter: { mode: 'dissolve', duration: .25 } } }, /过渡/],
    [createVisualObject('group'), /组合/],
    [createVisualObject('text'), /仅支持分割音频和视频/],
    [{ ...videoFixture(), assetId: 'missing' }, /本地素材/],
  ] as const satisfies ReadonlyArray<readonly [StageAction, RegExp]>) {
    const { project, graph, media } = fixture(action);
    assert.throws(() => splitTimelineMedia(project, graph, media.id, 4), reason, `应拒绝：${reason}`);
  }
  const { project, graph, media } = fixture(videoFixture());
  project.assets.find(asset => asset.kind === 'video')!.path = 'https://example.invalid/movie.webm';
  assert.throws(() => splitTimelineMedia(project, graph, media.id, 4), /本地素材/);
});

test('video split refuses a replacement of the same instance and a background reset before the cut', () => {
  const original = videoFixture();
  const replacement = fixture(original, [{ action: original, at: 9, trackId: 'media' }]);
  assert.throws(() => splitTimelineMedia(replacement.project, replacement.graph, replacement.media.id, 5), /实例/);
  const background = fixture(original, [{ action: { kind: 'background', assetId: 'background', transition: 'none', wait: false }, at: 3, trackId: 'overlay' }]);
  assert.throws(() => splitTimelineMedia(background.project, background.graph, background.media.id, 5), /背景切换/);
});

test('a blocking media clip keeps its wait, but a different blocking step cannot be cut through', () => {
  const { project, graph, media, others } = fixture(audioFixture(), [{ action: createVisualObject('solid'), at: 3, trackId: 'overlay' }]);
  const overlay = rawSavedBlueprintAction(others[0])!;
  others[0].properties.action = JSON.stringify({ ...overlay, wait: true });
  assert.throws(() => splitTimelineMedia(project, graph, media.id, 4), /等待区间/);

  const solo = fixture(audioFixture());
  solo.media.properties.action = JSON.stringify({ ...rawSavedBlueprintAction(solo.media)!, wait: true });
  const right = splitTimelineMedia(solo.project, solo.graph, solo.media.id, 5);
  const result = performanceTimeline(solo.project, solo.graph);
  assert.equal(result.until, 8);
  assert.equal(result.clips.find(clip => clip.nodeId === right)?.at, 5);
  assert.deepEqual([solo.media.id, right].map(id => result.actionsByNode.get(id)![0]).map(action => action.kind === 'audioClip' && action.wait), [true, true]);
});
