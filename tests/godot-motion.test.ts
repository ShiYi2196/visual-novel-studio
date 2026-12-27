import assert from 'node:assert/strict';
import test from 'node:test';
import { previewActorMotions, resolvePreviewActorMotions } from '../src/core/actor-motion';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { defaultShowCharacter } from '../src/core/character-presets';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { createProject, projectSchema, type ActorMotionDefinition, type StageAction } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { prepareBlueprintAction } from '../src/runtime/godot-blueprint-actions';
import { stageTextLibrary } from '../src/runtime/godot-text-motion';
import { compileGodotStory } from '../src/runtime/godot-story';
import { actorMotionCompositionFixture, compositionShow } from './fixtures/actor-motion-composition';

test('直接剧情跟随旁白和无立绘发言人时跳过显示，保留后续动作和继承的立绘', () => {
  const { project, passage } = fixture();
  project.characters.push({ id: 'guest', name: '过客', color: '#ffffff', expressions: [] });
  passage.lines = [
    { id: 'narration', text: '风停了。', actions: [defaultShowCharacter()] },
    { id: 'voice', speakerId: 'guest', text: '请进。', actions: [defaultShowCharacter(), { kind: 'pause', seconds: .5 }] },
    { id: 'portrait', speakerId: 'hero', text: '我来了。', actions: [defaultShowCharacter({ expressionId: '微笑' })] },
  ];
  const { book, diagnostics } = compileGodotStory(project, {}, 'follow-speaker');
  assert.deepEqual(diagnostics, []);
  const lines = book.nodes[passage.id]!.lines!;
  assert.deepEqual(lines.map(line => line.actions.map(action => action.kind)), [[], ['pause'], ['show']]);
  const show = lines[2].actions[0];
  assert.ok(show.kind === 'show' && show.followSpeaker && show.actor.expressionId === 'smile');
});

const actor = { characterId: 'hero', instanceId: '2' };
const actorId = 'stage:actor:actor-number:hero:2';
const curves: ActorMotionDefinition['curves'] = { x: [{ at: 0, value: .1, mode: 'add', easing: 'linear' },
  { at: 1, value: .6, mode: 'fixed', easing: 'outquad' }] };
const pose = { x: .6, y: .9, scale: 1, rotation: 10, opacity: 1, easing: 'easeout' as const, duration: .25 };
const camera = { kind: 'camera', x: .2, y: -.1, zoom: 1.1, rotation: 15, easing: 'easein', duration: .25, wait: true } as const;

function fixture(...actions: StageAction[]) {
  const project = createProject('Godot 角色和镜头');
  project.schemaVersion = latestProjectFormat;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.assets.push({ id: 'portrait', kind: 'image', name: '立绘', path: 'assets/portrait.png', width: 400, height: 800,
    visibleBounds: { x: 10, y: 20, width: 380, height: 760 } });
  project.characters.push({ id: 'hero', name: '小满', color: '#123456', baseCharacterId: 'base', expressions: [] },
    { id: 'base', name: '基础角色', color: '#123456', expressions: [{ id: 'smile', name: '微笑', assetId: 'portrait' }],
      actorMotions: [{ id: 'step', name: '迈步', phase: 'any', duration: .8, amount: 2, curves }],
      defaultActorMotions: { enter: { id: 'step', blend: 'after' }, exit: { id: 'step', duration: .25, amount: .5, blend: 'parallel' } } });
  passage.lines = [{ id: 'first', speakerId: 'hero', text: '走吧。', actions }];
  return { project, passage, hero: project.characters[0], base: project.characters[1] };
}

function compiled({ project, passage }: ReturnType<typeof fixture>) {
  ensureAssetAssignments(project);
  assert.deepEqual(validateProject(projectSchema.parse(project)).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'motion');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, original);
  return book.nodes[passage.id]!.lines![0].actions;
}

function composition(): ActorMotionDefinition {
  return { id: 'sequence', name: '连续迈步', phase: 'any', duration: 2, amount: 3, curves: {}, composition: {
    ownerTrackId: 'owner', sheet: { kind: 'linePerformance', id: 'sheet', name: '编排', waitForEnd: false,
      tracks: [{ id: 'owner', name: '当前角色', kind: 'actor', characterId: 'hero' }], cues: [
        { id: 'first_step', trackId: 'owner', at: 0, action: { kind: 'playActorMotion', characterId: 'hero', wait: false,
          motion: { source: 'inline', duration: .5, amount: .25, curves } } },
        { id: 'next_step', trackId: 'owner', at: 1, action: { kind: 'playActorMotion', characterId: 'hero', wait: false,
          motion: { source: 'preset', id: 'step' } } },
      ] } } };
}

test('Godot 显示说话人时解析继承动画，过渡、动作与后续偏移分别计时，不合成离场覆盖', () => {
  const show = defaultShowCharacter({ instanceId: 'left', lifetime: 'persistent', transition: 'move', duration: .3, wait: false,
    moveOffsets: { y: [{ at: 1, value: .1, easing: 'step' }] }, afterOffsets: { rotation: [{ at: 1.5, value: 5, easing: 'ease' }] } });
  const source = fixture(show);
  const [step] = compiled(source);
  assert.ok(step.kind === 'show');
  assert.equal(step.id, 'stage:actor:instance:left');
  assert.equal(step.actor.characterId, 'hero');
  assert.equal(step.actor.expressionId, 'smile');
  assert.equal(step.replayMotion, undefined);
  assert.equal(step.actor.assetId, 'portrait');
  assert.deepEqual(step.actor.bounds, source.project.assets[0].visibleBounds);
  assert.equal(step.actor.lifetime, 'persistent');
  assert.equal(step.duration, .3);
  assert.equal(step.wait, false);
  assert.deepEqual(step.rules?.enter, { mode: 'move', duration: .3 });
  assert.deepEqual(step.rules?.exit, { mode: 'dissolve', duration: .5 });
  assert.ok(!Object.hasOwn(step, 'exitRule'));
  assert.deepEqual(step.motion, { id: 'step', duration: .8, amount: 2, curves, blend: 'after' });
  assert.deepEqual(step.exitMotion, { id: 'step', duration: .25, amount: .5, curves, blend: 'parallel' });
  assert.deepEqual(step.moveOffsets, show.moveOffsets);
  assert.deepEqual(step.afterOffsets, show.afterOffsets);
  assert.equal(step.afterDuration, 1.5);
});

test('显示时的重播意图和过渡来自预演与 Godot 共用的解析规则，不改变动画定义', () => {
  const base = defaultShowCharacter({ ...actor, expressionId: 'smile' });
  const source = fixture(base, { ...base, actorMotion: { id: 'arrival' } },
    { ...base, actorMotion: { id: 'arrival', blend: 'skip' } }, { ...base, actorMotion: { id: 'step' } },
    { ...base, actorMotion: false }, { ...base, expressionId: 'thoughtful' });
  source.base.expressions.push({ id: 'thoughtful', name: '思考', assetId: 'portrait' });
  source.base.actorMotions!.push({ ...source.base.actorMotions![0], id: 'arrival', name: '入场', phase: 'enter' });
  const steps = compiled(source);
  const preview = expandPreviewActions(source.project, source.passage.lines[0].actions, previewActionContext(source.project));
  assert.equal(preview.length, 6);
  assert.equal(steps.length, preview.length);
  const expected = [false, false, true, true, false, false];
  for (const [index, step] of steps.entries()) {
    const action = preview[index];
    assert.ok(step.kind === 'show' && action.kind === 'show');
    assert.equal(step.actor.expressionId, action.expressionId);
    assert.equal(!!step.replayMotion, expected[index]);
    assert.equal(!!step.replayMotion, !!previewActorMotions(action)?.motion?.replay);
    assert.deepEqual(step.rules, action.actorTransitions);
  }
});

test('角色取消默认动画后再次解析同一预演动作会清除旧动画缓存', () => {
  const { project, base } = fixture();
  const action = defaultShowCharacter(actor);
  resolvePreviewActorMotions(project, action);
  assert.equal(previewActorMotions(action)?.motion?.id, 'step');
  delete base.defaultActorMotions;
  resolvePreviewActorMotions(project, action);
  assert.equal(previewActorMotions(action), undefined);
});

test('Godot 显式禁用不恢复角色默认，离场规则按指令、角色的顺序选取', () => {
  const disabled = defaultShowCharacter({ ...actor, lifetime: 'persistent', actorMotion: false, actorExitMotion: false });
  const [plain] = compiled(fixture(disabled));
  assert.ok(plain.kind === 'show');
  assert.equal(plain.rules, undefined);
  for (const field of ['motion', 'exitMotion', 'exitRule']) assert.ok(!Object.hasOwn(plain, field));
  const exit = { mode: 'none', duration: 0 } as const;
  const source = fixture(disabled, defaultShowCharacter({ ...actor, actorTransitions: { exit },
    actorMotion: { id: 'step', amount: 0, duration: 0 }, actorExitMotion: { id: 'step', duration: 2, blend: 'skip' } }));
  source.base.actorTransitions = { exit: { mode: 'move', duration: .75 } };
  const [inherited, explicit] = compiled(source);
  assert.ok(inherited.kind === 'show' && explicit.kind === 'show');
  assert.deepEqual(inherited.exitRule, source.base.actorTransitions.exit);
  assert.deepEqual(explicit.exitRule, exit);
  assert.deepEqual(explicit.motion, { id: 'step', duration: 0, amount: 0, curves });
  assert.deepEqual(explicit.exitMotion, { id: 'step', duration: 2, amount: 2, blend: 'skip', curves });
});

test('Godot 隐藏区分沿用上次显示、显式关闭与重新指定，预演缓存不改变基础过渡', () => {
  const hide = { kind: 'hide', ...actor, transition: 'none' } as const;
  const source = fixture(hide, { ...hide, actorMotion: false, duration: 0, wait: false },
    { ...hide, transition: 'fade', actorMotion: { id: 'step', duration: 2, blend: 'after' } });
  resolvePreviewActorMotions(source.project, hide);
  assert.deepEqual(compiled(source), [
    { kind: 'hide', id: actorId, transition: 'none', duration: 0, wait: true, inheritExit: true },
    { kind: 'hide', id: actorId, transition: 'none', duration: 0, wait: false, inheritExit: false, motion: false },
    { kind: 'hide', id: actorId, transition: 'fade', duration: 1, wait: true, inheritExit: false,
      motion: { id: 'step', duration: 2, amount: 2, curves, blend: 'after' } },
  ]);
});

test('Godot 关键帧与独立动作使用同一实例，循环不等待，预设和内联只保留播放字段', () => {
  const keyframes = [pose, { ...pose, duration: .5 }];
  const rotation = { rotation: [{ at: 1.5, value: 90, easing: 'outquad' as const }] };
  const animate = { kind: 'animate', ...actor, keyframes, repeat: false, wait: true } as const;
  const play = { kind: 'playActorMotion', ...actor, wait: true } as const;
  assert.deepEqual(compiled(fixture(animate, { ...animate, curves: rotation, repeat: true },
    { ...play, motion: { source: 'preset', id: 'step', amount: .5 } },
    { ...play, wait: false, motion: { source: 'inline', duration: 0, curves } })), [
    { kind: 'animate', id: actorId, duration: .75, wait: true, repeat: false, keyframes },
    { kind: 'animate', id: actorId, duration: 1.5, wait: false, repeat: true, keyframes, curves: rotation },
    { kind: 'playActorMotion', id: actorId, duration: .8, wait: true, motion: { id: 'step', duration: .8, amount: .5, curves } },
    { kind: 'playActorMotion', id: actorId, duration: 0, wait: false, motion: { id: '', duration: 0, amount: 1, curves } },
  ]);
});

test('Godot 组合保留按调用时长、幅度展开的自身片段，不泄露编排表或回放标记', () => {
  const source = fixture({ kind: 'playActorMotion', ...actor, wait: true, motion: { source: 'preset', id: 'sequence', duration: 4, amount: 2 } });
  source.hero.actorMotions = [composition()];
  assert.deepEqual(compiled(source), [{ kind: 'playActorMotion', id: actorId, duration: 4, wait: true,
    motion: { id: 'sequence', duration: 4, amount: 2, curves: {}, ownerClips: [
      { at: 0, clip: { duration: 1, amount: .5, curves } },
      { at: 2, clip: { duration: 1.6, amount: 4, curves } },
    ] } }]);
});

test('Godot 镜头分别保留曲线总时长与过渡时长，震屏的零值不被默认值覆盖', () => {
  const zoom = { zoom: [{ at: 2, value: 1.5, easing: 'outquad' as const }] };
  assert.deepEqual(compiled(fixture(camera, { ...camera, wait: false, curves: zoom },
    { kind: 'shake', direction: 'horizontal' }, { kind: 'shake', direction: 'vertical', amplitude: 0, duration: 0, wait: false })), [
    { ...camera, transitionDuration: .25 }, { ...camera, curves: zoom, wait: false, duration: 2, transitionDuration: .25 },
    { kind: 'shake', direction: 'horizontal', amplitude: 20, duration: .6, wait: true },
    { kind: 'shake', direction: 'vertical', amplitude: 0, duration: 0, wait: false },
  ]);
});

test('Godot 收集组合离场音效，禁用和未指定的隐藏不解析默认动画，缺失素材定位到实际调用行', () => {
  const { project, hero, passage } = fixture(defaultShowCharacter({ actorExitMotion: false }), { kind: 'hide', ...actor, transition: 'none' });
  const sequence = composition(), sheet = sequence.composition!.sheet;
  project.assets.push({ id: 'bell', name: '铃声', kind: 'audio', path: 'assets/bell.wav' });
  sheet.tracks.push({ id: 'sound_track', kind: 'sound', name: '音效' });
  sheet.cues.push({ id: 'bell_cue', trackId: 'sound_track', at: .5, action: { kind: 'sound', assetId: 'bell' } });
  hero.actorMotions = [sequence];
  hero.defaultActorMotions = { exit: { id: 'sequence' } };
  passage.lines.push({ id: 'exit', text: '离场。', actions: [defaultShowCharacter(actor)] });
  const { book, media, diagnostics: issues } = compileGodotStory(projectSchema.parse(project), {}, 'motion');
  assert.deepEqual(issues, []);
  const [step] = book.nodes[passage.id]!.lines![1].actions;
  assert.ok(step.kind === 'show');
  assert.deepEqual(step.exitMotion?.stageCues, [{ at: .5, action: { kind: 'sound', assetId: 'bell' } }]);
  assert.equal(media.get('bell')?.location.lineId, 'exit');
  project.assets = project.assets.filter(asset => asset.id !== 'bell');
  const { diagnostics } = compileGodotStory(projectSchema.parse(project), {}, 'motion');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].nodeId, passage.id);
  assert.equal(diagnostics[0].lineId, 'exit');
  assert.equal(diagnostics[0].assetId, 'bell');
});

function ensembleStory() {
  const { project, ensemble } = actorMotionCompositionFixture();
  const sheet = ensemble.composition!.sheet;
  project.assets.find(asset => asset.id === 'signal')!.path = 'signal.png';
  const bounds = { x: 10, y: 10, width: 60, height: 100 };
  project.assets.find(asset => asset.id === 'guest_image')!.visibleBounds = bounds;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const play = { kind: 'playActorMotion', characterId: 'hero', wait: true, motion: { source: 'preset', id: ensemble.id, duration: 8 } } as const;
  passage.lines = [{ id: 'arrival', text: '同行。', actions: [compositionShow('hero'), play] }];
  return { project, passage, play, bounds, sheet };
}

test('Godot 向普通剧情和保存演出蓝图交付相同的组合触发点，媒体预处理与角色实例、构图一致', () => {
  const { project, passage, play, bounds } = ensembleStory();
  const source = structuredClone(project);
  const { book, media, diagnostics } = compileGodotStory(project, {}, 'motion');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual([...media.keys()].sort(), ['bell', 'guest_image', 'hero_image', 'movie', 'signal']);
  assert.deepEqual(media.get('movie')?.location, { nodeId: passage.id, lineId: 'arrival' });
  const [, action] = book.nodes[passage.id]!.lines![0].actions;
  assert.ok(action.kind === 'playActorMotion');
  const cues = action.motion.stageCues!;
  assert.deepEqual(cues.map(cue => [cue.at, cue.action.kind]), [
    [.5, 'show'], [.8, 'visual'], [1.2, 'playActorMotion'], [2.6, 'audioClip'], [4.4, 'hideVisual'], [5.6, 'visual'],
  ]);
  const [show, image, move, clip, hide, movie] = cues.map(cue => cue.action);
  assert.ok(show.kind === 'show' && move.kind === 'playActorMotion');
  assert.equal(show.id, 'stage:actor:actor-number:guest:2');
  assert.equal(move.id, show.id);
  assert.deepEqual(show.actor.bounds, bounds);
  assert.equal(move.motion.duration, .6);
  assert.ok(image.kind === 'visual' && hide.kind === 'hideVisual');
  assert.equal(image.nodeCount, 1);
  assert.equal(image.instanceId, hide.instanceId);
  assert.equal(image.duration, 4.2);
  assert.ok(clip.kind === 'audioClip');
  assert.deepEqual([clip.offset, clip.duration, clip.fadeOut], [.1, .8, .1]);
  assert.ok(movie.kind === 'visual' && movie.content === 'video');
  assert.deepEqual([movie.assetId, movie.duration, movie.muted, movie.wait], ['movie', 1.8, true, false]);
  assert.notEqual(movie.instanceId, image.instanceId);
  const assets: string[] = [];
  const saved = prepareBlueprintAction(project, JSON.stringify(play), {}, undefined, { requireMedia: id => assets.push(id), stageText: stageTextLibrary() });
  assert.deepEqual(saved.action, action);
  assert.deepEqual(assets, ['guest_image', 'signal', 'bell', 'movie']);
  assert.deepEqual(project, source);
});

test('Godot 组合可以继续调用其他角色的组合，局部缩放继承一次，循环则定位到实际调用行', () => {
  const { project, passage, sheet } = ensembleStory();
  project.characters[1].actorMotions = [{ id: 'echo', name: '回应', phase: 'any', duration: 1, amount: 1, curves: {}, composition: {
    ownerTrackId: 'self', sheet: { kind: 'linePerformance', id: 'echo_sheet', name: '回应', waitForEnd: false,
      tracks: [{ id: 'self', name: '同行者', kind: 'actor', characterId: 'guest' }, { id: 'sound', name: '提示', kind: 'sound' }],
      cues: [{ id: 'echo_bell', trackId: 'sound', at: .25, action: { kind: 'sound', assetId: 'bell' } }] } } }];
  const nested = sheet.cues.find(cue => cue.id === 'guest_lean')!;
  assert.ok(nested.action.kind === 'playActorMotion');
  nested.action.motion = { source: 'preset', id: 'echo' };
  const compiled = compileGodotStory(project, {}, 'motion');
  assert.deepEqual(compiled.diagnostics, []);
  const [, action] = compiled.book.nodes[passage.id]!.lines![0].actions;
  assert.ok(action.kind === 'playActorMotion');
  const response = action.motion.stageCues![2].action;
  assert.ok(response.kind === 'playActorMotion');
  assert.deepEqual(response.motion.stageCues, [{ at: .5, action: { kind: 'sound', assetId: 'bell' } }]);
  const owner = sheet.cues.find(cue => cue.id === 'owner_continue')!;
  assert.ok(owner.action.kind === 'playActorMotion');
  owner.action.motion = { source: 'preset', id: 'ensemble' };
  const [issue] = compileGodotStory(project, {}, 'motion').diagnostics;
  assert.equal(issue.lineId, 'arrival');
  assert.match(issue.message, /动画循环调用/);
});

test('Godot 组合中未选择素材的视频定位到具体动画、时刻和调用位置，整条动画停止编译', () => {
  const { project, passage, sheet } = ensembleStory();
  const movie = sheet.cues.find(cue => cue.id === 'movie_start')!.action;
  assert.ok(movie.kind === 'visual' && movie.content === 'video');
  delete movie.assetId;
  const { diagnostics, book } = compileGodotStory(project, {}, 'motion');
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].nodeId, passage.id);
  assert.equal(diagnostics[0].lineId, 'arrival');
  assert.match(diagnostics[0].message, /ensemble.*5[.]6 秒.*视频.*尚未选择/);
  assert.deepEqual(book.nodes[passage.id]!.lines![0].actions.map(action => action.kind), ['show']);
});

test('Godot 拒绝失效引用、非法曲线和不可用时长，场景与各台词独立定位', () => {
  const cases: [StageAction, RegExp][] = [
    [defaultShowCharacter({ characterId: 'gone' }), /找不到要显示的角色或表情/],
    [defaultShowCharacter({ expressionId: 'gone' }), /找不到要显示的角色或表情/],
    [defaultShowCharacter({ actorMotion: { id: 'lost' } }), /入场动画不存在/],
    [defaultShowCharacter({ actorExitMotion: { id: 'lost' } }), /离场动画不存在/],
    [defaultShowCharacter({ actorExitMotion: { id: 'bad_curve' } }), /bad_curve.*曲线/],
    [{ kind: 'hide', ...actor, transition: 'none', actorMotion: { id: 'lost' } }, /离场动画不存在/],
    [{ kind: 'playActorMotion', ...actor, wait: false, motion: { source: 'preset', id: 'lost' } }, /动画不存在/],
    [{ kind: 'animate', characterId: 'gone', wait: false, repeat: false, keyframes: [pose] }, /角色.*不存在/],
    [{ kind: 'hide', ...actor, instanceId: '01', transition: 'none' }, /instanceId/],
    [defaultShowCharacter({ moveOffsets: { x: [{ at: 2, value: .2, easing: 'linear' }] } }), /曲线.*moveOffsets/],
    [defaultShowCharacter({ afterOffsets: { y: [{ at: -1, value: .2, easing: 'linear' }] } }), /曲线.*afterOffsets/],
    [{ kind: 'playActorMotion', ...actor, wait: false, motion: { source: 'inline', duration: 1, curves: { x: [] } } }, /曲线/],
    [{ kind: 'playActorMotion', ...actor, wait: false, motion: { source: 'inline', duration: 1, amount: Number.MAX_VALUE,
      curves: { x: [{ at: 1, value: 2, easing: 'linear' }] } } }, /曲线.*超出/],
    [{ kind: 'animate', ...actor, wait: true, repeat: true, keyframes: [{ ...pose, duration: 0 }] }, /循环动画/],
    [{ kind: 'animate', ...actor, wait: true, repeat: true, keyframes: [{ ...pose, duration: 0 }],
      curves: { x: [{ at: 1, value: .5, easing: 'linear' }] } }, /循环动画至少需要一个非零时长关键帧/],
    [{ ...camera, curves: { zoom: [{ at: .5, value: 0, easing: 'linear' }] } }, /缩放.*正数/],
    [{ ...camera, curves: { x: [{ at: 1, value: Infinity, easing: 'linear' }] } }, /曲线/],
    [{ kind: 'shake', direction: 'vertical', duration: -1 }, /震屏/],
  ];
  const { project, passage, hero } = fixture();
  hero.actorMotions = [{ id: 'bad_curve', name: '越界', phase: 'exit', duration: 1, amount: 1,
    curves: { x: [{ at: 1.1, value: .1, easing: 'linear' }] } }];
  project.scenes[0].entryActions = [{ ...camera, zoom: 0 }];
  passage.lines = cases.map(([action], index) => ({ id: `line_${index}`, text: '无效演出', speakerId: 'hero', actions: [action] }));
  const { diagnostics } = compileGodotStory(project, {}, 'motion');
  assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && !issue.lineId && /缩放.*正数/.test(issue.message)));
  for (const [index, [, pattern]] of cases.entries()) {
    assert.ok(diagnostics.some(issue => issue.nodeId === passage.id && issue.lineId === `line_${index}` && pattern.test(issue.message)), String(pattern));
  }
});
