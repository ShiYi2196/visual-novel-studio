import test from 'node:test';
import assert from 'node:assert/strict';
import { activeTimelineRange, adjacentTimelineEditPoint, changeTimelineRange, emptyTimelineRange, timelineEditPoints, timelineSelectionBounds, wrapTimelinePlayback } from '../src/core/timeline-review-range';

test('入出点可独立设置；只有有效的区间才接受循环开关', () => {
  const onlyEnd = changeTimelineRange(emptyTimelineRange, 'out', 6, 5);
  assert.deepEqual(onlyEnd, { end: 5, enabled: false });
  assert.equal(changeTimelineRange(onlyEnd, 'toggle', 0, 5), onlyEnd);
  const marked = changeTimelineRange(onlyEnd, 'in', 1.20001, 5);
  assert.deepEqual(marked, { start: 1.2, end: 5, enabled: false });
  assert.equal(activeTimelineRange(marked, 5), undefined);
  const loop = changeTimelineRange(marked, 'toggle', 0, 5);
  assert.deepEqual(activeTimelineRange(loop, 3), { start: 1.2, end: 3 });
  assert.deepEqual(changeTimelineRange(loop, 'toggle', 0, 5), marked);
  assert.equal(changeTimelineRange(loop, 'clear', 0, 5), emptyTimelineRange);
});

test('跨过另一端时只保留新标记；限长、最短区间和非法时间有确定结果', () => {
  const loop = { start: .1, end: .15, enabled: true };
  assert.deepEqual(activeTimelineRange(loop, 1), { start: .1, end: .15 });
  assert.equal(activeTimelineRange(loop, .14), undefined);
  assert.deepEqual(changeTimelineRange(loop, 'in', .2, 1), { start: .2, enabled: false });
  assert.deepEqual(changeTimelineRange(loop, 'out', -1, 1), { end: 0, enabled: false });
  assert.equal(changeTimelineRange(loop, 'out', NaN, 1), loop);
  assert.equal(changeTimelineRange(loop, 'in', 2, Infinity), loop);
  assert.equal(activeTimelineRange({ ...loop, end: Infinity }, 1), undefined);
});

test('使用选中片段取整体范围，忽略失效选择、空轨及不在组内的片段', () => {
  const clips = [{ id: '字幕', at: 4, duration: .5 }, { id: '声音', at: .3, duration: 2 }, { id: '尾帧', at: 12, duration: 0 }];
  const bounds = timelineSelectionBounds(clips, ['声音', '失效', '字幕', '声音']);
  assert.deepEqual(bounds, { start: .3, end: 4.5 });
  assert.deepEqual(changeTimelineRange(emptyTimelineRange, 'selection', 1, 4, bounds), { start: .3, end: 4, enabled: false });
  assert.equal(timelineSelectionBounds(clips, []), undefined);
  assert.equal(timelineSelectionBounds(clips, ['失效']), undefined);
  assert.equal(changeTimelineRange(emptyTimelineRange, 'selection', 1, 12, timelineSelectionBounds(clips, ['尾帧'])), emptyTimelineRange);
});

test('剪辑点按时间排序去重，不会卡在重合端点，也不会在空轨中虚构剪辑点', () => {
  const limit = .1 + .2;
  const points = timelineEditPoints([{ at: .2, duration: .1 }, { at: .1, duration: .1 }, { at: -.3, duration: .4 }], limit);
  assert.deepEqual(points, [0, .1, .2, .3]);
  assert.equal(adjacentTimelineEditPoint(points, .2, -1), .1);
  assert.equal(adjacentTimelineEditPoint(points, .19999999, 1), .3);
  assert.equal(adjacentTimelineEditPoint(points, 0, -1), undefined);
  assert.equal(adjacentTimelineEditPoint(points, limit, 1), undefined);
  assert.deepEqual(timelineEditPoints([], 2), []);
  assert.deepEqual(timelineEditPoints([{ at: NaN, duration: 1 }], 2), []);
});

test('回绕不累计低帧率误差；端点、范围前和一次落后多圈均可定位', () => {
  const range = { start: 700, end: 1500 };
  assert.equal(wrapTimelinePlayback(0, range), 700);
  assert.equal(wrapTimelinePlayback(1499, range), 1499);
  assert.equal(wrapTimelinePlayback(1500, range), 700);
  assert.equal(wrapTimelinePlayback(1517, range), 717);
  assert.equal(wrapTimelinePlayback(3942, range), 742);
  assert.equal(wrapTimelinePlayback(9000, { start: 7, end: 7 }), 7);
});
