import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { storyTransition, storyTransitionPorts, type FlowTransition } from '../src/core/flow-transitions';
import { createProject, type PassageNode, type Project, type StoryNode } from '../src/core/model';
import { performancePlayback } from '../src/core/standalone-performance';

const base = { sceneId: 'scene', x: 0, y: 0 };
const dissolve: FlowTransition = { mode: 'dissolve', duration: 0.8 };
const color: FlowTransition = { mode: 'color', outDuration: 0.2, hold: 0.1, inDuration: 0.3, color: '#112233' };

function fixture(nodes: StoryNode[], entryId = nodes[0].id): Project {
  return {
    ...createProject('连线过渡编译契约'), entryId,
    chapters: [{ id: 'chapter', name: '第一章' }],
    scenes: [{ id: 'scene', name: '测试场景', chapterId: 'chapter' }],
    variables: [{ id: 'score', name: '得分', type: 'number', initial: 0, persistent: false }],
    nodes,
  };
}

function performance(id: string, next: string): PassageNode {
  return { ...base, id, name: id, kind: 'passage', next, lines: [{
    id: `${id}_line`, text: '', silent: true, actions: [{ kind: 'pause', seconds: 0.1 }],
    playback: { transition: { mode: 'color', outDuration: 0.2, hold: 0.1, inDuration: 0.2, color: '#000000' } },
  }] };
}

function ending(id = 'ending'): StoryNode { return { ...base, kind: 'end', id, name: id }; }

/** Inspect only one authored label, avoiding unrelated runtime implementation text. */

test('旧章节标题返回标题时不执行保留的下一出口过渡', () => {
  const chapter: StoryNode = {
    ...base, kind: 'chapterTitle', id: 'chapter_title', name: '旧章节演出',
    title: '第一章', subtitle: '', duration: 0.1, next: 'ending',
    playback: { onComplete: 'title' }, transitions: { next: dissolve },
  };
  const project = fixture([chapter, ending()]), before = structuredClone(project);
  assert.deepEqual(storyTransitionPorts(chapter, project), []);
  assert.deepEqual(project, before);
});

test('断开的可选出口和已删除端口保留数据但不排入过渡，重新连接仅启用真实出口', () => {
  const source = performance('source', 'interaction');
  const interaction: Extract<StoryNode, { kind: 'interaction' }> = {
    ...base, kind: 'interaction', id: 'interaction', name: '查看画面', prompt: '点击查看', showHints: true, timeoutSeconds: 0,
    hotspots: [{ id: 'open', name: '继续', x: 0.2, y: 0.2, width: 0.2, height: 0.2, target: 'ending' }],
    transitions: { cancel: color, timeout: dissolve, removed_hotspot: { mode: 'none' } },
  };
  const project = fixture([source, interaction, ending()]), before = structuredClone(interaction.transitions);
  assert.deepEqual(interaction.transitions, before);
  interaction.cancel = 'ending';
  assert.deepEqual(interaction.transitions, before);
});

test('继承的返回标题设置先于保留的连线生效，明确覆盖为继续后才启用连线', () => {
  const source = performance('source', 'ending'), graph = createBlueprintGraph('effect', '返回标题演出');
  graph.playback = { onComplete: 'title', transition: source.lines[0].playback!.transition };
  source.lines[0].actions.unshift({ kind: 'blueprint', blueprintId: graph.id });
  delete source.lines[0].playback;
  source.transitions = { next: dissolve };
  const project = fixture([source, ending()]);
  project.blueprints.push(graph);
  assert.equal(performancePlayback(project, source.lines[0]).onComplete, 'title');
  assert.deepEqual(storyTransitionPorts(source, project), []);
  // Generated unreachable fallthrough is harmless: no queue may execute before returning to title.
  source.lines[0].playback = { onComplete: 'next' };
  assert.equal(performancePlayback(project, source.lines[0]).onComplete, 'next');
  assert.deepEqual(storyTransitionPorts(source, project), [{ port: 'next', target: 'ending' }]);
});

test('名为constructor的真实选项不读取对象原型，仅明确保存的过渡会编译', () => {
  const source = performance('source', 'choice');
  const choice: Extract<StoryNode, { kind: 'choice' }> = {
    ...base, kind: 'choice', id: 'choice', name: '合法选项身份', prompt: '继续？',
    choices: [{ id: 'constructor', text: '继续', target: 'ending' }], transitions: {},
  };
  const project = fixture([source, choice, ending()]);
  assert.equal(storyTransition(choice, 'constructor'), undefined);
  choice.transitions = { constructor: dissolve };
  assert.deepEqual(storyTransition(choice, 'constructor'), dissolve);
});
