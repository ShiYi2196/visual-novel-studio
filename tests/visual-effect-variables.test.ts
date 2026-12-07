import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { compositionFieldBinding, compositionObject, editCompositionEffects, patchCompositionObject, setCompositionCurve, setCompositionField } from '../src/core/composition-timeline';
import { createProject, type VisualObject } from '../src/core/model';
import { addProjectGraphs } from '../src/core/project-resources';
import { visualEffectVariableBlockReason, visualScalarChoices, visualScalarNumberSettings } from '../src/core/visual-effect-variables';
import { createVisualObject, visualClipInputFields, visualInputFields } from '../src/core/visual-object';
import { clipVariableBlockReason, exposeVisualClipVariable } from '../src/renderer/timeline-variable-authoring';

function fixture(object: VisualObject) {
  const project = createProject('静态片段变量'), graph = blueprintFromPerformance(project, [object]);
  addProjectGraphs(project, graph);
  const node = graph.nodes.find(item => item.type === 'savedAction')!;
  const target = [project, graph, node.id, object.instanceId] as const;
  return { target, graph, node, read: () => compositionObject(...target), expose: (key: string) => exposeVisualClipVariable(...target, { key }) };
}

test('fit, alignment, clip and motion candidates use their displayed fallback without adding pins to old clips', () => {
  const image = createVisualObject('image');
  assert.equal(visualInputFields(image).some(field => field.key === 'imageFit'), false);
  assert.equal(visualClipInputFields(image).find(field => field.key === 'imageFit')?.value, 'stretch');
  assert.equal(visualClipInputFields(image).find(field => field.key === 'imageAlign')?.value, 'center');
  assert.deepEqual(visualScalarChoices(['children', 0, 'imageFit']), { stretch: '拉伸填满', contain: '完整显示', cover: '等比铺满' });
  assert.equal(visualScalarNumberSettings(['textClip', 'width'])?.factor, 100);
  const text = fixture(createVisualObject('text')); text.expose('textAlign');
  assert.equal(text.graph.exposedInputs[0].defaultValue, 'center');
  text.graph.exposedInputs[0].defaultValue = 'right';
  assert.equal(text.read().action.textAlign, 'right'); assert.equal(text.read().object.textAlign, undefined);
  assert.equal(visualClipInputFields(text.read().object).some(field => field.key === 'textClip_width'), false);
});

test('exposing a default transition keeps it immediate and the phase remains usable when its mode changes', () => {
  const item = fixture(createVisualObject('solid')); item.expose('transition_enter_mode');
  assert.equal(item.graph.exposedInputs[0].defaultValue, 'none');
  assert.deepEqual(item.read().action.visualTransitions?.enter, { mode: 'none', duration: .5 });
  item.graph.exposedInputs[0].defaultValue = 'move';
  assert.deepEqual(item.read().action.visualTransitions?.enter, { mode: 'move', duration: .5 });
  item.expose('transition_enter_duration');
  assert.equal(item.graph.exposedInputs.length, 2);
  const before = structuredClone(item.graph); item.expose('transition_replace_mode');
  assert.deepEqual(item.graph, before);
});

test('edits of a bound crop update the variable, sibling edits preserve the raw fallback, disabling it is refused', () => {
  const item = fixture({ ...createVisualObject('text'), textClip: { x: .1, y: .2, width: .8, height: .5 } });
  item.expose('textClip_width');
  setCompositionField(...item.target, ['textClip', 'width'], .6);
  patchCompositionObject(...item.target, { textClip: { ...item.read().action.textClip!, height: .9 } });
  assert.deepEqual(item.read().object.textClip, { x: .1, y: .2, width: .8, height: .9 });
  patchCompositionObject(...item.target, { textClip: { ...item.read().action.textClip!, width: .45 } });
  assert.equal(item.graph.exposedInputs[0].defaultValue, .45); assert.equal(item.read().object.textClip!.width, .8);
  const before = structuredClone(item.graph); assert.throws(() => patchCompositionObject(...item.target, { textClip: undefined }), /先解除/); assert.deepEqual(item.graph, before);
});

test('a bound dissolve field rejects competing curves and changing a sibling does not bake its default', () => {
  const item = fixture({ ...createVisualObject('solid'), dissolve: { start: .25, end: 2, from: 1, to: -1 } }); item.expose('dissolve_from');
  item.graph.exposedInputs[0].defaultValue = .6;
  const view = item.read();
  editCompositionEffects(...item.target, { ...view.action, dissolve: { ...view.action.dissolve!, end: 2.5 } });
  assert.equal(item.read().object.dissolve!.from, 1); assert.equal(item.read().action.dissolve!.from, .6);
  const frames = [{ at: 0, easing: 'linear' as const, value: 1 }], before = structuredClone(item.graph);
  assert.throws(() => setCompositionCurve(...item.target, 'dissolveStrength', frames), /独立曲线/); assert.deepEqual(item.graph, before);
  assert.match(visualEffectVariableBlockReason({ ...view.object, curves: { dissolveStrength: frames } }, 'dissolve_from')!, /独立曲线/);
});

test('an additive ripple variable and its relative curve are sampled exactly once', () => {
  const image = createVisualObject('image');
  image.ripple = { strength: .01, speed: 1 };
  image.curves = { rippleStrength: [{ at: 0, value: .01, easing: 'linear' }] };
  const item = fixture(image);
  const view = item.read(), strength = visualClipInputFields(view.object).find(field => field.key === 'ripple_strength')!;
  assert.ok(strength);
  assert.equal(clipVariableBlockReason(view, strength, compositionFieldBinding(item.graph, view, strength.path)), undefined);
  item.expose('ripple_strength');
  assert.equal(item.graph.exposedInputs.length, 1);
  assert.equal(item.read().object.variableModes?.['ripple/strength'], 'add');
  item.graph.exposedInputs[0].defaultValue = .1;
  const resolved = item.read().action;
  assert.equal(Number(resolved.ripple?.strength.toFixed(8)), .11);
  assert.equal(resolved.curves?.rippleStrength?.[0].value, 0);
  assert.equal((resolved.curves?.rippleStrength?.[0].mode), 'add');
  setCompositionCurve(...item.target, 'rippleStrength', [{ at: 0, value: .2, easing: 'linear', mode: 'add' }]);
  assert.deepEqual(item.read().action.curves?.rippleStrength, [{ at: 0, value: .2, easing: 'linear', mode: 'add' }]);
  const before = structuredClone(item.graph);
  assert.throws(() => editCompositionEffects(...item.target, { ...item.read().action, ripple: undefined }), /先解除/);
  assert.deepEqual(item.graph, before);
});

test('a preset-derived glyph motion value can be bound; clearing its source cannot orphan that binding', () => {
  const item = fixture({ ...createVisualObject('text'), textMotion: { speed: 'instant', entrance: 'drop' } }); item.expose('textMotion_entranceAnimation_y');
  assert.equal(item.graph.exposedInputs[0].defaultValue, -36); item.graph.exposedInputs[0].defaultValue = -20;
  const next = item.read().action;
  editCompositionEffects(...item.target, { ...next, textMotion: { ...next.textMotion, entranceAnimation: { ...next.textMotion?.entranceAnimation, x: 10 } } });
  assert.deepEqual(item.read().object.textMotion?.entranceAnimation, { x: 10 });
  assert.deepEqual(item.read().action.textMotion?.entranceAnimation, { x: 10, y: -20 });
  const before = structuredClone(item.graph); assert.throws(() => editCompositionEffects(...item.target, { ...next, textMotion: undefined }), /先解除/); assert.deepEqual(item.graph, before);
});
