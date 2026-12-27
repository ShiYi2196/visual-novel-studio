import assert from 'node:assert/strict';
import test from 'node:test';
import { gameRuntimeComponentsFixture } from '../scripts/lib/game-runtime-components-fixture';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { parseBlueprintDebugPacket } from '../src/core/blueprint-debug';
import { blueprintTraceView } from '../src/core/blueprint-trace-view';
import { createBlueprintIrVm } from '../src/core/blueprints/ir-vm';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { addGameRuntimeBuiltin, addGameRuntimeObject, gameRuntimeSlots } from '../src/core/game-runtime';
import { gameRuntimePreviewSettings } from '../src/core/game-runtime-preview';
import { ensureGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createAuthoringProject, createProject } from '../src/core/model';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = createProject('渡口的声音');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.playerDefaults = { musicVolume: .2, masterVolume: .7, textSpeed: 1, characterVolume: .8, skipAll: true };
  project.characters.push(...['east', 'west'].map(id => ({ id, name: '舟子', color: '#ffffff', expressions: [] })));
  project.variables.push({ id: 'speed', name: '当前速度', initial: 10, type: 'number', persistent: false },
    { id: 'level', name: '音乐', initial: .6, type: 'number', persistent: true },
    { id: 'enabled', name: '调整声音', initial: false, type: 'boolean', persistent: false });
  const sound = addGameRuntimeObject(project, '渡口声音');
  const mix = addGameRuntimeBuiltin(project, sound.id, 'audioSettings');
  mix.builtin!.fields = { masterVolume: { source: 'constant', value: .5 }, musicVolume: { source: 'parameter', parameterId: 'level' } };
  const voices = addGameRuntimeBuiltin(project, sound.id, 'characterVolumeList');
  voices.builtin!.entries!.push({ id: 'row_east', characterId: 'east', binding: { source: 'constant', value: 0 } },
    { id: 'row_west', characterId: 'west', binding: { source: 'constant', value: .3 }, enabled: false });
  const dialogue = addGameRuntimeBuiltin(project, addGameRuntimeObject(project, '对白').id, 'dialogueSettings');
  dialogue.builtin!.fields = { textSpeed: { source: 'parameter', parameterId: 'speed' }, skipAll: { source: 'constant', value: false } };
  passage.lines = [{ id: 'letters', speakerId: 'east', text: '上船', actions: [] }];
  return { project, passage, sound, mix, dialogue };
}

test('常驻设置读取试玩起始参数，同名角色按角色标识混音，保留本机参数归属', () => {
  const { project, passage } = fixture();
  const before = structuredClone(project);
  const variables = { level: .75, speed: 4 };
  const { book, diagnostics } = compileGodotStory(project, { variables }, 'test');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.playerVariableIds, ['level']);
  assert.equal(book.preferences.masterVolume, .5);
  assert.equal(book.preferences.musicVolume, .75);
  assert.equal(book.preferences.skipAll, false);
  assert.equal(book.preferences.characterVolume, .8);
  assert.deepEqual(book.preferences.characterVolumes, { east: 0 });
  assert.equal(book.nodes[passage.id]!.lines![0].speakerId, 'east');
  assert.deepEqual(book.nodes[passage.id]!.lines![0].revealTimes, [.25, .5]);
  const view = gameRuntimePreviewSettings(project).story(variables);
  assert.equal(view.audioGain('music'), .375);
  assert.equal(view.audioGain('voice', 1, 'east'), 0);
  assert.equal(view.audioGain('voice', 1, 'west'), .4);
  assert.deepEqual(project, before);
});

test('玩家菜单只登记可见设置，区分同名角色、旁白、固定开关和绑定参数，独立于蓝图授权', () => {
  const { project } = fixture();
  project.playerPreferenceSettings = {
    ambientVolume: { visible: false }, textSpeed: { name: '阅读速度', min: 0, max: 90, step: 3, unit: '字/秒' },
  };
  project.variables.find(variable => variable.id === 'level')!.setting = { min: .1, max: .9, step: .05 };
  const { book, diagnostics } = compileGodotStory(project, {}, 'test');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.sessionPreferences, {});
  const menu = new Map(book.menuPreferences.map(row => [row.identity, row]));
  assert.equal(menu.size, book.menuPreferences.length);
  for (const key of ['ambientVolume', 'fullscreen', 'windowSize', 'enabled']) assert.ok(!menu.has(key));
  assert.equal(menu.get('masterVolume')?.fixed, true);
  assert.equal(menu.get('skipAll')?.fixed, true);
  assert.equal(menu.get('skipAll')?.type, 'boolean');
  assert.equal(menu.get('voiceSustain')?.fixed, false);
  assert.equal(menu.get('dialogueOpacity')?.display, 'percent');
  const speed = menu.get('textSpeed')!, music = menu.get('musicVolume')!;
  assert.deepEqual([speed.name, speed.parameterId, speed.min, speed.max, speed.step, speed.unit], ['阅读速度', 'speed', 0, 90, 3, '字/秒']);
  assert.deepEqual([music.parameterId, music.min, music.max, music.step, music.limit], ['level', .1, .9, .05, { min: 0, max: 1 }]);
  assert.deepEqual(book.menuPreferences.filter(row => row.key === 'characterVolume').map(row => [row.identity, row.name, row.fixed]), [
    ['characterVolume:', '旁白及其他', false], ['characterVolume:east', '舟子（1）', true], ['characterVolume:west', '舟子（2）', false],
  ]);
});

test('菜单保留动态启停条件和固定值，隐藏绑定不进入菜单，蓝图只读槽不提权', () => {
  const { project, passage, sound } = fixture();
  ensureGameRuntimeUiObject(project, sound.id).propertyControls = { active: { mode: 'follow', parameterId: 'enabled' } };
  project.variables.find(variable => variable.id === 'speed')!.setting = { visible: false };
  const graph = createBlueprintGraph('function', '读取总音量');
  const read = blueprintNodeDefaults('getPlayerPreference'), store = blueprintNodeDefaults('setVariable');
  read.properties = { preference: 'masterVolume' };
  store.properties = { variableId: 'speed', value: 0 };
  graph.nodes.push(read, store);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', store.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', store.id, 'value'), undefined);
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  for (const enabled of [false, true]) {
    const { book, diagnostics } = compileGodotStory(project, { variables: { enabled } }, 'test');
    assert.deepEqual(diagnostics, []);
    assert.equal(book.preferences.masterVolume, enabled ? .5 : .7);
    assert.equal(book.sessionPreferences.masterVolume.writable, false);
    assert.deepEqual(Object.keys(book.sessionPreferences), ['masterVolume']);
    assert.ok(!book.menuPreferences.some(row => row.key === 'textSpeed'));
    const master = book.menuPreferences.find(row => row.key === 'masterVolume')!;
    const music = book.menuPreferences.find(row => row.key === 'musicVolume')!;
    assert.deepEqual([master.fixed, master.activeId, music.parameterId, music.activeId], [true, 'enabled', 'level', 'enabled']);
  }
});

test('新建工程的字速可从立即显示切回逐字显示，按需携带字音', () => {
  const project = createAuthoringProject();
  const binding = gameRuntimeSlots(project).find(slot => slot.key === 'textSpeed')!.binding;
  assert.ok(binding.source === 'parameter');
  project.playerDefaults = { textSpeed: 50 };
  project.variables.find(variable => variable.id === binding.parameterId)!.initial = 0;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  project.assets.push({ id: 'tap', name: '打字音', path: 'assets/tap.wav', kind: 'audio' });
  passage.lines[0].text = '测试句子';
  passage.lines[0].textPresentation = { speed: 'player', typeSoundId: 'tap' };
  const { book, diagnostics, media } = compileGodotStory(project, {}, 'test');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.preferences.textSpeed, 0);
  assert.equal(book.nodes[passage.id]!.lines![0].duration, 0);
  assert.ok(media.has('tap'));
  assert.ok(book.settingBindings.some(slot => slot.key === 'textSpeed' && slot.parameterId === binding.parameterId));
  assert.ok(!Object.hasOwn(book.preferences, 'windowSize') && !Object.hasOwn(book.preferences, 'fullscreen'));
});

test('常驻对象、组件、名单行和画布根可分别停用，启用参数随试玩初值更新', () => {
  const { project, sound, mix, dialogue } = fixture();
  const root = ensureGameRuntimeUiObject(project, sound.id);
  root.active = false;
  dialogue.enabled = false;
  const compile = (enabled: boolean) => {
    const { book, diagnostics } = compileGodotStory(project, { variables: { enabled } }, 'test');
    assert.deepEqual(diagnostics, []);
    assert.equal(book.preferences.textSpeed, 1);
    assert.equal(book.preferences.musicVolume, gameRuntimePreviewSettings(project).story({ enabled }).project.playerDefaults!.musicVolume);
    return book;
  };
  assert.deepEqual(compile(true).settingBindings, []);
  root.propertyControls = { active: { mode: 'follow', parameterId: 'enabled' } };
  assert.deepEqual(compile(false).preferences.characterVolumes, {});
  assert.deepEqual(compile(true).preferences.characterVolumes, { east: 0 });
  assert.equal(compile(true).settingBindings.find(slot => slot.key === 'musicVolume')?.fallback, .2);
  mix.enabled = false;
  assert.equal(compile(true).preferences.masterVolume, .7);
  sound.enabled = false;
  assert.deepEqual(compile(true).settingBindings, []);
});

test('无效绑定、冲突或超范围的试玩起始值在启动前指明常驻对象', () => {
  const { project, mix, sound } = fixture();
  const issues = (level = .8) => compileGodotStory(project, { variables: { level } }, 'test').diagnostics.map(item => item.message).join(' ');
  assert.match(issues(1.1), /渡口声音.*音乐音量.*起始值/);
  mix.builtin!.fields.musicVolume = { source: 'parameter', parameterId: 'missing' };
  assert.match(issues(), /渡口声音.*音乐音量.*普通参数/);
  mix.builtin!.fields.musicVolume = { source: 'parameter', parameterId: 'level' };
  mix.builtin!.fields.soundVolume = { source: 'parameter', parameterId: 'level' };
  assert.match(issues(), /两个不同设置/);
  delete mix.builtin!.fields.soundVolume;
  const root = ensureGameRuntimeUiObject(project, sound.id);
  root.propertyControls = { active: { mode: 'follow', parameterId: 'speed' } };
  assert.match(issues(), /渡口声音.*启用状态.*普通开关参数/);
});

test('受限脚本组件越权读取在启动前诊断，停用的挂载不阻碍剧情', () => {
  const project = gameRuntimeComponentsFixture();
  const compile = () => compileGodotStory(project, {}, 'test').diagnostics.map(issue => issue.message).join(' ');
  assert.equal(compile(), '');
  const script = project.blueprints.find(graph => graph.id === 'game_counter')!.script!;
  script.source = script.source.replace('getVariableNumber("launches")', 'getVariableNumber("story_sound")');
  assert.match(compile(), /常驻对象「会话」.*自定义组件.*脚本函数.*story_sound.*读取权限/);
  for (const object of project.gameRuntime!.objects) for (const mount of object.components) if (mount.behavior) mount.enabled = false;
  assert.equal(compile(), '');
});

test('选项蓝图保留作者位置，静态绑定使用原参数，动态启停交给试玩时的选项状态', () => {
  const { project, passage, sound } = fixture();
  const graph = createBlueprintGraph('function', '减小声音');
  const read = blueprintNodeDefaults('getPlayerPreference'), write = blueprintNodeDefaults('setPlayerPreference');
  read.properties = { preference: 'characterVolume', characterId: 'east' };
  write.properties = { preference: 'musicVolume', value: .4 };
  graph.nodes.push(read, write);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const before = structuredClone(graph);
  const { book, diagnostics } = compileGodotStory(project, {}, 'test');
  assert.deepEqual(diagnostics, []);
  const program = book.programs[graph.id];
  assert.equal(program.originMap.byInstruction[`origin:${write.id}`].authoringNodeType, write.type);
  const effect = program.blocks.flatMap(block => block.statements).find(item => item.kind === 'effect');
  assert.ok(effect?.kind === 'effect' && effect.capabilityScope === 'player');
  assert.ok(effect.args[0].kind === 'const' && effect.args[0].value === 'level');
  assert.ok(effect.args[1].kind === 'const' && effect.args[1].value === 0 && effect.args[1].dataOrigin?.sourceNodeId === read.id);
  assert.deepEqual(graph, before);
  const issue = () => compileGodotStory(project, {}, 'test').diagnostics.find(item => item.lineId === 'letters')?.message ?? '';
  write.properties.preference = 'masterVolume';
  assert.match(issue(), /总音量.*普通参数/);
  write.properties.preference = 'fullscreen';
  assert.match(issue(), /Godot 暂不支持.*玩家选项/);
  write.properties.preference = 'musicVolume';
  ensureGameRuntimeUiObject(project, sound.id).propertyControls = { active: { mode: 'follow', parameterId: 'enabled' } };
  const dynamic = compileGodotStory(project, {}, 'test');
  assert.deepEqual(dynamic.diagnostics, []);
  const options = dynamic.book.sessionPreferences;
  assert.equal(options.musicVolume.activeId, 'enabled');
  assert.equal(options.musicVolume.parameterId, 'level');
  assert.equal(options.musicVolume.writable, true);
  assert.equal(options['characterVolume:east'].activeId, 'enabled');
  assert.equal(options['characterVolume:east'].writable, false);
  const update = dynamic.book.programs[graph.id].blocks.flatMap(block => block.statements).find(item => item.kind === 'effect');
  assert.ok(update?.kind === 'effect' && update.capabilityScope === 'preference');
  assert.ok(update.args[0].kind === 'const' && update.args[0].value === 'musicVolume');
  assert.ok(update.args[1].kind === 'readState' && update.args[1].scope === 'preference' && update.args[1].key === 'characterVolume:east');
});

test('剧本预览在常驻对象停用时保留临时音量，启用后使用当前参数并保护固定值', () => {
  const { project, passage, sound } = fixture();
  ensureGameRuntimeUiObject(project, sound.id).propertyControls = { active: { mode: 'follow', parameterId: 'enabled' } };
  project.variables.push({ id: 'heard', name: '读到的音乐音量', type: 'number', initial: 0, persistent: false });
  const read = blueprintNodeDefaults('getPlayerPreference');
  read.properties = { preference: 'musicVolume' };
  const addLine = (id: string, enabled: boolean, music?: number, fixed?: boolean) => {
    const graph = createBlueprintGraph('function', id);
    const toggle = blueprintNodeDefaults('setVariable');
    toggle.properties = { variableId: 'enabled', value: enabled };
    const store = blueprintNodeDefaults('setVariable');
    store.properties = { variableId: 'heard', value: 0 };
    const change = (preference: string, value: number, characterId?: string) => {
      const node = blueprintNodeDefaults('setPlayerPreference');
      node.properties = { preference, value, ...(characterId !== undefined ? { characterId } : {}) };
      return node;
    };
    const steps = [toggle];
    if (id === 'temporary') steps.push(change('characterVolume', .25, 'east'), change('characterVolume', .5, ''), change('voiceVolume', .8));
    if (music !== undefined) steps.push(change('musicVolume', music));
    if (fixed) steps.push(change('masterVolume', .1));
    steps.push(store);
    const source = { ...read, id: `read_${id}` };
    graph.nodes.push(...steps, source);
    project.blueprints.push(graph);
    synchronizeBlueprintSignatures(project);
    for (const [index, node] of steps.entries()) {
      assert.equal(connectBlueprintPins(graph, graph.nodes[index].id, index ? 'exec_out' : 'exec', node.id, 'exec_in'), undefined);
    }
    assert.equal(connectBlueprintPins(graph, source.id, 'value', store.id, 'value'), undefined);
    passage.lines.push({ id, text: id, speakerId: 'east', actions: [{ kind: 'blueprint', blueprintId: graph.id }] });
  };
  addLine('temporary', false, .25);
  addLine('enabled', true);
  addLine('changed', true, .4);
  addLine('restore', false);
  addLine('equal_default', true, .2);
  addLine('protected', true, undefined, true);
  const before = structuredClone(project);
  const settings = gameRuntimePreviewSettings(project);
  const check = (lineId: string, heard: number, level: number) => {
    const { context } = linePreviewSnapshot(project, { nodeId: passage.id, lineId });
    assert.equal(context.incomplete, false);
    assert.equal(context.variables.heard, heard);
    assert.equal(context.variables.level, level);
    assert.equal(context.preferences?.musicVolume, .25);
    const story = settings.story(context.variables, context);
    assert.equal(story.project.playerDefaults?.musicVolume, heard);
    return story;
  };
  const inactive = check('temporary', .25, .6);
  assert.equal(inactive.audioGain('voice', 1, 'east'), .7 * .8 * .25);
  assert.equal(inactive.audioGain('voice'), .7 * .8 * .5);
  const active = check('enabled', .6, .6);
  assert.equal(active.audioGain('voice', 1, 'east'), 0);
  assert.equal(active.audioGain('voice'), .2);
  assert.equal(active.audioGain('voice', 1, null), .4);
  check('changed', .4, .4);
  check('restore', .25, .4);
  check('equal_default', .2, .2);
  const denied = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'protected' }).context;
  assert.equal(denied.incomplete, true);
  assert.equal(settings.story(denied.variables, denied).audioGain('music'), .1);
  assert.deepEqual(project, before);
});

test('未绑定的玩家选项在蓝图执行时取值，角色、旁白、原有参数和调试记录各自独立', () => {
  const { project, passage } = fixture();
  const graph = createBlueprintGraph('function', '调整渡口声音');
  const setVoice = blueprintNodeDefaults('setPlayerPreference');
  setVoice.properties = { preference: 'characterVolume', characterId: 'west', value: .25 };
  const readVoice = blueprintNodeDefaults('getPlayerPreference');
  readVoice.properties = { preference: 'characterVolume', characterId: 'west' };
  const setNarrator = blueprintNodeDefaults('setPlayerPreference');
  setNarrator.properties = { preference: 'characterVolume', characterId: '', value: 1 };
  const readMusic = blueprintNodeDefaults('getPlayerPreference');
  readMusic.properties = { preference: 'ambientVolume' };
  const store = blueprintNodeDefaults('setVariable');
  store.properties = { variableId: 'speed', value: 0 };
  graph.nodes.push(setVoice, readVoice, setNarrator, readMusic, store);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', setVoice.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, setVoice.id, 'exec_out', setNarrator.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, readVoice.id, 'value', setNarrator.id, 'value'), undefined);
  assert.equal(connectBlueprintPins(graph, setNarrator.id, 'exec_out', store.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, readMusic.id, 'value', store.id, 'value'), undefined);
  passage.lines[0].actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const original = structuredClone(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'test');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, original);
  assert.deepEqual(book.playerVariableIds, ['level']);
  assert.deepEqual(book.variables, { level: .6, speed: 10, enabled: false });
  assert.equal(book.sessionPreferences['characterVolume:west'].writable, true);
  assert.equal(book.sessionPreferences['characterVolume:'].characterId, '');
  assert.equal(book.sessionPreferences.ambientVolume.writable, false);
  assert.deepEqual(book.preferences.characterVolumes, { east: 0 });
  const values = new Map<string, number>([['preference/ambientVolume', .3]]);
  const result = createBlueprintIrVm(book.programs, {
    readState: (scope, key) => values.get(`${scope}/${key}`),
    writeState: (scope, key, value) => { values.set(`${scope}/${key}`, Number(value)); },
  }).start(graph.id);
  assert.equal(result.status, 'completed');
  assert.equal(values.get('preference/characterVolume:west'), .25);
  assert.equal(values.get('preference/characterVolume:'), .25);
  assert.equal(values.get('project/speed'), .3);
  const packet = parseBlueprintDebugPacket(result.debugPacket);
  assert.ok(packet);
  const writes = packet.entries.filter(entry => entry.kind === 'write');
  assert.deepEqual(writes.map(entry => entry.scope), ['preference', 'preference', 'project']);
  const view = blueprintTraceView(project);
  assert.deepEqual(writes.map(view.state), ['玩家选项 / 角色单独音量 / 舟子', '玩家选项 / 角色单独音量 / 旁白及其他', '作品参数 / 当前速度']);
  assert.ok(packet.entries.some(entry => entry.kind === 'output' && entry.nodeId === readVoice.id && entry.value === .25));
  assert.equal(parseBlueprintDebugPacket({ ...packet, entries: [{ ...writes[0], variableId: '' }] }), undefined);
});

test('后文才设置未绑定字速时，前文跟随玩家的台词也能在重新开始时播放字音', () => {
  const project = createProject();
  project.playerDefaults = { textSpeed: 0 };
  project.assets.push({ id: 'tap', name: '字音', kind: 'audio', path: 'assets/tap.wav' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'early', text: '听到了吗？', actions: [], textPresentation: { speed: 'player', typeSoundId: 'tap' } }];
  const graph = createBlueprintGraph('function', '恢复字速');
  const change = blueprintNodeDefaults('setPlayerPreference');
  change.properties = { preference: 'textSpeed', value: 8 };
  graph.nodes.push(change);
  project.blueprints.push(graph);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', change.id, 'exec_in'), undefined);
  const compile = () => compileGodotStory(project, {}, 'test');
  assert.equal(compile().media.has('tap'), false);
  assert.deepEqual(compile().book.sessionPreferences, {});
  passage.lines.push({ id: 'later', text: '现在开始', actions: [{ kind: 'blueprint', blueprintId: graph.id }] });
  const { book, media, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.ok(media.has('tap'));
  assert.equal(book.nodes[passage.id]!.lines![0].playerTiming?.speed, 0);
  assert.deepEqual(book.variables, {});
  assert.deepEqual(book.playerVariableIds, []);
  assert.deepEqual(book.settingBindings, []);
  assert.equal(book.sessionPreferences.textSpeed.writable, true);
  change.properties.value = -1;
  assert.ok(compile().diagnostics.some(issue => issue.lineId === 'later' && /文字速度.*超出/.test(issue.message)));
});

test('普通参数不能伪装玩家选项，未注册的节点和其他执行环境也不能借用试玩权限', () => {
  const graph = createBlueprintGraph('function', '选择字速');
  const change = blueprintNodeDefaults('setPlayerPreference');
  change.properties = { preference: 'textSpeed', value: 20 };
  graph.nodes.push(change);
  const preferenceSlots = new Map([[change.id, { key: 'textSpeed', type: 'number' as const }]]);
  for (const profile of ['preview-flow', 'godot-component-transaction', 'preview-component-transaction'] as const) {
    assert.equal(lowerBlueprintGraph({}, graph, { profile, preferenceSlots }).blocks.length, 0);
  }
  assert.equal(lowerBlueprintGraph({}, graph, { profile: 'godot-flow', preferenceSlots: new Map() }).blocks.length, 0);
  assert.equal(lowerBlueprintGraph({}, { ...graph, componentDefinition: {} }, { profile: 'godot-flow', preferenceSlots }).blocks.length, 0);
  change.type = 'setVariable';
  change.properties = { variableId: 'textSpeed', scope: 'preference', value: 20 };
  assert.equal(lowerBlueprintGraph({}, graph, { profile: 'godot-flow', preferenceSlots }).blocks.length, 0);
});

test('角色输入按每个调用位置检查，常驻绑定、临时选项、只读与已删除角色分别处理', () => {
  const { project, passage, sound } = fixture();
  const graph = createBlueprintGraph('function', '单独降低音量');
  graph.exposedInputs.push(blueprintPin('speaker', '角色', 'input', 'character', 'east'));
  const speaker = blueprintNodeDefaults('getInput'), read = blueprintNodeDefaults('getPlayerPreference');
  const change = blueprintNodeDefaults('setPlayerPreference'), store = blueprintNodeDefaults('setVariable');
  speaker.properties = { inputId: 'speaker' };
  change.properties = { preference: 'characterVolume', value: .4 };
  read.properties = { preference: 'characterVolume' };
  store.properties = { variableId: 'speed', value: 0 };
  graph.nodes.push(speaker, change, read, store);
  project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  for (const node of [read, change]) assert.equal(connectBlueprintPins(graph, speaker.id, 'value', node.id, 'characterId'), undefined);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', change.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, change.id, 'exec_out', store.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', store.id, 'value'), undefined);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id, inputs: { speaker: 'west' } }];
  passage.lines.push({ id: 'second', text: '轮到谁？', actions: [{ kind: 'blueprint', blueprintId: graph.id }] });
  const compile = () => compileGodotStory(project, {}, 'session');
  assert.ok(compile().diagnostics.some(issue => issue.lineId === 'second' && /单独降低音量.*舟子.*固定/.test(issue.message)));
  const voices = sound.components.find(component => component.builtin?.type === 'characterVolumeList')!;
  project.variables.push({ id: 'east_voice', name: '东岸音量', type: 'number', initial: .7, persistent: false });
  voices.builtin!.entries![0].binding = { source: 'parameter', parameterId: 'east_voice' };
  const { book, diagnostics } = compile();
  assert.deepEqual(diagnostics, []);
  assert.equal(book.sessionPreferences['characterVolume:east'].parameterId, 'east_voice');
  assert.equal(book.sessionPreferences['characterVolume:west'].parameterId, undefined);
  const seen: string[] = [];
  const vm = createBlueprintIrVm(book.programs, {
    readState: (scope, key) => { seen.push(`读 ${scope}/${key}`); return .4; },
    writeState: (scope, key) => { if (scope === 'preference') seen.push(`写 ${scope}/${key}`); },
  });
  assert.equal(vm.start(graph.id, { speaker: 'west' }).status, 'completed');
  assert.equal(vm.start(graph.id).status, 'completed');
  assert.deepEqual(seen, ['写 preference/characterVolume:west', '读 preference/characterVolume:west',
    '写 preference/characterVolume:east', '读 preference/characterVolume:east']);
  passage.lines[1].actions = [{ kind: 'blueprint', blueprintId: graph.id, inputs: { speaker: 'removed' } }];
  assert.ok(compile().diagnostics.some(issue => issue.lineId === 'second' && /角色已不存在/.test(issue.message)));
});
