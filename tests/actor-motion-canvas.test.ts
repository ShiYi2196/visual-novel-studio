import assert from 'node:assert/strict';
import test from 'node:test';
import { characterMotionPreviewSheet, characterMotionSheet } from '../src/core/character-motion-authoring';
import { createProject, projectSchema } from '../src/core/model';
import { actorMotionCanvasProject, previewPortrait } from '../src/renderer/actor-motion-canvas';
import { compileGodotStory } from '../src/runtime/godot-story';
import { actorMotionCompositionFixture } from './fixtures/actor-motion-composition';

test('角色预览隔离剧情入场、默认过渡、常驻界面和演出区域，保留原工程身份和尺寸', () => {
  const { project, ensemble } = actorMotionCompositionFixture();
  project.assets.find(asset => asset.id === 'signal')!.path = 'signal.png';
  project.characters[0].actorTransitions = { enter: { mode: 'fade', duration: 1 } };
  project.characters[0].defaultActorMotions = { enter: { id: 'nudge' }, exit: { id: 'nudge' } };
  project.scenes[0].entryActions = [{ kind: 'background', assetId: 'unrelated', transition: 'none' }];
  project.ui.pages = { say: { stageViewport: { x: .25, y: .25, width: .5, height: .5, fit: 'contain' } } };
  const original = structuredClone(project);
  const sheet = characterMotionPreviewSheet(project, ensemble, characterMotionSheet(project, 'hero', ensemble));
  const seed = previewPortrait('hero', 'hero_face', { x: .25, y: .9, scale: .75 });
  const preview = projectSchema.parse(actorMotionCanvasProject(project, [seed, sheet]));
  assert.equal(preview.id, project.id);
  assert.equal(preview.width, project.width);
  assert.equal(preview.height, project.height);
  assert.equal(preview.ui.pages, undefined);
  const { book, diagnostics, media } = compileGodotStory(preview, { entryId: preview.entryId }, 'actor-preview');
  assert.deepEqual(diagnostics, []);
  const line = book.nodes[preview.entryId]!.lines![0];
  assert.ok(line.silent);
  const [portrait, timeline] = line.actions;
  assert.ok(portrait.kind === 'show' && timeline.kind === 'linePerformance');
  assert.equal(portrait.rules?.enter.mode, 'none');
  assert.equal(portrait.motion, undefined);
  assert.equal(portrait.exitMotion, undefined);
  assert.equal(portrait.actor.x, .25);
  assert.equal(timeline.cues.length, sheet.cues.length);
  assert.ok(timeline.cues.some(cue => cue.action.kind === 'playActorMotion' && cue.action.motion.amount === 2));
  assert.ok(timeline.cues.some(cue => cue.action.kind === 'show' && cue.action.actor.characterId === 'guest'));
  assert.deepEqual([...media.keys()].sort(), ['bell', 'guest_image', 'hero_image', 'movie', 'signal']);
  assert.deepEqual(project, original);
});

test('低版本空白工程的独立手动片段可取零秒末帧，预览需要的格式仅应用于临时副本', () => {
  const project = createProject();
  project.assets.push({ id: 'face', kind: 'image', path: 'face.png', width: 100, height: 200, name: '肖像' });
  project.characters.push({ id: 'hero', name: '旅人', color: '#ffffff', expressions: [{ id: 'normal', name: '默认', assetId: 'face' }] });
  const preview = projectSchema.parse(actorMotionCanvasProject(project, [
    previewPortrait('hero', 'normal', { x: .5, y: 1, scale: 1 }),
    { kind: 'playActorMotion', characterId: 'hero', wait: true, motion: { source: 'inline', duration: 0,
      amount: .5, curves: { x: [{ at: 1, value: .25, easing: 'linear', mode: 'fixed' }] } } },
  ]));
  const { book, diagnostics } = compileGodotStory(preview, { entryId: preview.entryId }, 'actor-inline');
  assert.deepEqual(diagnostics, []);
  const step = book.nodes[preview.entryId]!.lines![0].actions[1];
  assert.ok(step.kind === 'playActorMotion');
  assert.equal(step.motion.amount, .5);
  assert.equal(step.duration, 0);
  assert.equal(project.schemaVersion, 1);
  assert.ok(preview.schemaVersion > project.schemaVersion);
});
