import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, nodeSchema } from '../src/core/model';
import { previewRoute } from '../src/core/preview-route';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createLinePreviewReader } from '../src/core/line-preview-cache';
import { previewAudioAt } from '../src/core/preview-audio';
import { moveStageActor } from '../src/core/stage-edit';
import { defaultShowCharacter } from '../src/core/character-presets';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { previewActionRunner, storyPreviewContext } from '../src/core/preview-actions';
import { previewStoryPath } from '../src/core/ui-story-preview';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture(specs: Record<string, unknown>[]) {
  const project = createProject();
  project.nodes = specs.map(spec => nodeSchema.parse({ name: spec.id, sceneId: project.scenes[0].id, x: 0, y: 0, ...spec }));
  project.entryId = project.nodes[0].id;
  return project;
}
const passage = (id: string, background: string, next?: string) => ({ id, kind: 'passage', next, lines: [{ id: `${id}_line`, text: id, actions: [{ kind: 'background', assetId: background, transition: 'none' }] }] });
const compare = { kind: 'compare', variableId: 'score', operator: 'gte', value: 2 };

for (const junction of [{ kind: 'passage', lines: [] }, { kind: 'chapterTitle', title: '第二章' }]) {
  test('进场蓝图在' + (junction.kind === 'passage' ? '空段落' : '章节标题') + '的后续判断前生效，三种预演共用继承演出', () => {
    const project = fixture([
      { id: 'start', kind: 'start', next: 'entry' },
      { id: 'entry', sceneId: 'port', next: 'check', ...junction },
      { id: 'check', kind: 'condition', condition: compare, yes: 'target', no: 'excluded' },
      { id: 'target', sceneId: 'port', kind: 'passage', lines: [{ id: 'arrived', text: '靠岸了。', actions: [] }] },
      { id: 'excluded', kind: 'end' },
    ]);
    project.variables = [{ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false }];
    project.assets.push({ id: 'sea', kind: 'image', name: '大海', path: 'assets/sea.png' });
    const graph = createBlueprintGraph('function', '进入港口');
    const mark = blueprintNodeDefaults('setVariable');
    mark.properties = { variableId: 'score', value: 3 };
    mark.pins.find(pin => pin.id === 'value')!.dataType = 'number';
    graph.nodes.push(mark);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
    project.blueprints.push(graph);
    const chapterId = project.scenes[0].chapterId;
    project.scenes.push({ id: 'base', chapterId, name: '海边', blueprintId: graph.id,
      entryActions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] },
    { id: 'port', chapterId, name: '港口', baseSceneId: 'base' });
    const compiled = compileGodotStory(project, {}, 'preview-entry');
    assert.deepEqual(compiled.diagnostics, []);
    assert.deepEqual(compiled.book.scenes.port.map(action => action?.kind), ['background', 'blueprint']);
    assert.equal(previewRoute(project, 'excluded'), undefined);
    assert.deepEqual(previewRoute(project, 'target')?.nodes.map(node => node.id), ['start', 'entry', 'check', 'target']);
    const preview = linePreviewSnapshot(project, { nodeId: 'target', lineId: 'arrived' });
    assert.equal(preview.context.variables.score, 3);
    assert.equal(preview.before.backgroundId, 'sea');
    assert.deepEqual(preview.actions, []);
    const context = storyPreviewContext(project);
    const entered: string[] = [];
    const iterator = previewStoryPath(project, 'start', 'ui:say', 'ui:choice', {
      variables: context.variables, write: () => false,
      actions: actions => {
        entered.push(...actions.map(action => action.kind));
        return previewActionRunner(project, actions, context).iterator;
      },
    }, true);
    const beat = iterator.next();
    assert.ok(!beat.done && beat.value.kind === 'storyBeat' && beat.value.nodeId === 'target');
    assert.deepEqual(entered, ['background', 'blueprint']);
  });
}

test('选项和控制节点不提前切换场景，显式场景跳转才重播同景入口', () => {
  const project = fixture([
    passage('before', 'night', 'pick'),
    { id: 'pick', kind: 'choice', sceneId: 'elsewhere', prompt: '', choices: [{ id: 'go', text: '继续', target: 'same' }] },
    { id: 'same', kind: 'passage', lines: [{ id: 'same_line', text: '还是夜晚。', actions: [] }], next: 'jump' },
    { id: 'jump', kind: 'jump', sceneId: 'elsewhere', sceneTransition: { mode: 'none', duration: 0 }, target: 'after' },
    { id: 'after', kind: 'passage', lines: [{ id: 'after_line', text: '已是清晨。', actions: [] }] },
  ]);
  project.scenes[0].entryActions = [{ kind: 'background', assetId: 'morning', transition: 'none' }];
  project.scenes.push({ id: 'elsewhere', name: '另一场景', chapterId: project.scenes[0].chapterId,
    entryActions: [{ kind: 'background', assetId: 'wrong', transition: 'none' }] });
  const read = createLinePreviewReader();
  assert.equal(read(project, { nodeId: 'pick' }).after.backgroundId, 'night');
  assert.equal(read(project, { nodeId: 'same', lineId: 'same_line' }).after.backgroundId, 'night');
  assert.equal(read(project, { nodeId: 'after', lineId: 'after_line' }).after.backgroundId, 'morning');
  const backgrounds: string[] = [];
  const iterator = previewStoryPath(project, 'before', 'ui:say', 'ui:choice', {
    variables: {}, write: () => false,
    actions: function* (actions) {
      for (const action of actions) if (action.kind === 'background') backgrounds.push(action.assetId);
    },
  });
  for (let step = iterator.next(); !step.done; step = iterator.next('pick:go')) {}
  assert.deepEqual(backgrounds, ['morning', 'night', 'morning']);
});

test('互动预览按同一路线继承画面与多轨音乐，换景入口中的停播和换曲也传给后文', () => {
  const project = fixture([
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'left', text: '左路', target: 'day' }, { id: 'right', text: '右路', target: 'night' }] },
    passage('day', 'street', 'inspect'), passage('night', 'alley', 'inspect'),
    { id: 'inspect', kind: 'interaction', prompt: '检查', hotspots: [{ id: 'door', name: '门', x: 0, y: 0, width: 1, height: 1, target: 'inside' }] },
    { id: 'inside', kind: 'interaction', sceneId: 'room', prompt: '查看', hotspots: [{ id: 'book', name: '书', x: 0, y: 0, width: 1, height: 1, target: 'reply' }] },
    { id: 'reply', kind: 'passage', sceneId: 'room', lines: [{ id: 'last', text: '这是一本旧书。', actions: [] }] },
  ]);
  for (const node of project.nodes) if (node.kind === 'passage' && node.id !== 'reply') node.lines[0].actions.push(
    { kind: 'music', assetId: node.id, loop: true, fade: 0 }, { kind: 'music', assetId: 'rain', loop: true, fade: 0, track: 2 });
  project.scenes.push({ id: 'room', name: '屋内', chapterId: project.chapters[0].id, entryActions: [
    { kind: 'stopMusic', track: 2, fade: 0 }, { kind: 'pause', seconds: .2 }, { kind: 'music', assetId: 'quiet', fade: 0, loop: true },
  ] });
  const read = createLinePreviewReader();
  const day = read(project, { nodeId: 'inspect' });
  const night = read(project, { nodeId: 'inspect', routeChoices: { 'menu:0': 'right' } });
  const playing = (stage: typeof day.after) => previewAudioAt(stage.audio ?? [], 0).map(channel => channel.source.id);
  assert.equal(day.after.backgroundId, 'street');
  assert.deepEqual(playing(day.after), ['day', 'rain']);
  assert.equal(night.after.backgroundId, 'alley');
  assert.deepEqual(playing(night.after), ['night', 'rain']);
  assert.deepEqual(playing(read(project, { nodeId: 'inside' }).after), ['quiet']);
  assert.deepEqual(playing(read(project, { nodeId: 'reply', lineId: 'last' }).before), ['quiet']);
});

test('互动跨场景先执行入口演出，角色热点和后续台词预览使用同一幅画面', () => {
  const project = fixture([
    passage('before', 'road', 'inspect'),
    { id: 'inspect', kind: 'interaction', sceneId: 'inside', prompt: '进门了', hotspots: [
      { id: 'talk', name: '交谈', characterId: 'friend', x: .2, y: .2, width: .2, height: .2, target: 'after' },
      { id: 'temporary', name: '路人', characterId: 'guest', x: .6, y: .2, width: .2, height: .2, target: 'hidden' },
    ] },
    { id: 'after', kind: 'passage', sceneId: 'inside', lines: [{ id: 'reply', text: '你好', actions: [] }] },
    passage('hidden', 'unused'),
  ]);
  for (const id of ['friend', 'guest']) project.characters.push({ id, name: id, color: '#223344', expressions: [{ id: 'smile', name: '微笑', assetId: 'avatar' }] });
  project.scenes.push({ id: 'inside', name: '店内', chapterId: project.scenes[0].chapterId, entryActions: [
    { kind: 'background', assetId: 'room', transition: 'none' },
    defaultShowCharacter({ characterId: 'friend', lifetime: 'persistent' }), defaultShowCharacter({ characterId: 'guest' }),
  ] });
  const stage = linePreviewSnapshot(project, { nodeId: 'inspect' }).after;
  assert.equal(stage.dialogue, undefined);
  assert.equal(stage.backgroundId, 'room');
  assert.deepEqual([...stage.actors.values()].map(actor => actor.characterId), ['friend']);
  assert.equal(previewRoute(project, 'hidden'), undefined);
  assert.deepEqual(previewRoute(project, 'after')?.choices, ['inspect：交谈']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'after', lineId: 'reply' }).before.backgroundId, 'room');
});

test('preview follows a reachable menu route without accumulating the sibling branch', () => {
  const project = fixture([
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'left', text: '左路', target: 'a' }, { id: 'right', text: '右路', target: 'b' }] },
    passage('a', 'day', 'merge'), passage('b', 'night', 'merge'),
    { id: 'merge', kind: 'passage', lines: [{ id: 'merge_line', text: '', actions: [] }] },
  ]);
  const snapshot = linePreviewSnapshot(project, { nodeId: 'merge', lineId: 'merge_line' });
  assert.equal(snapshot.before.backgroundId, 'day');
  assert.match(snapshot.routeNote, /左路/);
  assert.deepEqual(previewRoute(project, 'merge')?.nodes.map(node => node.id), ['menu', 'a', 'merge']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'b', lineId: 'b_line' }).before.backgroundId, undefined);
  const right = linePreviewSnapshot(project, { nodeId: 'merge', lineId: 'merge_line', routeChoices: { 'menu:0': 'right' } });
  assert.equal(right.before.backgroundId, 'night');
  assert.match(right.routeNote, /所选示例路径.*右路/);
  assert.deepEqual(right.routeDecisions[0], { key: 'menu:0', nodeId: 'menu', name: 'menu', selected: 'right', options: [{ id: 'left', label: '左路' }, { id: 'right', label: '右路' }] });
  const impossible = linePreviewSnapshot(project, { nodeId: 'a', lineId: 'a_line', routeChoices: { 'menu:0': 'right' } });
  assert.equal(impossible.before.backgroundId, undefined);
  assert.match(impossible.routeNote, /符合所选分支/);
});

test('repeated choices have separate history entries and constrained loops stay bounded', () => {
  const project = fixture([
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'again', text: '再来', target: 'round' }, { id: 'done', text: '离开', target: 'target' }] },
    passage('round', 'night', 'menu'), passage('target', 'day'),
  ]);
  const route = previewRoute(project, 'target', { 'menu:0': 'again', 'menu:1': 'done' });
  assert.deepEqual(route?.nodes.map(node => node.id), ['menu', 'round', 'menu', 'target']);
  assert.deepEqual(route?.decisions.map(item => [item.key, item.selected]), [['menu:0', 'again'], ['menu:1', 'done']]);
  assert.equal(previewRoute(project, 'target', { 'menu:0': 'missing' }), undefined);
  const target = project.nodes.at(-1)!; target.id = 'unreachable';
  assert.equal(previewRoute(project, 'target', { 'menu:0': 'again' }), undefined);
});

test('editing inherited animation uses the selected route and preserves the other branch', () => {
  const project = fixture([
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'left', text: '左路', target: 'a' }, { id: 'right', text: '右路', target: 'b' }] },
    passage('a', 'day', 'merge'), passage('b', 'night', 'merge'),
    { id: 'merge', kind: 'passage', lines: [{ id: 'merge_line', text: '', actions: [] }] },
  ]);
  for (const node of project.nodes) if (node.kind === 'passage' && node.id !== 'merge') node.lines[0].actions.push(
    { kind: 'show', characterId: 'actor', expressionId: 'normal', x: node.id === 'a' ? .1 : .8, y: 1, scale: 1, layer: 0, transition: 'none' },
    { kind: 'animate', characterId: 'actor', repeat: false, wait: false, keyframes: [{ x: .5, y: 1, scale: 1, rotation: 0, opacity: 1, duration: 3, easing: 'linear' }] },
    { kind: 'pause', seconds: .5 },
  );
  const untouched = structuredClone(project.nodes[1]);
  const selection = { nodeId: 'merge', lineId: 'merge_line', routeChoices: { 'menu:0': 'right' } };
  moveStageActor(project, selection, 'actor', { x: .6 }, 500);
  assert.deepEqual(project.nodes[1], untouched);
  const changed = project.nodes[2]; assert.equal(changed.kind, 'passage'); if (changed.kind !== 'passage') return;
  const animation = changed.lines[0].actions[2]; assert.equal(animation.kind, 'animate'); if (animation.kind !== 'animate') return;
  assert.deepEqual(animation.curves?.x?.map(frame => [frame.at, frame.value]), [[0, .8], [1, .6], [3, .5]]);
});

test('bounded loops preserve variable state and select the correct conditional route', () => {
  const project = fixture([
    { id: 'increment', kind: 'set', variableId: 'score', operation: 'add', value: 1, next: 'check' },
    { id: 'check', kind: 'condition', condition: compare, yes: 'target', no: 'increment' },
    passage('target', 'day'),
  ]);
  project.variables = [{ id: 'score', name: 'Score', type: 'number', initial: 0, persistent: false }];
  assert.deepEqual(previewRoute(project, 'target')?.nodes.map(node => node.id), ['increment', 'check', 'increment', 'check', 'target']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'target', lineId: 'target_line' }).context.variables.score, 2);
  const condition = project.nodes[1];
  if (condition.kind === 'condition') condition.yes = 'increment';
  assert.equal(previewRoute(project, 'target'), undefined);
});

test('calls return to their continuation and carry the subroutine stage', () => {
  const project = fixture([
    { id: 'call', kind: 'call', target: 'sub', next: 'target' },
    { id: 'target', kind: 'passage', lines: [{ id: 'target_line', text: '', actions: [] }] },
    passage('sub', 'sub_background', 'return'), { id: 'return', kind: 'return' },
  ]);
  assert.deepEqual(previewRoute(project, 'target')?.nodes.map(node => node.id), ['call', 'sub', 'return', 'target']);
  assert.equal(linePreviewSnapshot(project, { nodeId: 'target', lineId: 'target_line' }).before.backgroundId, 'sub_background');
});

test('unreachable authoring passages remain editable without unrelated inherited state', () => {
  const project = fixture([passage('entry', 'unrelated'), passage('target', 'local')]);
  const snapshot = linePreviewSnapshot(project, { nodeId: 'target', lineId: 'target_line' });
  assert.equal(snapshot.before.backgroundId, undefined);
  assert.equal(snapshot.after.backgroundId, 'local');
  assert.match(snapshot.routeNote, /未找到/);
  assert.equal(snapshot.context.incomplete, true);
});

test('disabled menu choices and inactive interaction hotspots do not form preview routes', () => {
  const project = fixture([
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'hidden', text: '隐藏', target: 'target', condition: compare }, { id: 'shown', text: '继续', target: 'interaction' }] },
    { id: 'interaction', kind: 'interaction', prompt: '', hotspots: [{ id: 'spot', name: '热点', x: 0, y: 0, width: 1, height: 1, target: 'target', characterId: 'absent' }], timeout: 'target', timeoutSeconds: 0 },
    passage('target', 'day'),
  ]);
  project.variables = [{ id: 'score', name: 'Score', type: 'number', initial: 0, persistent: false }];
  assert.equal(previewRoute(project, 'target'), undefined);
  const interaction = project.nodes[1];
  if (interaction.kind === 'interaction') interaction.timeoutSeconds = 1;
  assert.equal(previewRoute(project, 'target', { 'menu:0': 'hidden' }), undefined);
  assert.deepEqual(previewRoute(project, 'target')?.choices, ['继续', 'interaction：超时']);
  assert.deepEqual(previewRoute(project, 'target')?.decisions[1].options, [{ id: 'timeout', label: 'interaction：超时' }]);
});
