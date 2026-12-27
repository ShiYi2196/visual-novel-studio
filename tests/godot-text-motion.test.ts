import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, textEasings, textOrders, type StoryLine, type TextPresentationStyle } from '../src/core/model';
import { textExitPlan, textExitStart, textRevealPlan } from '../src/core/text-presentation';
import { prepareGodotDialogue } from '../src/runtime/godot-dialogue';

function compile(style: TextPresentationStyle, options: Partial<StoryLine> = {}) {
  const project = createProject();
  const line: StoryLine = { id: 'line', text: '灯火\n\n𠀀微凉', actions: [], textPresentation: style, ...options };
  const problems: string[] = [];
  const dialogue = prepareGodotDialogue(project, line, 10, project.ui, () => {}, message => problems.push(message));
  return { dialogue, motion: dialogue.textMotion, line, problems };
}

test('入场与退场共用编辑预览的五种顺序和八种曲线，随机顺序考虑换行、停顿和非 BMP 字符', () => {
  for (const order of textOrders) for (const easing of textEasings) {
    const style: TextPresentationStyle = { speed: 'duration', duration: 1.5, entrance: 'flip', entranceTime: .6,
      entranceAnimation: { order, easing, rotation: -18, scale: 1.3, opacity: .3 }, exit: 'drop', exitTime: .32, exitTotal: 1.1,
      exitAnimation: { order, easing, x: 16, opacity: .7 } };
    const { line, motion, dialogue, problems } = compile(style, { textPauses: [{ at: 2, seconds: .2 }], textSpans: [{ start: 4, end: 5, style: { speed: .2 } }] });
    const plan = textRevealPlan(style, line.text, 10, { pauses: line.textPauses, spans: line.textSpans });
    const leaving = textExitPlan(style, line.text)!;
    assert.deepEqual(problems, []);
    assert.deepEqual(dialogue.revealTimes, plan.times);
    assert.deepEqual(motion?.starts, plan.starts);
    assert.equal(dialogue.duration, plan.seconds);
    assert.equal(motion?.runs.length, 1);
    assert.deepEqual(motion?.runs[0].entrance, plan.animations[0]);
    assert.equal(motion?.runs[0].seconds, plan.entranceTimes[0]);
    assert.deepEqual(motion?.exit, { animation: leaving.animation, total: 1.1, seconds: .32,
      starts: Array.from({ length: 5 }, (_, index) => textExitStart(leaving, index)) });
  }
});

test('整句动画和局部动画分别继承与关闭，同一动画跨换行合并，局部颜色仍按原文定位', () => {
  const { dialogue, motion, problems } = compile({ entrance: 'drop', entranceTime: .45, loop: 'wave', loopStrength: 6, loopSpeed: 2 }, {
    textSpans: [{ start: 1, end: 2, style: { entrance: 'none', loop: 'none' } },
      { start: 4, end: 5, style: { entrance: 'fade', color: '#ff8070', loop: 'pulse' } }],
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(motion?.runs.map(run => [run.start, run.end, run.entrance?.y, run.seconds, run.loop?.kind]), [
    [0, 1, -36, .45, 'wave'], [2, 3, 0, .25, 'pulse'], [3, 5, -36, .45, 'wave'],
  ]);
  assert.deepEqual(motion?.runs[1].loop, { kind: 'pulse', strength: 40, speed: 1 });
  assert.deepEqual(dialogue.textRuns?.map(run => [run.start, run.end, run.color]), [[4, 5, '#ff8070']]);
  assert.equal(motion?.starts?.length, 5);
});

test('瞬间显示仍保留持续与退场，局部持续可生效，普通台词和完全关闭效果时不挂动画', () => {
  assert.equal(compile({}).motion, undefined);
  assert.equal(compile({ speed: 'instant', entrance: 'rise' }).motion, undefined);
  assert.equal(compile({ loop: 'pulse', loopStrength: 0 }).motion, undefined);
  assert.equal(compile({ loop: 'wave', entrance: 'fade' }, { textSpans: [{ start: 0, end: 7, style: { loop: 'none', entrance: 'none' } }] }).motion, undefined);
  assert.equal(compile({ entrance: 'rise', exit: 'slam' }, { silent: true }).motion, undefined);
  const { dialogue, motion } = compile({ speed: 'instant', entrance: 'fade', exit: 'zoom', exitTotal: .12, exitTime: 1 },
    { textSpans: [{ start: 4, end: 6, style: { loop: 'shake', loopStrength: 2 } }] });
  assert.equal(dialogue.duration, 0);
  assert.equal(motion?.starts, undefined);
  assert.equal(motion?.runs.length, 1);
  assert.equal(motion?.runs[0].loop?.kind, 'shake');
  assert.equal(motion?.exit?.seconds, .12);
  assert.deepEqual(motion?.exit?.starts, [0, 0, 0, 0, 0]);
});

test('异常变换只返回一条可定位诊断，不在普通文字路径处理未启用的参数', () => {
  for (const style of [{ entrance: 'fade', entranceAnimation: { scale: 10000, x: Infinity } },
    { exit: 'slam', exitAnimation: { rotation: Number.MAX_VALUE } },
    { loop: 'shake', loopStrength: Number.MAX_VALUE }] as const) {
    const { problems } = compile(style);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /文字动画/);
  }
  assert.deepEqual(compile({ entranceAnimation: { x: Number.MAX_VALUE } }).problems, []);
});
