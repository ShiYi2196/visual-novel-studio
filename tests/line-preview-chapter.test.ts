import assert from 'node:assert/strict';
import test from 'node:test';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, linePreviewSnapshot, sampleLinePlayback, sampleLinePlaybackFrame } from '../src/core/line-preview';
import { createProject, type StageAction } from '../src/core/model';

const title: Extract<StageAction, { kind: 'chapter' }> = { kind: 'chapter', title: '潮起', subtitle: '港口', duration: 2, wait: false };

test('并行标题不推迟后续演出或对白，跨句只继承剩余时长和音效进度', () => {
  const before = initialPreviewStage();
  const plan = linePlaybackPlan(before, [
    { ...title, soundId: 'bell' },
    { kind: 'background', assetId: 'sea', transition: 'dissolve', duration: .5, wait: false },
  ]);
  assert.deepEqual(plan.steps.map(step => step.at), [0, 0]);
  assert.equal(plan.dialogueAt, 0);
  assert.equal(plan.actionsEnd, 0);
  assert.equal(plan.until, 500);
  assert.equal(plan.chapterUntil, 2000);
  const saved = sampleLinePlayback(before, plan, 250);
  assert.equal(saved.transition?.progress, .5);
  assert.equal(saved.state.backgroundId, 'sea');
  assert.equal(saved.chapter?.elapsed, .25);
  assert.deepEqual(saved.state.chapter, saved.chapter);
  const next = linePlaybackPlan(saved.state, []);
  assert.equal(next.chapterUntil, 1750);
  assert.deepEqual(linePlaybackAudio(saved.state, next).map(event => [event.id, event.at]), [['bell', -250]]);
  for (const [milliseconds, elapsed] of [[1750, undefined], [0, .25], [1749, 1.999], [2000, undefined], [250, .5]] as const) {
    const frame = sampleLinePlaybackFrame(saved.state, next, milliseconds);
    assert.equal(frame.chapter?.elapsed, elapsed);
    assert.deepEqual(frame.state.chapter, frame.chapter);
    assert.deepEqual(frame.chapter, sampleLinePlayback(saved.state, next, milliseconds).chapter);
  }
  assert.equal(saved.state.chapter?.elapsed, .25);
  assert.equal(before.chapter, undefined);
});

test('独立演出与普通句按剧情等待推进标题，显隐与标题寿命独立', () => {
  const project = createProject('潮岸');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'intro', text: '', silent: true, actions: [title, { kind: 'pause', seconds: .5 }] },
    { id: 'fog', text: '薄雾。', actions: [{ kind: 'hideInterface' }, { kind: 'pause', seconds: .25 }] },
    { id: 'pier', text: '到岸了。', actions: [] },
    { id: 'lamp', text: '灯亮了。', actions: [{ kind: 'showInterface' }, { kind: 'pause', seconds: 1.25 }] },
    { id: 'end', text: '船来了。', actions: [] },
  ];
  const snapshot = (lineId: string, count?: number) => linePreviewSnapshot(project, { nodeId: passage.id, lineId }, count);
  assert.equal(snapshot('fog').before.chapter?.elapsed, .5);
  assert.equal(snapshot('pier').after.chapter?.elapsed, .75);
  assert.equal(snapshot('pier').after.interfaceVisible, false);
  assert.equal(snapshot('lamp', 1).after.chapter?.elapsed, .75);
  assert.equal(snapshot('lamp', 1).after.interfaceVisible, true);
  assert.equal(snapshot('lamp').after.chapter, undefined);
  assert.equal(snapshot('end').before.chapter, undefined);
  assert.equal(snapshot('fog').after.chapter?.elapsed, .75);
});

test('触发点按时替换前句标题，短标题到期后旧标题不会重现，回拖恢复旧进度', () => {
  const initial = initialPreviewStage();
  const before = sampleLinePlayback(initial, linePlaybackPlan(initial, [title]), 250).state;
  const sheet = createLinePerformance();
  const commands = addLineTrack(sheet, 'command');
  putLineCue(sheet, commands.id, .5, { ...title, title: '靠岸', duration: .25 });
  const plan = linePlaybackPlan(before, [sheet]);
  assert.equal(plan.dialogueAt, 0);
  assert.equal(plan.chapterUntil, 750);
  const frame = (time: number) => sampleLinePlaybackFrame(before, plan, time).chapter;
  assert.equal(frame(499)?.action.title, '潮起');
  assert.equal(frame(500)?.action.title, '靠岸');
  assert.equal(frame(500)?.elapsed, 0);
  assert.equal(frame(750), undefined);
  assert.equal(frame(1000), undefined);
  assert.deepEqual(frame(250), { action: title, elapsed: .5 });
  const cleared = linePlaybackPlan(before, [title, { ...title, duration: 0, soundId: 'bell' }]);
  assert.equal(sampleLinePlayback(before, cleared, 0).state.chapter, undefined);
  assert.equal(cleared.chapterUntil, undefined);
  assert.deepEqual(linePlaybackAudio(before, cleared), []);
});

test('默认等待与显式等待仍阻塞对白，替换并行标题后不跨句残留', () => {
  const before = initialPreviewStage();
  for (const wait of [true, undefined]) {
    const plan = linePlaybackPlan(before, [title, { ...title, title: '入夜', duration: .5, wait }, { kind: 'showInterface' }]);
    assert.equal(plan.dialogueAt, 500);
    assert.equal(plan.steps.at(-1)?.at, 500);
    assert.equal(plan.until, 500);
    assert.equal(plan.chapterUntil, undefined);
    const middle = sampleLinePlayback(before, plan, 250);
    assert.equal(middle.chapter?.action.title, '入夜');
    assert.equal(middle.state.chapter, undefined);
    const end = sampleLinePlayback(before, plan, 500);
    assert.equal(end.chapter, undefined);
    assert.equal(end.state.chapter, undefined);
  }
});
