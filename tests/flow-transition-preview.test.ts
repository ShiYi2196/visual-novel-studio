import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultShowCharacter } from '../src/core/character-presets';
import { flowTransitionPreview } from '../src/core/flow-transition-preview';
import { createMediaVisual } from '../src/core/media-command';
import { connectNode, createProject, newNode, projectSchema, type PassageNode, type StageAction } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';

function connectedPassages() {
  const project = createProject('连线过渡参考帧');
  const start = project.nodes.find(node => node.kind === 'start')!;
  const source = project.nodes.find(node => node.kind === 'passage')!;
  const end = project.nodes.find(node => node.kind === 'end')!;
  const target: PassageNode = { ...source, id: 'arrival', name: '靠岸', lines: [{ id: 'first', text: '到港了。', actions: [] }] };
  source.next = target.id;
  source.lines = [{ id: 'last', text: '看到灯塔了。', actions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] }];
  project.nodes.splice(2, 0, target);
  project.assets = ['sea', 'port', 'portrait', 'lamp'].map(id => ({ id, name: id, kind: 'image', path: `assets/${id}.png`, width: 320, height: 480 }));
  project.characters.push({ id: 'guide', name: '向导', color: '#219583', expressions: [{ id: 'normal', name: '平静', assetId: 'portrait' }] });
  return { project, start, source, target, end };
}

function expectSample({ project, source }: ReturnType<typeof connectedPassages>, reason: RegExp) {
  const preview = flowTransitionPreview(project, source.id, 'next');
  assert.ok(preview.kind === 'sample');
  assert.match(preview.reason, reason);
}

test('只沿真实出口继承前文，采本段末句和下段首句，不读取后句演出或改写工程', () => {
  const { project, start, source, target, end } = connectedPassages();
  const opening: PassageNode = { ...source, id: 'opening', name: '启程', next: source.id };
  start.next = opening.id;
  source.lines = [
    { id: 'early', text: '出发。', actions: [createMediaVisual('image', 'lamp', { instanceId: 'old' })] },
    { id: 'final', text: '看到灯塔了。', speakerId: 'guide', actions: [defaultShowCharacter(), createMediaVisual('image', 'lamp', { instanceId: 'light', x: .75, width: .2 })] },
  ];
  target.lines[0].actions.push({ kind: 'background', assetId: 'port', transition: 'fade', wait: true, duration: .6 });
  target.lines.push({ id: 'later', text: '下一句', actions: [{ kind: 'blueprint', blueprintId: 'later_event' }] });
  project.nodes = [start, target, end, source, opening];
  project.schemaVersion = pageAndBindingFormat(project);
  const saved = projectSchema.parse(project), original = structuredClone(saved);
  const preview = flowTransitionPreview(saved, source.id, 'next');
  assert.ok(preview.kind === 'reference');
  assert.deepEqual([preview.before.nodeId, preview.before.lineId, preview.after.nodeId, preview.after.lineId], [source.id, 'final', target.id, 'first']);
  const before = preview.before.sample, after = preview.after.sample;
  assert.equal(before.state.backgroundId, 'sea');
  assert.equal(before.state.actors.get('guide')?.expressionId, 'normal');
  assert.deepEqual([...before.state.visuals.keys()], ['light']);
  assert.equal(before.state.visuals.get('light')?.object.keyframes[0].x, .75);
  assert.equal(after.state.backgroundId, 'port');
  assert.equal(after.state.actors.size + after.state.visuals.size, 0);
  assert.equal(after.transition, undefined);
  assert.equal(after.state.audio, undefined);
  assert.deepEqual(preview.assets.map(asset => asset.id).sort(), ['lamp', 'port', 'portrait', 'sea']);
  assert.deepEqual(saved, original);
});

test('沿用场景入口和持续对象，清除仅本句道具，新场景首句取阻塞叠化完成帧', () => {
  const { project, source, target } = connectedPassages();
  project.scenes[0].entryActions = source.lines[0].actions;
  source.lines[0].actions = [
    defaultShowCharacter({ characterId: 'guide', lifetime: 'persistent', transition: 'none' }),
    createMediaVisual('image', 'lamp', { instanceId: 'temporary' }),
    createMediaVisual('image', 'lamp', { instanceId: 'held', lifetime: 'persistent' }),
  ];
  const sameScene = flowTransitionPreview(project, source.id, 'next');
  assert.ok(sameScene.kind === 'reference');
  assert.equal(sameScene.after.sample.state.backgroundId, 'sea');
  assert.deepEqual([...sameScene.after.sample.state.visuals.keys()], ['held']);
  target.sceneId = 'arrival_scene';
  project.scenes.push({ ...project.scenes[0], id: target.sceneId, name: '码头', entryActions: [{ kind: 'background', assetId: 'port', transition: 'dissolve', wait: true }] });
  const nextScene = flowTransitionPreview(project, source.id, 'next');
  assert.ok(nextScene.kind === 'reference');
  assert.equal(nextScene.after.sample.state.backgroundId, 'port');
  assert.equal(nextScene.after.sample.state.actors.get('guide')?.expressionId, 'normal');
  assert.equal(nextScene.after.sample.state.visuals.size, 0);
  assert.equal(nextScene.after.sample.transition, undefined);
});

test('没有背景也能从仅角色切换到仅图片道具，保留镜头和非发言表情', () => {
  const { project, source, target } = connectedPassages();
  project.characters[0].expressions.push({ id: 'quiet', name: '沉默', assetId: 'sea' });
  project.characters[0].nonSpeakerAppearance = { mode: 'expression', expressionId: 'quiet' };
  source.lines[0].actions = [defaultShowCharacter({ characterId: 'guide' }),
    { kind: 'camera', x: 0, y: 0, zoom: 1.1, rotation: 0, duration: .2, easing: 'linear', wait: true }];
  target.lines[0].actions = [createMediaVisual('image', 'lamp')];
  const preview = flowTransitionPreview(project, source.id, 'next');
  assert.ok(preview.kind === 'reference');
  assert.equal(preview.before.sample.state.actors.size, 1);
  assert.equal(preview.after.sample.state.actors.size, 0);
  assert.equal(preview.after.sample.state.camera.zoom, 1.1);
  assert.deepEqual(preview.assets.map(asset => asset.id).sort(), ['lamp', 'sea']);
});

test('不能把数组相邻、未连线、空段、逻辑节点或其他出口当作直接衔接', () => {
  const fixture = connectedPassages(), { project, source, target } = fixture;
  assert.equal(flowTransitionPreview(project, source.id, 'target').kind, 'sample');
  assert.equal(flowTransitionPreview(project, project.entryId, 'next').kind, 'sample');
  source.next = undefined;
  expectSample(fixture, /尚未连接/);
  source.next = 'missing';
  expectSample(fixture, /不存在/);
  for (const kind of ['jump', 'set', 'choice', 'condition', 'call', 'interaction', 'minigame', 'end'] as const) {
    const node = newNode(kind, source.sceneId);
    project.nodes.push(node);
    source.next = node.id;
    expectSample(fixture, /直接相连/);
  }
  source.next = target.id;
  target.lines = [];
  expectSample(fixture, /对白/);
});

test('来源之前有条件、分支、小游戏、额外入线、断点或回路时不选示例路线', () => {
  for (const [kind, port] of [['condition', 'yes'], ['choice', ''], ['minigame', 'success'], ['jump', 'target']] as const) {
    const fixture = connectedPassages(), { start, source, project } = fixture;
    const node = newNode(kind, source.sceneId);
    start.next = node.id;
    project.nodes.push(connectNode(node, node.kind === 'choice' ? node.choices[0].id : port, source.id));
    expectSample(fixture, /前文/);
  }
  const fixture = connectedPassages(), { project, source, target, start } = fixture;
  start.next = undefined;
  expectSample(fixture, /断点/);
  start.next = source.id;
  project.nodes.push({ ...source, id: 'other' });
  expectSample(fixture, /前文/);
  project.nodes.pop();
  target.next = source.id;
  expectSample(fixture, /回路/);
  source.next = source.id;
  expectSample(fixture, /回路/);
});

test('预先拒绝独立演出、蓝图、对象事件、非阻塞动作及复杂视觉，不展开脚本', () => {
  const actions: StageAction[] = [
    { kind: 'blueprint', blueprintId: 'external' }, { kind: 'effect', effectId: 'effect' },
    { ...defaultShowCharacter({ characterId: 'guide' }), afterBlueprintId: 'external' },
    { kind: 'linePerformance', id: 'sheet', name: '本句演出', tracks: [], cues: [], waitForEnd: true },
    { kind: 'background', assetId: 'port', transition: 'dissolve', wait: false },
    createMediaVisual('video', 'video'), createMediaVisual('image', 'lamp', { duration: 3 }),
    createMediaVisual('image', 'lamp', { visualTransitions: { replace: { mode: 'fade', duration: 1 } } }),
  ];
  const fixture = connectedPassages(), { project, target } = fixture;
  let readGraphs = false;
  Object.defineProperty(project, 'blueprints', { get() { readGraphs = true; return []; } });
  for (const action of actions) {
    target.lines[0].actions = [action];
    expectSample(fixture, /复杂舞台/);
  }
  target.lines[0].actions = [];
  target.lines[0].silent = true;
  expectSample(fixture, /独立演出/);
  target.lines[0].silent = false;
  project.scenes[0].blueprintId = 'external';
  expectSample(fixture, /蓝图/);
  assert.equal(readGraphs, false);
});

test('任一端没有可见素材、离屏、透明或被演出区域裁掉均用样例', () => {
  const fixture = connectedPassages(), { project, source, target } = fixture;
  for (const options of [{ opacity: 0 }, { x: 2 }, { scale: 0 }]) {
    source.lines[0].actions = [createMediaVisual('image', 'lamp', options)];
    expectSample(fixture, /可见/);
  }
  source.lines[0].actions = [createMediaVisual('image', 'lamp')];
  expectSample(fixture, /可见/);
  target.lines[0].actions = [{ kind: 'background', assetId: 'port', transition: 'none' }];
  source.lines[0].actions = [];
  expectSample(fixture, /可见/);
  source.lines[0].actions = [createMediaVisual('image', 'lamp', { x: .1, width: .1 })];
  project.ui.pages = { say: { stageViewport: { x: .4, y: 0, width: .2, height: 1, fit: 'cover' } } };
  expectSample(fixture, /可见/);
});

test('缺少素材、重复标识、非图片和动图不混入参考帧', () => {
  const fixture = connectedPassages(), { project, target } = fixture;
  project.assets[0].path = 'assets/sea.gif';
  expectSample(fixture, /静态图片/);
  project.assets[0].path = 'assets/sea.png';
  project.assets[0].kind = 'script';
  expectSample(fixture, /静态图片/);
  project.assets[0].kind = 'image';
  target.lines[0].actions = [{ kind: 'background', assetId: 'missing', transition: 'none' }];
  expectSample(fixture, /缺失/);
  project.assets.push({ ...project.assets[0] });
  expectSample(fixture, /缺失/);
});

test('只为当前连接的有限前文采样，不遍历目标后续的长剧本', () => {
  const fixture = connectedPassages(), { project, source, target } = fixture;
  const lines = Array.from({ length: 300 }, (_, index) => ({ id: `line_${index}`, text: '后续对白', actions: [] }));
  target.lines.push(...lines);
  assert.equal(flowTransitionPreview(project, source.id, 'next').kind, 'reference');
  source.lines.push(...lines);
  expectSample(fixture, /较多/);
  source.lines = [{ id: 'busy', text: '忙碌', actions: Array.from({ length: 33 }, () => ({ kind: 'pause' as const, seconds: .1 })) }];
  expectSample(fixture, /较多/);
});
