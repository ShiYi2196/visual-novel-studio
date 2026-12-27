import assert from 'node:assert/strict';
import test from 'node:test';
import { actorMotionSummary } from '../src/core/actor-action-summary';
import { resolveActorMotion, sampleActorMotion } from '../src/core/actor-motion';
import { actorMotionStarters, addActorMotionStarter, createActorMotionStarter } from '../src/core/actor-motion-starters';
import { actorMotionDefinitionSchema, createProject, type ActorMotionDefinition } from '../src/core/model';
import { lineAuthoringProjectFormat } from '../src/core/project-format';

function fixture() {
  const project = createProject('常用角色动作');
  project.characters = [{ id: 'actor', name: '阿宁', color: '#ffffff', expressions: [] },
    { id: 'second', baseCharacterId: 'actor', name: '雨中的阿宁', color: '#ffffff', expressions: [] }];
  return project;
}

test('常用角色动作用相对曲线，不管当前位置、缩放和转角，起止帧都不改变站位', () => {
  const project = fixture();
  const base = { x: .77, y: .8, rotation: -2.5, scale: .92, opacity: .78 };
  const starters = actorMotionStarters.map(item => item.id);
  assert.deepEqual(starters, ['nod', 'shake', 'hop', 'lean', 'surprise']);
  for (const starter of actorMotionStarters) {
    const motion = addActorMotionStarter(project, 'actor', starter.id);
    assert.deepEqual(actorMotionDefinitionSchema.parse(motion), motion);
    assert.equal(motion.name, starter.name);
    assert.equal(motion.duration, starter.duration);
    const resolved = resolveActorMotion(project, 'actor', 'enter', { id: motion.id })!;
    assert.deepEqual(sampleActorMotion(base, resolved, 0), base);
    assert.deepEqual(sampleActorMotion(base, resolved, 1), base);
    assert.notDeepEqual(sampleActorMotion(base, resolved, .3), base);
    assert.deepEqual(sampleActorMotion(base, { ...resolved, amount: 0 }, .3), base);
  }
  assert.ok(project.schemaVersion >= lineAuthoringProjectFormat);
  assert.equal(project.characters[0].defaultActorMotions, undefined);
});

test('新建动作避开继承和本地重名，关键帧相互独立，不会改变继承来源', () => {
  const project = fixture();
  const original = addActorMotionStarter(project, 'actor', 'nod');
  const second = addActorMotionStarter(project, 'second', 'nod');
  const third = addActorMotionStarter(project, 'second', 'nod');
  assert.deepEqual([original.name, second.name, third.name], ['点头', '点头 2', '点头 3']);
  assert.equal(new Set([original.id, second.id, third.id]).size, 3);
  second.curves.y![1].value = .2;
  assert.deepEqual(original.curves, third.curves);
  assert.notDeepEqual(second.curves, third.curves);
  assert.equal(project.characters[0].actorMotions?.length, 1);
  assert.equal(project.characters[1].actorMotions?.length, 2);
});

test('无效动作、已删除角色和角色动画上限都在写入前拦截', () => {
  const project = fixture();
  const untouched = structuredClone(project);
  assert.throws(() => addActorMotionStarter(project, 'actor', 'unknown'), /常用动作/);
  assert.throws(() => addActorMotionStarter(project, 'gone', 'hop'), /角色已不存在/);
  assert.deepEqual(project, untouched);
  const full: ActorMotionDefinition[] = Array.from({ length: 64 }, () => createActorMotionStarter({}, 'shake'));
  project.characters[0].actorMotions = full;
  assert.throws(() => addActorMotionStarter(project, 'actor', 'nod'), /64/);
  assert.equal(full.length, 64);
});

test('剧本动作标签显示实际角色、实例、继承动作和本次时长，区分失效和手动关键帧', () => {
  const project = fixture();
  const { id } = addActorMotionStarter(project, 'actor', 'nod');
  const play = { kind: 'playActorMotion', characterId: 'second', instanceId: '2', wait: false, motion: { source: 'preset', id } } as const;
  assert.equal(actorMotionSummary(project, play), '雨中的阿宁 · 第 2 个 · 点头 · 0.48 秒');
  assert.equal(actorMotionSummary(project, { ...play, motion: { ...play.motion, duration: 0 }, wait: true }), '雨中的阿宁 · 第 2 个 · 点头 · 0 秒 · 等待结束');
  assert.equal(actorMotionSummary(project, { ...play, instanceId: undefined, motion: { source: 'inline', duration: .4, curves: {} } }), '雨中的阿宁 · 自定义关键帧 · 0.4 秒');
  assert.equal(actorMotionSummary(project, { ...play, motion: { source: 'preset', id: 'gone' } }), '雨中的阿宁 · 第 2 个 · 动画已失效');
});
