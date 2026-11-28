import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { initialPreviewStage, linePlaybackAudio, linePlaybackPlan, linePreviewSnapshot } from '../src/core/line-preview';
import { actionSchema, createProject, type StageAction } from '../src/core/model';
import { musicTrackChannel, usesExtendedMusicAction, usesExtendedMusicCommand, usesExtendedMusicNode } from '../src/core/music-tracks';
import { carryPreviewAudio, previewAudioAt, previewAudioKey, previewMusicGain } from '../src/core/preview-audio';
import { latestProjectFormat } from '../src/core/project-format';
import { setStageAction } from '../src/core/stage-edit';
import { actionText, applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';

const play = (assetId: string, track?: number): StageAction => ({ kind: 'music', assetId, loop: true, fade: .5, ...(track === undefined ? {} : { track }) });
const volume = (volume: number, track: number, fade = 0): StageAction => ({ kind: 'musicVolume', track, volume, fade });

function fixture() {
  const project = createProject(), node = project.nodes.find(node => node.kind === 'passage')!;
  project.assets = ['main', 'second', 'third'].map(id => ({ id, name: id, kind: 'audio', category: 'bgm', path: `${id}.ogg` }));
  return { project, node };
}

test('legacy commands keep their shape and new music commands roundtrip as named or positional parameters', () => {
  const { project, node } = fixture();
  const actions = [play('main'), play('second', 2), volume(.3, 2, .5), { kind: 'stopMusic', fade: 1, track: 2 }] satisfies StageAction[];
  assert.deepEqual(actions.map(action => textCommandAction(project, actionText(project, action), true)), actions);
  node.lines[0].actions = actions;
  node.lines[0].text = '测试';
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.nodes.find(node => node.kind === 'passage')?.lines[0].actions, actions);
  assert.deepEqual(textCommandAction(project, '@music:second,false,0,2'), { ...play('second', 2), loop: false, fade: 0 });
  assert.deepEqual(textCommandAction(project, '@stopMusic:2'), { kind: 'stopMusic', fade: 2 });
  assert.equal(usesExtendedMusicCommand('@停止音乐：2'), false);
  assert.equal(usesExtendedMusicCommand('@停止音乐：2，轨道＝1'), false);
  assert.equal(usesExtendedMusicCommand('@stopMusic 2,2'), true);
  assert.equal(usesExtendedMusicCommand('@背景音乐："third,轨道=2"'), false);
  assert.equal(usesExtendedMusicCommand('@音乐音量：0'), true);
  for (const value of ['0', '-2', '1.5', '1e2', '9007199254740992']) assert.throws(() => textCommandAction(project, `@停止音乐：0，轨道=${value}`, true), /轨道/);
  assert.throws(() => textCommandAction(project, '@音乐音量：1.4', true), /音量/);
  assert.equal(actionSchema.safeParse({ kind: 'stopMusic', track: 0, fade: 0 }).success, false);
  assert.equal(usesExtendedMusicAction(play('main', 1)), false);
});

test('preview seeks, fades, replaces and stops tracks independently while carrying channel gain without a source', () => {
  const before = initialPreviewStage();
  const actions: StageAction[] = [play('main'), play('second', 2), volume(0, 2, 2), { kind: 'pause', seconds: 1 }, play('third', 2), { kind: 'pause', seconds: .25 }, { kind: 'stopMusic', track: 2, fade: .5 }];
  const events = linePlaybackAudio(before, linePlaybackPlan(before, actions));
  const active = (at: number) => Object.fromEntries(previewAudioAt(events, at).map(({ source, stop }) => [previewAudioKey(source), [source.id, previewMusicGain(events, at, source), stop?.fade]]));
  assert.deepEqual(active(500), { music: ['main', 1, undefined], vn_music_track_2: ['second', .75, undefined] });
  assert.deepEqual(active(1500), { music: ['main', 1, undefined], vn_music_track_2: ['third', .25, 500] });
  assert.deepEqual(active(1750), { music: ['main', 1, undefined] });
  const carry = { ...before, audio: carryPreviewAudio(events, 1750) };
  const next = linePlaybackAudio(carry, linePlaybackPlan(carry, [play('second', 2), volume(.5, 2, .5)]));
  const source = previewAudioAt(next, 250).find(({ source }) => source.musicTrack === 2)!.source;
  assert.equal(previewMusicGain(next, 250, source), .3125);
  assert.equal(previewMusicGain(next, 500, source), .5);
});

test('quick stage replacement changes only BGM track 1 and preserves command ordering after a stop', () => {
  const { project, node } = fixture();
  const line = node.lines[0];
  line.actions = [play('main'), play('second', 2), { kind: 'stopMusic', fade: 0 }];
  const selection = { nodeId: node.id, lineId: line.id };
  setStageAction(project, selection, play('third'));
  assert.deepEqual(line.actions, [play('main'), play('second', 2), { kind: 'stopMusic', fade: 0 }, play('third')]);
  assert.equal(linePreviewSnapshot(project, selection).after.musicId, 'third');
});

test('compile legacy music unchanged and register only authored numbered channels, including blueprint playback', () => {
  const { project, node } = fixture();
  node.lines[0].text = '试播';
  node.lines[0].actions = [play('main'), { kind: 'stopMusic', fade: 0 }];
  const legacy = compileProject(project);
  assert.deepEqual(legacy.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(legacy.files['game/story.rpy'], /play music "main\.ogg" loop fadein 0\.5/);
  assert.match(legacy.files['game/story.rpy'], /stop music fadeout 0/);
  assert.equal(project.schemaVersion, 1);
  project.schemaVersion = latestProjectFormat;
  const graph = blueprintFromPerformance(project, [play('third', 11), volume(.4, 11, .7), { kind: 'stopMusic', fade: .2, track: 11 }]);
  assert.equal(graph.nodes.filter(usesExtendedMusicNode).length, 3);
  project.blueprints.push(graph);
  node.lines[0].actions = [play('main'), play('second', 2), { kind: 'blueprint', blueprintId: graph.id }];
  const built = compileProject(project);
  assert.deepEqual(built.diagnostics.filter(issue => issue.severity === 'error'), []);
  const story = built.files['game/story.rpy'];
  assert.match(story, /play vn_music_track_2 "second\.ogg" loop fadein 0\.5/);
  assert.match(story, /channel="vn_music_track_11"/);
  assert.match(story, /vn_bgm_set_volume\(.+"vn_music_track_11"\)/);
  assert.match(story, /vn_bgm_reset\(stop_main=True\)/);
  assert.match(built.files['game/01-vn-music-tracks.rpy'], /^define vn_bgm_extra_channels = \["vn_music_track_11", "vn_music_track_2"\]$/m);
  assert.match(built.files['game/01-vn-game-flow.rpy'], /vn_bgm_reset\(\)\n    if "ui:main" in vn_ui_page_audio_definitions:\n        \$ vn_ui_page_audio_show\("ui:main", "title", title=True\)\n    elif vn_main_menu_music:\n        \$ renpy\.music\.play\(vn_main_menu_music, channel="music", if_changed=True, fadein=vn_main_menu_music_fadein\)/);
  assert.equal(musicTrackChannel(), 'music');
  assert.equal(musicTrackChannel(1), 'music');
  assert.equal(musicTrackChannel(11), 'vn_music_track_11');
});
