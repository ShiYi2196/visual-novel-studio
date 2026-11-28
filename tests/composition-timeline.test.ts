import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema, type VisualObject } from '../src/core/model';
import { blueprintFromPerformance, exposePerformanceInputs, performanceInputs, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { arrangePerformanceTimeline, insertTimelineAction, performanceTimeline } from '../src/core/performance-timeline';
import { chapterCompositionBlueprint } from '../src/core/chapter-composition-blueprint';
import { createVisualObject, updateVisualNodeObject, visualInputFields, visualPose } from '../src/core/visual-object';
import { editTimelineProject } from '../src/core/timeline-edit-validation';
import { mutateProject } from '../src/core/project-mutation';
import { exposeCompositionProperty } from '../src/core/composition-authoring';
import { withParticleSource } from '../src/core/particle-authoring';
import { addCompositionChild, compositionBindingResolver, compositionFieldBinding, compositionObject, compositionParticleSourceImpact, compositionTimeline, duplicateCompositionChild, duplicateCompositionSelection, editCompositionEffects, moveCompositionSelection, patchCompositionObject, placeCompositionSelection, removeCompositionChild, reorderCompositionChild, setCompositionCurve, setCompositionField, setCompositionPose, setCompositionTiming, toggleCompositionKeyframe } from '../src/core/composition-timeline';

function fixture() {
  const project = createProject('组合剪辑');
  project.assets.push({ id: 'picture', name: '图片', kind: 'image', path: 'picture.png' });
  const text = { ...createVisualObject('text'), name: '标题', startAt: .5, duration: 1.5, layer: 1, retimeOnDuration: true };
  text.curves = { x: [{ at: 0, value: .2, easing: 'linear' }, { at: 1.5, value: .8, easing: 'linear' }] };
  const image = { ...createVisualObject('image', 'picture'), name: '图片', startAt: 1, layer: 0 };
  const hidden = { ...createVisualObject('solid'), name: '在范围外', startAt: 9, duration: 1, layer: 2 };
  const group = { ...createVisualObject('group'), name: '内层组合', startAt: 1, duration: 4, retimeOnDuration: true, children: [text, image, hidden] };
  const root = { ...createVisualObject('group'), name: '演出组合', duration: 10, retimeOnDuration: true, children: [group] };
  const graph = blueprintFromPerformance(project, [root], '组合时间轴'); addProjectGraphs(project, graph);
  const node = graph.nodes.find(node => node.type === 'savedAction')!;
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.nodeId === node.id && field.pinId === 'object_duration')!]);
  graph.exposedInputs[0].defaultValue = 20;
  const duration = visualInputFields(root).find(field => field.path.join('/') === 'children/0/duration')!;
  node.properties['object_' + duration.key] = 8;
  const timeline = performanceTimeline(project, graph);
  arrangePerformanceTimeline(project, graph, timeline.clips.map(clip => ({ ...clip, at: 1.25 })), timeline.tracks);
  return { project, graph, node, root, group, text, image, hidden };
}

function fontFixture(nested: boolean, fontAssetId?: string) {
  const project = createProject('文字字体');
  for (const id of ['authored_font', 'override_font', 'parameter_font']) project.assets.push({ id, name: id, kind: 'font', path: id + '.ttf' });
  const text = { ...createVisualObject('text'), fontAssetId };
  const root = nested ? { ...createVisualObject('group'), children: [text] } : text;
  const graph = blueprintFromPerformance(project, [root], '字体演出'); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const view = () => compositionObject(project, graph, node.id, text.instanceId);
  return { project, graph, node, root, text, view };
}

test('composition view keeps every child, painting order and resolved clocks without mutating a project', () => {
  const { project, graph, node, group, hidden } = fixture(), before = structuredClone(project);
  const model = compositionTimeline(project, graph, node.id, group.instanceId);
  assert.deepEqual(project, before);
  assert.equal(model.group.at, 3.25); assert.equal(model.group.action.duration, 16); assert.equal(model.group.scale, 4);
  assert.deepEqual(model.children.map(child => child.object.name), ['在范围外', '标题', '图片']);
  const outside = model.children.find(child => child.object.instanceId === hidden.instanceId)!;
  assert.equal(outside.at, 39.25); assert.equal(outside.until, 19.25);
  assert.equal(outside.action.duration, 4);
  const clip = performanceTimeline(project, graph).clips.find(item => item.nodeId === node.id)!;
  const clocks = (item: typeof model.group) => [item.object.instanceId, item.at, item.until, item.scale, item.parentScale];
  const indexed = compositionTimeline(project, graph, node.id, group.instanceId, clip);
  assert.deepEqual([indexed.group, ...indexed.children].map(clocks), [model.group, ...model.children].map(clocks));
  assert.deepEqual(clocks(compositionObject(project, graph, node.id, hidden.instanceId, clip)), clocks(outside));
});

test('particle effects preserve resolved glyph bindings and restore only edited fields to the authored clock', () => {
  const { project, graph, node, group } = fixture();
  project.assets.push({ id: 'override_picture', name: '替换图片', kind: 'image', path: 'override_picture.png' });
  const particle = withParticleSource(createVisualObject('particles'), 'image', 'picture');
  Object.assign(particle.glyphParticles!, { seed: 13, emissionStart: .5, lifeCurves: { forceX: [{ at: 0, value: 2, easing: 'linear' }] } });
  updateVisualNodeObject(node, { ...group, children: [...group.children, particle] });
  const current = () => compositionObject(project, graph, node.id, particle.instanceId);
  const seedPin = compositionFieldBinding(graph, current(), ['glyphParticles', 'seed']).pinId!;
  const assetPin = compositionFieldBinding(graph, current(), ['glyphParticles', 'assetId']).pinId!;
  const seedReader = blueprintNodeDefaults('literal'); seedReader.properties.value = 73; seedReader.pins[0].dataType = 'number';
  graph.nodes.push(seedReader);
  assert.equal(connectBlueprintPins(graph, seedReader.id, 'value', node.id, seedPin), undefined);
  node.properties[assetPin] = 'override_picture';
  const before = current(), action = before.action, resolved = action.glyphParticles!;
  const links = structuredClone(graph.links);
  assert.equal(before.scale, 4);
  assert.equal(resolved.seed, 73);
  assert.equal(resolved.assetId, 'override_picture');
  assert.equal(resolved.emissionStart, 2);
  editCompositionEffects(project, graph, node.id, particle.instanceId, { ...action, glyphParticles: { ...resolved, count: 48, emissionStart: 3,
    lifeCurves: { ...resolved.lifeCurves, forceY: [{ at: .5, value: .25, easing: 'linear' }] } } });
  const after = current();
  assert.deepEqual(after.object.glyphParticles, { ...particle.glyphParticles, count: 48, emissionStart: .75,
    lifeCurves: { ...particle.glyphParticles!.lifeCurves, forceY: [{ at: .5, value: 4, easing: 'linear' }] } });
  assert.equal(after.action.glyphParticles!.seed, 73);
  assert.equal(after.action.glyphParticles!.assetId, 'override_picture');
  assert.equal(node.properties[assetPin], 'override_picture');
  assert.deepEqual(graph.links, links);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, { ...after.action, glyphParticles: { ...after.action.glyphParticles!, seed: 47 } }), /蓝图计算/);
  const textSource = withParticleSource(after.action, 'text');
  assert.match(compositionParticleSourceImpact(graph, after, textSource).warning!, /片段覆盖/);
  editCompositionEffects(project, graph, node.id, particle.instanceId, textSource);
  assert.equal(current().object.glyphParticles!.assetId, 'picture');
  assert.equal(current().object.glyphParticles!.seed, 13);
  assert.equal(node.properties[assetPin], undefined);
  assert.deepEqual(graph.links, links);
  const plainSource = withParticleSource(current().action, 'plain');
  assert.match(compositionParticleSourceImpact(graph, current(), plainSource).blocked!, /字形随机种子/);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, plainSource), /先解除关联/);
  assert.deepEqual(graph.links, links);
});

test('particle source switching cannot orphan a forwarded typography target', () => {
  const { project, graph, node, group } = fixture();
  const particle = withParticleSource(createVisualObject('particles'), 'text');
  updateVisualNodeObject(node, { ...group, children: [...group.children, particle] });
  exposeCompositionProperty(project, graph, node.id, group.instanceId, particle.instanceId, ['fontSize'], '共享字号', 'number', 46);
  const view = compositionObject(project, graph, node.id, particle.instanceId);
  const next = withParticleSource(view.action, 'image', 'picture'), saved = node.properties.action;
  assert.match(compositionParticleSourceImpact(graph, view, next).blocked!, /对象字号/);
  assert.throws(() => editCompositionEffects(project, graph, node.id, particle.instanceId, next), /对象字号（组合变量）/);
  assert.equal(node.properties.action, saved);
});

test('nested multi-move uses one displayed offset, preserves sources, curves, inputs and link identities', () => {
  const { project, graph, node, group, hidden, text, image } = fixture();
  const before = compositionTimeline(project, graph, node.id, group.instanceId), links = structuredClone(graph.links), inputs = structuredClone(graph.exposedInputs);
  const authored = structuredClone(before.group.object), ids = [image.instanceId, text.instanceId];
  const preview = placeCompositionSelection(before, ids, 1.5, -1);
  assert.deepEqual(before.group.object, authored);
  moveCompositionSelection(project, graph, node.id, group.instanceId, ids, 1.5, -1);
  const after = compositionTimeline(project, graph, node.id, group.instanceId);
  assert.deepEqual(after.group.object, preview);
  assert.deepEqual(after.children.map(child => child.object.instanceId), [text.instanceId, image.instanceId, hidden.instanceId]);
  for (const source of before.children) {
    const moved = after.children.find(child => child.object.instanceId === source.object.instanceId)!;
    const delta = ids.includes(source.object.instanceId) ? 1.5 : 0;
    assert.equal(moved.at, source.at + delta); assert.equal(moved.action.duration, source.action.duration);
    assert.equal(moved.object.startAt, source.object.startAt! + delta / before.group.scale);
    assert.deepEqual(moved.object.curves, source.object.curves);
  }
  assert.deepEqual(after.group.object.children!.map(child => child.instanceId), authored.children!.map(child => child.instanceId));
  assert.deepEqual(graph.links, links); assert.deepEqual(graph.exposedInputs, inputs);
  projectSchema.parse(project);
});

test('nested multi-move stops together at the time and row boundaries without disturbing stationary layers', () => {
  const { project, graph, node, group, hidden, text, image } = fixture();
  const ids = [text.instanceId, image.instanceId];
  moveCompositionSelection(project, graph, node.id, group.instanceId, ids, -1000, 1000);
  const after = compositionTimeline(project, graph, node.id, group.instanceId);
  assert.deepEqual(after.children.map(child => [child.object.instanceId, child.object.startAt, child.object.layer]), [[hidden.instanceId, 9, 2], [text.instanceId, 0, 1], [image.instanceId, .5, 0]]);
  assert.equal(placeCompositionSelection(after, ids, -1, 1), after.group.object);
  const original = structuredClone(node);
  for (const edit of [() => moveCompositionSelection(project, graph, node.id, group.instanceId, [text.instanceId, 'missing'], 1),
    () => moveCompositionSelection(project, graph, node.id, group.instanceId, [], 1),
    () => moveCompositionSelection(project, graph, node.id, group.instanceId, ids, Infinity),
    () => moveCompositionSelection(project, graph, node.id, group.instanceId, ids, 0, .5)]) assert.throws(edit);
  assert.deepEqual(node, original);
});

test('nonadjacent child selection keeps its row spacing and the unselected painting order, including equal input layers', () => {
  const project = createProject(), group = createVisualObject('group');
  group.children = Array.from({ length: 5 }, (_, index) => ({ ...createVisualObject('solid'), name: String(4 - index), startAt: index, layer: 0 }));
  const graph = blueprintFromPerformance(project, [group]); addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const read = () => compositionTimeline(project, graph, node.id, group.instanceId);
  const before = read(), ids = [before.children[0].object.instanceId, before.children[2].object.instanceId];
  assert.deepEqual(before.children.map(child => child.object.name), ['0', '1', '2', '3', '4']);
  moveCompositionSelection(project, graph, node.id, group.instanceId, ids, 0, 1);
  assert.deepEqual(read().children.map(child => child.object.name), ['1', '0', '3', '2', '4']);
  const at = (item: CompositionObjectViewForTest) => [item.object.instanceId, item.at, item.action.duration];
  assert.deepEqual(read().children.map(at).sort(), before.children.map(at).sort());
});

type CompositionObjectViewForTest = ReturnType<typeof compositionObject>;

test('moving and trimming children uses parent scales and preserves authored curves and unrelated inputs', () => {
  const { project, graph, node, group, text } = fixture();
  const before = rawSavedBlueprintAction(node) as VisualObject, links = structuredClone(graph.links), inputs = structuredClone(graph.exposedInputs);
  const properties = { ...node.properties };
  setCompositionTiming(project, graph, node.id, text.instanceId, { startAt: 4, duration: 3 });
  const after = rawSavedBlueprintAction(node) as VisualObject, edited = after.children![0].children![0];
  assert.equal(edited.startAt, 1); assert.equal(edited.duration, text.duration);
  assert.deepEqual(edited.curves, text.curves); assert.deepEqual(after.children![0].children!.slice(1), before.children![0].children!.slice(1));
  assert.deepEqual(graph.links, links); assert.deepEqual(graph.exposedInputs, inputs);
  const resolved = compositionObject(project, graph, node.id, text.instanceId);
  assert.equal(resolved.at, 7.25); assert.equal(resolved.action.duration, 3); assert.equal(resolved.parentScale, 4); assert.equal(resolved.scale, 2);
  const duration = compositionFieldBinding(graph, resolved, ['duration']).pinId!;
  assert.equal(node.properties[duration], .75);
  for (const [key, value] of Object.entries(properties)) if (key !== 'action') assert.equal(node.properties[key], value);
  assert.equal(compositionObject(project, graph, node.id, group.instanceId).action.duration, 16);
  assert.equal(performanceTimeline(project, graph).clips[0].duration, 20);
  projectSchema.parse(project);
});

test('out-of-range and zero-length objects can be recovered by moving and resizing', () => {
  const { project, graph, node, group, hidden } = fixture();
  setCompositionTiming(project, graph, node.id, hidden.instanceId, { duration: 0 });
  assert.ok(compositionTimeline(project, graph, node.id, group.instanceId).children.some(child => child.object.instanceId === hidden.instanceId));
  setCompositionTiming(project, graph, node.id, hidden.instanceId, { startAt: 0, duration: 4 });
  const recovered = compositionObject(project, graph, node.id, hidden.instanceId);
  assert.equal(recovered.at, 3.25); assert.equal(recovered.until, 7.25);
  assert.throws(() => setCompositionTiming(project, graph, node.id, hidden.instanceId, { startAt: Number.NaN }), /有限/);
  assert.equal(compositionObject(project, graph, node.id, hidden.instanceId).at, 3.25);
});

test('title text and size edit public defaults while preserving shared bindings and authored content', () => {
  const project = createProject(), { graph } = chapterCompositionBlueprint(project, { title: '第一章', subtitle: '归途', effect: 'ink', duration: 7 });
  addProjectGraphs(project, graph);
  const node = graph.nodes.find(node => rawSavedBlueprintAction(node)?.kind === 'visual')!;
  const original = rawSavedBlueprintAction(node) as VisualObject;
  const title = original.children![1].children!.find(child => child.name === '章节标题')!;
  const view = compositionObject(project, graph, node.id, title.instanceId), binding = compositionFieldBinding(graph, view, ['text']);
  assert.ok(binding.input);
  const links = structuredClone(graph.links), clips = structuredClone(performanceTimeline(project, graph).clips);
  patchCompositionObject(project, graph, node.id, title.instanceId, { text: '第二章', fontSize: 90 });
  assert.equal(binding.input!.defaultValue, '第二章');
  assert.equal(compositionObject(project, graph, node.id, title.instanceId).action.text, '第二章');
  assert.equal(compositionObject(project, graph, node.id, title.instanceId).action.fontSize, 90);
  assert.deepEqual(rawSavedBlueprintAction(node), original); assert.deepEqual(graph.links, links);
  assert.deepEqual(performanceTimeline(project, graph).clips, clips);
  const reader = graph.nodes.find(item => item.type === 'getInput' && item.properties.inputId === binding.input!.id)!;
  const sharedPins = graph.links.filter(link => link.fromNodeId === reader.id);
  assert.ok(sharedPins.length > 1, 'title and emission source must share this input');
  projectSchema.parse(project);
});

test('clearing a selected font removes its literal override in root and child objects', () => {
  for (const nested of [false, true]) {
    const { project, graph, node, text, view } = fontFixture(nested);
    const original = rawSavedBlueprintAction(node), links = structuredClone(graph.links);
    const pin = compositionFieldBinding(graph, view(), ['fontAssetId']).pinId!;
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: 'override_font' });
    assert.equal(view().action.fontAssetId, 'override_font'); assert.equal(node.properties[pin], 'override_font');
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: undefined });
    assert.equal(Object.hasOwn(node.properties, pin), false); assert.equal(view().action.fontAssetId, undefined);
    assert.deepEqual(rawSavedBlueprintAction(node), original); assert.deepEqual(graph.links, links);
    projectSchema.parse(project);
  }
});

test('clearing a font override preserves and restores an authored font', () => {
  for (const nested of [false, true]) {
    const { project, graph, node, text, view } = fontFixture(nested, 'authored_font');
    const original = rawSavedBlueprintAction(node);
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: 'override_font' });
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: undefined });
    assert.equal(view().action.fontAssetId, 'authored_font'); assert.equal(view().object.fontAssetId, 'authored_font');
    assert.deepEqual(rawSavedBlueprintAction(node), original);
  }
});

test('clearing fonts routed through public inputs restores their declared fallback without unlinking', () => {
  for (const authoredFont of [undefined, 'authored_font']) for (const nested of [false, true]) {
    const { project, graph, node, text, view } = fontFixture(nested, authoredFont);
    const pin = compositionFieldBinding(graph, view(), ['fontAssetId']).pinId!;
    exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.nodeId === node.id && field.pinId === pin)!]);
    const input = compositionFieldBinding(graph, view(), ['fontAssetId']).input!;
    const original = rawSavedBlueprintAction(node), links = structuredClone(graph.links);
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: 'override_font' });
    assert.equal(input.defaultValue, 'override_font'); assert.equal(view().action.fontAssetId, 'override_font');
    node.properties[pin] = 'stale_literal';
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: undefined });
    assert.equal(input.defaultValue, authoredFont ?? ''); assert.equal(view().action.fontAssetId, authoredFont);
    assert.equal(Object.hasOwn(node.properties, pin), false);
    assert.deepEqual(rawSavedBlueprintAction(node), original); assert.deepEqual(graph.links, links);
    projectSchema.parse(project);
  }
});

test('clearing a child font respects the containing parameter default with or without a public graph input', () => {
  for (const exposed of [false, true]) {
    const { project, graph, node, root, text, view } = fontFixture(true, 'authored_font');
    exposeCompositionProperty(project, graph, node.id, root.instanceId, text.instanceId, ['fontAssetId'], '组合字体', 'asset', 'parameter_font');
    const pin = compositionFieldBinding(graph, view(), ['fontAssetId']).pinId!;
    if (exposed) exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.nodeId === node.id && field.pinId === pin)!]);
    const original = rawSavedBlueprintAction(node), links = structuredClone(graph.links);
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: 'override_font' });
    assert.equal(view().action.fontAssetId, 'override_font');
    patchCompositionObject(project, graph, node.id, text.instanceId, { fontAssetId: undefined });
    assert.equal(view().action.fontAssetId, 'parameter_font'); assert.equal(view().object.fontAssetId, 'authored_font');
    assert.equal(Object.hasOwn(node.properties, pin), false);
    if (exposed) assert.equal(compositionFieldBinding(graph, view(), ['fontAssetId']).input!.defaultValue, 'parameter_font');
    assert.deepEqual(rawSavedBlueprintAction(node), original); assert.deepEqual(graph.links, links);
    projectSchema.parse(project);
  }
});

test('clearing a computed font is rejected before any part of the object patch is written', () => {
  const { project, graph, node, text, view } = fontFixture(true, 'authored_font');
  const pin = compositionFieldBinding(graph, view(), ['fontAssetId']).pinId!;
  const reader = blueprintNodeDefaults('literal'); reader.properties.value = 'override_font'; reader.pins[0].dataType = 'asset';
  graph.nodes.push(reader);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', node.id, pin), undefined);
  const before = structuredClone(project);
  assert.throws(() => patchCompositionObject(project, graph, node.id, text.instanceId, { name: '不能部分写入', fontAssetId: undefined }), /蓝图计算/);
  assert.deepEqual(project, before);
});

test('computed duration prevents trimming atomically but does not block movement or unrelated edits', () => {
  const { project, graph, node, group, text } = fixture();
  const view = compositionObject(project, graph, node.id, text.instanceId), pin = compositionFieldBinding(graph, view, ['duration']).pinId!;
  const reader = blueprintNodeDefaults('literal'); reader.properties.value = 2; reader.pins[0].dataType = 'number';
  graph.nodes.push(reader);
  assert.equal(connectBlueprintPins(graph, reader.id, 'value', node.id, pin), undefined);
  const before = structuredClone(project);
  assert.throws(() => editTimelineProject(project, graph.id, (draft, target) => setCompositionTiming(draft, target, node.id, text.instanceId, { startAt: 2, duration: 5 })), /蓝图计算/);
  assert.deepEqual(project, before);
  setCompositionTiming(project, graph, node.id, text.instanceId, { startAt: 1 });
  patchCompositionObject(project, graph, node.id, text.instanceId, { name: '可以移动' });
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).at, compositionObject(project, graph, node.id, group.instanceId).at + 1);
  assert.ok(graph.links.some(link => link.toPinId === pin));
});

test('one composition binding index distinguishes public, computed and local durations across layers', () => {
  const { project, graph, node, group, text, image } = fixture();
  const read = () => compositionTimeline(project, graph, node.id, group.instanceId);
  const model = read(), textPath = model.children.find(child => child.object.instanceId === text.instanceId)!.path;
  const imagePath = model.children.find(child => child.object.instanceId === image.instanceId)!.path;
  const pin = compositionBindingResolver(graph, model.group)(['duration'], textPath).pinId!;
  const source = blueprintNodeDefaults('literal'); source.properties.value = 3; source.pins[0].dataType = 'number';
  graph.nodes.push(source);
  assert.equal(connectBlueprintPins(graph, source.id, 'value', node.id, pin), undefined);
  const updated = read(), resolve = compositionBindingResolver(graph, updated.group);
  assert.equal(resolve(['duration'], []).input?.id, graph.exposedInputs[0].id);
  assert.equal(resolve(['duration']).computed, false);
  assert.equal(resolve(['duration'], textPath).reader?.id, source.id);
  assert.equal(resolve(['duration'], textPath).computed, true);
  assert.equal(resolve(['duration'], imagePath).computed, false);
  for (const child of updated.children) assert.deepEqual(resolve(['duration'], child.path), compositionFieldBinding(graph, child, ['duration']));
  graph.links = graph.links.filter(link => link.fromNodeId !== source.id);
  assert.equal(compositionBindingResolver(graph, read().group)(['duration'], textPath).computed, false);
});

test('layer reorder and insertion preserve instance identities and literal targets', () => {
  const { project, graph, node, group, text, hidden } = fixture();
  const originalPins = node.pins.map(pin => pin.id), originalLinks = structuredClone(graph.links);
  reorderCompositionChild(project, graph, node.id, group.instanceId, text.instanceId, 0);
  assert.equal(compositionTimeline(project, graph, node.id, group.instanceId).children[0].object.instanceId, text.instanceId);
  assert.deepEqual(node.pins.map(pin => pin.id), originalPins); assert.deepEqual(graph.links, originalLinks);
  const object = createVisualObject('text');
  addCompositionChild(project, graph, node.id, group.instanceId, object, 4);
  const added = compositionObject(project, graph, node.id, object.instanceId);
  assert.equal(added.object.startAt, 1); assert.equal(added.action.duration, 3); assert.equal(added.at, 7.25);
  setCompositionTiming(project, graph, node.id, hidden.instanceId, { startAt: 2 });
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).object.startAt, text.startAt);
  assert.equal(compositionObject(project, graph, node.id, hidden.instanceId).at, 5.25);
  projectSchema.parse(project);
});

test('duplicated nested groups get fresh identities and retain linked and literal child inputs', () => {
  const { project, graph, node, root, group, text } = fixture();
  const textField = compositionFieldBinding(graph, compositionObject(project, graph, node.id, text.instanceId), ['text']).pinId!;
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.nodeId === node.id && field.pinId === textField)!]);
  const input = graph.exposedInputs.at(-1)!; input.defaultValue = '共享标题';
  const original = rawSavedBlueprintAction(node) as VisualObject;
  const duplicatedId = duplicateCompositionChild(project, graph, node.id, root.instanceId, group.instanceId);
  const duplicated = compositionObject(project, graph, node.id, duplicatedId);
  assert.notEqual(duplicated.object.instanceId, group.instanceId);
  assert.equal(duplicated.action.duration, 16);
  assert.equal(duplicated.action.children![0].text, '共享标题');
  assert.notEqual(duplicated.object.children![0].instanceId, text.instanceId);
  const duplicateTitle = duplicated.object.children![0].instanceId;
  patchCompositionObject(project, graph, node.id, duplicateTitle, { text: '同步修改' });
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).action.text, '同步修改');
  assert.deepEqual((rawSavedBlueprintAction(node) as VisualObject).children![0].children, original.children![0].children);
  removeCompositionChild(project, graph, node.id, root.instanceId, duplicatedId);
  assert.ok(graph.links.every(link => link.toNodeId !== node.id || node.pins.some(pin => pin.id === link.toPinId)));
  assert.ok(graph.exposedInputs.some(item => item.id === input.id));
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).action.text, '同步修改');
  projectSchema.parse(project);
});

test('copying a composition selection keeps retimed starts, animations, live inputs and painting order in one transaction', () => {
  const { project, graph, node, group, text, image, hidden } = fixture();
  const textView = compositionObject(project, graph, node.id, text.instanceId), textPin = compositionFieldBinding(graph, textView, ['text']).pinId!;
  exposePerformanceInputs(graph, [performanceInputs(graph).find(field => field.nodeId === node.id && field.pinId === textPin)!]);
  graph.exposedInputs.at(-1)!.defaultValue = '复制的标题';
  patchCompositionObject(project, graph, node.id, image.instanceId, { width: .65 });
  const before = structuredClone(project), originals = compositionTimeline(project, graph, node.id, group.instanceId);
  let ids: string[] = [];
  const after = mutateProject(project, draft => {
    ids = editTimelineProject(draft, graph.id, (candidate, target) => duplicateCompositionSelection(candidate, target, node.id, group.instanceId, [image.instanceId, text.instanceId, image.instanceId]));
  });
  assert.deepEqual(project, before, 'the complete selection leaves a single intact before-snapshot for undo');
  assert.equal(ids.length, 2, 'repeated selection identities must not produce extra copies');
  const updated = projectGraphs(after).find(item => item.id === graph.id)!;
  const copied = ids.map(id => compositionObject(after, updated, node.id, id));
  assert.deepEqual(copied.map(view => view.object.name), ['标题 副本', '图片 副本']);
  assert.deepEqual(compositionTimeline(after, updated, node.id, group.instanceId).children.map(view => view.object.instanceId), [hidden.instanceId, ids[0], text.instanceId, ids[1], image.instanceId]);
  for (const [index, id] of [text.instanceId, image.instanceId].entries()) {
    const original = originals.children.find(child => child.object.instanceId === id)!;
    assert.notEqual(copied[index].object.instanceId, original.object.instanceId);
    assert.equal(copied[index].object.startAt, original.object.startAt);
    assert.equal(copied[index].at, original.at);
    assert.equal(copied[index].action.duration, original.action.duration);
    assert.deepEqual(copied[index].action.curves, original.action.curves);
  }
  assert.equal(copied[0].action.text, '复制的标题');
  assert.equal(copied[1].action.width, .65);
  assert.deepEqual(performanceTimeline(after, updated).clips, performanceTimeline(project, graph).clips, 'copying children does not move or extend the outer performance');
  const copiedInput = compositionFieldBinding(updated, copied[0], ['text']).input;
  assert.equal(copiedInput?.id, graph.exposedInputs.at(-1)!.id);
  patchCompositionObject(after, updated, node.id, ids[0], { text: '共享内容仍更新' });
  assert.equal(compositionObject(after, updated, node.id, text.instanceId).action.text, '共享内容仍更新');
  projectSchema.parse(after);
});

test('selection copies keep parent public parameters while remapping nested group parameters to fresh children', () => {
  const { project, graph, node, root, group, text, image } = fixture();
  const titleParameter = exposeCompositionProperty(project, graph, node.id, root.instanceId, text.instanceId, ['text'], '共享标题', 'string', '原始标题');
  const imageParameter = exposeCompositionProperty(project, graph, node.id, group.instanceId, image.instanceId, ['width'], '图片宽度', 'number', .72);
  const sourceTitle = compositionObject(project, graph, node.id, text.instanceId).action.text;
  const [copyId] = duplicateCompositionSelection(project, graph, node.id, root.instanceId, [group.instanceId]);
  const copy = compositionObject(project, graph, node.id, copyId);
  const copyText = copy.object.children!.find(child => child.name === text.name)!, copyImage = copy.object.children!.find(child => child.name === image.name)!;
  assert.notEqual(copyText.instanceId, text.instanceId);
  assert.equal(compositionObject(project, graph, node.id, copyText.instanceId).action.text, sourceTitle);
  const saved = rawSavedBlueprintAction(node) as VisualObject;
  assert.deepEqual(saved.parameters!.find(parameter => parameter.id === titleParameter)!.targets.map(target => target.instanceId), [text.instanceId, copyText.instanceId]);
  assert.deepEqual(copy.object.parameters!.find(parameter => parameter.id === imageParameter)!.targets.map(target => target.instanceId), [copyImage.instanceId]);
  setCompositionField(project, graph, node.id, root.instanceId, ['parameterValues', titleParameter], '全部标题');
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).action.text, '全部标题');
  assert.equal(compositionObject(project, graph, node.id, copyText.instanceId).action.text, '全部标题');
  setCompositionField(project, graph, node.id, copyId, ['parameterValues', imageParameter], .4);
  assert.equal(compositionObject(project, graph, node.id, copyImage.instanceId).action.width, .4);
  assert.equal(compositionObject(project, graph, node.id, image.instanceId).action.width, .72);
  projectSchema.parse(project);
});

test('copying a composition selection rejects stale members and capacity overflow without partial copies', () => {
  const { project, graph, node, group, text, image } = fixture();
  const beforeStale = structuredClone(project);
  assert.throws(() => duplicateCompositionSelection(project, graph, node.id, group.instanceId, [text.instanceId, 'missing_clip']), /已不存在/);
  assert.deepEqual(project, beforeStale);
  const parent = compositionObject(project, graph, node.id, group.instanceId).object;
  parent.children!.push(...Array.from({ length: 124 }, () => createVisualObject('solid')));
  updateVisualNodeObject(node, parent);
  const beforeLimit = structuredClone(project);
  assert.throws(() => duplicateCompositionSelection(project, graph, node.id, group.instanceId, [text.instanceId, image.instanceId]), /128/);
  assert.deepEqual(project, beforeLimit);
  assert.equal(compositionTimeline(project, graph, node.id, group.instanceId).children.length, 127);
});

test('preview movement and property-frame edits write back to the correct nested animation clock', () => {
  const { project, graph, node, text, image } = fixture();
  const view = compositionObject(project, graph, node.id, text.instanceId);
  setCompositionPose(project, graph, node.id, text.instanceId, view.at + 2, { x: .9, y: .6 });
  const edited = compositionObject(project, graph, node.id, text.instanceId);
  assert.equal(edited.object.curves!.x!.find(frame => frame.at === .5)!.value, .9);
  assert.equal(visualPose(edited.action, 2).x, .9);
  assert.equal(edited.object.keyframes[0].y, .6); assert.equal(edited.object.curves?.y, undefined);
  toggleCompositionKeyframe(project, graph, node.id, text.instanceId, view.at + 1, 'opacity');
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).object.curves!.opacity![0].at, .25);
  setCompositionCurve(project, graph, node.id, text.instanceId, 'opacity', [{ at: 2, value: .4, easing: 'linear' }]);
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).object.curves!.opacity![0].at, .5);
  assert.throws(() => setCompositionPose(project, graph, node.id, text.instanceId, view.until, { x: 0 }), /可见区间/);
  // A property without keyframes has one value for the whole clip and can be edited from outside it.
  setCompositionPose(project, graph, node.id, text.instanceId, view.until, { y: .3 });
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).object.keyframes[0].y, .3);
  assert.equal(compositionObject(project, graph, node.id, text.instanceId).object.curves?.y, undefined);
  // Non-retimed objects can add a frame in a duration override beyond raw duration.
  setCompositionTiming(project, graph, node.id, image.instanceId, { startAt: 0, duration: 20 });
  const imageView = compositionObject(project, graph, node.id, image.instanceId);
  toggleCompositionKeyframe(project, graph, node.id, image.instanceId, imageView.at + 13, 'x');
  assert.equal(compositionObject(project, graph, node.id, image.instanceId).object.duration, image.duration);
  assert.equal(compositionObject(project, graph, node.id, image.instanceId).object.curves!.x![0].at, 3.25);
  projectSchema.parse(project);
});

test('changing a composition duration validates outer-track conflicts as a single atomic edit', () => {
  const { project, graph, node, root } = fixture();
  const second = createVisualObject('solid'); second.duration = 1;
  const model = performanceTimeline(project, graph), track = model.tracks[0];
  insertTimelineAction(project, graph, second, 21.25, track.id);
  const before = structuredClone(project);
  assert.throws(() => editTimelineProject(project, graph.id, (draft, target) => setCompositionTiming(draft, target, node.id, root.instanceId, { duration: 22 })), /同一轨道/);
  assert.deepEqual(project, before);
  editTimelineProject(project, graph.id, (draft, target) => setCompositionTiming(draft, target, node.id, root.instanceId, { duration: 18 }));
  const saved = projectGraphs(project).find(item => item.id === graph.id)!;
  assert.equal(performanceTimeline(project, saved).clips[0].duration, 18);
});
