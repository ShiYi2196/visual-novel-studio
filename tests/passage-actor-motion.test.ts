import assert from 'node:assert/strict';
import test from 'node:test';
import { actorKey } from '../src/core/actor-instance';
import { resolveActorClip, type PlayActorMotion } from '../src/core/actor-motion';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { defaultShowCharacter } from '../src/core/character-presets';
import { createLinePerformance } from '../src/core/line-performance';
import { linePlaybackPlan, linePreviewSnapshot } from '../src/core/line-preview';
import { nodeSchema, projectSchema, type Project, type StageAction, type StoryLine } from '../src/core/model';
import { bindObjectEvent } from '../src/core/object-event';
import { changePassageActorMotion, passageActorMotions, type PassageActorMotionChange } from '../src/core/passage-actor-motion';
import { lineAuthoringProjectFormat, pageAndBindingFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { actorMotionCompositionFixture, compositionShow } from './fixtures/actor-motion-composition';

const play = (id = 'nudge', wait = false): PlayActorMotion => ({ kind: 'playActorMotion', characterId: 'hero', motion: { source: 'preset', id }, wait });
const set = (motionId = 'nudge', wait = false) => ({ kind: 'set' as const, motionId, wait });
const nod = { kind: 'starter', starterId: 'nod', wait: true } as const;
const remove = { kind: 'remove' } as const;

function setup() {
  const { project, nudge, ensemble } = actorMotionCompositionFixture();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const previous = passage.lines[0];
  previous.text = '门慢慢打开。';
  previous.actions.push(compositionShow('hero'));
  const line: StoryLine = { id: 'current', text: '是你吗？', actions: [] };
  passage.lines.push(line);
  const selection = { nodeId: passage.id, lineId: line.id };
  const read = (source: Project = project) => passageActorMotions(source, selection).actors;
  const delay = () => {
    const { before, actions } = linePreviewSnapshot(project, selection);
    return linePlaybackPlan(before, actions, project).dialogueAt;
  };
  return { project, previous, line, selection, read, delay, nudge, ensemble };
}

test('从前句继承持续角色，跟随本句说话人区分编号；不列已离场、隐藏、背景清除或对白后才出现的实例', () => {
  const { project, previous, line, read } = setup();
  previous.actions.push(compositionShow('guest', { lifetime: 'line' }), compositionShow('hero', { instanceId: '3' }));
  line.speakerId = 'hero';
  line.actions.push(compositionShow('guest', { instanceId: '4', lifetime: undefined }),
    { kind: 'background', assetId: 'signal', transition: 'none' }, { kind: 'hide', characterId: 'hero', instanceId: '3', transition: 'none' },
    defaultShowCharacter({ instanceId: '2', transition: 'none' }), { kind: 'startDialogue' }, compositionShow('guest', { instanceId: '5' }));
  const before = structuredClone(project);
  const actors = read();
  assert.deepEqual(actors.map(item => item.actor), [{ characterId: 'hero' }, { characterId: 'hero', instanceId: '2' }]);
  assert.match(actors[0].label, /第 1 个/);
  assert.match(actors[1].label, /第 2 个/);
  assert.deepEqual(project, before);
  previous.actions = [];
  line.actions = [];
  assert.deepEqual(read(), []);
});

test('按所选预览分支查找在场实例，继承动画按稳定标识引用，写入不修改前文或基础角色', () => {
  const { project, selection, line } = setup();
  project.characters.push({ id: 'student', baseCharacterId: 'hero', name: '幼年', color: '#ffffff', expressions: [] });
  const branch = (id: string, characterId: string) => ({ id, kind: 'passage', next: selection.nodeId, lines: [{ id: id + '_line', text: id,
    actions: [defaultShowCharacter({ characterId, lifetime: 'persistent', transition: 'none', instanceId: 'side' })] }] });
  project.nodes = [
    { id: 'menu', kind: 'choice', prompt: '', choices: [{ id: 'left', text: '左路', target: 'first' }, { id: 'right', text: '右路', target: 'second' }] },
    branch('first', 'guest'), branch('second', 'student'), { id: selection.nodeId, kind: 'passage', lines: [line] },
  ].map(node => nodeSchema.parse({ name: node.id, sceneId: project.scenes[0].id, x: 0, y: 0, ...node }));
  project.entryId = 'menu';
  const left = passageActorMotions(project, selection).actors[0];
  const right = passageActorMotions(project, { ...selection, routeChoices: { 'menu:0': 'right' } });
  const target = right.actors[0];
  assert.equal(target.key, left.key);
  assert.equal(left.actor.characterId, 'guest');
  assert.match(target.label, /幼年.*旧实例：side/);
  assert.match(right.notice!, /分支/);
  assert.deepEqual(target.motions.map(item => item.id), ['nudge', 'ensemble']);
  const before = structuredClone(project);
  changePassageActorMotion(project, target, set());
  assert.deepEqual(project.characters, before.characters);
  assert.deepEqual(project.nodes.slice(0, 3), before.nodes.slice(0, 3));
  assert.deepEqual(linePreviewSnapshot(project, selection).line?.actions, [{ ...play(), characterId: 'student', instanceId: 'side' }]);
  const conflict = passageActorMotions(project, selection).actors[0];
  assert.match(conflict.problem!, /实例名/);
  assert.throws(() => changePassageActorMotion(project, conflict, nod));
});

test('只在对白前添加所选实例的播放指令，等待改变对白时刻，组合能预览并经模型与剧本文本往返', () => {
  const { project, previous, selection, line, read, delay, ensemble } = setup();
  previous.actions.push(compositionShow('hero', { instanceId: '2', x: .7 }));
  line.actions.push(play(), { kind: 'pause', seconds: .2 }, { kind: 'startDialogue' }, { kind: 'sound', assetId: 'bell' });
  const before = structuredClone(project), original = structuredClone(line.actions);
  const second = () => read().find(item => item.actor.instanceId === '2')!;
  changePassageActorMotion(project, second(), set('nudge', true));
  assert.deepEqual(line.actions, [original[0], original[1], { ...play('nudge', true), instanceId: '2' }, original[2], original[3]]);
  assert.equal(delay(), 600);
  changePassageActorMotion(project, second(), set());
  assert.equal(delay(), 200);
  changePassageActorMotion(project, second(), set(ensemble.id, true));
  assert.equal(delay(), 4200);
  assert.ok(resolveActorClip(project, second().current!).stageCues?.length);
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get(second().key)?.rotation, 8);
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const restored = applyTextScript(parsed, projectToText(parsed));
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(read(restored.project).find(item => item.key === second().key)?.current, second().current);
  changePassageActorMotion(project, second(), remove);
  assert.deepEqual(project, before);
});

test('换动画保留本句时长、零幅度与对象事件参数；未解绑不得移除，替换为模板也不覆盖原定义', () => {
  const { project, line, read, selection } = setup();
  const graph = createBlueprintGraph('function', '动作结束');
  graph.exposedInputs.push(blueprintPin('count', '次数', 'input', 'number', 1));
  project.blueprints.push(graph);
  line.actions.push({ ...play(), motion: { source: 'preset', id: 'nudge', duration: 0, amount: 0 } }, { kind: 'pause', seconds: 1 });
  bindObjectEvent(project, { ...selection, index: 0, expected: line.actions[0], graphId: graph.id, inputs: { count: 0 } });
  const original = structuredClone(project.characters[0]);
  changePassageActorMotion(project, read()[0], set('ensemble', true));
  const expected = { ...play('ensemble', true), motion: { source: 'preset', id: 'ensemble', duration: 0, amount: 0 }, afterBlueprintId: graph.id, afterBlueprintInputs: { count: 0 } };
  assert.deepEqual(line.actions[0], expected);
  assert.throws(() => changePassageActorMotion(project, read()[0], remove), /对象事件/);
  changePassageActorMotion(project, read()[0], nod);
  const created = project.characters[0].actorMotions!.at(-1)!;
  assert.deepEqual(project.characters[0].actorMotions!.slice(0, -1), original.actorMotions);
  assert.deepEqual(line.actions, [{ ...expected, motion: { ...expected.motion, id: created.id } }, { kind: 'pause', seconds: 1 }]);
});

test('没有自定义动画也能新建；一次提交同时撤销角色定义和本句指令，改等待沿用标识，移除不删库', () => {
  const { project, previous, read } = setup();
  previous.actions = [compositionShow('guest', { instanceId: '2' })];
  delete project.characters[0].actorMotions;
  delete project.characters[1].actorMotions;
  project.schemaVersion = pageAndBindingFormat(project);
  let allowed = false;
  const history = new ProjectEditHistory(project, { allow: () => allowed, reset() {} }, () => {});
  const target = () => read(history.project)[0];
  const commit = (change: PassageActorMotionChange) => {
    const expected = target();
    return history.commit('设置本句动画', draft => changePassageActorMotion(draft, expected, change), { separate: true });
  };
  assert.deepEqual(target().motions, []);
  assert.equal(commit(nod), false);
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  allowed = true;
  commit(nod);
  const created = history.project, motion = created.characters[1].actorMotions![0];
  assert.equal(motion.name, '点头');
  assert.equal(motion.duration, .48);
  assert.ok(created.schemaVersion >= lineAuthoringProjectFormat);
  assert.deepEqual(target().current, { ...play(motion.id, true), characterId: 'guest', instanceId: '2' });
  assert.deepEqual(validateProject(projectSchema.parse(created)).filter(issue => issue.severity === 'error'), []);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.dirty, false);
  assert.equal(target().current, undefined);
  assert.deepEqual(target().motions, []);
  history.redo();
  assert.equal(history.project, created);
  commit(set(motion.id));
  const changed = history.project;
  assert.equal(target().current?.wait, false);
  assert.equal(changed.characters, created.characters);
  commit(set(motion.id));
  assert.equal(history.project, changed);
  commit(remove);
  assert.equal(target().current, undefined);
  assert.deepEqual(target().motions, [motion]);
  history.undo();
  assert.equal(history.project, changed);
  history.undo();
  assert.equal(history.project, created);
});

test('手动帧、旧关键帧、同实例多条、先播后上场或对白后的指令只读，不妨碍其他实例', () => {
  const { project, previous, line, read } = setup();
  previous.actions.push(compositionShow('hero', { instanceId: '2' }));
  const cases: StageAction[][] = [
    [{ ...play(), motion: { source: 'inline', duration: .2, curves: {} } }],
    [{ kind: 'animate', characterId: 'hero', repeat: false, wait: false, keyframes: [{ x: .5, y: 1, scale: 1, opacity: 1, rotation: 0, duration: 1, easing: 'linear' }] }],
    [play(), { ...play(), instanceId: '1' }], [play(), compositionShow('hero')], [{ kind: 'startDialogue' }, play()],
  ];
  for (const actions of cases) {
    line.actions = structuredClone(actions);
    const [blocked, other] = read();
    assert.ok(blocked.problem);
    assert.throws(() => changePassageActorMotion(project, blocked, remove));
    assert.throws(() => changePassageActorMotion(project, blocked, nod));
    assert.deepEqual(line.actions, actions);
    changePassageActorMotion(project, other, set());
    assert.equal(read()[1].current?.instanceId, '2');
    changePassageActorMotion(project, read()[1], remove);
    assert.deepEqual(line.actions, actions);
  }
});

test('共享演出、过期请求、离场及错误目标不产生半成品，事务内先发生的变更也须重新核对', () => {
  const { project, previous, line, read, selection } = setup();
  const target = read()[0];
  const reject = () => {
    const before = structuredClone(project);
    assert.throws(() => changePassageActorMotion(project, target, nod));
    assert.deepEqual(project, before);
  };
  assert.throws(() => changePassageActorMotion(project, target, { ...nod, starterId: 'missing' }));
  assert.throws(() => changePassageActorMotion(project, target, set('missing')));
  assert.throws(() => changePassageActorMotion(project, target, remove));
  assert.throws(() => passageActorMotions(project, { ...selection, lineId: 'missing' }));
  assert.throws(() => changePassageActorMotion(project, { ...target, projectId: 'another' }, nod));
  assert.throws(() => mutateProject(project, draft => {
    draft.nodes.find(node => node.kind === 'passage')!.lines[0].actions = [];
    changePassageActorMotion(draft, target, nod);
  }));
  line.silent = true; reject(); delete line.silent;
  line.speakerId = 'guest'; reject(); delete line.speakerId;
  line.actions = [createLinePerformance()]; reject();
  line.actions = [play()]; reject();
  const current = read()[0];
  const action = line.actions[0];
  assert.ok(action.kind === 'playActorMotion');
  action.wait = true;
  assert.throws(() => changePassageActorMotion(project, current, remove), /改变/);
  line.actions = [];
  previous.actions = [];
  reject();
  assert.equal(project.characters[0].actorMotions?.length, 2);
});

test('失效预设不会自动换成首项，可明确修复；循环组合、满库与失效选择不写数据', () => {
  const { project, line, read, ensemble, nudge } = setup();
  line.actions = [play('missing')];
  const broken = read()[0];
  assert.deepEqual(broken.current, play('missing'));
  changePassageActorMotion(project, broken, set());
  const target = read()[0];
  assert.equal(actorKey(target.current!), 'hero');
  const sheet = ensemble.composition!.sheet;
  sheet.cues.push({ id: 'cycle', trackId: ensemble.composition!.ownerTrackId, at: 4, action: play(ensemble.id) });
  assert.throws(() => changePassageActorMotion(project, read()[0], set(ensemble.id)), /循环/);
  project.characters[0].actorMotions = Array.from({ length: 64 }, (_, index) => ({ ...nudge, id: `motion_${index}` }));
  const before = structuredClone(project);
  assert.equal(read()[0].canCreate, false);
  assert.throws(() => changePassageActorMotion(project, target, set('nudge', true)));
  assert.throws(() => changePassageActorMotion(project, read()[0], nod), /64/);
  assert.deepEqual(project, before);
});
