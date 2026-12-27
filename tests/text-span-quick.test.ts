import assert from 'node:assert/strict';
import test from 'node:test';
import { createAuthoringProject, projectSchema, type StoryLine, type TextSpan } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { matchesTextSpanQuickStyle, mixedTextSpanQuickFields, textSpanQuickStyles } from '../src/core/text-span-quick';
import { applySpanStyle, sharedSpanStyle } from '../src/core/text-spans';
import { compileGodotStory } from '../src/runtime/godot-story';

const [emphasis, whisper, slow, fade, tremble, stopMotion] = textSpanQuickStyles;

test('强调只补选区的字号和粗体，跨非 BMP 字符、换行和混合样式保留各自的其他属性', () => {
  const text = '等𠮷\n回来。';
  const spans: TextSpan[] = [
    { start: 0, end: 2, style: { fontAssetId: 'ink', color: '#f9d777', italic: true, speed: 2, entrance: 'fade', entranceTime: .2 } },
    { start: 3, end: 5, style: { fontAssetId: 'paper', color: '#88cdff', sizeScale: .85, speed: .5, loop: 'wave', loopStrength: 4, loopSpeed: 2 } },
  ];
  const [first, second] = structuredClone(spans);
  const changed = applySpanStyle(text, spans, 1, 4, emphasis.patch);
  assert.deepEqual(changed, [
    { start: 0, end: 1, style: first.style },
    { start: 1, end: 2, style: { ...first.style, sizeScale: 1.3, bold: true } },
    { start: 2, end: 3, style: { sizeScale: 1.3, bold: true } },
    { start: 3, end: 4, style: { ...second.style, sizeScale: 1.3, bold: true } },
    { start: 4, end: 5, style: second.style },
  ]);
  assert.deepEqual(spans, [first, second]);
  assert.deepEqual(applySpanStyle(text, changed, 1, 4, emphasis.patch), changed);
  assert.ok(matchesTextSpanQuickStyle(sharedSpanStyle(text, changed, 1, 4), emphasis.patch));
  assert.ok(!matchesTextSpanQuickStyle(sharedSpanStyle(text, changed, 0, 4), emphasis.patch));
  assert.ok(!matchesTextSpanQuickStyle(sharedSpanStyle(text, changed, 1, 4), slow.patch));
});

test('轻声不清除粗体，放慢既不抹平字号字形，也不要求原样式完全相同', () => {
  const text = '别出声';
  const quiet = applySpanStyle(text, [{ start: 0, end: 1, style: { bold: true, speed: 2 } }], 0, 2, whisper.patch);
  assert.deepEqual(quiet[0].style, { bold: true, speed: 2, italic: true, sizeScale: .85 });
  const changed = applySpanStyle(text, quiet, 0, 3, slow.patch);
  assert.deepEqual(changed, [
    { start: 0, end: 1, style: { bold: true, italic: true, sizeScale: .85, speed: .5 } },
    { start: 1, end: 2, style: { italic: true, sizeScale: .85, speed: .5 } },
    { start: 2, end: 3, style: { speed: .5 } },
  ]);
  const shared = sharedSpanStyle(text, changed, 0, 2);
  assert.ok(matchesTextSpanQuickStyle(shared, whisper.patch));
  assert.ok(matchesTextSpanQuickStyle(shared, slow.patch));
  assert.ok(!matchesTextSpanQuickStyle(sharedSpanStyle(text, changed, 0, 3), whisper.patch));
});

test('淡入和轻颤可以任意顺序叠加，只替换各自的动画参数，去掉动画保留其他样式', () => {
  const text = '等𠮷\n回来';
  const ink = { color: '#ffd782', fontAssetId: 'ink', bold: true, sizeScale: 1.3, speed: .5 } as const;
  const oldEntrance = { entrance: 'drop', entranceTime: .7 } as const;
  const oldLoop = { loop: 'pulse', loopStrength: 40, loopSpeed: 2 } as const;
  const spans: TextSpan[] = [{ start: 0, end: 2, style: { ...ink, ...oldEntrance, ...oldLoop } }];
  const faded = applySpanStyle(text, spans, 1, 4, fade.patch);
  const shaking = applySpanStyle(text, spans, 1, 4, tremble.patch);
  assert.deepEqual(faded[1].style, { ...ink, ...oldLoop, entrance: 'fade', entranceTime: .3 });
  assert.deepEqual(shaking[1].style, { ...ink, ...oldEntrance, loop: 'shake', loopStrength: 1 });
  const combined = applySpanStyle(text, faded, 1, 4, tremble.patch);
  assert.deepEqual(combined, applySpanStyle(text, shaking, 1, 4, fade.patch));
  const shared = sharedSpanStyle(text, combined, 1, 4);
  assert.ok(matchesTextSpanQuickStyle(shared, fade.patch));
  assert.ok(matchesTextSpanQuickStyle(shared, tremble.patch));
  assert.ok(!matchesTextSpanQuickStyle({ ...shared, entranceTime: .4 }, fade.patch));
  assert.ok(!matchesTextSpanQuickStyle({ ...shared, loopStrength: 3 }, tremble.patch));
  const stopped = applySpanStyle(text, combined, 1, 4, stopMotion.patch);
  assert.deepEqual(stopped, [
    { start: 0, end: 1, style: spans[0].style },
    { start: 1, end: 2, style: { ...ink, entrance: 'none', loop: 'none' } },
    { start: 2, end: 4, style: { entrance: 'none', loop: 'none' } },
  ]);
  assert.deepEqual(applySpanStyle(text, stopped, 1, 4, stopMotion.patch), stopped);
  assert.ok(matchesTextSpanQuickStyle(sharedSpanStyle(text, stopped, 1, 4), stopMotion.patch));
  assert.ok(!matchesTextSpanQuickStyle(sharedSpanStyle(text, stopped, 1, 5), stopMotion.patch));
});

test('跟随整句、只关闭一项或仍有残留动画参数时，去掉动画仍可用', () => {
  assert.ok(!matchesTextSpanQuickStyle({}, stopMotion.patch));
  assert.ok(!matchesTextSpanQuickStyle({ loop: 'none' }, stopMotion.patch));
  assert.ok(!matchesTextSpanQuickStyle({ entrance: 'none' }, stopMotion.patch));
  const text = '风声';
  const stopped = { entrance: 'none', loop: 'none' } as const;
  const spans: TextSpan[] = [
    { start: 0, end: 1, style: { ...stopped, entranceTime: 0, loopStrength: 0, loopSpeed: 2 } },
    { start: 1, end: 2, style: stopped },
  ];
  const shared = sharedSpanStyle(text, spans, 0, 2);
  const mixed = mixedTextSpanQuickFields(shared, spans);
  assert.deepEqual(mixed, new Set(['entranceTime', 'loopStrength', 'loopSpeed']));
  assert.ok(!matchesTextSpanQuickStyle(shared, stopMotion.patch, mixed));
  assert.deepEqual(applySpanStyle(text, spans, 0, 2, stopMotion.patch), [{ start: 0, end: 2, style: stopped }]);
  const partial = spans.slice(1);
  assert.deepEqual(mixedTextSpanQuickFields(sharedSpanStyle(text, partial, 0, 2), partial), new Set(['entrance', 'loop']));
});

test('局部标记往返剧本和 Godot，字形、变速、停顿与继承、叠加、关闭的动画各自独立', () => {
  const project = createAuthoringProject('局部文字快捷样式');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line: StoryLine = { id: 'quick_line', text: '风轻些。', actions: [], textPauses: [{ at: 1, seconds: .25 }],
    textPresentation: { speed: 'cps', cps: 4, entrance: 'rise', entranceTime: .45, loop: 'wave', loopStrength: 4 } };
  line.textSpans = applySpanStyle(line.text, undefined, 1, 2, emphasis.patch);
  line.textSpans = applySpanStyle(line.text, line.textSpans, 2, 3, whisper.patch);
  line.textSpans = applySpanStyle(line.text, line.textSpans, 1, 3, slow.patch);
  line.textSpans = applySpanStyle(line.text, line.textSpans, 1, 3, fade.patch);
  line.textSpans = applySpanStyle(line.text, line.textSpans, 1, 3, tremble.patch);
  line.textSpans = applySpanStyle(line.text, line.textSpans, 2, 3, stopMotion.patch);
  passage.lines = [line];
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  const restored = projectSchema.parse(parsed.project);
  const restoredPassage = restored.nodes.find(node => node.kind === 'passage')!;
  assert.deepEqual(restoredPassage.lines, [line]);
  const { diagnostics, book } = compileGodotStory(restored, {}, 'quick');
  assert.deepEqual(diagnostics, []);
  const dialogue = book.nodes[restoredPassage.id]!.lines![0];
  assert.deepEqual(dialogue.textRuns?.map(run => [run.start, run.end, run.sizeScale, run.bold, run.italic]), [
    [1, 2, 1.3, true, undefined], [2, 3, .85, undefined, true],
  ]);
  assert.deepEqual(dialogue.revealTimes, [.25, 1, 1.5, 1.75]);
  assert.deepEqual(dialogue.textPauses, line.textPauses);
  assert.deepEqual(dialogue.textMotion?.runs.map(run => [run.start, run.end, run.seconds, run.entrance?.y, run.loop?.kind, run.loop?.strength]), [
    [0, 1, .45, 36, 'wave', 4], [1, 2, .3, 0, 'shake', 1], [3, 4, .45, 36, 'wave', 4],
  ]);
});
