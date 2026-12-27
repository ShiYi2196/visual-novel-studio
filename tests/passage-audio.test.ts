import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAudioClip } from '../src/core/audio-clip';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { changePassageAudio, passageAudio, passageMusicTracks, type PassageAudioChange } from '../src/core/passage-audio';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { applyTextScript, projectToText } from '../src/core/text-script';

function setup() {
  const project = createProject();
  for (const id of ['rain', 'wind', 'footstep', 'words']) project.assets.push({ id, kind: 'audio', name: id, path: id + '.wav' });
  project.assets.push({ id: 'pic', name: '图', path: 'pic.png', kind: 'image' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line = passage.lines[0];
  line.text = '你听。';
  passage.lines.push({ id: 'next_line', actions: [], text: '雨停了。' });
  const selection = { nodeId: passage.id, lineId: line.id };
  const edit = (change: PassageAudioChange) => changePassageAudio(project, selection, change);
  return { project, line, passage, selection, edit };
}

test('声音快捷操作保持音轨、配音与音效职责分离，插在显式对白开始之前，修改音频保留淡入与循环', () => {
  const { project, line, edit } = setup();
  const other: StageAction = { kind: 'music', assetId: 'wind', loop: true, track: 2, fade: 1 };
  line.actions.push(other, { kind: 'startDialogue' }, { kind: 'pause', seconds: .3 });
  edit({ kind: 'music', assetId: 'wind' });
  edit({ kind: 'fade', seconds: 2 });
  edit({ kind: 'loop', value: false });
  edit({ kind: 'music', assetId: 'rain' });
  edit({ kind: 'sound', assetId: 'wind' });
  edit({ kind: 'sound', assetId: 'footstep' });
  edit({ kind: 'voice', assetId: 'words' });
  assert.deepEqual(line.actions, [other, { kind: 'music', assetId: 'rain', loop: false, fade: 2 },
    { kind: 'sound', assetId: 'footstep' }, { kind: 'startDialogue' }, { kind: 'pause', seconds: .3 }]);
  assert.equal(line.voiceId, 'words');
  edit({ kind: 'voice' });
  edit({ kind: 'sound' });
  edit({ kind: 'music' });
  assert.ok(!Object.hasOwn(line, 'voiceId'));
  assert.deepEqual(line.actions, [other, { kind: 'startDialogue' }, { kind: 'pause', seconds: .3 }]);
});

test('停止音乐与沿用前文是两种不同操作，文本往返、前后句预览及草稿隔离一致', () => {
  const { project, passage, selection, edit } = setup();
  edit({ kind: 'music', assetId: 'rain' });
  edit({ kind: 'voice', assetId: 'words' });
  edit({ kind: 'sound', assetId: 'footstep' });
  const after = { ...selection, lineId: passage.lines[1].id };
  const stopped = mutateProject(project, draft => {
    changePassageAudio(draft, after, { kind: 'stopMusic' });
    changePassageAudio(draft, after, { kind: 'fade', seconds: 0 });
  });
  assert.equal(linePreviewSnapshot(project, after).after.musicId, 'rain');
  assert.equal(linePreviewSnapshot(stopped, after).after.musicId, undefined);
  const script = projectToText(stopped);
  const parsed = applyTextScript(projectSchema.parse(stopped), script);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(projectToText(parsed.project), script);
  const restored = mutateProject(stopped, draft => changePassageAudio(draft, after, { kind: 'music' }));
  assert.deepEqual(restored, project);
});

test('复杂指令、失效素材和错误目标不会导致部分覆盖；普通配音仍可单独编辑', () => {
  const { project, line, selection, edit } = setup();
  line.actions.push({ kind: 'sound', assetId: 'rain' }, { kind: 'sound', assetId: 'wind' });
  assert.equal(passageAudio(line).soundLocked, true);
  assert.equal(passageAudio(line).musicLocked, false);
  assert.throws(() => edit({ kind: 'sound' }));
  assert.throws(() => edit({ kind: 'music', assetId: 'pic' }));
  edit({ kind: 'music', assetId: 'wind' });
  assert.throws(() => edit({ kind: 'fade', seconds: NaN }));
  line.actions.push({ kind: 'blueprint', blueprintId: 'performance' });
  edit({ kind: 'voice', assetId: 'words' });
  const before = structuredClone(project);
  assert.throws(() => edit({ kind: 'stopMusic' }));
  assert.throws(() => edit({ kind: 'voice', assetId: 'missing' }));
  assert.throws(() => changePassageAudio(project, { ...selection, lineId: 'missing' }, { kind: 'voice' }));
  assert.deepEqual(project, before);
});

test('声音面板分轨换曲、渐变与音量独立，沿用前文时只撤掉对应指令，文本模式可往返', () => {
  const { project, line, passage, selection, edit } = setup();
  edit({ kind: 'music', assetId: 'rain' });
  edit({ kind: 'music', track: 3, assetId: 'wind' });
  edit({ kind: 'loop', track: 3, value: false });
  edit({ kind: 'fade', track: 3, seconds: .5 });
  edit({ kind: 'musicVolume', track: 3, volume: .25, fade: 1.2 });
  edit({ kind: 'musicVolume', track: 3, volume: 0 });
  assert.deepEqual(line.actions, [{ kind: 'music', assetId: 'rain', loop: true, fade: 0 },
    { kind: 'music', assetId: 'wind', track: 3, loop: false, fade: .5 }, { kind: 'musicVolume', track: 3, volume: 0, fade: 1.2 }]);
  const next = { ...selection, lineId: passage.lines[1].id };
  const view = () => passageMusicTracks(passage.lines[1], linePreviewSnapshot(project, next).after);
  assert.deepEqual([...view()], [[1, { assetId: 'rain' }], [3, { assetId: 'wind', volume: 0 }]]);
  changePassageAudio(project, next, { kind: 'stopMusic' });
  assert.deepEqual([...view()], [[1, {}], [3, { assetId: 'wind', volume: 0 }]]);
  changePassageAudio(project, next, { kind: 'musicVolume', track: 3, volume: 1, fade: .75 });
  assert.equal(view().get(3)?.volume, 1);
  changePassageAudio(project, next, { kind: 'musicVolume', track: 3 });
  assert.equal(view().get(3)?.volume, 0);
  edit({ kind: 'stopMusic', track: 3 });
  assert.deepEqual(passageAudio(line, 3).music, { kind: 'stopMusic', track: 3, fade: .5 });
  assert.equal(passageAudio(line, 3).volume?.volume, 0);
  edit({ kind: 'music', track: 3 });
  assert.equal(passageAudio(line).music?.kind, 'music');
  assert.equal(passageAudio(line, 3).music, undefined);
  assert.deepEqual(view().get(3), { volume: 0 });
  const formatted = withAuthorWorkflowFormat(project);
  const script = projectToText(formatted);
  const restored = applyTextScript(projectSchema.parse(formatted), script);
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(projectToText(restored.project), script);
});

test('多次音量变化只锁本轨，错误音量和非法轨号均不改动已有指令', () => {
  const { project, line, edit } = setup();
  line.actions.push({ kind: 'musicVolume', fade: 2, volume: .1 }, { kind: 'musicVolume', fade: 0, volume: 1 });
  assert.equal(passageAudio(line).volumeLocked, true);
  assert.equal(passageAudio(line, 2).volumeLocked, false);
  edit({ kind: 'musicVolume', track: 2, volume: 0 });
  edit({ kind: 'music', track: 2, assetId: 'rain' });
  const original = structuredClone(project);
  assert.throws(() => edit({ kind: 'musicVolume', volume: .5 }), /逐条调整/);
  for (const track of [-1, 0, .5, NaN, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => edit({ kind: 'stopMusic', track }), /轨道/);
  for (const volume of [-1, 1.01, NaN, Infinity]) assert.throws(() => edit({ kind: 'musicVolume', track: 2, volume }), /音量/);
  assert.throws(() => edit({ kind: 'musicVolume', track: 2, volume: .5, fade: -1 }), /渐变/);
  assert.throws(() => edit({ kind: 'musicVolume', track: 2, fade: 1 }), /先设置/);
  assert.deepEqual(project, original);
});

test('音效原地截取、文本往返及恢复整段均不修改其他指令、源文件信息或配音', () => {
  const { project, line, passage, edit } = setup();
  const assets = structuredClone(project.assets);
  const song = createAudioClip('rain', '音乐片段', 5, 'music');
  const spoken = createAudioClip('wind', '语音片段', 3, 'voice');
  line.actions.push(song, { kind: 'sound', assetId: 'footstep' }, spoken, { kind: 'startDialogue' });
  edit({ kind: 'voice', assetId: 'words' });
  const original = structuredClone(line);
  edit({ kind: 'trimSound', assetId: 'footstep', duration: 4 });
  const clip = passageAudio(line).sound;
  assert.ok(clip?.kind === 'audioClip');
  const { instanceId } = clip;
  assert.equal(clip.sourceDuration, 4);
  assert.equal(clip.wait, false);
  edit({ kind: 'clip', instanceId, patch: { offset: .5, duration: 2, fadeIn: .1, fadeOut: .2, volume: .35, wait: true } });
  assert.deepEqual(line.actions[1], { ...clip, offset: .5, duration: 2, fadeIn: .1, fadeOut: .2, volume: .35, wait: true });
  const formatted = withAuthorWorkflowFormat(project);
  const script = projectToText(formatted);
  assert.match(script, /@演出实例/);
  const restored = applyTextScript(projectSchema.parse(formatted), script);
  assert.deepEqual(restored.issues.filter(issue => issue.severity === 'error'), []);
  const body = restored.project.nodes.find(node => node.id === passage.id);
  assert.ok(body?.kind === 'passage');
  assert.deepEqual(body.lines[0].actions, line.actions);
  assert.equal(body.lines[0].voiceId, line.voiceId);
  edit({ kind: 'clip', instanceId, patch: { offset: 3.875 } });
  assert.deepEqual(line.actions[1], { ...clip, offset: 3.875, duration: .125, fadeIn: .1, fadeOut: .125, volume: .35, wait: true });
  edit({ kind: 'wholeSound', instanceId });
  assert.deepEqual(line, original);
  edit({ kind: 'trimSound', assetId: 'footstep', duration: .01 });
  edit({ kind: 'sound' });
  assert.deepEqual(line.actions, [song, spoken, { kind: 'startDialogue' }]);
  assert.deepEqual(project.assets, assets);
});

test('拦截过期的音效读取、越界片段、隐式换源与多音效覆盖', () => {
  const { project, line, edit } = setup();
  edit({ kind: 'sound', assetId: 'rain' });
  for (const duration of [0, NaN, Infinity, -1]) assert.throws(() => edit({ kind: 'trimSound', assetId: 'rain', duration }), /时长/);
  assert.throws(() => edit({ kind: 'trimSound', assetId: 'wind', duration: 5 }), /更换/);
  assert.deepEqual(line.actions, [{ kind: 'sound', assetId: 'rain' }]);
  edit({ kind: 'trimSound', assetId: 'rain', duration: 3 });
  const clip = passageAudio(line).sound;
  assert.ok(clip?.kind === 'audioClip');
  const { instanceId } = clip;
  const before = structuredClone(project);
  assert.throws(() => edit({ kind: 'sound', assetId: 'wind' }), /恢复整段/);
  assert.throws(() => edit({ kind: 'wholeSound', instanceId: 'other' }), /更换/);
  assert.throws(() => edit({ kind: 'clip', instanceId: 'other', patch: { duration: 2 } }), /更换/);
  for (const patch of [{ duration: 0 }, { offset: 3 }, { duration: NaN }, { fadeIn: -1 }, { volume: 1.1 }]) {
    assert.throws(() => edit({ kind: 'clip', instanceId, patch }));
  }
  assert.deepEqual(project, before);
  line.actions.push({ kind: 'sound', assetId: 'wind' });
  assert.equal(passageAudio(line).soundLocked, true);
  assert.throws(() => edit({ kind: 'clip', instanceId, patch: { duration: 1 } }), /逐条调整/);
  assert.throws(() => edit({ kind: 'wholeSound', instanceId }), /逐条调整/);
  assert.throws(() => edit({ kind: 'sound' }), /逐条调整/);
  edit({ kind: 'musicVolume', volume: .2 });
  assert.equal(passageAudio(line).volume?.volume, .2);
});
