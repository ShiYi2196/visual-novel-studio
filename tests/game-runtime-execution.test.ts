import assert from 'node:assert/strict';
import test from 'node:test';
import { gameRuntimeComponentsFixture } from '../scripts/lib/game-runtime-components-fixture';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { gameRuntimeBehaviorDispatch } from '../src/core/game-runtime-dispatch';
import { gameRuntimePreviewSettings } from '../src/core/game-runtime-preview';
import { createLinePreviewReader } from '../src/core/line-preview-cache';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function run(events: UiPreviewEvent[], values: Record<string, number | string | boolean> = {}) {
  const project = gameRuntimeComponentsFixture(), page = project.ui.customPages[0];
  return previewUiLogic(project, page.components, page.id, values, events, { timed: true, trace: true });
}

test('常驻脚本、消息蓝图与定时器跨页面存活，退出时单次清理', () => {
  const project = gameRuntimeComponentsFixture();
  assert.deepEqual(gameRuntimeBehaviorDispatch(project).problems, []);
  assert.deepEqual(validateProject(project).filter(diagnostic => diagnostic.severity === 'error'), []);
  const result = run([{ kind: 'click', componentId: 'leave' }, { kind: 'advance', seconds: 1.1 }]);
  assert.equal(result.closed, true);
  assert.equal(result.incomplete, false);
  const records = Object.values(result.componentRuntime.instances);
  assert.equal(records.length, 2);
  assert.deepEqual(records.find(record => record.identity.mountId === 'counter')?.state, { starts: 1, ticks: 2 });
  assert.equal(records.find(record => record.identity.mountId === 'listener')?.state.received, true);
  const quit = run([{ kind: 'click', componentId: 'end_game' }]);
  assert.deepEqual(quit.componentRuntime.instances, {});
  assert.equal(quit.variables.exit_count, 1);
});

test('普通参数、角色音量与旧版调用共享值，恢复遵循普通参数的显式重置策略', () => {
  const picked = run([{ kind: 'click', componentId: 'legacy_music' }, { kind: 'parameter', id: 'story_sound', value: .88 }, { kind: 'parameter', id: 'window_size', value: '864x486' }], { guest_level: .36 });
  assert.equal(picked.incomplete, false);
  assert.equal(picked.variables.kept_music, .31);
  assert.equal(picked.preferences.musicVolume, .31);
  assert.equal(picked.preferences.soundVolume, .88);
  assert.equal(picked.characterVolumes?.guest, .36);
  assert.equal(picked.preferences.windowSize, '864x486');
  const restored = run([{ kind: 'click', componentId: 'reset_all' }], { kept_music: .11, story_sound: .23, guest_level: .36 });
  assert.equal(restored.preferences.musicVolume, .66);
  assert.equal(restored.preferences.soundVolume, .23);
  assert.equal(restored.characterVolumes?.guest, .36);
  assert.equal(restored.preferences.voiceVolume, .28);
  const invalid = run([{ kind: 'parameter', id: 'story_sound', value: 9 }]);
  assert.equal(invalid.incomplete, true);
  assert.equal(invalid.variables.story_sound, .45);
  assert.equal(invalid.preferences.soundVolume, .45);
});

test('Godot 常驻宿主允许受限脚本和消息蓝图共存，拒绝依赖页面的组件', () => {
  const project = gameRuntimeComponentsFixture();
  const session = project.gameRuntime!.objects.find(object => object.id === 'system_session')!;
  const withScript = compileGodotStory(project, {}, 'runtime-script');
  assert.deepEqual(withScript.diagnostics, []);
  assert.deepEqual(withScript.book.componentHost?.instances.map(instance => instance.id), ['counter', 'listener']);
  assert.deepEqual(withScript.book.componentHost?.scripts?.game_counter.entries, { start: 'start', tick: 'tick', finish: 'finish' });
  assert.equal(withScript.book.componentHost?.instances[0].emits.ready, 'void');
  session.components.find(mount => mount.id === 'counter')!.enabled = false;
  const valid = compileGodotStory(project, {}, 'runtime-listener');
  assert.deepEqual(valid.diagnostics, []);
  const instances = valid.book.componentHost?.instances;
  assert.ok(instances);
  assert.deepEqual(instances.map(instance => instance.id), ['listener']);
  assert.equal(valid.book.componentHost?.scripts, undefined);
  assert.deepEqual(instances[0].events.map(({ id, event, message }) => [id, event, message]), [['receive', 'message', 'ready']]);

  project.blueprints.find(graph => graph.id === 'game_listener')!.nodes.push(blueprintNodeDefaults('showUiPage'));
  assert.ok(gameRuntimeBehaviorDispatch(project).problems.some(problem => problem.message.includes('依赖页面')));
  assert.ok(validateProject(project).some(issue => issue.code === 'gameRuntime.component' && issue.message.includes('依赖页面')));
  const invalid = compileGodotStory(project, {}, 'runtime-page-dependency');
  assert.ok(invalid.diagnostics.some(issue => issue.severity === 'error' && /常驻消息接收.*依赖页面/.test(issue.message)));
  assert.deepEqual(invalid.book.componentHost?.instances ?? [], []);
});

test('剧情预览按当前行执行偏好蓝图、读取普通变量，保留各角色的独立音量', () => {
  const project = gameRuntimeComponentsFixture(), passage = project.nodes.find(node => node.kind === 'passage')!;
  project.playerDefaults = { masterVolume: .5, textSpeed: 7, characterVolume: .8, soundVolume: .9 };
  project.variables.push({ id: 'story_speed', name: '当前字速', type: 'number', initial: 24, persistent: false }, { id: 'readback', name: '读回值', type: 'number', initial: 0, persistent: false });
  project.gameRuntime!.objects[0].components.push({ id: 'dialogue_mode', builtin: { type: 'dialogueSettings', version: 1, fields: { textSpeed: { source: 'parameter', parameterId: 'story_speed' }, dialogueOpacity: { source: 'constant', value: .6 } } } });
  const graph = createBlueprintGraph('function', '剧情设置音量与字速');
  const write = blueprintNodeDefaults('setPlayerPreference'), read = blueprintNodeDefaults('getPlayerPreference');
  const remember = blueprintNodeDefaults('setVariable'), instant = blueprintNodeDefaults('setVariable');
  write.properties = { preference: 'soundVolume', value: .2 }; read.properties = { preference: 'soundVolume' };
  remember.properties = { variableId: 'readback' }; instant.properties = { variableId: 'story_speed', value: 0 };
  graph.nodes.push(write, read, remember, instant); project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, write.id, 'exec_out', remember.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', remember.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(graph, remember.id, 'exec_out', instant.id, 'exec_in'), undefined);
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const target = { nodeId: passage.id, lineId: passage.lines[0].id }, reader = createLinePreviewReader(), settings = gameRuntimePreviewSettings(project);
  assert.equal(settings.story(reader(project, target, 0).context.variables).project.playerDefaults?.textSpeed, 24);
  const after = reader(project, target).context, view = settings.story(after.variables);
  assert.equal(after.incomplete, false); assert.equal(after.variables.story_sound, .2); assert.equal(after.variables.readback, .2);
  assert.equal(view.project.playerDefaults?.textSpeed, 0); assert.equal(view.project.playerDefaults?.dialogueOpacity, .6); assert.equal(project.playerDefaults.textSpeed, 7);
  assert.equal(view.audioGain('music'), .5 * .66); assert.equal(view.audioGain('sound', .5), .5 * .5 * .2);
  assert.equal(view.audioGain('voice', 1, 'guest'), .5 * .28 * .73); assert.equal(view.audioGain('voice'), .5 * .28 * .8); assert.equal(view.audioGain('voice', 1, null), .5 * .28);
  write.properties.preference = 'voiceVolume';
  const rejected = createLinePreviewReader()(project, target).context;
  assert.equal(rejected.incomplete, true); assert.equal(rejected.variables.readback, 0);
  delete project.gameRuntime;
  const legacy = gameRuntimePreviewSettings(project).story(after.variables);
  assert.equal(legacy.project, project); assert.equal(legacy.audioGain('sound'), .5 * .9);
});
