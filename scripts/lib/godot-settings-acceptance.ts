import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { parseBlueprintDebugPacket } from '../../src/core/blueprint-debug';
import { blueprintTraceView } from '../../src/core/blueprint-trace-view';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../../src/core/game-runtime';
import { ensureGameRuntimeUiObject } from '../../src/core/game-runtime-ui';
import { linePreviewSnapshot } from '../../src/core/line-preview';
import { addLineTrack, createLinePerformance, putLineCue } from '../../src/core/line-performance';
import { createProject, textOrders, type BlueprintNode, type Project, type StoryLine, type VariableValue } from '../../src/core/model';
import type { PlayerPreference } from '../../src/core/preferences';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { textRevealPlan, typeSoundTimes } from '../../src/core/text-presentation';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { prepareGodotDialogue } from '../../src/runtime/godot-dialogue';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

function timingSamples(project: Project) {
  const text = '风，\n𠀀落花。';
  const textSpans = [{ start: 1, end: 3, style: { speed: .5 } }, { start: 4, end: 5, style: { entrance: 'none' as const } }];
  const textPauses = [{ at: 2, seconds: .125 }, { at: 6, seconds: .3 }];
  return textOrders.flatMap(order => [0, 8].flatMap(initial => [0, 3, 16].map(speed => {
    const style = { speed: 'player', typeSoundId: 'tap', typeSoundEvery: 2, entrance: 'fade', entranceTime: .25, entranceAnimation: { order } } as const;
    const source: StoryLine = { id: 'sample', actions: [], text, textPresentation: style, textSpans, textPauses };
    const line = prepareGodotDialogue(project, source, initial, project.ui, () => undefined, assert.fail, true);
    const plan = textRevealPlan(style, text, speed, { spans: textSpans, pauses: textPauses });
    return { line, speed, duration: plan.seconds, times: plan.times, starts: speed ? plan.starts : [], sounds: typeSoundTimes(style, text, plan) };
  })));
}

function settingsStory(project: Project) {
  project.name = '入夜的小院';
  project.playerDefaults = { textSpeed: 25, dialogueOpacity: .95, masterVolume: .9, characterVolume: .25 };
  project.ui.dialogueOpacity = .9;
  project.characters.push({ id: 'guest', name: '阿宁', color: '#b4e8ff', expressions: [] });
  const parameter = (id: string, name: string, initial: number | boolean, persistent = false) => {
    project.variables.push({ id, name, type: typeof initial === 'number' ? 'number' : 'boolean', initial, persistent });
    return { source: 'parameter' as const, parameterId: id };
  };
  const audio = addGameRuntimeObject(project, '庭院混音');
  addGameRuntimeBuiltin(project, audio.id, 'audioSettings').builtin!.fields = {
    masterVolume: { source: 'constant', value: .5 }, musicVolume: parameter('music_level', '音乐', .8, true),
    voiceVolume: { source: 'constant', value: .8 }, soundVolume: parameter('effects', '音效', .5),
  };
  const cast = addGameRuntimeObject(project, '说话人');
  addGameRuntimeBuiltin(project, cast.id, 'characterVolumeList').builtin!.entries = [
    { id: 'guest_row', characterId: 'guest', binding: parameter('guest_level', '阿宁的音量', .75) },
  ];
  addGameRuntimeBuiltin(project, cast.id, 'audioSettings').builtin!.fields = {
    ambientVolume: { source: 'constant', value: .55 },
  };
  ensureGameRuntimeUiObject(project, cast.id).propertyControls = { active: { mode: 'follow', parameterId: parameter('cast_on', '按角色混音', true).parameterId } };
  addGameRuntimeBuiltin(project, addGameRuntimeObject(project, '阅读').id, 'dialogueSettings').builtin!.fields = {
    textSpeed: parameter('speed', '每秒字数', 0), dialogueOpacity: parameter('opacity', '对话框浓度', 1),
    skipAll: parameter('unread', '允许快进', false, true), autoForwardTime: parameter('interval', '读完后等待', 3),
    voiceSustain: parameter('sustain', '连续配音', false),
  };
  parameter('readback', '读取结果', 0);
  parameter('inactive_read', '停用时的角色音量', 0);
  parameter('active_read', '启用时的角色音量', 0);
  const graph = createBlueprintGraph('function', '压低音乐并放慢对白');
  graph.exposedInputs.push(blueprintPin('speaker', '说话人', 'input', 'character', 'guest'));
  const append = (node: BlueprintNode) => {
    const previous = graph.nodes.at(-1)!;
    node.x = previous.x + 280;
    graph.nodes.push(node);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    return node;
  };
  const write = (variableId: string, value: VariableValue) => {
    const node = blueprintNodeDefaults('setVariable');
    node.properties = { variableId, value };
    return append(node);
  };
  const lower = blueprintNodeDefaults('setPlayerPreference');
  lower.properties = { preference: 'musicVolume', value: .2 };
  append(lower);
  const remember = write('readback', 0);
  write('unread', true);
  write('speed', 4);
  write('opacity', .4);
  write('sustain', true);
  write('interval', .25);
  const setVoice = (value: number) => {
    const node = blueprintNodeDefaults('setPlayerPreference');
    node.properties = { preference: 'characterVolume', value, characterId: '' };
    return append(node);
  };
  write('cast_on', false);
  const ambient = blueprintNodeDefaults('setPlayerPreference');
  ambient.properties = { preference: 'ambientVolume', value: .3 };
  append(ambient);
  const temporary = setVoice(.375);
  const inactive = write('inactive_read', 0);
  write('cast_on', true);
  const bound = setVoice(.625);
  const active = write('active_read', 0);
  write('guest_level', .75);
  const read = blueprintNodeDefaults('getPlayerPreference');
  read.properties = { preference: 'musicVolume' };
  const speaker = blueprintNodeDefaults('getInput');
  speaker.properties = { inputId: 'speaker' };
  const voice = blueprintNodeDefaults('getPlayerPreference');
  voice.properties = { preference: 'characterVolume', characterId: '' };
  graph.nodes.push(read, speaker, voice);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', remember.id, 'value'), undefined);
  for (const target of [temporary, bound, voice]) assert.equal(connectBlueprintPins(graph, speaker.id, 'value', target.id, 'characterId'), undefined);
  for (const target of [inactive, active]) assert.equal(connectBlueprintPins(graph, voice.id, 'value', target.id, 'value'), undefined);
  const sheet = createLinePerformance('nightfall');
  const track = addLineTrack(sheet, 'command');
  const cue = (seconds: number, variableId: string, value: VariableValue) => putLineCue(sheet, track.id, seconds,
    { kind: 'storyCue', command: { operation: 'set', variableId, mode: 'set', value } });
  cue(.125, 'guest_level', .5);
  cue(.25, 'cast_on', false);
  cue(.375, 'opacity', .8);
  cue(.5, 'cast_on', true);
  cue(.625, 'speed', 0);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const { next, sceneId } = passage;
  passage.lines = [{ id: 'dusk', speakerId: 'guest', text: '天快黑了，把廊下的灯点起来吧。', actions: [
    { kind: 'background', transition: 'none', assetId: 'home' }, { kind: 'music', assetId: 'tune', loop: true, fade: 0 },
  ] }];
  passage.next = 'decision';
  const style = { speed: 'player', typeSoundId: 'tap', typeSoundEvery: 2, entrance: 'fade', entranceTime: .15 } as const;
  const text = '听，有人在敲门。';
  const textSpans = [{ start: 1, end: 3, style: { speed: 2 } }], textPauses = [{ at: 1, seconds: .3 }];
  const reveal = textRevealPlan(style, text, 4, { spans: textSpans, pauses: textPauses });
  project.nodes.push(
    { id: 'decision', kind: 'choice', sceneId, name: '走进小院', x: 550, y: 350, prompt: '往哪儿走？', choices: [
      { id: 'gate', text: '去门口看看', target: 'courtyard' },
      { id: 'known', text: '在檐下等候', target: 'courtyard', condition: { kind: 'compare', variableId: 'unread', operator: 'eq', value: true } },
    ] },
    { id: 'courtyard', kind: 'passage', sceneId, name: '门外', x: 830, y: 350, next: 'quieter', lines: [
      { id: 'listen', speakerId: 'guest', voiceId: 'voice', text, textPresentation: style, textSpans, textPauses,
        actions: [{ kind: 'blueprint', blueprintId: graph.id }, sheet] },
      { id: 'wait', text: '门外静了下来。', actions: [] },
    ] },
    { id: 'quieter', kind: 'set', sceneId, name: '关闭音效', x: 1100, y: 350, next: 'inside', variableId: 'effects', operation: 'set', value: 0 },
    { id: 'inside', kind: 'passage', sceneId, name: '回到屋里', x: 1370, y: 350, next, lines: [
      { id: 'inside_line', text: '桌上多了一封信。', textPresentation: { speed: 'cps', cps: 2 }, actions: [] },
    ] });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { graphId: graph.id, writeId: lower.id, duration: reveal.seconds, times: reveal.times, starts: reveal.starts, sounds: typeSoundTimes(style, text, reveal) };
}

function sessionStory(assets: Project['assets']) {
  const project = createProject('夜访');
  project.assets = structuredClone(assets);
  project.ui.dialogueOpacity = .9;
  project.playerDefaults = { textSpeed: 0, voiceVolume: .8, characterVolume: .8, musicVolume: .6 };
  project.characters.push({ id: 'guest', name: '阿宁', color: '#b4e8ff', expressions: [] },
    { id: 'host', name: '主人', color: '#e8ceac', expressions: [] });
  const graph = createBlueprintGraph('function', '夜间阅读');
  graph.exposedInputs.push(blueprintPin('speaker', '要轻声说话的人', 'input', 'character', 'host'));
  const speaker = blueprintNodeDefaults('getInput');
  speaker.properties = { inputId: 'speaker' };
  const sources: [BlueprintNode, BlueprintNode][] = [];
  let previous = graph.nodes[0];
  function change(preference: PlayerPreference, value: VariableValue, characterId?: string) {
    const node = blueprintNodeDefaults('setPlayerPreference');
    node.properties = { preference, value, ...(characterId !== undefined ? { characterId } : {}) };
    node.x = previous.x + 240;
    graph.nodes.push(node);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    previous = node;
    return node;
  }
  function copy(preference: PlayerPreference, target: BlueprintNode) {
    const source = blueprintNodeDefaults('getPlayerPreference');
    source.properties = { preference };
    source.x = target.x - 240;
    source.y = target.y + 250;
    graph.nodes.push(source);
    sources.push([source, target]);
  }
  const first = change('musicVolume', .25);
  change('textSpeed', 4);
  change('dialogueOpacity', .4);
  change('skipAll', true);
  change('characterVolume', .5, '');
  const quiet = change('characterVolume', .1);
  copy('musicVolume', quiet);
  copy('voiceVolume', change('ambientVolume', .1));
  graph.nodes.push(speaker);
  const follow = createBlueprintGraph('function', '音效跟随角色音量');
  follow.exposedInputs.push(blueprintPin('actor', '角色', 'input', 'character', 'host'));
  const actor = blueprintNodeDefaults('getInput'), volume = blueprintNodeDefaults('getPlayerPreference'), effects = blueprintNodeDefaults('setPlayerPreference');
  actor.properties = { inputId: 'actor' };
  volume.properties = { preference: 'characterVolume' };
  effects.properties = { preference: 'soundVolume', value: 0 };
  follow.nodes.push(actor, volume, effects);
  project.blueprints.push(graph, follow);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, speaker.id, 'value', quiet.id, 'characterId'), undefined);
  for (const [source, target] of sources) assert.equal(connectBlueprintPins(graph, source.id, 'value', target.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(follow, follow.nodes[0].id, 'exec', effects.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(follow, actor.id, 'value', volume.id, 'characterId'), undefined);
  assert.equal(connectBlueprintPins(follow, volume.id, 'value', effects.id, 'value'), undefined);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const textPresentation = { speed: 'player', typeSoundId: 'tap' } as const;
  passage.lines = [
    { id: 'porch', text: '夜风吹过庭院。', textPresentation, actions: [{ kind: 'background', transition: 'none', assetId: 'home' }, { kind: 'music', assetId: 'tune', loop: true, fade: 0 }] },
    { id: 'visitor', text: '有人在吗？', textPresentation, speakerId: 'guest', voiceId: 'voice', actions: [
      { kind: 'blueprint', blueprintId: graph.id, inputs: { speaker: 'guest' } },
      { kind: 'blueprint', blueprintId: follow.id, inputs: { actor: 'guest' } },
    ] },
    { id: 'narrator', text: '门开了。', textPresentation, voiceId: 'voice', actions: [] },
    { id: 'reply', text: '请进。', textPresentation, speakerId: 'host', voiceId: 'voice', actions: [{ kind: 'blueprint', blueprintId: follow.id }] },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const original = structuredClone(project);
  const story = compileGodotStory(project, { blueprintDebug: true, blueprintBreakpoints: [{ graphId: graph.id, nodeId: first.id }] }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(project, original);
  assert.deepEqual(story.book.variables, {});
  assert.equal(project.gameRuntime, undefined);
  return { project, story, firstId: first.id };
}

export async function checkGodotSettings({ root, resources, scratch, output }: { root: string; resources: string; scratch: string; output: string }) {
  const executable = await godotExecutable(resources, true);
  async function runPlayer(runtime: Awaited<ReturnType<typeof createGodotSession>>, input: object, reportName: string) {
    const relative = path.relative(await fs.realpath(scratch), runtime.root);
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'));
    await fs.writeFile(path.join(runtime.root, 'settings-plan.json'), JSON.stringify(input), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'story_settings_acceptance.gd');
    const args = ['--path', runtime.player, '--max-fps', '60', '--script', script, '--', runtime.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: runtime.root, windowsHide: true, timeout: 32000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const name of await fs.readdir(runtime.root)) {
          if (name === 'settings-report.json' || /^settings-(initial|quiet|restored|choice|session)\.png$/.test(name)) {
            await fs.copyFile(path.join(runtime.root, name), path.join(output, name === 'settings-report.json' ? reportName : name));
          }
        }
      });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(stdout, /VNS_SETTINGS_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(output, reportName), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.ok(report.checks >= 35);
    return report;
  }
  const session = await createGodotSession();
  try {
    let plan!: ReturnType<typeof settingsStory>;
    const fixture = await saveAuthorUiFixture(session.root, '常驻对象与玩家设置', async ({ project, fixtureDirectory }) => {
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      const home = 'assets/ai_story_home.png';
      await fs.copyFile(path.join(resources, 'templates', 'aihong', home), path.join(fixtureDirectory, home));
      project.assets.push({ id: 'home', name: '庭院', kind: 'image', category: 'scene', path: home });
      for (const [id, name, seconds, frequency] of [['tune', '夜曲', 5, 220], ['voice', '呼声', 12, 330], ['tap', '字音', .1, 440]] as const) {
        const file = `assets/${id}.wav`;
        await writeTestTone(path.join(fixtureDirectory, file), seconds, frequency);
        project.assets.push({ id, name, kind: 'audio', category: id === 'tune' ? 'bgm' : id === 'voice' ? 'voice' : 'sound', path: file });
      }
      plan = settingsStory(project);
    });
    assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
    const { context } = linePreviewSnapshot(fixture.project, { nodeId: 'courtyard', lineId: 'listen' });
    assert.equal(context.incomplete, false);
    assert.equal(context.variables.inactive_read, .375);
    assert.equal(context.variables.active_read, .625);
    assert.equal(context.variables.guest_level, .75);
    assert.equal(context.characterVolumes?.guest, .375);
    assert.equal(context.preferences?.ambientVolume, .3);
    const story = compileGodotStory(fixture.project, { variables: { music_level: .6 }, blueprintDebug: true,
      blueprintBreakpoints: [{ graphId: plan.graphId, nodeId: plan.writeId }] }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    const original = await fs.readFile(fixture.projectFile);
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const report = await runPlayer(session, { ...plan, samples: timingSamples(fixture.project) }, 'settings-report.json');
    const isolated = sessionStory(fixture.project.assets);
    const other = await createGodotSession();
    const sessionReport = await (async () => {
      try {
        assert.deepEqual(await other.prepare(resources, isolated.project, fixture.fixtureDirectory, isolated.story, new AbortController().signal), []);
        return await runPlayer(other, { sessionFirst: isolated.firstId }, 'settings-session-report.json');
      } finally { await other.dispose(); }
    })();
    const view = blueprintTraceView(isolated.project);
    const writes = sessionReport.packets.flatMap((raw: unknown) => {
      const packet = parseBlueprintDebugPacket(raw, isolated.story.book.sessionId);
      assert.ok(packet);
      return packet.entries.filter(entry => entry.kind === 'write').map(entry => [entry.scope, view.state(entry), entry.value]);
    });
    assert.deepEqual(writes, [
      ['preference', '玩家选项 / 音乐音量', .25], ['preference', '玩家选项 / 文字速度', 4], ['preference', '玩家选项 / 对话框不透明度', .4],
      ['preference', '玩家选项 / 跳过未读内容', true], ['preference', '玩家选项 / 角色单独音量 / 旁白及其他', .5],
      ['preference', '玩家选项 / 角色单独音量 / 阿宁', .25], ['preference', '玩家选项 / 环境音量', .8],
      ['preference', '玩家选项 / 音效音量', .25], ['preference', '玩家选项 / 音效音量', .8],
    ]);
    assert.deepEqual(await fs.readFile(fixture.projectFile), original);
    console.log(`Godot 常驻设置通过 ${report.checks} 项检查，未绑定的玩家选项通过 ${sessionReport.checks} 项检查，覆盖声音、对白、蓝图、时间轴、对象启停、回退与暂存恢复。`);
  } finally { await session.dispose(); }
}
