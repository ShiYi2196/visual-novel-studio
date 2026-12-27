import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { createAudioClip } from '../src/core/audio-clip';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { lowerBlueprintGraph } from '../src/core/blueprints/lowering';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture(...actions: StageAction[]) {
  const project = createProject('雨声与脚步');
  project.schemaVersion = latestProjectFormat;
  project.assets.push({ id: 'rain', kind: 'audio', name: '细雨', path: 'assets/rain.ogg', category: 'sound' },
    { id: 'step', kind: 'audio', name: '脚步', path: 'assets/step.wav', category: 'sound' },
    { id: 'theme', kind: 'audio', name: '庭院', path: 'assets/theme.mp3', category: 'bgm' });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'rain_line', text: '雨又下起来了。', actions }];
  const graph = blueprintFromPerformance(project, actions, '雨声渐近');
  const call = { kind: 'blueprint' as const, blueprintId: graph.id };
  const bind = () => {
    project.blueprints.push(graph);
    passage.lines[0].actions = [call];
  };
  const compile = () => {
    ensureAssetAssignments(project);
    assert.deepEqual(validateProject(projectSchema.parse(project)).filter(issue => issue.severity === 'error'), []);
    const original = structuredClone(project);
    const result = compileGodotStory(project, {}, 'audio');
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(project, original);
    return result;
  };
  const invalid = (pattern: RegExp) => {
    const issues = compileGodotStory(project, {}, 'audio').diagnostics;
    assert.ok(issues.some(issue => issue.nodeId === passage.id && issue.lineId === 'rain_line' && pattern.test(issue.message)), JSON.stringify(issues));
  };
  return { project, passage, graph, call, bind, compile, invalid };
}

test('Godot 普通台词可先设置空轨音量，再播放音乐和已截取的独立音频片段', () => {
  const clip = { ...createAudioClip('rain', '细雨', 4, 'voice'), offset: 1.25, volume: .75, fadeIn: .5, fadeOut: 2, wait: true };
  const source = fixture({ kind: 'musicVolume', track: 2, fade: .25, volume: 0 },
    { kind: 'music', track: 2, assetId: 'theme', loop: true, fade: .5 }, clip,
    { kind: 'stopMusic', track: 2, fade: 0 }, { ...clip, instanceId: 'empty', offset: 4 });
  const { book, media } = source.compile();
  const [volume, music, sound, stopped, empty] = book.nodes[source.passage.id]!.lines![0].actions;
  assert.deepEqual(volume, { kind: 'musicVolume', track: 2, fade: .25, volume: 0 });
  assert.ok(music.kind === 'music' && music.track === 2 && music.loop);
  assert.deepEqual(sound, { ...clip, duration: 2.75 });
  assert.deepEqual(stopped, { kind: 'stopMusic', track: 2, fade: 0 });
  assert.ok(empty.kind === 'audioClip' && empty.duration === 0);
  assert.deepEqual([...media.keys()], ['theme', 'rain']);
});

test('轨道音量从现有节点声明生成顺序固定的 IR，不把音量作为素材 ID，也不放开其他播放器', () => {
  const source = fixture({ kind: 'musicVolume', track: 3, volume: .7, fade: 1.2 });
  const { project, graph } = source;
  source.bind();
  graph.nodes[1].pins.reverse();
  const { book, media } = source.compile();
  assert.equal(media.size, 0);
  const effect = book.programs[graph.id].blocks.flatMap(block => block.statements).find(statement => statement.kind === 'effect');
  assert.ok(effect && effect.effectId === 'setMusicVolume');
  assert.equal(effect.capabilityScope, 'music:3');
  assert.deepEqual(effect.args.map(argument => argument.kind === 'const' && argument.value), [.7, 1.2]);
  assert.ok(lowerBlueprintGraph(project, graph, { profile: 'godot-component-transaction' }).diagnostics.some(issue => issue.code === 'unsupportedNode'));
  graph.nodes[1].properties.track = 0;
  source.invalid(/轨道/);
  delete graph.nodes[1].properties.track;
  graph.nodes[1].properties.volume = 2;
  source.invalid(/背景音乐音量/);
  graph.nodes[1].properties.volume = .8;
  graph.nodes[1].properties.fade = -.1;
  source.invalid(/渐变秒数/);
  graph.nodes[1].pins = graph.nodes[1].pins.filter(pin => pin.id !== 'volume');
  source.invalid(/缺少声明引脚/);
});

test('复用音频蓝图时换素材清除旧时长，保留原片段参数和等待，不向播放器传原始动作 JSON', () => {
  const clip = { ...createAudioClip('rain', '雨声', 2), offset: 1.5, wait: true };
  const source = fixture(clip);
  const { graph, passage, call } = source;
  source.bind();
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => ['clip_assetId', 'clip_duration'].includes(field.pinId)));
  const [asset, seconds] = graph.exposedInputs;
  const step = { ...call, inputs: { [asset.id]: 'step', [seconds.id]: 6 } };
  passage.lines.push({ id: 'step_line', text: '脚步近了。', actions: [step, step] });
  const { book, media } = source.compile();
  assert.deepEqual([...media.keys()], ['rain', 'step']);
  const variants = Object.values(book.stageActions).flat();
  assert.equal(variants.length, 2);
  const [original, changed] = variants.map(item => item.action);
  assert.ok(original.kind === 'audioClip' && changed.kind === 'audioClip');
  assert.equal(original.duration, .5);
  assert.equal(changed.sourceDuration, undefined);
  assert.equal(changed.duration, 6);
  assert.equal(changed.offset, 1.5);
  assert.equal(changed.wait, true);
  assert.equal(changed.instanceId, clip.instanceId);
  assert.doesNotMatch(JSON.stringify(book.programs), /\\"kind\\":\\"audioClip\\"/);
});

test('蓝图允许用变量控制片段时间和音量，音量分类和音频资源必须预先确定', () => {
  const source = fixture(createAudioClip('rain', '雨声', 3), { kind: 'musicVolume', volume: 1, fade: 0 });
  const { graph, project } = source;
  source.bind();
  project.variables.push({ id: 'gain', name: '声音强度', type: 'number', persistent: false, initial: .25 },
    { id: 'bus', name: '分类', type: 'string', persistent: false, initial: 'music' });
  const reader = blueprintNodeDefaults('getVariable');
  reader.properties.variableId = 'gain';
  reader.pins[0].dataType = 'number';
  graph.nodes.push(reader);
  const keys = ['clip_duration', 'clip_offset', 'clip_volume', 'clip_fadeIn', 'clip_fadeOut'];
  for (const key of keys) assert.equal(connectBlueprintPins(graph, reader.id, 'value', graph.nodes[1].id, key), undefined);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', graph.nodes[2].id, 'volume'), undefined);
  const { book } = source.compile();
  const [variant] = Object.values(book.stageActions).flat();
  assert.deepEqual(variant.runtime, keys);
  assert.deepEqual(variant.values, { clip_assetId: 'rain', clip_bus: 'sound' });
  const effect = book.programs[graph.id].blocks.flatMap(block => block.statements).find(statement => statement.kind === 'effect' && statement.effectId === 'setMusicVolume');
  assert.ok(effect?.kind === 'effect' && effect.capabilityScope === 'music' && effect.args[0].kind === 'readState');
  const bus = blueprintNodeDefaults('getVariable');
  bus.properties.variableId = 'bus';
  bus.pins[0].dataType = 'string';
  graph.nodes.push(bus);
  assert.equal(connectBlueprintPins(graph, bus.id, 'value', graph.nodes[1].id, 'clip_bus'), undefined);
  source.invalid(/音量分类.*启动时确定/);
});

test('Godot 音频错误定位到调用行，禁止非安全轨道和被公开输入覆盖的非法音量', () => {
  const source = fixture({ kind: 'musicVolume', track: 1, volume: 1, fade: 0 });
  const { graph, passage, call } = source;
  passage.lines[0].actions = [{ kind: 'stopMusic', track: Number.MAX_SAFE_INTEGER + 1, fade: 0 }];
  source.invalid(/轨道/);
  passage.lines[0].actions = [{ ...createAudioClip('rain', '雨声', 1), offset: -1 }];
  source.invalid(/雨声.*截取/);
  passage.lines[0].actions = [createAudioClip('unknown', '未知', 1)];
  source.invalid(/素材.*不存在/);
  source.bind();
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.pinId === 'volume')!]);
  passage.lines[0].actions = [{ ...call, inputs: { [graph.exposedInputs[0].id]: 1.1 } }];
  source.invalid(/背景音乐音量/);
});
