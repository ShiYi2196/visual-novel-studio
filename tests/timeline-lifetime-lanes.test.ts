import test from 'node:test';
import assert from 'node:assert/strict';
import type { TimelineLifetime } from '../src/core/performance-timeline';
import { timelineLifetimeLanes, toggleLifetimeLane, visibleLifetimeLanes } from '../src/core/timeline-lifetime-lanes';

const visual = (nodeId: string, instanceId: string, objectPath: number[] = []): TimelineLifetime => ({ nodeId, instanceId, name: instanceId, at: 0, until: 5, openEnded: false, kind: 'visual', ...(objectPath.length ? { depth: objectPath.length, objectPath } : {}) });
const actor: TimelineLifetime = { ...visual('actorNode', 'actor'), kind: 'actor', openEnded: true };
const first = [visual('first', 'root'), visual('first', 'branch', [1]), visual('first', 'label', [1, 2]), visual('first', 'image', [3])];
const second = [visual('second', 'root'), visual('second', 'branch', [0]), visual('second', 'label', [0, 0])];

test('根区间只包含本时间轴可编辑的对象和角色，不把调用内部结果当作本级区间', () => {
  const call = [visual('call', 'a'), visual('call', 'b', [1]), { ...actor, nodeId: 'call' }];
  const roots = timelineLifetimeLanes([...first, ...call, actor, ...second], new Set(['call']));
  assert.deepEqual(visibleLifetimeLanes(roots, new Set()).map(lane => lane.row), [first[0], actor, second[0]]);
  assert.deepEqual(roots[0].children.map(lane => lane.row), [first[1], first[3]]);
  assert.equal(roots[0].children[0].children[0].row, first[2]);
  assert.deepEqual(roots[1].children, []);
  assert.notEqual(roots[0].key, roots[2].key);
});

test('组合按层展开；收起会重置后代，不改变另一片段中同标识组合的展开状态', () => {
  const roots = timelineLifetimeLanes([...first, ...second], new Set());
  const rows = (expanded: ReadonlySet<string>) => visibleLifetimeLanes(roots, expanded).map(lane => lane.row);
  const initiallyClosed = new Set<string>();
  const onlyFirst = toggleLifetimeLane(initiallyClosed, roots[0]);
  assert.deepEqual(rows(onlyFirst), [first[0], first[1], first[3], second[0]]);
  const firstBranch = toggleLifetimeLane(onlyFirst, roots[0].children[0]);
  const both = toggleLifetimeLane(toggleLifetimeLane(firstBranch, roots[1]), roots[1].children[0]);
  assert.deepEqual(rows(both), [...first, ...second]);
  const folded = toggleLifetimeLane(both, roots[0]);
  assert.deepEqual(rows(folded), [first[0], ...second]);
  assert.deepEqual(rows(toggleLifetimeLane(folded, roots[0])), [first[0], first[1], first[3], ...second]);
  assert.deepEqual(rows(initiallyClosed), [first[0], second[0]]);
  assert.equal(toggleLifetimeLane(both, roots[0].children[1]), both);
});

test('重排子对象后仍按实例标识展开，保持真实编辑路径和相邻组的独立性', () => {
  const before = timelineLifetimeLanes(first, new Set());
  const open = toggleLifetimeLane(toggleLifetimeLane(new Set(), before[0]), before[0].children[0]);
  const reordered = [first[0], visual('first', 'other', [0]), visual('first', 'other-image', [0, 0]), visual('first', 'branch', [3]), visual('first', 'label', [3, 2])];
  const after = visibleLifetimeLanes(timelineLifetimeLanes(reordered, new Set()), open);
  assert.deepEqual(after.map(lane => lane.row), [reordered[0], reordered[1], reordered[3], reordered[4]]);
  assert.deepEqual(after.at(-1)?.row.objectPath, [3, 2]);
});
