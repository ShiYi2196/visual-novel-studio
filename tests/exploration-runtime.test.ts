import assert from 'node:assert/strict';
import test from 'node:test';
import { explorationProject } from '../scripts/lib/godot-exploration-fixture';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { connectNode, projectSchema, targets } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { storyPortLabel } from '../src/core/story-graph';
import { searchStory, storySearchIndex } from '../src/core/story-search';
import { compileGodotStory } from '../src/runtime/godot-story';

test('零对白的持续探索只编译开始和探索，出口可留空', () => {
  const project = projectSchema.parse(explorationProject('free'));
  const { book, diagnostics } = compileGodotStory(project, {}, 'free');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.explorationScenes, ['bay']);
  assert.deepEqual(Object.keys(book.nodes), [project.entryId, 'sail']);
  assert.deepEqual(book.nodes.sail, { kind: 'exploration', sceneId: 'bay', name: '自由探索', exits: [] });
  assert.equal(book.ui.dialogue, undefined);
  const map = linePreviewSnapshot(project, { nodeId: 'sail' });
  assert.equal(map.after.dialogue, undefined);
  assert.equal(map.context.variables.visits, 0);
});

test('按出口接线和检索，可达的地图才进入运行包；指定对白起点也保持场景的输入规则', () => {
  const project = explorationProject('linked');
  const node = project.nodes.find(item => item.id === 'sail')!;
  const connected = connectNode(node, 'shortcut', 'arrival');
  assert.deepEqual(targets(connected), [{ port: 'shortcut', target: 'arrival' }, { port: 'to_island', target: 'walk' }]);
  assert.equal(storyPortLabel(connected, 'to_island'), '前往海岛');
  assert.equal(searchStory(storySearchIndex(project), '前往海岛').entries[0]?.nodeId, 'sail');
  const compiled = compileGodotStory(project, { entryId: 'sail' }, 'map');
  assert.deepEqual(compiled.diagnostics, []);
  assert.deepEqual(compiled.book.explorationScenes, ['bay', 'island']);
  assert.deepEqual(new Set(Object.keys(compiled.book.sceneObjects!)), new Set(['bay', 'island', 'quay']));
  const arrival = project.nodes.find(item => item.id === 'arrival');
  assert.ok(arrival?.kind === 'passage');
  delete arrival.next;
  const direct = compileGodotStory(project, { entryId: arrival.id }, 'arrival');
  assert.deepEqual(direct.book.explorationScenes, ['island']);
  assert.deepEqual(Object.keys(direct.book.nodes), ['arrival']);
  assert.equal(compileGodotStory(project, { entryId: 'legacy' }, 'legacy').book.explorationScenes, undefined);
});

test('预览可选择探索出口，触发区事件先于后续判断，不会串到其他出口', () => {
  const project = explorationProject('linked');
  const sail = project.nodes.find(node => node.id === 'sail');
  assert.ok(sail?.kind === 'exploration');
  for (const exit of sail.exits) exit.target = 'gate';
  project.nodes.push({ id: 'gate', sceneId: 'bay', x: 40, y: 50, name: '东门', kind: 'condition',
    condition: { kind: 'compare', variableId: 'at_east', operator: 'eq', value: true }, yes: 'walk', no: 'legacy' });
  const preview = linePreviewSnapshot(project, { nodeId: 'arrival', lineId: 'light' });
  assert.equal(preview.routeDecisions[0]?.selected, 'to_island');
  assert.equal(preview.routeDecisions[1]?.selected, 'enter_tower');
  assert.equal(preview.context.variables.visits, 3);
  assert.equal(preview.context.variables.at_east, false);
  assert.equal(preview.context.variables.at_arch, true);
  assert.equal(preview.context.incomplete, true);
  const alternative = linePreviewSnapshot(project, { nodeId: 'legacy', lineId: 'cargo', routeChoices: { 'sail:0': 'shortcut' } });
  assert.equal(alternative.context.variables.visits, 1);
  assert.equal(alternative.context.variables.at_north, false);
  assert.equal(previewRoute(project, 'arrival', { 'sail:0': 'shortcut' }), undefined);
});

test('坏出口定位到作者节点，不阻塞直接试玩其他地图', () => {
  const project = explorationProject('linked');
  const sail = project.nodes.find(node => node.kind === 'exploration');
  assert.ok(sail?.kind === 'exploration');
  sail.exits[0].objectId = 'arch';
  const invalid = compileGodotStory(project, {}, 'invalid');
  assert.ok(invalid.diagnostics.some(issue => issue.nodeId === sail.id && issue.message.includes('直达码头') && issue.message.includes('其他场景')));
  assert.deepEqual(compileGodotStory(project, { entryId: 'walk' }, 'other').diagnostics, []);
});
