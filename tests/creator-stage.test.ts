import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultShowCharacter } from '../src/core/character-presets';
import {
  addCreatorCharacter, addCreatorFirstExpression, creatorActor, creatorPortrait, removeCreatorPortrait,
  setCreatorCamera, setCreatorEntrance, setCreatorExpression, setCreatorLifetime, setCreatorPosition, setCreatorSpeaker, showCreatorSpeaker,
} from '../src/core/creator-stage';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { linePlaybackPlan, linePreviewSnapshot, type PreviewSelection } from '../src/core/line-preview';
import { createProject, projectSchema, type StageAction, type StoryLine } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';
import { moveStageActor } from '../src/core/stage-edit';
import { applyTextScript, projectToText } from '../src/core/text-script';

function fixture() {
  const project = createProject();
  project.assets.push({ id: 'picture', kind: 'image', name: '小满', path: 'picture.png', category: 'other' },
    { id: 'voice', kind: 'audio', name: '配音', path: 'voice.wav' });
  project.characters.push({ id: 'hero', name: '小满', color: '#287b6d', defaultExpressionId: 'smile', defaultDisplayPresetId: 'left',
    expressions: [{ id: 'normal', name: '平静', assetId: 'picture' }, { id: 'smile', name: '微笑', assetId: 'picture' }] },
    { id: 'guest', name: '来客', color: '#abcdef', expressions: [{ id: 'happy', name: '微笑', assetId: 'picture' }] });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '前一句';
  const line: StoryLine = { id: 'current', text: '这一句', actions: [] };
  passage.lines.push(line);
  return { project, passage, line, selection: { nodeId: passage.id, lineId: line.id } };
}

test('全部写操作均须命中同一段落和台词，不回退到第一句或纯演出', () => {
  const { project, passage, selection } = fixture();
  passage.lines.push({ id: 'silent', silent: true, text: '', actions: [] });
  const before = structuredClone(project);
  const edits: ((target: PreviewSelection) => void)[] = [
    target => setCreatorSpeaker(project, target, 'hero'),
    target => showCreatorSpeaker(project, target, 'hero'),
    target => addCreatorCharacter(project, target, '夏至', 'picture'),
    target => addCreatorFirstExpression(project, target, 'hero', 'picture'),
    target => setCreatorExpression(project, target, 'normal'),
    target => setCreatorPosition(project, target, 'left'),
    target => setCreatorLifetime(project, target, 'persistent'),
    target => removeCreatorPortrait(project, target),
    target => setCreatorEntrance(project, target, 'move'),
    target => setCreatorCamera(project, target, 1.15),
  ];
  for (const target of [{ ...selection, nodeId: project.entryId }, { ...selection, lineId: 'missing' }, { ...selection, lineId: 'silent' }]) {
    for (const edit of edits) assert.throws(() => edit(target), /对白|台词/);
  }
  assert.deepEqual(project, before);
});

test('选角不自动上场，只清理跟随说话人且已不适用的表情，保留同名表情和手动动作', () => {
  const { project, line, selection } = fixture();
  setCreatorSpeaker(project, selection, 'hero');
  assert.equal(line.speakerId, 'hero');
  assert.equal(line.actions.length, 0);
  const manual = defaultShowCharacter({ characterId: 'hero', expressionId: 'normal' });
  line.actions.push(defaultShowCharacter({ expressionId: 'normal' }), defaultShowCharacter({ expressionId: '微笑', instanceId: '2' }), manual);
  const before = structuredClone(line);
  assert.throws(() => setCreatorSpeaker(project, selection, 'missing'), /角色/);
  assert.deepEqual(line, before);
  setCreatorSpeaker(project, selection, 'guest');
  assert.deepEqual(line.actions, [defaultShowCharacter(), before.actions[1], before.actions[2]]);
  setCreatorSpeaker(project, selection);
  assert.equal(line.speakerId, undefined);
  assert.equal(creatorPortrait(line), undefined);
  assert.deepEqual(manual, before.actions[2]);
});

test('上场复用跟随动作和继承的默认表情、站位，也识别已有的指定角色', () => {
  const { project, line, selection } = fixture();
  project.characters.push({ id: 'child', name: '幼年小满', color: '#ffffff', baseCharacterId: 'hero', expressions: [] });
  line.actions.push({ kind: 'startDialogue' });
  showCreatorSpeaker(project, selection, 'hero');
  showCreatorSpeaker(project, selection, 'child');
  assert.deepEqual(line.actions, [defaultShowCharacter(), { kind: 'startDialogue' }]);
  const actor = linePreviewSnapshot(project, selection).after.actors.get('child');
  assert.equal(actor?.expressionId, 'smile');
  assert.equal(actor?.x, .25);
  const manual = defaultShowCharacter({ characterId: 'guest', expressionId: 'happy', presetId: 'right' });
  line.actions = [manual];
  assert.equal(creatorPortrait(line), undefined);
  showCreatorSpeaker(project, selection, 'guest');
  assert.equal(creatorPortrait(line), manual);
  assert.equal(line.actions.length, 1);
});

test('用未分类图片创建角色，提交、模型解析和剧本文本往返后仍能预览立绘与镜头', () => {
  const { project, passage, line, selection } = fixture();
  const edited = mutateProject(project, draft => {
    addCreatorCharacter(draft, selection, '  夏至  ', 'picture');
    setCreatorEntrance(draft, selection, 'move');
    setCreatorCamera(draft, selection, 1.15);
  });
  assert.equal(line.speakerId, undefined);
  assert.equal(project.characters.length, 2);
  const created = edited.characters[2];
  assert.equal(created.name, '夏至');
  assert.equal(created.defaultExpressionId, created.expressions[0].id);
  assert.equal(created.expressions[0].assetId, 'picture');
  assert.deepEqual(edited.assets, project.assets);
  const restored = applyTextScript(projectSchema.parse(edited), projectToText(edited));
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  const snapshot = linePreviewSnapshot(restored.project, selection);
  assert.ok(snapshot.line);
  assert.equal(snapshot.line.speakerId, created.id);
  assert.equal(snapshot.after.actors.get(created.id)?.expressionId, created.defaultExpressionId);
  assert.equal(snapshot.after.camera.zoom, 1.15);
  assert.equal(creatorPortrait(snapshot.line)?.actorTransitions?.enter?.mode, 'move');
  assert.deepEqual(linePreviewSnapshot(edited, { ...selection, lineId: passage.lines[0].id }).line, passage.lines[0]);
});

test('重名、空名、图片不可用或角色没有立绘时不留下部分修改', () => {
  const { project, selection } = fixture();
  project.characters.push({ id: 'empty', name: '无立绘', color: '#ffffff', expressions: [] });
  const before = structuredClone(project);
  for (const name of ['  ', ' 小满 ']) assert.throws(() => addCreatorCharacter(project, selection, name, 'picture'), /角色/);
  for (const assetId of ['missing', 'voice']) assert.throws(() => addCreatorCharacter(project, selection, '夏至', assetId), /图片/);
  for (const characterId of ['missing', 'empty']) assert.throws(() => showCreatorSpeaker(project, selection, characterId), /角色|立绘/);
  assert.throws(() => setCreatorEntrance(project, selection, 'move'), /立绘/);
  assert.deepEqual(project, before);
});

test('换角时跟随动作可回到默认表情，手动指定的失效表情不自动改写', () => {
  const { project, line, selection } = fixture();
  line.speakerId = 'hero';
  line.actions.push(defaultShowCharacter({ expressionId: 'normal' }));
  showCreatorSpeaker(project, selection, 'guest');
  assert.deepEqual(line.actions, [defaultShowCharacter()]);
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('guest')?.expressionId, 'happy');
  line.actions = [defaultShowCharacter({ characterId: 'hero', expressionId: 'missing' })];
  const before = structuredClone(line);
  assert.throws(() => showCreatorSpeaker(project, selection, 'hero'), /表情.*显示角色/);
  assert.deepEqual(line, before);
});

test('首张立绘沿用当前说话人，只安排本句，提交和文本往返后仍跟随默认表情', () => {
  const { project, passage, line, selection } = fixture();
  const speaker = { id: 'newcomer', name: '夏至', color: '#339966', expressions: [], defaultDisplayPresetId: 'right' };
  project.characters.push(speaker);
  passage.lines[0].speakerId = speaker.id;
  line.speakerId = speaker.id;
  line.actions.push({ kind: 'pause', seconds: .2 }, { kind: 'startDialogue' });
  const before = structuredClone(project);
  assert.equal(creatorActor(project, line).kind, 'first');
  const edited = mutateProject(project, draft => addCreatorFirstExpression(draft, selection, speaker.id, 'picture'));
  assert.deepEqual(project, before);
  assert.deepEqual(edited.assets, project.assets);
  assert.equal(edited.characters.length, project.characters.length);
  const character = edited.characters[2];
  assert.ok(character.defaultExpressionId);
  assert.deepEqual(character, { ...speaker, defaultExpressionId: character.defaultExpressionId,
    expressions: [{ id: character.defaultExpressionId, name: '默认', assetId: 'picture' }] });
  const restored = applyTextScript(projectSchema.parse(edited), projectToText(edited));
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  const snapshot = linePreviewSnapshot(restored.project, selection);
  assert.equal(snapshot.line?.speakerId, speaker.id);
  assert.deepEqual(snapshot.line?.actions, [line.actions[0], defaultShowCharacter(), line.actions[1]]);
  assert.equal(snapshot.after.actors.get(speaker.id)?.expressionId, character.defaultExpressionId);
  assert.equal(snapshot.after.actors.get(speaker.id)?.x, .75);
  assert.deepEqual(linePreviewSnapshot(restored.project, { ...selection, lineId: passage.lines[0].id }).line?.actions, []);
  const saved = structuredClone(edited);
  assert.throws(() => addCreatorFirstExpression(edited, selection, speaker.id, 'picture'), /首张立绘/);
  assert.deepEqual(edited, saved);
});

test('首张立绘复用已有的简单空表情指令，不改指定目标、站位和时长', () => {
  const { project, line, selection } = fixture();
  line.speakerId = 'empty';
  project.characters.push({ id: 'empty', name: '新角色', color: '#123456', expressions: [] });
  line.actions.push(defaultShowCharacter({ characterId: 'empty', presetId: 'right', duration: .8, lifetime: 'persistent', wait: false }));
  const before = structuredClone(line);
  addCreatorFirstExpression(project, selection, 'empty', 'picture');
  assert.deepEqual(line, before);
  assert.equal(creatorActor(project, line).kind, 'show');
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('empty')?.expressionId, project.characters[2].defaultExpressionId);
});

test('首张立绘拒绝换人、已有或继承的表情、失效引用、复杂演出和错误素材，保持原工程', () => {
  const { project, line, selection } = fixture();
  const speaker = { id: 'empty', name: '新角色', color: '#123456', expressions: [] };
  project.characters.push(speaker, { ...speaker, id: 'another', name: '另一位', expressions: [] });
  const reject = (expectedId = 'empty', assetId = 'picture') => {
    const before = structuredClone(project);
    assert.throws(() => addCreatorFirstExpression(project, selection, expectedId, assetId), /说话人|立绘|表情|演出指令/);
    assert.deepEqual(project, before);
  };
  reject();
  line.speakerId = 'another';
  reject();
  line.speakerId = 'hero';
  reject('hero');
  line.speakerId = 'empty';
  reject('empty', 'voice');
  reject('empty', 'missing');
  for (const overrides of [{ baseCharacterId: 'hero' }, { baseCharacterId: 'another' }, { defaultExpressionId: 'missing' },
    { defaultFramingId: 'missing' }, { defaultDisplayPresetId: 'missing' }, { blueprintId: 'shared' }]) {
    project.characters[2] = { ...speaker, ...overrides };
    assert.notEqual(creatorActor(project, line).kind, 'first');
    reject();
  }
  project.characters[2] = speaker;
  const cases: StageAction[][] = [
    [defaultShowCharacter({ characterId: 'hero' })], [defaultShowCharacter({ expressionId: 'invalid' })],
    [defaultShowCharacter({ instanceId: '2' })], [defaultShowCharacter(), defaultShowCharacter()],
    [{ kind: 'blueprint', blueprintId: 'shared' }], [createLinePerformance()],
  ];
  for (const actions of cases) {
    line.actions = actions;
    assert.notEqual(creatorActor(project, line).kind, 'first');
    reject();
  }
});

test('按稳定 ID 切换继承和同名立绘，切回跟随默认不会固化表情或改角色库', () => {
  const { project, line, selection } = fixture();
  project.assets.push({ id: 'alternate', name: '另一张立绘', kind: 'image', path: 'alternate.png' });
  project.characters.push({ id: 'child', name: '幼年小满', color: '#ffffff', baseCharacterId: 'hero',
    expressions: [{ id: 'other_smile', name: '微笑', assetId: 'alternate' }] });
  showCreatorSpeaker(project, selection, 'child');
  const before = structuredClone(project.characters);
  setCreatorExpression(project, selection, 'other_smile');
  const actor = creatorActor(project, line);
  assert.ok(actor.kind === 'show');
  assert.equal(actor.expression.assetId, 'alternate');
  assert.deepEqual(line.actions, [defaultShowCharacter({ expressionId: 'other_smile' })]);
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('child')?.expressionId, 'other_smile');
  setCreatorExpression(project, selection, 'normal');
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('child')?.expressionId, 'normal');
  setCreatorExpression(project, selection, '');
  assert.deepEqual(line.actions, [defaultShowCharacter()]);
  assert.deepEqual(project.characters, before);
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('child')?.expressionId, 'smile');
  project.characters[0].defaultExpressionId = 'normal';
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('child')?.expressionId, 'normal');
});

test('左中右使用角色预设而非硬编码坐标；站位不改构图、其他属性和动作顺序，拖动后仍可换表情', () => {
  const { project, line, selection } = fixture();
  project.characters[0].displayPresets = [{ id: 'left', name: '偏左', x: .17, y: 1, scale: 1, useDefaultFraming: true }];
  line.speakerId = 'hero';
  line.voiceId = 'voice';
  const show = defaultShowCharacter({ expressionId: '微笑', x: .41, y: .76, scale: 1.3, rotation: 12, layer: 22, framingId: 'full',
    duration: .65, wait: false, actorMotion: false, actorExitMotion: false, actorTransitions: { enter: { mode: 'none', duration: 0 } } });
  line.actions.push({ kind: 'background', assetId: 'picture', transition: 'none' }, show, { kind: 'startDialogue' });
  const before = structuredClone(line), characters = structuredClone(project.characters);
  for (const [presetId, expectedX] of [['right', .75], ['center', .5], ['left', .17], ['default', .17]] as const) {
    setCreatorPosition(project, selection, presetId);
    assert.deepEqual(line, { ...before, actions: [before.actions[0], { ...before.actions[1], presetId }, before.actions[2]] });
    assert.equal(linePreviewSnapshot(project, selection).after.actors.get('hero')?.x, expectedX);
  }
  moveStageActor(project, selection, 'hero', { x: .38, y: .94 });
  const manual = structuredClone(creatorPortrait(line)!);
  assert.equal(manual.presetId, undefined);
  setCreatorExpression(project, selection, 'normal');
  setCreatorLifetime(project, selection, 'persistent');
  assert.deepEqual(creatorPortrait(line), { ...manual, expressionId: 'normal', lifetime: 'persistent' });
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('hero')?.x, .38);
  setCreatorPosition(project, selection, 'right');
  assert.equal(linePreviewSnapshot(project, selection).after.actors.get('hero')?.x, .75);
  assert.deepEqual(project.characters, characters);
});

test('仅本句与持续显示的范围跨句、换景生效，表情与预设的引用通过文本往返', () => {
  const { project, passage, line, selection } = fixture();
  const next = { ...selection, lineId: 'next' };
  passage.lines.push({ id: next.lineId, text: '下一句', actions: [{ kind: 'background', assetId: 'picture', transition: 'none' }] });
  showCreatorSpeaker(project, selection, 'hero');
  setCreatorExpression(project, selection, 'normal');
  setCreatorPosition(project, selection, 'right');
  setCreatorLifetime(project, selection, 'persistent');
  const restored = applyTextScript(projectSchema.parse(project), projectToText(project));
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(linePreviewSnapshot(restored.project, selection).line?.actions, line.actions);
  const continued = linePreviewSnapshot(restored.project, next).after.actors.get('hero');
  assert.equal(continued?.expressionId, 'normal');
  assert.equal(continued?.x, .75);
  setCreatorLifetime(restored.project, selection, 'line');
  assert.equal(linePreviewSnapshot(restored.project, selection).after.actors.get('hero')?.lifetime, 'line');
  assert.equal(linePreviewSnapshot(restored.project, next).after.actors.has('hero'), false);
});

test('取消只删除本句的显示指令，不清署名、不追加隐藏，前文持续在场的角色恢复原表情', () => {
  const { project, passage, line, selection } = fixture();
  passage.lines[0].actions.push(defaultShowCharacter({ characterId: 'hero', expressionId: 'smile', lifetime: 'persistent' }));
  line.speakerId = 'hero';
  line.actions.push({ kind: 'sound', assetId: 'voice' }, { kind: 'startDialogue' });
  const original = structuredClone(project);
  showCreatorSpeaker(project, selection, 'hero');
  setCreatorExpression(project, selection, 'normal');
  setCreatorLifetime(project, selection, 'line');
  const updated = linePreviewSnapshot(project, selection).after.actors.get('hero');
  assert.equal(updated?.expressionId, 'normal');
  assert.equal(updated?.lifetime, 'persistent');
  const removed = mutateProject(project, draft => removeCreatorPortrait(draft, selection));
  assert.deepEqual(removed, original);
  assert.equal(linePreviewSnapshot(removed, selection).after.actors.get('hero')?.expressionId, 'smile');
  assert.throws(() => removeCreatorPortrait(removed, selection), /立绘/);
  assert.deepEqual(removed, original);
});

test('单条指定角色的显示可独立于说话人调整，旁白也不会被改成角色台词', () => {
  for (const speakerId of ['guest', undefined]) {
    const { project, line, selection } = fixture();
    if (speakerId) line.speakerId = speakerId;
    const before = structuredClone(line);
    const original = defaultShowCharacter({ characterId: 'hero', lifetime: undefined, presetId: undefined, x: .2, layer: 9 });
    line.actions.push({ ...original });
    assert.equal(creatorPortrait(line), undefined);
    assert.equal(creatorActor(project, line).kind, 'show');
    setCreatorExpression(project, selection, 'normal');
    assert.deepEqual(line.actions, [{ ...original, expressionId: 'normal' }]);
    setCreatorLifetime(project, selection, 'line');
    setCreatorPosition(project, selection, 'center');
    setCreatorEntrance(project, selection, 'move');
    assert.equal(line.speakerId, speakerId);
    assert.equal(linePreviewSnapshot(project, selection).after.actors.get('hero')?.expressionId, 'normal');
    removeCreatorPortrait(project, selection);
    assert.deepEqual(line, before);
  }
});

test('只覆盖入场阶段，保留更新和离场规则，实际播放时长遵循引擎默认值', () => {
  const { project, line, selection } = fixture();
  const phases = { expression: { mode: 'fade', duration: 1 }, exit: { mode: 'move', duration: .8 } } as const;
  line.speakerId = 'hero';
  line.actions.push(defaultShowCharacter({ actorTransitions: { ...phases } }));
  for (const mode of ['none', 'dissolve', 'move'] as const) {
    setCreatorEntrance(project, selection, mode);
    const rules = creatorPortrait(line)?.actorTransitions;
    assert.equal(rules?.enter?.mode, mode);
    assert.deepEqual(rules?.expression, phases.expression);
    assert.deepEqual(rules?.exit, phases.exit);
    const snapshot = linePreviewSnapshot(project, selection);
    const plan = linePlaybackPlan(snapshot.before, snapshot.actions, project);
    assert.equal(plan.steps[0].duration, mode === 'none' ? 0 : 500);
  }
});

test('沿用角色入场动画时不能快捷覆盖，显式停用动画的本句可以独立调整过渡', () => {
  const { project, line, selection } = fixture();
  project.characters[0].actorMotions = [{ id: 'custom', name: '靠近', phase: 'enter', amount: 1, duration: .5, curves: {} }];
  project.characters[0].defaultActorMotions = { enter: { id: 'custom' } };
  line.speakerId = 'hero';
  line.actions.push(defaultShowCharacter());
  const before = structuredClone(project);
  assert.throws(() => setCreatorEntrance(project, selection, 'move'), /演出指令/);
  assert.deepEqual(project, before);
  line.actions = [defaultShowCharacter({ actorMotion: false })];
  setCreatorEntrance(project, selection, 'move');
  assert.equal(creatorPortrait(line)?.actorTransitions?.enter?.mode, 'move');
  assert.equal(creatorPortrait(line)?.actorMotion, false);
  assert.deepEqual(project.characters, before.characters);
});

test('快捷操作不隐式上场，不接受其他角色的表情、名称、错类型图片或预设外参数', () => {
  const { project, line, selection } = fixture();
  line.speakerId = 'hero';
  assert.throws(() => setCreatorExpression(project, selection, 'normal'), /立绘/);
  assert.throws(() => setCreatorPosition(project, selection, 'left'), /立绘/);
  assert.throws(() => setCreatorLifetime(project, selection, 'persistent'), /立绘/);
  assert.equal(line.actions.length, 0);
  project.characters[0].expressions.push({ id: 'gone', name: '丢失', assetId: 'missing' }, { id: 'wrong', name: '音频', assetId: 'voice' });
  line.actions.push(defaultShowCharacter({ expressionId: 'normal' }));
  project.characters[0].defaultExpressionId = 'gone';
  const before = structuredClone(project);
  for (const id of ['happy', '微笑', 'missing', 'gone', 'wrong', '']) {
    assert.throws(() => setCreatorExpression(project, selection, id), /表情|图片/);
  }
  assert.throws(() => setCreatorPosition(project, selection, 'far_left'), /站位/);
  assert.throws(() => setCreatorLifetime(project, selection, 'scene' as 'line'), /持续显示/);
  assert.deepEqual(project, before);
});

test('目标失效时保留原始引用；切换说话人不会把自定义站位、构图带到没有该预设的角色', () => {
  const { project, line, selection } = fixture();
  line.speakerId = 'hero';
  for (const invalid of [{ characterId: 'missing' }, { expressionId: 'missing' }, { presetId: 'missing' }, { framingId: 'missing' }]) {
    line.actions = [defaultShowCharacter(invalid)];
    const before = structuredClone(project);
    assert.equal(creatorActor(project, line).kind, 'blocked');
    assert.throws(() => setCreatorExpression(project, selection, 'normal'), /表情|站位|构图/);
    assert.throws(() => removeCreatorPortrait(project, selection), /表情|站位|构图/);
    assert.deepEqual(project, before);
  }
  project.characters[0].displayPresets = [{ id: 'far_left', name: '远左', x: .1, y: 1, scale: 1, useDefaultFraming: true }];
  project.characters[0].framingPresets = [{ id: 'portrait', name: '特写', top: 0, bottom: 2 }];
  for (const placement of [{ presetId: 'far_left' }, { framingId: 'portrait' }]) {
    line.actions = [defaultShowCharacter(placement)];
    const before = structuredClone(project);
    assert.throws(() => showCreatorSpeaker(project, selection, 'guest'), /站位|构图/);
    assert.throws(() => addCreatorCharacter(project, selection, '夏至', 'picture'), /站位|构图/);
    assert.deepEqual(project, before);
  }
});

test('多目标与复杂立绘在渲染时只返回空，快速编辑明确拒绝且不增添角色', () => {
  const { project, selection, line } = fixture();
  line.speakerId = 'hero';
  const offsets = { x: [{ at: 0, value: .1, easing: 'linear' as const }] };
  const cases: StageAction[][] = [
    [defaultShowCharacter(), defaultShowCharacter({ characterId: 'hero' })],
    [defaultShowCharacter(), defaultShowCharacter({ characterId: 'guest' })],
    [defaultShowCharacter({ instanceId: '2' })],
    [defaultShowCharacter({ instanceId: 'named' })],
    [defaultShowCharacter({ actorMotion: { id: 'custom' } })],
    [defaultShowCharacter({ actorExitMotion: { id: 'custom' } })],
    [defaultShowCharacter({ moveOffsets: offsets })],
    [defaultShowCharacter({ afterOffsets: offsets })],
    [defaultShowCharacter(), createLinePerformance()],
    [{ kind: 'startDialogue' }, defaultShowCharacter()],
    [defaultShowCharacter(), { kind: 'effect', effectId: 'shared' }],
    [defaultShowCharacter(), { kind: 'characterFeature', characterId: 'hero', featureId: 'feature' }],
    [defaultShowCharacter(), { kind: 'playActorMotion', characterId: 'hero', motion: { source: 'preset', id: 'custom' }, wait: false }],
    [defaultShowCharacter(), { kind: 'animate', characterId: 'hero', wait: false, repeat: false,
      keyframes: [{ x: .6, y: 1, rotation: 0, scale: 1, opacity: 1, duration: 1, easing: 'linear' }] }],
    [defaultShowCharacter(), { kind: 'blueprint', blueprintId: 'shared' }],
    [defaultShowCharacter(), { kind: 'background', assetId: 'picture', transition: 'none' }],
    [defaultShowCharacter({ lifetime: 'persistent' }), { kind: 'background', assetId: 'picture', transition: 'none' }],
    [defaultShowCharacter(), { kind: 'hide', characterId: 'hero', transition: 'none' }],
  ];
  for (const actions of cases) {
    line.actions = actions;
    const before = structuredClone(project);
    assert.equal(creatorPortrait(line), undefined);
    assert.equal(creatorActor(project, line).kind, 'blocked');
    assert.throws(() => setCreatorExpression(project, selection, 'normal'), /演出指令/);
    assert.throws(() => setCreatorPosition(project, selection, 'center'), /演出指令/);
    assert.throws(() => setCreatorLifetime(project, selection, 'line'), /演出指令/);
    assert.throws(() => removeCreatorPortrait(project, selection), /演出指令/);
    assert.throws(() => setCreatorEntrance(project, selection, 'move'), /演出指令/);
    assert.throws(() => showCreatorSpeaker(project, selection, 'hero'), /演出指令/);
    assert.throws(() => addCreatorCharacter(project, selection, '夏至', 'picture'), /演出指令/);
    assert.deepEqual(project, before);
  }
});

test('镜头推近和复位原位替换，保留本句其他动作，拒绝预设外的缩放', () => {
  const { project, line, selection } = fixture();
  line.actions.push({ kind: 'pause', seconds: .2 }, { kind: 'startDialogue' });
  for (const zoom of [1.15, 1.3, 1]) {
    setCreatorCamera(project, selection, zoom);
    assert.deepEqual(line.actions, [{ kind: 'pause', seconds: .2 },
      { kind: 'camera', x: 0, y: 0, zoom, rotation: 0, duration: .5, easing: 'ease', wait: true }, { kind: 'startDialogue' }]);
  }
  const before = structuredClone(line);
  for (const zoom of [0, 1.2, NaN, Infinity]) assert.throws(() => setCreatorCamera(project, selection, zoom), /缩放/);
  assert.deepEqual(line, before);
});

test('快捷推近不重置已有的构图、旋转、时长和等待方式', () => {
  const { project, line, selection } = fixture();
  const original = { kind: 'camera', x: .1, y: -.12, zoom: 1.05, rotation: 12, duration: 2, easing: 'linear', wait: false } as const;
  line.actions.push({ ...original });
  setCreatorCamera(project, selection, 1.15);
  assert.deepEqual(line.actions, [{ ...original, zoom: 1.15 }]);
});

test('不改写关键帧、多镜头、时间轴或共享演出，也不在其后追加覆盖动作', () => {
  const { project, line, selection } = fixture();
  const camera = { kind: 'camera', x: 0, y: 0, zoom: 1.4, rotation: 0, duration: 2, easing: 'linear', wait: false } as const;
  const sheet = createLinePerformance();
  putLineCue(sheet, addLineTrack(sheet, 'command').id, 0, camera);
  project.effects.push({ id: 'shared', name: '共享镜头', commands: [], actions: [camera] });
  const cases: StageAction[][] = [
    [{ ...camera, curves: { zoom: [{ at: 1, value: 1.2, easing: 'ease' }] } }],
    [camera, { ...camera, zoom: 1 }], [sheet], [{ kind: 'effect', effectId: 'shared' }, camera],
    [{ kind: 'blueprint', blueprintId: 'shared' }], [{ kind: 'characterFeature', characterId: 'hero', featureId: 'shared' }],
  ];
  for (const actions of cases) {
    line.actions = actions;
    const before = structuredClone(project);
    assert.throws(() => setCreatorCamera(project, selection, 1), /演出指令/);
    assert.deepEqual(project, before);
  }
});
