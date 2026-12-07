import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type Project, type StoryNode } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { scriptModuleExitIndex, setScriptModuleExitTarget } from '../src/core/script-module-exits';
import { applyTextScript, projectToText } from '../src/core/text-script';

const attached = { sourceId: 'jump', port: 'target', passageId: 'passage' } as const;

function fixture() {
  const project = createProject('段落出口');
  const base = { sceneId: 'opening', x: 20, y: 30 };
  const start = { ...base, kind: 'start', id: 'start', name: '开始', next: 'passage' } satisfies StoryNode;
  const passage: Extract<StoryNode, { kind: 'passage' }> = {
    ...base, kind: 'passage', id: 'passage', name: '对话', next: 'jump', transitions: { next: { mode: 'none' } },
    lines: [{ id: 'line', text: '准备出发。', actions: [] }],
  };
  const jump: Extract<StoryNode, { kind: 'jump' }> = {
    ...base, kind: 'jump', id: 'jump', name: '出发跳转', target: 'end', textHeading: false,
    sceneTransition: { mode: 'fade', duration: 1.2, color: '#112233', fromSceneId: 'opening', toSceneId: 'opening', parameters: { 标题: '雨，夜' } },
    transitions: { target: { mode: 'dissolve', duration: .6 } },
  };
  const end = { ...base, kind: 'end', id: 'end', name: '开场结束' } satisfies StoryNode;
  const far = { ...base, sceneId: 'far_scene', kind: 'end', id: 'far', name: '远方结束' } satisfies StoryNode;
  project.chapters = [{ id: 'chapter', name: '第一章' }];
  project.scenes = [{ id: 'opening', name: '开场', chapterId: 'chapter' }, { id: 'far_scene', name: '远方', chapterId: 'chapter' }];
  project.nodes = [start, passage, jump, end, far];
  project.entryId = start.id;
  return { project, start, passage, jump, end, far };
}

test('模块投影按本场景顺序取唯一的紧邻跳转，保留真实节点身份且不改工程', () => {
  const { project, passage, jump, far } = fixture();
  project.nodes.splice(project.nodes.indexOf(far), 1);
  project.nodes.splice(project.nodes.indexOf(jump), 0, far);
  const before = structuredClone(project);
  const index = scriptModuleExitIndex(project);
  assert.equal(index.inlineJumpByPassageId.get(passage.id), jump);
  assert.equal(index.passageIdByInlineJumpId.get(jump.id), passage.id);
  assert.deepEqual(project, before);
});

test('特殊、共享、跨场景及不紧邻的真实跳转均保留独立', () => {
  const variants: Record<string, (sample: ReturnType<typeof fixture>) => void> = {
    入口: ({ project, jump }) => { project.entryId = jump.id; },
    共享: ({ start, jump }) => { start.next = jump.id; },
    独立连线: ({ passage, end }) => { passage.next = end.id; },
    跨场景: ({ jump, far }) => { jump.sceneId = far.sceneId; },
    不紧邻: ({ project, passage, end }) => { project.nodes = [project.nodes[0], passage, end, project.nodes[2], project.nodes[4]]; },
    独立演出: ({ passage }) => { passage.lines[0].silent = true; },
    空段落: ({ passage }) => { passage.lines = []; },
    分组: ({ project, jump }) => addGroup(project, jump),
    段落在组: ({ project, passage }) => addGroup(project, passage),
    不同端口: ({ project, jump }) => {
      project.nodes.push({ kind: 'choice', id: 'choice', name: '另一条路线', x: 0, y: 0, sceneId: jump.sceneId,
        prompt: '', choices: [{ id: 'choice_a', text: '出发', target: jump.id }] });
    },
    不活动的引用: ({ project, jump }) => {
      project.nodes.push({ kind: 'passage', id: 'silent', name: '结束演出', x: 0, y: 0, sceneId: jump.sceneId, next: jump.id,
        lines: [{ id: 'silent_line', text: '', silent: true, actions: [], playback: { onComplete: 'title' } }] });
    },
    重复标识: ({ project, jump, far }) => { project.nodes.push({ ...far, id: jump.id }); },
  };
  for (const [name, change] of Object.entries(variants)) {
    const sample = fixture();
    change(sample);
    const index = scriptModuleExitIndex(sample.project);
    assert.equal(index.inlineJumpByPassageId.size, 0, name);
    assert.equal(index.passageIdByInlineJumpId.size, 0, name);
  }
});

function addGroup(project: Project, node: StoryNode) {
  project.storyGroups = [{ id: 'group', name: '受保护分组', sceneId: node.sceneId, nodeIds: [node.id], x: 0, y: 0 }];
}

test('玩家剧情图中的自定义入口或布局记录阻止折叠真实跳转', () => {
  const { project, jump, passage } = fixture();
  project.ui.components.push({ id: 'map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    list: { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [{ nodeId: jump.id }] } } } });
  assert.equal(scriptModuleExitIndex(project).inlineJumpByPassageId.has(passage.id), false);
  project.ui.components[0].list!.flowContent = { mode: 'script', scriptViews: { root: { [jump.id]: { x: 0, y: 0 } } } };
  assert.equal(scriptModuleExitIndex(project).inlineJumpByPassageId.has(passage.id), false);
});

test('混排段落继承返回标题演出时，没有可以内联的真实继续出口', () => {
  const { project, passage } = fixture();
  const blueprint = createBlueprintGraph('effect', '返回标题演出');
  blueprint.playback = { onComplete: 'title' };
  project.blueprints.push(blueprint);
  passage.lines.push({ id: 'performance_line', text: '', silent: true, actions: [{ kind: 'blueprint', blueprintId: blueprint.id }] });
  assert.equal(scriptModuleExitIndex(project).inlineJumpByPassageId.has(passage.id), false);
});

test('附属跳转换目标、断开和重连只写真实跳转出口，保留两种转场', () => {
  const { project, passage, jump } = fixture();
  assert.equal(setScriptModuleExitTarget(project, attached, 'end'), false);
  assert.equal(project.nodes[2], jump);
  assert.equal(setScriptModuleExitTarget(project, attached, 'far'), true);
  const changed = project.nodes[2];
  assert.ok(changed.kind === 'jump');
  assert.equal(changed.target, 'far');
  assert.equal(changed.transitions, jump.transitions);
  assert.deepEqual(changed.sceneTransition, { ...jump.sceneTransition, toSceneId: 'far_scene' });
  assert.equal(changed.sceneTransition?.parameters, jump.sceneTransition?.parameters);
  assert.equal(project.nodes[1], passage);
  assert.equal(passage.next, jump.id);
  assert.equal(setScriptModuleExitTarget(project, attached), true);
  const disconnected = scriptModuleExitIndex(project).inlineJumpByPassageId.get(passage.id);
  assert.equal(disconnected?.id, jump.id);
  assert.equal(disconnected?.target, undefined);
  assert.equal(disconnected?.transitions, jump.transitions);
  assert.deepEqual(disconnected?.sceneTransition, { ...jump.sceneTransition, toSceneId: undefined });
  assert.equal(setScriptModuleExitTarget(project, attached, 'far'), true);
  assert.deepEqual(project.nodes[2], changed);
});

test('普通段落和独立跳转各用真实端口，不会自动迁移或改写另一个节点', () => {
  const { project, passage, jump, end } = fixture();
  passage.next = end.id;
  assert.equal(setScriptModuleExitTarget(project, { sourceId: passage.id, port: 'next' }, 'far'), true);
  assert.deepEqual(project.nodes[1], { ...passage, next: 'far' });
  assert.equal(project.nodes[2], jump);
  assert.equal(setScriptModuleExitTarget(project, { sourceId: jump.id, port: 'target' }, 'far'), true);
  assert.deepEqual(project.nodes[2], { ...jump, target: 'far', sceneTransition: { ...jump.sceneTransition, toSceneId: 'far_scene' } });
});

test('过期的出口归属和不合法目标都在写入前拒绝', () => {
  const { project, passage, jump } = fixture();
  const attempts = [
    () => setScriptModuleExitTarget(project, { sourceId: passage.id, port: 'next' }, 'far'),
    () => setScriptModuleExitTarget(project, { sourceId: jump.id, port: 'target' }, 'far'),
    () => setScriptModuleExitTarget(project, { ...attached, passageId: 'some_other_node' }, 'far'),
    () => setScriptModuleExitTarget(project, { ...attached, sourceId: 'missing' }, 'far'),
    () => setScriptModuleExitTarget(project, { sourceId: passage.id, port: 'target' }, 'far'),
    () => setScriptModuleExitTarget(project, attached, 'start'),
    () => setScriptModuleExitTarget(project, attached, 'missing'),
  ];
  const before = structuredClone(project);
  for (const attempt of attempts) {
    assert.throws(attempt, /来源|出口|跳转目标/);
    assert.deepEqual(project, before);
  }
  project.entryId = jump.id;
  const after = structuredClone(project);
  assert.throws(() => setScriptModuleExitTarget(project, attached, 'far'), /出口已改变/);
  assert.deepEqual(project, after);
});

test('历史快照和文本往返保留旧跳转身份、连接和真实出口配置', () => {
  const { project, passage, jump } = fixture();
  const original = structuredClone(project);
  const changed = mutateProject(project, draft => { setScriptModuleExitTarget(draft, attached, 'far'); });
  assert.deepEqual(project, original);
  assert.equal(changed.nodes[1], passage);
  assert.equal(scriptModuleExitIndex(project).inlineJumpByPassageId.get(passage.id), jump);
  const restored = applyTextScript(changed, projectToText(changed));
  assert.deepEqual(restored.issues, []);
  const restoredPassage = restored.project.nodes.find(node => node.id === passage.id);
  const restoredJump = scriptModuleExitIndex(restored.project).inlineJumpByPassageId.get(passage.id);
  assert.ok(restoredPassage?.kind === 'passage' && restoredJump);
  assert.equal(restoredPassage.next, jump.id);
  assert.deepEqual(restoredPassage.transitions, passage.transitions);
  assert.equal(restoredJump.id, jump.id);
  assert.equal(restoredJump.target, 'far');
  assert.deepEqual(restoredJump.transitions, jump.transitions);
  assert.deepEqual(restoredJump.sceneTransition, { ...jump.sceneTransition, toSceneId: 'far_scene' });
});

test('内联跳转断开后可文本往返再重连，不会误接名为「无」的真实节点', () => {
  for (const withSceneTransition of [true, false]) {
    const { project, passage, jump, far } = fixture();
    far.name = '无';
    if (!withSceneTransition) delete jump.sceneTransition;
    assert.equal(setScriptModuleExitTarget(project, attached), true);
    const text = projectToText(project);
    assert.match(text, withSceneTransition ? /@剧本跳转：无，淡入淡出，1\.2，#112233/ : /@剧本跳转：无\r?\n/);

    const restored = applyTextScript(project, text);
    assert.deepEqual(restored.issues, []);
    const disconnected = scriptModuleExitIndex(restored.project).inlineJumpByPassageId.get(passage.id);
    assert.ok(disconnected);
    assert.equal(disconnected.id, jump.id);
    assert.equal(disconnected.target, undefined);
    assert.deepEqual(disconnected.sceneTransition, withSceneTransition
      ? { mode: 'fade', duration: 1.2, color: '#112233', fromSceneId: passage.sceneId, parameters: { 标题: '雨，夜' } }
      : undefined);
    assert.deepEqual(disconnected.transitions, jump.transitions);

    assert.equal(setScriptModuleExitTarget(restored.project, attached, far.id), true);
    const connectedText = projectToText(restored.project);
    assert.match(connectedText, /@剧本跳转：无【far】/);
    const reconnected = applyTextScript(restored.project, connectedText);
    assert.deepEqual(reconnected.issues, []);
    const connected = scriptModuleExitIndex(reconnected.project).inlineJumpByPassageId.get(passage.id);
    assert.equal(connected?.target, far.id);
    assert.deepEqual(connected?.transitions, jump.transitions);
    assert.deepEqual(connected?.sceneTransition, withSceneTransition ? { ...jump.sceneTransition, fromSceneId: passage.sceneId, toSceneId: far.sceneId } : undefined);
  }
});
