import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { createMediaVisual } from '../src/core/media-command';
import { createProject, projectSchema, type Project, type TextMotion, type VisualObject } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { orderPosition } from '../src/core/text-animation';
import { textRevealPlan, waveLength } from '../src/core/text-presentation';
import { validateProject } from '../src/core/validate';
import { instantiateVisualComposition } from '../src/core/visual-composition';
import { createVisualObject } from '../src/core/visual-object';
import { addVisualParameter } from '../src/core/visual-parameters';
import { compileGodotStory } from '../src/runtime/godot-story';
import { stageTextLibrary } from '../src/runtime/godot-text-motion';
import { prepareGodotVisual } from '../src/runtime/godot-visuals';

function textPlanId(object: VisualObject) {
  assert.equal(object.content, 'text');
  assert.ok(!Object.hasOwn(object, 'textMotion'));
  assert.ok('textPlanId' in object && typeof object.textPlanId === 'string');
  return object.textPlanId;
}

function compile(project: Project) {
  assert.deepEqual(validateProject(projectSchema.parse(project)).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  const result = compileGodotStory(project, {}, 'stage-text');
  assert.deepEqual(project, original);
  return result;
}

test('舞台文字默认跟随玩家，随机入场按原文处理空行和非 BMP 字符，固定字速单独登记', () => {
  const library = stageTextLibrary();
  const text = '灯\n\n𠀀火';
  const style: TextMotion = { entrance: 'drop', entranceTime: .5, entranceAnimation: { order: 'random' } };
  const original = structuredClone(style);
  const identity = library.add(text, style);
  assert.ok(identity);
  assert.equal(library.add(text, structuredClone(style)), identity);
  const plan = library.plans.get(identity)!;
  const preview = textRevealPlan(style, text, 1);
  assert.equal(plan.text, text);
  assert.equal(plan.playerTiming?.speed, 1);
  assert.equal(plan.playerTiming?.trailing, 0);
  assert.deepEqual(plan.playerTiming?.random, [0, 2, 3].map(index => orderPosition('random', 0, index)));
  assert.deepEqual(plan.revealTimes, [1, 2, 3]);
  assert.deepEqual(plan.textMotion.starts, preview.starts);
  assert.equal(plan.duration, preview.seconds);
  assert.deepEqual(plan.textMotion.runs.map(run => [run.start, run.end, run.seconds, run.entrance?.order]), [[0, 3, .5, 'random']]);
  const fixed = library.add(text, { ...style, speed: 'cps', cps: 1 });
  assert.ok(fixed && fixed !== identity);
  assert.equal(library.plans.get(fixed)!.playerTiming, undefined);
  assert.equal(library.plans.size, 2);
  assert.deepEqual(style, original);
});

test('纯逐字显示也有起始时刻，瞬显只保留持续和退场，空文字和静态文字省略计划', () => {
  const library = stageTextLibrary();
  assert.equal(library.add('\n\n', { loop: 'wave', exit: 'fade' }), undefined);
  assert.equal(library.add('静止', { speed: 'instant', entrance: 'rise' }), undefined);
  assert.equal(library.plans.size, 0);
  const cases: [TextMotion, number[]][] = [
    [{ speed: 'cps', cps: 2 }, [.5, 1]],
    [{ speed: 'duration', duration: .5 }, [.25, .5]],
  ];
  for (const [style, times] of cases) {
    const identity = library.add('灯火', style);
    assert.ok(identity);
    const plan = library.plans.get(identity)!;
    assert.equal(plan.playerTiming, undefined);
    assert.equal(plan.duration, times.at(-1));
    assert.deepEqual(plan.revealTimes, times);
    assert.deepEqual(plan.textMotion.starts, times);
    assert.deepEqual(plan.textMotion.runs, []);
  }
  const instant = library.add('灯火', { speed: 'instant', entrance: 'rise', loop: 'wave', exit: 'fade', exitTotal: .2, exitTime: .5 });
  assert.ok(instant);
  const plan = library.plans.get(instant)!;
  assert.equal(plan.duration, 0);
  assert.equal(plan.playerTiming, undefined);
  assert.deepEqual(plan.revealTimes, [0, 0]);
  assert.equal(plan.textMotion.starts, undefined);
  assert.equal(plan.textMotion.waveLength, waveLength);
  assert.equal(plan.textMotion.runs[0].entrance, undefined);
  assert.deepEqual(plan.textMotion.runs[0].loop, { kind: 'wave', strength: 5, speed: 2 });
  assert.equal(plan.textMotion.exit?.seconds, .2);
  assert.deepEqual(plan.textMotion.exit?.starts, [0, 0]);
});

test('组合资源先应用实例参数再登记子文字，字号和裁切各自保留，共用同一文字计划', () => {
  const project = createProject();
  project.schemaVersion = latestProjectFormat;
  project.assets.push({ id: 'ink', name: '墨迹', kind: 'font', path: 'assets/ink.ttf' });
  ensureAssetAssignments(project);
  const textMotion: TextMotion = { speed: 'duration', duration: 1 };
  const title = createMediaVisual('text', '源标题', { instanceId: 'title', duration: 2, fontAssetId: 'ink', textMotion });
  const echo = createMediaVisual('text', '潮声', { instanceId: 'echo', duration: 2, fontSize: 42, textMotion });
  echo.startAt = .5;
  echo.textClip = { x: 0, y: 0, width: .5, height: 1 };
  const plain = createMediaVisual('text', '落款', { instanceId: 'plain', duration: 2 });
  const group = { ...createVisualObject('group'), children: [title, echo, plain] };
  const parameter = addVisualParameter(group, title.instanceId, ['text'], 'string', title.text, '标题');
  const resource = blueprintFromPerformance(project, [group], '字幕组合');
  resource.timelineComponent = true;
  resource.visualComposition = true;
  addProjectGraphs(project, resource);
  const instance = instantiateVisualComposition(project, resource.id, 'caption');
  instance.parameterValues = { [parameter]: echo.text };
  const original = structuredClone({ project, instance });
  const stageText = stageTextLibrary();
  const media: [string, string][] = [];
  const visual = prepareGodotVisual(project, instance, { stageText, requireMedia: (id, kind) => media.push([id, kind]) });
  assert.deepEqual({ project, instance }, original);
  assert.deepEqual(media, [['ink', 'font']]);
  assert.equal(visual.nodeCount, 5);
  const root = visual.children![0];
  for (const object of [visual, root]) {
    for (const key of ['compositionId', 'parameters', 'parameterValues', 'textPlanId']) assert.ok(!Object.hasOwn(object, key));
  }
  const [heading, reflection, signature] = root.children!;
  assert.equal(heading.text, echo.text);
  assert.equal(heading.fontAssetId, 'ink');
  assert.equal(reflection.fontSize, 42);
  assert.equal(reflection.startAt, .5);
  assert.deepEqual(reflection.textClip, echo.textClip);
  assert.ok(!Object.hasOwn(signature, 'textPlanId'));
  const identity = textPlanId(heading);
  assert.equal(textPlanId(reflection), identity);
  assert.equal(stageText.plans.size, 1);
  assert.equal(stageText.plans.get(identity)?.text, echo.text);
  assert.deepEqual(stageText.plans.get(identity)?.revealTimes, [.5, 1]);
});

test('瞬显文字和以文字为源的字形粒子沿用静态显示，粒子仍收集字体和数量', () => {
  const project = createProject();
  project.schemaVersion = latestProjectFormat;
  project.assets.push({ id: 'brush', name: '毛笔', kind: 'font', path: 'assets/brush.otf' });
  ensureAssetAssignments(project);
  const caption = createMediaVisual('text', '风起', { instanceId: 'caption', duration: 2,
    textMotion: { speed: 'instant', entrance: 'fade' } });
  const particles: VisualObject = {
    ...caption, instanceId: 'scatter', content: 'particles', fontAssetId: 'brush', textMotion: { loop: 'wave' },
    glyphParticles: { source: 'text', count: 48, emissionStart: .5, timeScale: 1, sizeScale: 1, motionScale: 1,
      rect: { x: 0, y: 0, width: 1, height: 1 } },
  };
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'wind', text: '风起了。', actions: [caption, particles] }];
  const { book, media, diagnostics } = compile(project);
  assert.deepEqual(diagnostics, []);
  assert.ok(!Object.hasOwn(book, 'stageText'));
  assert.equal(media.get('brush')?.location.lineId, 'wind');
  const actions = book.nodes[passage.id]!.lines![0].actions;
  assert.equal(actions.length, 2);
  for (const action of actions) {
    assert.ok(action.kind === 'visual');
    assert.equal(action.text, caption.text);
    assert.ok(!Object.hasOwn(action, 'textMotion'));
    assert.ok(!Object.hasOwn(action, 'textPlanId'));
  }
  const emitter = actions[1];
  assert.ok(emitter.kind === 'visual' && emitter.content === 'particles');
  assert.equal(emitter.particleCount, 48);
});

test('同一蓝图两次调用按实参生成演出，和剧情直放共享文字计划，玩家初始瞬显仍可调速', () => {
  for (const [secondText, secondSize] of [['灯火', 60], ['灯火', 84], ['潮声渐远', 60]] as const) {
    const project = createProject();
    project.schemaVersion = latestProjectFormat;
    project.playerDefaults = { textSpeed: 0 };
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    const caption = createMediaVisual('text', '灯火', { instanceId: 'caption', duration: 5, textMotion: { speed: 'player' } });
    const graph = blueprintFromPerformance(project, [caption], '显示字幕');
    const fields = performanceInputs(graph);
    exposePerformanceInputs(graph, ['object_text', 'object_fontSize'].map(pin => fields.find(field => field.pinId === pin)!));
    project.blueprints.push(graph);
    const [textInput, sizeInput] = graph.exposedInputs;
    const call = { kind: 'blueprint' as const, blueprintId: graph.id };
    const inputs = { [textInput.id]: secondText, [sizeInput.id]: secondSize };
    passage.lines = [
      { id: 'first', text: '灯亮了。', actions: [call] },
      { id: 'second', text: '又亮了一次。', actions: [{ ...call, inputs }, { ...caption, instanceId: 'direct' }] },
    ];
    const { book, diagnostics } = compile(project);
    assert.deepEqual(diagnostics, []);
    assert.equal(book.preferences.textSpeed, 0);
    const [first, second] = book.nodes[passage.id]!.lines!;
    const [repeat, direct] = second.actions;
    assert.ok(first.actions[0].kind === 'blueprint' && repeat.kind === 'blueprint' && direct.kind === 'visual');
    assert.deepEqual([first.actions[0].blueprintId, repeat.blueprintId, repeat.inputs], [graph.id, graph.id, inputs]);
    const effect = book.programs[graph.id].blocks.flatMap(block => block.statements).find(step => step.kind === 'effect');
    assert.ok(effect && effect.effectId === 'savedAction');
    const handle = effect.args[0];
    assert.ok(handle.kind === 'const' && typeof handle.value === 'string');
    const variants = book.stageActions[handle.value];
    const sameText = secondText === caption.text;
    assert.equal(variants.length, sameText && secondSize === caption.fontSize ? 1 : 2);
    assert.ok(book.stageText);
    assert.equal(Object.keys(book.stageText).length, sameText ? 1 : 2);
    const directId = textPlanId(direct);
    for (const [index, { action, values }] of variants.entries()) {
      assert.ok(action.kind === 'visual');
      const expectedText = index === 0 ? caption.text : secondText;
      assert.equal(values.object_text, expectedText);
      assert.equal(action.text, expectedText);
      assert.equal(action.fontSize, index === 0 ? caption.fontSize : secondSize);
      const identity = textPlanId(action);
      assert.equal(identity === directId, expectedText === caption.text);
      const plan: (typeof book.stageText)[string] = book.stageText[identity];
      assert.equal(plan.text, expectedText);
      assert.equal(plan.playerTiming?.speed, 1);
      assert.deepEqual(plan.textMotion.starts, expectedText === caption.text ? [1, 2] : [1, 2, 3, 4]);
    }
  }
});

test('极端字速、入退场变换及持续频率逐行报告原因，蓝图错误带名称，失败动作不登记文字计划', () => {
  const project = createProject();
  project.schemaVersion = latestProjectFormat;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const cases: [string, TextMotion, RegExp][] = [
    ['slow', { speed: 'cps', cps: Number.MIN_VALUE }, /舞台文字演出时长.*超出.*显示速度/],
    ['long', { entrance: 'fade', entranceTime: Number.MAX_VALUE }, /舞台文字演出时长.*超出/],
    ['shift', { entrance: 'drop', entranceAnimation: { x: 2 ** 23 + 1 } }, /文字动画.*超出.*位移/],
    ['scale', { entrance: 'zoom', entranceAnimation: { scale: 4097 } }, /文字动画.*超出.*缩放/],
    ['spin', { exit: 'flip', exitAnimation: { rotation: Number.MAX_VALUE } }, /文字动画.*超出.*旋转/],
    ['wave', { speed: 'instant', loop: 'wave', loopSpeed: Number.MAX_VALUE }, /文字动画.*超出.*频率/],
  ];
  passage.lines = cases.map(([id, textMotion]) => ({ id, text: '异常字幕', actions: [
    createMediaVisual('text', '灯火', { instanceId: 'caption_' + id, duration: 3, textMotion }),
  ] }));
  const child = createMediaVisual('text', '灯火', { instanceId: 'child', duration: 2,
    textMotion: { loop: 'shake', loopStrength: Number.MAX_VALUE } });
  const graph = blueprintFromPerformance(project, [{ ...createVisualObject('group'), children: [child] }], '抖动字幕');
  project.blueprints.push(graph);
  passage.lines.push({ id: 'saved', text: '调用字幕。', actions: [{ kind: 'blueprint', blueprintId: graph.id }] });
  const { book, diagnostics } = compile(project);
  assert.equal(diagnostics.length, cases.length + 1);
  for (const [id, , pattern] of cases) {
    const issue = diagnostics.find(item => item.lineId === id);
    assert.ok(issue && issue.nodeId === passage.id && issue.severity === 'error', id);
    assert.match(issue.message, pattern);
  }
  const saved = diagnostics.find(item => item.lineId === 'saved');
  assert.ok(saved && saved.nodeId === passage.id);
  assert.match(saved.message, /蓝图「抖动字幕」.*文字动画.*超出/);
  assert.ok(book.nodes[passage.id]!.lines!.slice(0, cases.length).every(line => !line.actions.length));
  assert.deepEqual(Object.values(book.stageActions).flat(), []);
  assert.ok(!Object.hasOwn(book, 'stageText'));
});
