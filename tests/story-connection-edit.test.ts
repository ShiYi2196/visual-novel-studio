import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { storyTransitionPorts } from '../src/core/flow-transitions';
import { createProject, newNode, targets, type Project } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { moveStoryConnection, setStoryConnectionTarget, storyConnectionMoveProblem, storyConnectionTargets, type StoryConnectionEndpoint } from '../src/core/story-connection-edit';

function fixture(): Project {
  const project = createProject('剧情连线改接');
  project.chapters = [{ id: 'chapter_one', name: '第一章' }, { id: 'chapter_two', name: '第二章' }];
  project.scenes = [{ id: 'scene_one', name: '开场', chapterId: 'chapter_one' }, { id: 'scene_two', name: '远方', chapterId: 'chapter_two' }];
  project.variables = [{ id: 'score', name: '得分', type: 'number', initial: 0, persistent: false }];
  const base = { sceneId: 'scene_one', x: 0, y: 0 };
  project.nodes = [
    { ...base, kind: 'start', id: 'start', name: '开始', next: 'choice' },
    { ...base, kind: 'choice', id: 'choice', name: '岔路', prompt: '走哪里？', choices: [
      { id: 'option_left', text: '左边', target: 'left', condition: { kind: 'compare', variableId: 'score', operator: 'gte', value: 1 } },
      { id: 'option_right', text: '右边', target: 'right' },
    ], transitions: { option_left: { mode: 'dissolve', duration: .8 }, option_right: { mode: 'none' } } },
    { ...base, kind: 'passage', id: 'left', name: '左路', lines: [{ id: 'left_line', text: '向左。', actions: [] }], next: 'ending' },
    { ...base, kind: 'condition', id: 'right', name: '右路', condition: { kind: 'compare', variableId: 'score', operator: 'gte', value: 1 }, yes: 'left', no: 'ending' },
    { ...base, sceneId: 'scene_two', kind: 'passage', id: 'far', name: '目的地', lines: [{ id: 'far_line', text: '跨章抵达。', actions: [] }] },
    { ...base, kind: 'end', id: 'ending', name: '结束' },
  ];
  project.entryId = 'start';
  return project;
}

test('跳转候选显示完整章节、小节、组和节点路径，排除流程起点', () => {
  const project = fixture();
  project.storyGroups = [
    { id: 'outer', name: '山路', sceneId: 'scene_two', nodeIds: [], x: 0, y: 0 },
    { id: 'inner', name: '山顶', sceneId: 'scene_two', parentId: 'outer', nodeIds: ['far'], x: 0, y: 0 },
  ];
  const options = storyConnectionTargets(project);
  assert.equal(options.find(option => option.id === 'far')?.label, '第二章 / 远方 / 山路 / 山顶 / 目的地');
  assert.equal(options.find(option => option.id === 'left')?.label, '第一章 / 开场 / 左路');
  assert.deepEqual(options.map(option => option.id), ['choice', 'left', 'right', 'far', 'ending']);
  assert.ok(options.every(option => project.nodes.some(node => node.id === option.id && node.kind !== 'start')));
});

test('同路径同名节点在候选中显示稳定编号，仍以真实节点身份改接', () => {
  const project = fixture();
  project.nodes.push({ ...newNode('end', 'scene_one'), id: 'ending_two', name: '结束' });
  const options = storyConnectionTargets(project);
  assert.equal(options.find(option => option.id === 'ending')?.label, '第一章 / 开场 / 结束【ending】');
  assert.equal(options.find(option => option.id === 'ending_two')?.label, '第一章 / 开场 / 结束【ending_two】');
  setStoryConnectionTarget(project, 'choice', 'option_right', 'ending_two');
  assert.equal(targets(project.nodes.find(node => node.id === 'choice')!)[1].target, 'ending_two');
});

test('多个选择出口只按真实选项ID改接，保留其他出口、条件与过渡', () => {
  for (const port of ['option_left', 'option_right']) {
    const project = fixture();
    const source = project.nodes.find(node => node.id === 'choice')!;
    assert.ok(source.kind === 'choice');
    const transitions = source.transitions;
    const unrelated = source.choices.find(option => option.id !== port)!;
    const condition = source.choices[0].condition;
    assert.equal(setStoryConnectionTarget(project, source.id, port, 'far'), true);
    const changed = project.nodes.find(node => node.id === source.id)!;
    assert.ok(changed.kind === 'choice');
    assert.equal(changed.choices.find(option => option.id === port)!.target, 'far');
    assert.equal(changed.choices.find(option => option.id === unrelated.id), unrelated);
    assert.equal(changed.choices[0].condition, condition);
    assert.equal(changed.transitions, transitions);
    assert.equal(source.choices.find(option => option.id === port)!.target, port === 'option_left' ? 'left' : 'right');
    assert.equal(changed.sceneId, 'scene_one');
    assert.equal(project.nodes.find(node => node.id === 'far')!.sceneId, 'scene_two');
    assert.equal(project.entryId, 'start');
  }
});

test('断开和恢复选择出口继续保留两条出口各自的过渡', () => {
  const project = fixture();
  const source = project.nodes.find(node => node.id === 'choice')!;
  const transitions = source.transitions;
  assert.equal(setStoryConnectionTarget(project, source.id, 'option_right'), true);
  let changed = project.nodes.find(node => node.id === source.id)!;
  assert.deepEqual(targets(changed), [{ port: 'option_left', target: 'left' }, { port: 'option_right', target: undefined }]);
  assert.equal(changed.transitions, transitions);
  assert.equal(setStoryConnectionTarget(project, source.id, 'option_right', 'far'), true);
  changed = project.nodes.find(node => node.id === source.id)!;
  assert.equal(changed.transitions, transitions);
  assert.deepEqual(changed.transitions, { option_left: { mode: 'dissolve', duration: .8 }, option_right: { mode: 'none' } });
});

test('非法来源、出口、流程起点和不存在目标在任何写入前拒绝', () => {
  const attempts: [string, string, string | undefined][] = [
    ['missing', 'next', 'far'], ['choice', 'missing', 'far'], ['choice', 'next', 'far'],
    ['choice', '', 'far'], ['ending', 'next', 'far'], ['choice', 'option_left', 'start'],
    ['choice', 'option_left', 'missing'], ['choice', 'option_left', ''], ['choice', 'option_left', null as unknown as string],
    ['right', 'option_left', 'far'], ['right', 'yes', 'missing'],
  ];
  for (const [source, port, target] of attempts) {
    const project = fixture(), original = structuredClone(project), nodes = project.nodes;
    const selected = project.nodes.find(node => node.id === source);
    assert.throws(() => setStoryConnectionTarget(project, source, port, target), /来源|出口|跳转目标/);
    assert.deepEqual(project, original);
    assert.equal(project.nodes, nodes);
    assert.equal(project.nodes.find(node => node.id === source), selected);
  }
});

test('条件两出口分别跨章改接，不写入来源条件或另一出口', () => {
  for (const port of ['yes', 'no']) {
    const project = fixture();
    const source = project.nodes.find(node => node.id === 'right')!;
    assert.ok(source.kind === 'condition');
    setStoryConnectionTarget(project, source.id, port, 'far');
    const changed = project.nodes.find(node => node.id === source.id)!;
    assert.ok(changed.kind === 'condition');
    assert.equal(changed[port as 'yes' | 'no'], 'far');
    assert.equal(changed[port === 'yes' ? 'no' : 'yes'], source[port === 'yes' ? 'no' : 'yes']);
    assert.equal(changed.condition, source.condition);
  }
});

test('不支持过渡但仍有真实出口的段落允许编辑目标', () => {
  const project = fixture();
  const blueprint = createBlueprintGraph('effect', '返回标题演出');
  blueprint.playback = { onComplete: 'title' };
  project.blueprints.push(blueprint);
  const source = project.nodes.find(node => node.id === 'left')!;
  assert.ok(source.kind === 'passage');
  source.lines = [{ id: 'silent', text: '', silent: true, actions: [{ kind: 'blueprint', blueprintId: blueprint.id }] }];
  source.transitions = { next: { mode: 'dissolve', duration: .8 } };
  assert.deepEqual(storyTransitionPorts(source, project), []);
  assert.deepEqual(targets(source), [{ port: 'next', target: 'ending' }]);
  setStoryConnectionTarget(project, source.id, 'next', 'far');
  const changed = project.nodes.find(node => node.id === source.id)!;
  assert.ok(changed.kind === 'passage');
  assert.equal(changed.next, 'far');
  assert.equal(changed.lines, source.lines);
  assert.equal(changed.transitions, source.transitions);
});

test('尚未连接的独立演出可以接线，调用和跳转保留真实出口语义', () => {
  const project = fixture();
  for (const kind of ['chapterTitle', 'call', 'jump'] as const) {
    const source = newNode(kind, 'scene_one');
    project.nodes.push(source);
    for (const output of targets(source)) {
      assert.equal(setStoryConnectionTarget(project, source.id, output.port, 'far'), true);
      const changed = project.nodes.find(node => node.id === source.id)!;
      assert.equal(targets(changed).find(item => item.port === output.port)?.target, 'far');
    }
  }
});

test('相同目标和重复断开不产生草稿变化，真实改接只改来源节点', () => {
  const project = fixture();
  const same = mutateProject(project, draft => { assert.equal(setStoryConnectionTarget(draft, 'choice', 'option_left', 'left'), false); });
  assert.equal(same, project);
  const changed = mutateProject(project, draft => { setStoryConnectionTarget(draft, 'choice', 'option_left', 'far'); });
  assert.notEqual(changed, project);
  for (const node of project.nodes) if (node.id !== 'choice') assert.equal(changed.nodes.find(item => item.id === node.id), node);
  assert.equal(targets(project.nodes.find(node => node.id === 'choice')!)[0].target, 'left');
  const disconnected = mutateProject(changed, draft => { setStoryConnectionTarget(draft, 'choice', 'option_left'); });
  assert.equal(mutateProject(disconnected, draft => { assert.equal(setStoryConnectionTarget(draft, 'choice', 'option_left'), false); }), disconnected);
});

test('改来源到另一节点或同节点的已占用出口均拒绝，不断开原连线', () => {
  const previous: StoryConnectionEndpoint = { sourceId: 'choice', port: 'option_left', targetId: 'left' };
  const attempts: StoryConnectionEndpoint[] = [
    { sourceId: 'left', port: 'next', targetId: 'far' },
    { sourceId: 'choice', port: 'option_right', targetId: 'left' },
    { sourceId: 'choice', port: 'option_right', targetId: 'right' },
  ];
  for (const next of attempts) {
    const project = fixture(), original = structuredClone(project), nodes = [...project.nodes];
    assert.match(storyConnectionMoveProblem(project, previous, next)!, /已经连接其他路线/);
    assert.deepEqual(project, original);
    assert.throws(() => moveStoryConnection(project, previous, next), /已经连接其他路线/);
    assert.deepEqual(project, original);
    assert.ok(project.nodes.every((node, position) => node === nodes[position]));
  }
});

test('来源跨章移到空闲出口时，原出口与新出口各自保留过渡', () => {
  const project = fixture();
  const previous: StoryConnectionEndpoint = { sourceId: 'choice', port: 'option_left', targetId: 'left' };
  const next: StoryConnectionEndpoint = { sourceId: 'far', port: 'next', targetId: 'left' };
  const source = project.nodes.find(node => node.id === previous.sourceId)!;
  const destination = project.nodes.find(node => node.id === next.sourceId)!;
  destination.transitions = { next: { mode: 'color', outDuration: .2, hold: .1, inDuration: .3, color: '#123456' } };
  const originalTransitions = source.transitions, destinationTransitions = destination.transitions;
  assert.equal(storyConnectionMoveProblem(project, previous, next), undefined);
  assert.equal(moveStoryConnection(project, previous, next), true);
  const changedSource = project.nodes.find(node => node.id === previous.sourceId)!;
  const changedDestination = project.nodes.find(node => node.id === next.sourceId)!;
  assert.deepEqual(targets(changedSource), [{ port: 'option_left', target: undefined }, { port: 'option_right', target: 'right' }]);
  assert.deepEqual(targets(changedDestination), [{ port: 'next', target: 'left' }]);
  assert.equal(changedSource.transitions, originalTransitions);
  assert.equal(changedDestination.transitions, destinationTransitions);
  assert.equal(changedSource.sceneId, 'scene_one');
  assert.equal(changedDestination.sceneId, 'scene_two');
});

test('同节点换到空闲选项出口不会迁移或覆盖原出口的过渡', () => {
  const project = fixture();
  setStoryConnectionTarget(project, 'choice', 'option_right');
  const transitions = project.nodes.find(node => node.id === 'choice')!.transitions;
  assert.equal(moveStoryConnection(project, { sourceId: 'choice', port: 'option_left', targetId: 'left' }, { sourceId: 'choice', port: 'option_right', targetId: 'left' }), true);
  const source = project.nodes.find(node => node.id === 'choice')!;
  assert.deepEqual(targets(source), [{ port: 'option_left', target: undefined }, { port: 'option_right', target: 'left' }]);
  assert.equal(source.transitions, transitions);
  assert.deepEqual(source.transitions, { option_left: { mode: 'dissolve', duration: .8 }, option_right: { mode: 'none' } });
});

test('相同来源出口允许改目标，相同连接无变化，但旧目标仍须匹配', () => {
  const project = fixture();
  const previous: StoryConnectionEndpoint = { sourceId: 'choice', port: 'option_left', targetId: 'left' };
  const next: StoryConnectionEndpoint = { ...previous, targetId: 'far' };
  assert.equal(storyConnectionMoveProblem(project, previous, next), undefined);
  const changed = mutateProject(project, draft => { assert.equal(moveStoryConnection(draft, previous, next), true); });
  assert.equal(targets(changed.nodes.find(node => node.id === 'choice')!)[0].target, 'far');
  assert.equal(targets(project.nodes.find(node => node.id === 'choice')!)[0].target, 'left');
  assert.equal(mutateProject(changed, draft => { assert.equal(moveStoryConnection(draft, next, next), false); }), changed);
  assert.match(storyConnectionMoveProblem(changed, previous, next)!, /原连线已改变/);
  const snapshot = structuredClone(changed);
  assert.throws(() => moveStoryConnection(changed, previous, next), /原连线已改变/);
  assert.deepEqual(changed, snapshot);
});

test('预检查通过后发生来源、出口、目标或占用变化，实际改接重验并保持原连线', () => {
  const previous: StoryConnectionEndpoint = { sourceId: 'choice', port: 'option_left', targetId: 'left' };
  const next: StoryConnectionEndpoint = { sourceId: 'far', port: 'next', targetId: 'left' };
  const changes: ((project: Project) => void)[] = [
    project => { setStoryConnectionTarget(project, 'choice', 'option_left', 'right'); },
    project => { setStoryConnectionTarget(project, 'choice', 'option_left'); },
    project => { project.nodes = project.nodes.filter(node => node.id !== 'choice'); },
    project => { const source = project.nodes.find(node => node.id === 'choice')!; if (source.kind === 'choice') source.choices = source.choices.filter(option => option.id !== 'option_left'); },
    project => { project.nodes = project.nodes.filter(node => node.id !== 'far'); },
    project => { project.nodes = project.nodes.filter(node => node.id !== 'left'); },
    project => { setStoryConnectionTarget(project, 'far', 'next', 'ending'); },
  ];
  for (const change of changes) {
    const project = fixture();
    assert.equal(storyConnectionMoveProblem(project, previous, next), undefined);
    change(project);
    const snapshot = structuredClone(project), nodes = [...project.nodes];
    assert.ok(storyConnectionMoveProblem(project, previous, next));
    assert.throws(() => moveStoryConnection(project, previous, next));
    assert.deepEqual(project, snapshot);
    assert.ok(project.nodes.every((node, position) => node === nodes[position]));
  }
});

test('非法改接参数在写入前拒绝，包括流程起点、不存在目标和来源出口', () => {
  const previous: StoryConnectionEndpoint = { sourceId: 'choice', port: 'option_left', targetId: 'left' };
  const attempts: StoryConnectionEndpoint[] = [
    { sourceId: 'far', port: 'next', targetId: 'start' },
    { sourceId: 'far', port: 'next', targetId: 'missing' },
    { sourceId: 'far', port: 'next', targetId: '' },
    { sourceId: 'far', port: 'next', targetId: null as unknown as string },
    { sourceId: 'missing', port: 'next', targetId: 'left' },
    { sourceId: 'ending', port: 'next', targetId: 'left' },
    { sourceId: 'far', port: 'missing', targetId: 'left' },
    { sourceId: 'choice', port: 'option_left', targetId: 'start' },
  ];
  for (const next of attempts) {
    const project = fixture(), snapshot = structuredClone(project);
    assert.ok(storyConnectionMoveProblem(project, previous, next));
    assert.throws(() => moveStoryConnection(project, previous, next));
    assert.deepEqual(project, snapshot);
  }
});

test('断开、从空出口连接和修复失效目标仍按旧出口状态保护', () => {
  const project = fixture();
  const blank: StoryConnectionEndpoint = { sourceId: 'far', port: 'next' };
  const connected: StoryConnectionEndpoint = { ...blank, targetId: 'ending' };
  assert.equal(moveStoryConnection(project, blank, connected), true);
  assert.equal(moveStoryConnection(project, connected, blank), true);
  assert.equal(moveStoryConnection(project, blank, blank), false);
  assert.match(storyConnectionMoveProblem(project, connected, blank)!, /原连线已改变/);
  const source = project.nodes.find(node => node.id === 'choice')!;
  assert.ok(source.kind === 'choice');
  source.choices[0].target = 'removed_target';
  assert.equal(moveStoryConnection(project, { sourceId: 'choice', port: 'option_left', targetId: 'removed_target' }, { sourceId: 'choice', port: 'option_left', targetId: 'far' }), true);
  assert.equal(targets(project.nodes.find(node => node.id === 'choice')!)[0].target, 'far');
});
