import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { createProject } from '../src/core/model';
import { blueprintCanvasIndex, blueprintSearchItems, canvasSearchExcerpt, flowSearchItems, indexCanvasItems, matchCanvasItems } from '../src/renderer/BlueprintCanvasIndex';
import { nodePickerResults } from '../src/renderer/NodePickerResults';

test('512 canvas nodes keep stable identities and order; exact names outrank incidental mentions and notes remain discoverable', () => {
  const graph = createBlueprintGraph('function', '大量同名节点');
  graph.nodes = Array.from({ length: 512 }, (_, index) => ({ ...blueprintNodeDefaults('comment'), id: 'note_' + index, name: index === 510 || index === 511 ? '海上来信' : '备注 ' + index, properties: { text: index === 3 ? '海上来信稍后发布' : '第' + index + '条记录' } }));
  const before = JSON.stringify(graph), entries = indexCanvasItems(blueprintSearchItems(graph, new Map()));
  assert.equal(matchCanvasItems(entries, '').length, 512);
  assert.deepEqual(matchCanvasItems(entries, '海上来信').map(item => item.id), ['note_510', 'note_511', 'note_3']);
  assert.deepEqual(matchCanvasItems(entries, 'hslx', true).map(item => item.id), ['note_510', 'note_511']);
  assert.equal(matchCanvasItems(entries, 'ｎｏｔｅ＿５１１')[0]?.id, 'note_511');
  assert.equal(matchCanvasItems(entries, '说明便签').length, 512);
  assert.equal(matchCanvasItems(entries, '不存在').length, 0);
  assert.equal(JSON.stringify(graph), before);
});

test('incoming and outgoing indexes preserve parallel wires, both ends of self links, and missing endpoints for inspection', () => {
  const graph = createBlueprintGraph('effect', '接线');
  const source = graph.nodes[0], target = blueprintNodeDefaults('delay'); graph.nodes.push(target);
  graph.links = [['first', source.id, target.id], ['second', source.id, target.id], ['loop', target.id, target.id], ['orphan', 'absent', target.id]].map(([id, fromNodeId, toNodeId]) => ({ id, fromNodeId, toNodeId, fromPinId: 'exec', toPinId: 'exec_in' }));
  const lookup = blueprintCanvasIndex(graph);
  assert.deepEqual(lookup.incoming.get(target.id)?.map(link => link.id), ['first', 'second', 'loop', 'orphan']);
  assert.deepEqual(lookup.outgoing.get(source.id)?.map(link => link.id), ['first', 'second']);
  assert.deepEqual(lookup.outgoing.get(target.id)?.map(link => link.id), ['loop']);
  assert.equal(lookup.links.get('first'), graph.links[0]); assert.equal(lookup.nodes.get('absent'), undefined);
});

test('flow search includes all dialogue beyond the visible excerpt, lifecycle and chapter scope without merging equal names', () => {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '潮'.repeat(250) + '夜航灯语';
  const second = structuredClone(passage); second.id = 'other_passage'; second.lines[0].id = 'other_line'; second.lines[0].text = '归航'; project.nodes.push(second);
  const entries = indexCanvasItems(flowSearchItems(project));
  const result = matchCanvasItems(entries, '夜航灯语')[0];
  assert.equal(result.id, passage.id); assert.equal(result.story, true); assert.match(result.location, /第一章.+开场/);
  assert.match(canvasSearchExcerpt(result.detail, '夜航灯语'), /^….+夜航灯语$/);
  assert.deepEqual(matchCanvasItems(entries, passage.name).slice(0, 2).map(item => item.id), [passage.id, second.id]);
  assert.deepEqual(matchCanvasItems(entries, '游戏启动')[0].scope, { kind: 'game' });
  assert.ok(matchCanvasItems(entries, '第一章').some(item => item.scope.kind === 'content'));
});

test('node additions rank exact names first and skip disabled or collapsed results for keyboard navigation', () => {
  const items = [{ id: 'music', name: '播放音乐', hint: '等待加载', category: '声音' }, { id: 'delay', name: '等待', hint: '等待指定秒数', category: '演出' }, { id: 'entry', name: '等待入口', hint: '', category: '演出', disabled: true }];
  const search = nodePickerResults(items, '等待', new Set(['演出']));
  assert.equal(search.count, 3); assert.deepEqual(search.available.map(item => item.id), ['delay', 'music']);
  assert.equal(search.positions.get('music'), 1); assert.equal(search.positions.get('entry'), undefined);
  assert.deepEqual(nodePickerResults(items, ' ', new Set(['演出'])).available.map(item => item.id), ['music']);
  assert.deepEqual([...nodePickerResults(items, '', new Set()).groups.keys()], ['声音', '演出']);
});
