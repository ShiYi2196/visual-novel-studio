import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs } from '../src/core/blueprint-authoring';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createMediaVisual } from '../src/core/media-command';
import { createProject, projectSchema, type Project, type StageAction, type VisualObject } from '../src/core/model';
import { arrangePerformanceTimeline, performanceTimeline } from '../src/core/performance-timeline';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { latestProjectFormat } from '../src/core/project-format';
import { addProjectGraphs } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { instantiateVisualComposition } from '../src/core/visual-composition';
import { createVisualObject } from '../src/core/visual-object';
import { addVisualParameter, visualAtPath } from '../src/core/visual-parameters';
import { prepareBlueprintAction } from '../src/runtime/godot-blueprint-actions';
import { compileGodotStory } from '../src/runtime/godot-story';
import { stageTextLibrary } from '../src/runtime/godot-text-motion';

function fixture(...actions: StageAction[]) {
  const project = createProject('灯塔信号');
  project.schemaVersion = latestProjectFormat;
  project.assets.push(
    { id: 'beacon', name: '灯塔', kind: 'video', path: 'assets/signal.MP4' },
    { id: 'ocean', name: '海面', kind: 'video', path: 'assets/ocean.webm' },
    { id: 'cloud', name: '云层', kind: 'video', path: 'assets/cloud.ogv' },
    { id: 'mask', name: '遮罩', kind: 'image', path: 'assets/mask.png' },
    { id: 'caption', name: '字幕字体', kind: 'font', path: 'assets/caption.otf' },
    { id: 'bell', name: '钟声', kind: 'audio', path: 'assets/bell.ogg' },
  );
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [{ id: 'first', text: '起风了。', actions }];
  const compile = () => {
    ensureAssetAssignments(project);
    const parsed = projectSchema.parse(project);
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    const original = structuredClone(parsed);
    const result = compileGodotStory(parsed, {}, 'video');
    assert.deepEqual(result.diagnostics, []);
    assert.deepEqual(parsed, original);
    return { ...result, steps: result.book.nodes[passage.id]!.lines![0].actions };
  };
  return { project, passage, compile };
}

function compositionInstance(project: Project, group: VisualObject, name: string, instanceId: string) {
  const resource = blueprintFromPerformance(project, [group], name);
  resource.timelineComponent = true;
  resource.visualComposition = true;
  addProjectGraphs(project, resource);
  return instantiateVisualComposition(project, resource.id, instanceId);
}

test('Godot 直放视频保留设定时长、入点和包络，同一素材只登记首次调用，遮罩、字体与音效独立收集', () => {
  const clip = { ...createMediaVisual('video', 'beacon', { duration: 5, wait: true, fit: 'cover', volume: .4 }),
    mediaOffset: 1.25, sourceDuration: 2, fadeIn: .2, fadeOut: .5, muted: false, maskAssetId: 'mask' };
  const source = fixture(clip, createMediaVisual('text', '远处的灯', { fontAssetId: 'caption' }), { kind: 'sound', assetId: 'bell' });
  const loop = { ...clip, instanceId: 'loop', loop: true, muted: true, volume: 0, wait: false };
  source.passage.lines.push({ id: 'next', text: '灯还亮着。', actions: [loop] });
  const { book, steps, media } = source.compile();
  assert.deepEqual(steps[0], { ...clip, particleCount: 0, nodeCount: 1 });
  assert.deepEqual(book.nodes[source.passage.id]!.lines![1].actions[0], { ...loop, particleCount: 0, nodeCount: 1 });
  assert.deepEqual([...media.values()].map(({ asset, extension }) => [asset.kind, extension]), [
    ['video', 'mp4'], ['image', 'png'], ['font', 'otf'], ['audio', 'ogg'],
  ]);
  assert.deepEqual(media.get('beacon')?.location, { nodeId: source.passage.id, lineId: 'first' });
});

test('Godot 组合先应用实例的视频参数，保留子层起点和常驻静音设置，只收集最终素材', () => {
  const { project, passage, compile } = fixture();
  const child = { ...createMediaVisual('video', 'beacon', { lifetime: 'persistent', loop: true }),
    sourceDuration: 3, mediaOffset: .75, startAt: .5, muted: true };
  const group = { ...createVisualObject('group'), children: [child] };
  const parameter = addVisualParameter(group, child.instanceId, ['assetId'], 'asset', 'beacon', '背景视频');
  const instance = compositionInstance(project, group, '海景', 'view');
  instance.parameterValues = { [parameter]: 'ocean' };
  passage.lines[0].actions = [instance];
  const { media, steps } = compile();
  assert.deepEqual([...media.keys()], ['ocean']);
  assert.equal(media.get('ocean')?.extension, 'webm');
  const [root] = steps;
  assert.ok(root.kind === 'visual' && root.nodeCount === 3);
  const video = root.children![0].children![0];
  assert.deepEqual([video.content, video.assetId, video.mediaOffset, video.startAt], ['video', 'ocean', .75, .5]);
  assert.deepEqual([video.persistent, video.loop, video.muted, video.sourceDuration], [true, true, true, undefined]);
});

test('组合资源实例化保留非循环视频的作者时长，Godot 按实例缩放，编辑器预览按最终素材限时', () => {
  const { project, passage, compile } = fixture();
  const clip = { ...createVisualObject('video', 'beacon'), duration: 4, startAt: .5, sourceDuration: 2, mediaOffset: .5 };
  const group = { ...createVisualObject('group'), duration: 5, children: [clip] };
  const asset = addVisualParameter(group, clip.instanceId, ['assetId'], 'asset', 'beacon', '灯塔视频');
  const instance = compositionInstance(project, group, '远景', 'distant');
  const original = instance.children![0].children![0];
  assert.deepEqual([original.duration, original.sourceDuration], [4, 2]);
  instance.duration = 10;
  const swapped = instantiateVisualComposition(project, instance.compositionId!, 'nearby');
  swapped.parameterValues = { [asset]: 'ocean' };
  passage.lines[0].actions = [instance, swapped];
  const { steps, media } = compile();
  const [scaled, replaced] = steps;
  assert.ok(scaled.kind === 'visual' && replaced.kind === 'visual');
  const video = scaled.children![0].children![0];
  const changed = replaced.children![0].children![0];
  assert.deepEqual([video.startAt, video.duration, video.sourceDuration, video.mediaOffset], [1, 8, 2, .5]);
  assert.deepEqual([changed.assetId, changed.duration, changed.sourceDuration], ['ocean', 4, undefined]);
  assert.deepEqual([...media.keys()], ['beacon', 'ocean']);
  const [preview, replacement] = expandPreviewActions(project, [instance, swapped], previewActionContext(project));
  assert.ok(preview.kind === 'visual' && replacement.kind === 'visual');
  assert.equal(preview.children![0].children![0].duration, 1.5);
  assert.equal(replacement.children![0].children![0].duration, 4);
});

test('Godot 蓝图中的普通组合先设置子视频时长再整体缩放，组合参数只应用一次', () => {
  const { project, passage, compile } = fixture();
  const clip = { ...createVisualObject('video', 'beacon'), duration: 2, sourceDuration: 1, startAt: .5 };
  const group = { ...createVisualObject('group'), duration: 4, retimeOnDuration: true, children: [clip] };
  const duration = addVisualParameter(group, clip.instanceId, ['duration'], 'number', 2, '视频时长');
  const graph = blueprintFromPerformance(project, [group], '灯塔特写');
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  node.properties.object_duration = 8;
  node.properties['object_parameter_' + duration] = 3;
  addProjectGraphs(project, graph);
  passage.lines[0].actions = [{ kind: 'blueprint', blueprintId: graph.id }];
  const [{ action }] = Object.values(compile().book.stageActions).flat();
  assert.ok(action.kind === 'visual' && action.duration === 8);
  const video = action.children![0];
  assert.deepEqual([video.startAt, video.duration, video.sourceDuration], [1, 6, 1]);
});

test('Godot 嵌套组合逐层传递蓝图的视频参数，换源时清除片长缓存并按调用时长缩放', () => {
  const { project, passage, compile } = fixture();
  const clip = { ...createVisualObject('video', 'beacon'), duration: 3, sourceDuration: 1, mediaOffset: .25, startAt: .5 };
  const inner = { ...createVisualObject('group'), children: [clip], duration: 4 };
  const innerAsset = addVisualParameter(inner, clip.instanceId, ['assetId'], 'asset', 'beacon', '视频');
  const layer = compositionInstance(project, inner, '灯光', 'light');
  const outer = { ...createVisualObject('group'), children: [layer], duration: 4 };
  const outerAsset = addVisualParameter(outer, layer.instanceId, ['parameterValues', innerAsset], 'asset', 'beacon', '信号视频');
  const scene = compositionInstance(project, outer, '夜景', 'night');
  const graph = blueprintFromPerformance(project, [scene], '切换信号');
  const fields = performanceInputs(graph);
  exposePerformanceInputs(graph, ['object_duration', 'object_parameter_' + outerAsset].map(pinId => fields.find(field => field.pinId === pinId)!));
  addProjectGraphs(project, graph);
  const [duration, asset] = graph.exposedInputs;
  const call = { kind: 'blueprint', blueprintId: graph.id } as const;
  passage.lines[0].actions = [call, { ...call, inputs: { [duration.id]: 8, [asset.id]: 'cloud' } }];
  const { book, media } = compile();
  const variants = Object.values(book.stageActions).flat();
  const videos = variants.map(({ action }) => {
    assert.ok(action.kind === 'visual' && action.nodeCount === 5);
    return visualAtPath(action, [0, 0, 0, 0]);
  });
  assert.deepEqual(videos.map(video => [video.assetId, video.startAt, video.duration, video.mediaOffset, video.sourceDuration]), [
    ['beacon', .5, 3, .25, 1], ['cloud', 1, 6, .25, undefined],
  ]);
  assert.deepEqual([...media.keys()], ['beacon', 'cloud']);
});

test('Godot 蓝图及时间轴预设按实际输入收集视频，换源清除旧片长，复用相同的调用参数', () => {
  const { project, passage, compile } = fixture();
  const clip = { ...createVisualObject('video', 'beacon'), duration: 4, sourceDuration: 2, mediaOffset: .5, wait: true };
  const graph = blueprintFromPerformance(project, [clip], '远眺');
  addProjectGraphs(project, graph);
  const call = { kind: 'blueprint', blueprintId: graph.id } as const;
  passage.lines[0].actions = [call];
  const [original] = Object.values(compile().book.stageActions).flat();
  assert.ok(original.action.kind === 'visual');
  assert.deepEqual([original.action.duration, original.action.sourceDuration, original.action.wait], [4, 2, true]);
  const timeline = performanceTimeline(project, graph);
  arrangePerformanceTimeline(project, graph, timeline.clips, timeline.tracks);
  exposePerformanceInputs(graph, performanceInputs(graph).filter(field => field.pinId === 'object_assetId'));
  const replaced = { ...call, inputs: { [graph.exposedInputs[0].id]: 'cloud' } };
  passage.lines.push({ id: 'clouds', text: '云层遮住了光。', actions: [replaced, replaced] });
  const { book, media } = compile();
  const variants = Object.values(book.stageActions).flat();
  assert.equal(variants.length, 2);
  const changed = variants[1].action;
  assert.ok(changed.kind === 'visual' && changed.content === 'video');
  assert.deepEqual([changed.assetId, changed.duration, changed.mediaOffset, changed.sourceDuration, changed.wait], ['cloud', 4, .5, undefined, false]);
  assert.deepEqual([...media.keys()], ['beacon', 'cloud']);
  assert.equal(media.get('cloud')?.extension, 'ogv');
  assert.equal(media.get('cloud')?.location.lineId, 'clouds');
});

test('Godot 蓝图视频拒绝覆盖片长缓存、错误类型和负时长，失败时不登记素材', () => {
  const { project } = fixture();
  const raw = JSON.stringify({ ...createVisualObject('video', 'beacon'), duration: 4, sourceDuration: 2 });
  const media: string[] = [];
  const sources = { stageText: stageTextLibrary(), requireMedia: (id: string) => media.push(id) };
  const prepare = (inputs: Record<string, number | string>) => prepareBlueprintAction(project, raw, inputs, undefined, sources);
  assert.throws(() => prepare({ object_sourceDuration: 9 }), /无效参数引脚.*object_sourceDuration/);
  assert.throws(() => prepare({ object_assetId: 1 }), /类型不符.*object_assetId/);
  assert.throws(() => prepare({ object_duration: -1 }), /演出参数超出允许范围/);
  assert.deepEqual(media, []);
});

test('Godot 本句时间轴保留视频触发点、循环区间和整表等待，错误定位到本句时刻及素材', () => {
  const sheet = createLinePerformance('night');
  sheet.name = '夜航';
  sheet.waitForEnd = true;
  const track = addLineTrack(sheet, 'image');
  const clip = { ...createVisualObject('video', 'ocean'), duration: 4, loop: true, sourceDuration: 1.5, mediaOffset: .5 };
  putLineCue(sheet, track.id, .75, clip);
  const { project, passage, compile } = fixture(sheet);
  const { steps, media } = compile();
  assert.deepEqual(steps, [{ kind: 'linePerformance', id: 'night', hold: 4.75, cues: [
    { at: .75, action: { ...clip, nodeCount: 1, particleCount: 0 } },
  ] }]);
  assert.deepEqual(media.get('ocean')?.location, { nodeId: passage.id, lineId: 'first' });
  project.assets.find(asset => asset.id === 'ocean')!.path = 'assets/ocean.mov';
  const rejected = compileGodotStory(project, {}, 'video');
  assert.equal(rejected.diagnostics.length, 1);
  const [issue] = rejected.diagnostics;
  assert.deepEqual([issue.nodeId, issue.lineId, issue.assetId], [passage.id, 'first', 'ocean']);
  assert.match(issue.message, /夜航.*0[.]75 秒.*视频.*海面.*格式.*mp4.*webm.*ogv/);
  assert.equal(rejected.media.has('ocean'), false);
});

test('Godot 缺失视频和素材类型错误分别定位到直放与蓝图调用，拒绝生成无效演出', () => {
  const { project, passage } = fixture(createVisualObject('video', 'missing'));
  const graph = blueprintFromPerformance(project, [createVisualObject('video', 'mask')], '信号回放');
  addProjectGraphs(project, graph);
  passage.lines.push({ id: 'replay', text: '再看一次。', actions: [{ kind: 'blueprint', blueprintId: graph.id }] });
  const { book, media, diagnostics } = compileGodotStory(project, {}, 'video');
  assert.deepEqual(diagnostics.map(issue => [issue.nodeId, issue.lineId, issue.assetId]), [
    [passage.id, 'first', 'missing'], [passage.id, 'replay', 'mask'],
  ]);
  assert.match(diagnostics[0].message, /视频.*missing.*不存在/);
  assert.match(diagnostics[1].message, /信号回放.*视频.*遮罩.*类型不符/);
  assert.deepEqual(book.nodes[passage.id]!.lines![0].actions, []);
  assert.deepEqual(Object.values(book.stageActions).flat(), []);
  assert.equal(media.size, 0);
});
