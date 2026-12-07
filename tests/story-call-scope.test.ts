import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { connectNode, createProject, newNode, projectSchema, type Project, type StoryNode, type VariableValue } from '../src/core/model';
import { createStoryCallFlow, storyCallMembers, storyCallScopeProblem } from '../src/core/story-call-scope';
import { previewRoute } from '../src/core/preview-route';
import { previewStoryPath } from '../src/core/ui-story-preview';
import { playerFlowCallAnalysis, projectPlayerFlow } from '../src/core/player-flow-projection';
import { textUsesStructuredStory, withAuthorWorkflowFormat } from '../src/core/project-format';
import { setStoryConnectionTarget } from '../src/core/story-connection-edit';
import { compileProject } from '../src/runtime/compiler';
import { createStoryCallRuntime } from '../src/runtime/story-call-runtime';
import { createPlayerFlowCallRuntime } from '../src/runtime/player-flow-call-runtime';

type CallNode = Extract<StoryNode, { kind: 'call' }>;
const base = (id: string, sceneId = 'main_scene') => ({ id, name: id, sceneId, x: 0, y: 0 });
const passage = (id: string, next?: string, owner?: string, sceneId = 'main_scene'): StoryNode => ({ ...base(id, sceneId), kind: 'passage', next, lines: [{ id: `${id}_line`, text: id, actions: [] }], ...(owner ? { storyOwnerId: owner } : {}) });
const call = (id: string, target: string, next?: string, scope?: CallNode['callScope']): CallNode => ({ ...base(id), kind: 'call', target, next, ...(scope ? { callScope: scope } : {}) });

function fixture() {
  const project = createProject('范围调用');
  project.schemaVersion = 41;
  project.chapters = [{ id: 'main_chapter', name: '主章节' }, { id: 'sub_chapter', name: '分章节' }];
  project.scenes = [{ id: 'main_scene', name: '主场景', chapterId: 'main_chapter' }, { id: 'sub_scene', name: '分场景', chapterId: 'sub_chapter' }, { id: 'sub_second', name: '第二场景', chapterId: 'sub_chapter' }];
  project.variables = [{ id: 'count', name: '计数', type: 'number', initial: 0, persistent: false }];
  project.entryId = 'entry';
  project.nodes = [
    passage('entry', 'outer_call'),
    call('outer_call', 'outer', 'main_after', { kind: 'passage', id: 'outer' }),
    passage('main_after', 'end'),
    { ...base('end'), kind: 'end' },
    passage('outer', 'inner_call', 'outer', 'sub_scene'),
    { ...call('inner_call', 'inner', 'outer_after', { kind: 'passage', id: 'inner' }), sceneId: 'sub_scene', storyOwnerId: 'outer' },
    passage('outer_after', 'outgoing_jump', 'outer', 'sub_scene'),
    { ...base('outgoing_jump', 'sub_scene'), kind: 'jump', target: 'outside', storyOwnerId: 'outer' },
    passage('inner', 'inner_count', 'inner', 'sub_scene'),
    { ...base('inner_count', 'sub_scene'), kind: 'set', variableId: 'count', operation: 'add', value: 1, next: 'outside', storyOwnerId: 'inner' },
    passage('outside', 'second', undefined, 'sub_scene'),
    passage('second', 'end', undefined, 'sub_second'),
  ];
  return project;
}

function play(project: Project) {
  const variables: Record<string, VariableValue> = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const iterator = previewStoryPath(project, project.entryId, 'ui:say', 'ui:choice', {
    variables, write: (id, value) => { variables[id] = value; return true; }, actions: function* () {},
  });
  const text: string[] = [];
  for (let count = 0; count < 100; count++) {
    const result = iterator.next();
    if (result.done) return { text, variables, result: result.value };
    if (result.value.kind === 'storyBeat' && result.value.text) text.push(result.value.text);
  }
  throw new Error('调用未结束');
}

test('段落按真实所有者收集隐藏节点，小章节和章节不混入别处', () => {
  const project = fixture();
  assert.deepEqual([...storyCallMembers(project, { kind: 'passage', id: 'outer' })], ['outer', 'inner_call', 'outer_after', 'outgoing_jump']);
  assert.deepEqual([...storyCallMembers(project, { kind: 'scene', id: 'sub_second' })], ['second']);
  const chapter = storyCallMembers(project, { kind: 'chapter', id: 'sub_chapter' });
  assert.ok(chapter.has('outer') && chapter.has('inner') && chapter.has('outside') && chapter.has('second'));
  assert.equal(chapter.has('main_after'), false);
  assert.deepEqual([...storyCallMembers(project, { kind: 'passage', id: 'missing' })], []);
});

test('旧图段落只吸收连续隐藏节点，不越过下个标题或其他所有者', () => {
  const project = fixture();
  project.nodes = [passage('entry', 'hidden'), { ...passage('hidden', 'foreign'), textHeading: false }, { ...passage('foreign', 'next', 'other'), textHeading: false }, passage('next')];
  assert.deepEqual([...storyCallMembers(project, { kind: 'passage', id: 'entry' })], ['entry', 'hidden']);
  project.nodes[2] = { ...passage('foreign', 'next'), textHeading: true };
  assert.deepEqual([...storyCallMembers(project, { kind: 'passage', id: 'entry' })], ['entry', 'hidden']);
});

test('嵌套范围调用与显式越界跳转均返回对应调用点，双预演一致', () => {
  const project = fixture(), original = JSON.stringify(project);
  assert.deepEqual(play(project), { text: ['entry', 'outer', 'inner', 'outer_after', 'main_after'], variables: { count: 1 }, result: 'ended' });
  assert.deepEqual(previewRoute(project, 'main_after')?.nodes.map(node => node.id), ['entry', 'outer_call', 'outer', 'inner_call', 'inner', 'inner_count', 'outer_after', 'outgoing_jump', 'main_after']);
  assert.equal(previewRoute(project, 'outside'), undefined);
  assert.equal(JSON.stringify(project), original);
});

test('提前返回只弹出一层；没有后续的范围调用可连续返回外层', () => {
  const project = fixture(), flow = createStoryCallFlow(project);
  const outer = project.nodes.find(node => node.id === 'outer_call') as CallNode;
  const inner = project.nodes.find(node => node.id === 'inner_call') as CallNode;
  const entered = flow.enter(inner, flow.enter(outer, []).stack);
  assert.deepEqual(flow.leave(entered.stack), { target: 'outer_after', stack: [{ callId: 'outer_call', next: 'main_after', scope: outer.callScope }] });
  inner.next = undefined;
  assert.deepEqual(flow.move('outside', flow.enter(inner, flow.enter(outer, []).stack).stack), { target: 'main_after', stack: [] });
  project.nodes = project.nodes.map(node => node.id === 'inner_count' ? { ...base(node.id, node.sceneId), kind: 'return', storyOwnerId: 'inner' } : node);
  assert.equal(play(project).variables.count, 0);
  assert.deepEqual(play(project).text, ['entry', 'outer', 'inner', 'main_after']);
});

test('旧手动调用不会因外层范围而提前返回，显式返回后恢复外层限制', () => {
  const project = fixture(), inner = project.nodes.find(node => node.id === 'inner_call') as CallNode;
  delete inner.callScope;
  project.nodes = project.nodes.map(node => node.id === 'second' ? { ...base(node.id, node.sceneId), kind: 'return' } : node);
  assert.deepEqual(play(project).text, ['entry', 'outer', 'inner', 'outside', 'outer_after', 'main_after']);
  assert.equal(play(project).variables.count, 1);
  const flow = createStoryCallFlow(project), outer = project.nodes.find(node => node.id === 'outer_call') as CallNode;
  const stack = flow.enter(inner, flow.enter(outer, []).stack).stack;
  assert.deepEqual(flow.move('outside', stack), { target: 'outside', stack });
});

test('范围内明确返回标题终止全局，不伪造调用继续路线', () => {
  const project = fixture();
  project.nodes = project.nodes.map(node => node.id === 'inner_count' ? { ...base(node.id, node.sceneId), kind: 'end', storyOwnerId: 'inner' } : node);
  assert.deepEqual(play(project).text, ['entry', 'outer', 'inner']);
  assert.equal(previewRoute(project, 'main_after'), undefined);
  assert.equal(playerFlowCallAnalysis(project).callReturns(project.nodes.find(node => node.id === 'outer_call') as CallNode), false);
});

test('小章节与章节边界拥有不同终点，同入口玩家地图不能混用范围', () => {
  const project = fixture();
  project.nodes = [
    passage('entry', 'paragraph_call'), call('paragraph_call', 'body', 'after_paragraph', { kind: 'passage', id: 'body' }),
    passage('after_paragraph', 'chapter_call'), call('chapter_call', 'body', 'after_chapter', { kind: 'chapter', id: 'sub_chapter' }),
    passage('after_chapter', 'end'), { ...base('end'), kind: 'end' },
    passage('body', 'other_body', 'body', 'sub_scene'), passage('other_body', 'second', 'other_body', 'sub_scene'), passage('second', 'end', 'second', 'sub_second'),
  ];
  assert.deepEqual(play(project).text, ['entry', 'body', 'after_paragraph', 'body', 'other_body', 'second', 'after_chapter']);
  const entries = project.nodes.filter(node => node.kind === 'passage').map(node => ({ id: node.id, name: node.name }));
  const views = projectPlayerFlow(project, entries, []);
  assert.equal(views.views.size, 2);
  assert.deepEqual(views.views.get('call-body:body:passage:body')?.nodeIds, ['body']);
  assert.deepEqual(views.views.get('call-body:body:chapter:sub_chapter')?.nodeIds, ['body', 'other_body', 'second']);
  assert.ok(views.root.edges.some(edge => edge.from === 'call:paragraph_call' && edge.to === 'after_paragraph'));
  assert.ok(views.root.edges.some(edge => edge.from === 'call:chapter_call' && edge.to === 'after_chapter'));
  const scene = project.nodes.find(node => node.id === 'chapter_call') as CallNode;
  scene.callScope = { kind: 'scene', id: 'sub_scene' };
  assert.deepEqual(play(project).text, ['entry', 'body', 'after_paragraph', 'body', 'other_body', 'after_chapter']);
});

test('缺失范围和入口不匹配明确诊断；GUI新调用默认自动，旧节点不被改写', () => {
  const project = fixture(), created = newNode('call', 'main_scene');
  assert.equal(created.kind, 'call');
  assert.ok(created.kind === 'call' && created.callScope);
  const connected = connectNode(created, 'target', 'inner_count', 'inner') as CallNode;
  assert.deepEqual(connected.callScope, { kind: 'passage', id: 'inner' });
  project.nodes.push(created);
  setStoryConnectionTarget(project, created.id, 'target', 'inner_count');
  assert.deepEqual((project.nodes.at(-1) as CallNode).callScope, connected.callScope);
  const legacy = call('legacy', 'outer');
  assert.equal((connectNode(legacy, 'target', 'inner') as CallNode).callScope, undefined);
  assert.match(storyCallScopeProblem(project, { ...connected, callScope: { kind: 'scene', id: 'missing' } })!, /范围已不存在/);
  assert.match(storyCallScopeProblem(project, { ...connected, callScope: { kind: 'scene', id: 'main_scene' } })!, /入口不属于/);
});

test('格式41只用于新能力，规范化后的手动调用仍可保留旧版本', () => {
  const old = createProject();
  const oldVersion = old.schemaVersion;
  assert.equal(withAuthorWorkflowFormat(old, structuredClone(old)).schemaVersion, oldVersion);
  assert.equal(textUsesStructuredStory('@调用：商店'), false);
  assert.equal(textUsesStructuredStory('@剧本调用：商店，自动返回=否'), false);
  assert.equal(textUsesStructuredStory('@剧本调用：商店，自动返回=false'), false);
  assert.equal(textUsesStructuredStory('// @剧本调用：商店'), false);
  assert.equal(textUsesStructuredStory('@剧本调用：商店'), true);
  assert.equal(textUsesStructuredStory('@调用：商店，自动返回=是'), true);
  assert.equal(textUsesStructuredStory('@call：商店'), true);
  assert.equal(textUsesStructuredStory('@call：商店，自动返回=否'), false);
  assert.equal(textUsesStructuredStory('if (好感 > 1) {\n旁白：可以\n}'), true);
  assert.equal(textUsesStructuredStory('if（好感 > 1） {\n旁白：可以\n}'), true);
  assert.equal(textUsesStructuredStory('@switch（好感） {\ncase 1: {}\n}'), true);
  const changed = structuredClone(old);
  changed.nodes.push(newNode('call', old.scenes[0].id));
  assert.equal(withAuthorWorkflowFormat(changed, old).schemaVersion, 41);
  assert.equal(projectSchema.safeParse({ ...fixture(), schemaVersion: 40 }).success, false);
  assert.equal(projectSchema.safeParse(fixture()).success, true);
});

test('编译只生成一次故事标签，越界检查早于转场写入，旧项目不带新运行时', () => {
  const project = fixture();
  const jump = project.nodes.find(node => node.id === 'outgoing_jump')!;
  assert.equal(jump.kind, 'jump');
  if (jump.kind !== 'jump') return;
  jump.sceneTransition = { mode: 'fade', duration: .3, color: '#000000' };
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(item => item.severity === 'error'), []);
  const source = result.files['game/story.rpy'];
  assert.equal(source.match(/^label vn_node_outer:/gm)?.length, 1);
  assert.match(source, /call vn_node_inner from vn_return_inner_call/);
  const jumpSource = source.slice(source.indexOf('label vn_node_outgoing_jump:'), source.indexOf('label vn_node_inner:'));
  assert.ok(jumpSource.indexOf('vn_scoped_story_boundary("outside")') < jumpSource.indexOf('$ vn_pending_scene_transition ='));
  const legacy = fixture();
  legacy.nodes.forEach(node => { delete node.storyOwnerId; if (node.kind === 'call') delete node.callScope; });
  assert.equal(createStoryCallRuntime(legacy), '');
  assert.doesNotMatch(compileProject(legacy).files['game/story.rpy'], /vn_scoped_story_/);
});

test('实际生成的Python调用栈与TS规则一致，普通原生调用不侵占范围帧', () => {
  const project = fixture();
  project.nodes.push(call('manual_call', 'outside', 'outer_after'));
  const generated = createStoryCallRuntime(project);
  const runtime = generated.slice(generated.indexOf('init python:\n') + 'init python:\n'.length).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const source = `
import copy
import json
from types import SimpleNamespace
native_returns = []
renpy = SimpleNamespace(get_return_stack=lambda: list(native_returns))
vn_scoped_story_frames = ()
${runtime}
vn_scoped_story_enter("outer_call")
native_returns.append("vn_return_outer_call")
assert vn_scoped_story_current()["call"] == "outer_call"
assert not vn_scoped_story_boundary("inner_call")
saved = copy.deepcopy((vn_scoped_story_frames, native_returns))
vn_scoped_story_enter("inner_call")
native_returns.append("vn_return_inner_call")
assert not vn_scoped_story_boundary("inner_count")
assert vn_scoped_story_boundary("outside")
vn_scoped_story_return()
native_returns.pop()
assert vn_scoped_story_current()["call"] == "outer_call"
native_returns.append("native_helper")
assert vn_scoped_story_current() is None
assert not vn_scoped_story_boundary("outside")
native_returns.pop()
assert vn_scoped_story_boundary("outside")
vn_scoped_story_enter("manual_call")
native_returns.append("vn_return_manual_call")
assert not vn_scoped_story_boundary("outside")
vn_scoped_story_return()
native_returns.pop()
assert vn_scoped_story_boundary("outside")
vn_scoped_story_return()
native_returns.pop()
assert not vn_scoped_story_frames
vn_scoped_story_frames, native_returns = copy.deepcopy(saved)
assert vn_scoped_story_current()["call"] == "outer_call"
assert json.loads(json.dumps(vn_scoped_story_frames))[0]["call"] == "outer_call"
native_returns[-1] = "replaced_return"
assert vn_scoped_story_current() is None and not vn_scoped_story_frames
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('玩家流程图重放同步重建范围帧和真正的原生调用帧，旧手动运行时不新增调用', () => {
  const project = fixture();
  const helper = createPlayerFlowCallRuntime(project);
  const replay = helper.split('label vn_flow_replay:\n    python hide:\n')[1].split('\n').map(line => line.startsWith('        ') ? line.slice(8) : line).join('\n');
  const generated = createStoryCallRuntime(project);
  const runtime = generated.slice(generated.indexOf('init python:\n') + 'init python:\n'.length).split('\n').map(line => line.startsWith('    ') ? line.slice(4) : line).join('\n');
  const source = `
from types import SimpleNamespace
class Store:
    def __setattr__(self, name, value):
        globals()[name] = value
store = Store()
native_returns = ["stale_return"]
visited = []
destinations = []
context = SimpleNamespace(get_return_stack=lambda: list(native_returns), pop_call=lambda: native_returns.pop(), goto_label=lambda label: destinations.append(label), call=lambda label, return_site: native_returns.append(return_site))
renpy = SimpleNamespace(get_return_stack=lambda: list(native_returns), game=SimpleNamespace(context=lambda: context), jump=lambda label: destinations.append(label))
vn_scoped_story_frames = ({"call":"outer_call", "depth":7, "return":"stale_return"},)
vn_story_nodes = {identity: {"label":"vn_node_" + identity} for identity in ["outer_call", "outer", "inner_call", "inner"]}
vn_story_call_targets = {"outer_call":"outer", "inner_call":"inner"}
vn_flow_replay_take = lambda: {"calls":["outer_call", "inner_call"], "nodeId":"inner"}
vn_mark_story_visit = lambda identity: visited.append(identity)
${runtime}
${replay}
assert native_returns == ["vn_return_outer_call", "vn_return_inner_call"]
assert visited == ["outer_call", "inner_call"]
assert [frame["depth"] for frame in vn_scoped_story_frames] == [1, 2]
assert [frame["call"] for frame in vn_scoped_story_frames] == visited
assert not vn_scoped_story_boundary("inner_count")
assert vn_scoped_story_boundary("outside")
vn_scoped_story_return()
native_returns.pop()
assert vn_scoped_story_current()["call"] == "outer_call"
assert not vn_scoped_story_boundary("outer_after")
assert vn_scoped_story_boundary("outside")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  project.nodes.forEach(node => { if (node.kind === 'call') delete node.callScope; });
  assert.equal(createPlayerFlowCallRuntime(project), helper.replace('        store.vn_scoped_story_frames = ()\n', '').replace('            vn_scoped_story_enter(call_id)\n', ''));
});
