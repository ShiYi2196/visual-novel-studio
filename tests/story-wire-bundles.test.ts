import assert from 'node:assert/strict';
import test from 'node:test';
import type { StoryGraphWire } from '../src/core/story-graph';
import { bundleStoryWires } from '../src/core/story-wire-bundles';

function wire(id: string, overrides: Partial<StoryGraphWire> = {}): StoryGraphWire {
  return { id, source: 'chapter_one', target: 'chapter_two', sourceHandle: `out:${id}`, targetHandle: `in:${id}`,
    label: '第一章 → 第二章', caption: '继续', readonly: false, storySource: `node_${id}`, storyPort: 'next', storyTarget: `target_${id}`, ...overrides };
}

test('相同总览两端的路线合并，具体选项出口和目标保持精确身份', () => {
  const left = wire('choice:option_left', { storySource: 'choice', storyPort: 'option_left', storyTarget: 'left', caption: '同名选项', label: '岔路 · 同名选项 → 左路' });
  const right = wire('choice:option_right', { storySource: 'choice', storyPort: 'option_right', storyTarget: 'right', caption: '同名选项', label: '岔路 · 同名选项 → 右路' });
  const result = bundleStoryWires([left, right]);
  assert.equal(result.length, 1);
  const bundle = result[0];
  assert.equal(bundle.source, left.source);
  assert.equal(bundle.target, left.target);
  assert.equal(bundle.caption, '2 条路线');
  assert.match(bundle.label, /2 条路线.*左路.*右路/);
  assert.equal(bundle.readonly, true);
  for (const field of ['storySource', 'storyPort', 'storyTarget']) assert.equal(Object.hasOwn(bundle, field), false);
  assert.ok(bundle.routes);
  assert.deepEqual(bundle.routes.map(route => [route.id, route.storySource, route.storyPort, route.storyTarget]), [
    ['choice:option_left', 'choice', 'option_left', 'left'], ['choice:option_right', 'choice', 'option_right', 'right'],
  ]);
  assert.equal(bundle.routes[0], left);
  assert.equal(bundle.routes[1], right);
});

test('相同显示名和说明不能混同不同端点，反方向也保持独立', () => {
  const first = wire('first');
  const otherSource = wire('other_source', { source: 'chapter_other' });
  const otherTarget = wire('other_target', { target: 'chapter_other' });
  const reverse = wire('reverse', { source: first.target, target: first.source });
  const input = [first, otherSource, otherTarget, reverse];
  const result = bundleStoryWires(input);
  assert.deepEqual(result.map(item => item.id), input.map(item => item.id));
  assert.ok(result.every((item, position) => item === input[position] && !item.routes));
});

test('合并位置采用首次出现顺序，真实路线顺序保持输入顺序，组合编号稳定', () => {
  const before = wire('before', { source: 'other_one', target: 'other_two' });
  const first = wire('first');
  const between = wire('between', { source: 'other_two', target: 'other_three' });
  const second = wire('second');
  const after = wire('after', { source: 'other_three', target: 'other_one' });
  const result = bundleStoryWires([before, first, between, second, after]);
  assert.deepEqual(result.map(item => item.id), [before.id, 'story:bundle:chapter_one:chapter_two', between.id, after.id]);
  assert.deepEqual(result[1].routes?.map(route => route.id), [first.id, second.id]);
  const reordered = bundleStoryWires([second, first]);
  assert.equal(reordered[0].id, result[1].id);
  assert.deepEqual(reordered[0].routes?.map(route => route.id), [second.id, first.id]);
});

test('端点组合含分隔符时不碰撞，稳定编号也区分这些组合', () => {
  const first = wire('first', { source: 'chapter:a', target: 'b' });
  const second = wire('second', { source: 'chapter', target: 'a:b' });
  const firstMore = wire('first_more', { source: first.source, target: first.target });
  const secondMore = wire('second_more', { source: second.source, target: second.target });
  const result = bundleStoryWires([first, second, firstMore, secondMore]);
  assert.equal(result.length, 2);
  assert.notEqual(result[0].id, result[1].id);
  assert.deepEqual(result[0].routes?.map(route => route.id), [first.id, firstMore.id]);
  assert.deepEqual(result[1].routes?.map(route => route.id), [second.id, secondMore.id]);
});

test('只读入口、返回和缺少真实出口的线保持独立，不混入可编辑路线', () => {
  const first = wire('first');
  const entry = wire('story:entry', { readonly: true, storySource: undefined, storyPort: undefined, caption: '故事入口' });
  const returning = wire('return:returnCall', { readonly: true, storySource: 'return', storyPort: 'returnCall', storyTarget: undefined, caption: '返回调用处' });
  const returningMore = wire('other:returnCall', { readonly: true, storySource: 'other', storyPort: 'returnCall', storyTarget: undefined });
  const noSource = wire('no_source', { storySource: undefined });
  const noPort = wire('no_port', { storyPort: undefined });
  const blankPort = wire('blank_port', { storyPort: '' });
  const second = wire('second');
  const result = bundleStoryWires([first, entry, returning, returningMore, noSource, noPort, blankPort, second]);
  assert.equal(result.length, 7);
  assert.deepEqual(result[0].routes?.map(route => route.id), [first.id, second.id]);
  assert.deepEqual(result.slice(1), [entry, returning, returningMore, noSource, noPort, blankPort]);
  assert.ok(result.slice(1).every(item => !item.routes));
});

test('纯函数不改输入数组或冻结的具体线，单条可编辑路线保持原身份', () => {
  const first = Object.freeze(wire('first'));
  const single = Object.freeze(wire('single', { source: 'other_one', target: 'other_two' }));
  const second = Object.freeze(wire('second'));
  const input = Object.freeze([first, single, second]);
  const snapshot = structuredClone(input);
  const result = bundleStoryWires(input);
  assert.deepEqual(input, snapshot);
  assert.equal(result.length, 2);
  assert.equal(result[1], single);
  assert.equal(result[0].routes?.[0], first);
  assert.equal(result[0].routes?.[1], second);
  assert.equal(first.readonly, false);
  assert.equal(first.storySource, 'node_first');
  assert.notEqual(result[0].routes, input);
  assert.deepEqual(bundleStoryWires([]), []);
});
