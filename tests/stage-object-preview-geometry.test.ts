import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { defaultShowCharacter } from '../src/core/character-presets';
import { initialPreviewStage } from '../src/core/line-preview';
import { createProject, type MinigameDefinition, type Project, type UiComponent } from '../src/core/model';
import { createStageObjectPreview, type StagePreviewHotspotOptions } from '../src/core/stage-object-preview';
import { setStageViewport } from '../src/core/stage-viewport';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { uiRectPolygon } from '../src/core/ui-layout';
import { withUiStageDisplayActive } from '../src/core/ui-stage-display';
import { uiStagePreviewOutlet } from '../src/core/ui-stage-preview';

function fixture(viewport = false) {
  const project = createProject('舞台预演几何');
  project.width = 1000;
  project.height = 600;
  project.ui.components = [];
  project.ui.customPages = [];
  if (viewport) setStageViewport(project, { x: .1, y: .2, width: .6, height: .5, fit: 'contain' });
  const graph = createBlueprintGraph('function', '点击组件');
  graph.componentDefinition = { version: 2, fields: {}, events: [{ id: 'click', event: 'click', entryNodeId: graph.nodes[0].id }] };
  project.blueprints = [graph];
  const game: MinigameDefinition = {
    id: 'pilot', name: '舞台试点', mode: 'blueprint', blueprintId: graph.id, uiPageId: 'stage_page',
    stageObjects: [{ target: { kind: 'actor', characterId: 'hero' }, hotspot: { x: -.05, y: -.1, width: .1, height: .2 }, components: [{ id: 'mount', graphId: graph.id, version: 2, definition: true, event: 'click', inputs: {} }] }],
  };
  project.minigames = [game];
  const stage = initialPreviewStage();
  stage.actors.set('hero', { ...defaultShowCharacter({ characterId: 'hero', x: .5, y: .5 }), rotation: 0, opacity: 1 });
  const preview = createStageObjectPreview(project, game, () => stage, () => 0);
  return { project, game, stage, preview };
}

function outlet(project: Project, fit: 'contain' | 'cover' = 'contain') {
  const frame: UiComponent = { id: 'frame', kind: 'panel', objectRoot: true, page: 'custom', text: '', x: .8, y: 1 / 6, width: .4, height: .5, layout: { version: 1, rotation: 90 } };
  const display = withUiStageDisplayActive({ id: 'outlet', kind: 'panel', objectId: frame.id, page: 'custom', text: '', x: 0, y: 0, width: 1, height: 1, stageDisplay: { version: 1, fit } });
  const rows = resolveUiHierarchy([frame, display], { viewport: project });
  const layers = [{ pageId: 'stage_page', instance: 7, hidden: false, components: rows }];
  const options: StagePreviewHotspotOptions = { outlet: uiStagePreviewOutlet(layers), layers, outletReady: true };
  return { options, layers, frame: rows.find(row => row.component.id === frame.id)!, display: rows.find(row => row.component.id === display.id)! };
}

function bounds(rows: ReturnType<ReturnType<typeof createStageObjectPreview>['hotspots']>, expected: readonly number[]) {
  assert.equal(rows.length, 1);
  const actual = [rows[0].x, rows[0].y, rows[0].width, rows[0].height];
  actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-7, `${actual} != ${expected}`));
}

test('preview camera rotation zoom translation and shake use the native layer then camera order', () => {
  const { stage, preview } = fixture();
  stage.camera = { ...stage.camera, x: .04, y: -1 / 30, zoom: 1.5, rotation: 90 };
  bounds(preview.hotspots(stage, { shake: { x: 10, y: 20 } }), [420, 220, 180, 150]);
  bounds(preview.hotspots(stage), [450, 205, 180, 150]);
  stage.camera.zoom = 0;
  assert.deepEqual(preview.hotspots(stage), []);
});

test('preview global viewport matches native clipping and can be disabled outside the story host', () => {
  const { stage, preview } = fixture(true);
  bounds(preview.hotspots(stage), [375, 240, 50, 60]);
  bounds(preview.hotspots(stage, { mapStage: false }), [450, 240, 100, 120]);
  preview.host(() => 'stage:actor:hero').write('stage:actor:hero', 'x', 0);
  bounds(preview.hotspots(stage), [150, 240, 25, 60]);
});

test('selected outlet replaces the global viewport and composes fit rotation and camera', () => {
  const { project, stage, preview } = fixture(true), target = outlet(project);
  const before = structuredClone(stage);
  bounds(preview.hotspots(stage, target.options), [626, 280, 48, 40]);
  target.display.component.stageDisplay!.fit = 'cover';
  bounds(preview.hotspots(stage, target.options), [620, 275, 60, 50]);
  stage.camera = { ...stage.camera, zoom: 1.5, rotation: 90 };
  bounds(preview.hotspots(stage, target.options), [612.5, 255, 75, 90]);
  assert.deepEqual(stage.actors, before.actors);
  assert.deepEqual(stage.visuals, before.visuals);
});

test('outlet visible polygons clip rotated hotzones and their offscreen portions', () => {
  const { project, stage, preview } = fixture(true), target = outlet(project, 'cover');
  target.display.geometry!.visiblePolygon = uiRectPolygon({ x: 630, y: 290, width: 40, height: 20 });
  bounds(preview.hotspots(stage, target.options), [630, 290, 40, 20]);
  target.display.geometry!.visiblePolygon = uiRectPolygon({ x: 1, y: 1, width: 2, height: 2 });
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  const fresh = outlet(project, 'cover');
  fresh.display.geometry!.renderMatrix = [1, 0, 0, 1, 800, 100];
  fresh.display.geometry!.visiblePolygon = uiRectPolygon({ x: 800, y: 100, width: 400, height: 300 });
  bounds(preview.hotspots(stage, fresh.options), [975, 220, 25, 60]);
});

test('selected hidden missing unready or foreign outlet suppresses hotspots without global fallback', () => {
  const { project, stage, preview } = fixture(true);
  const missing = { outlet: { instance: 99, componentId: 'missing' } };
  assert.deepEqual(preview.hotspots(stage, missing), []);
  const target = outlet(project);
  assert.deepEqual(preview.hotspots(stage, { ...target.options, outletReady: false }), []);
  target.layers[0].hidden = true;
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  target.layers[0].hidden = false;
  target.display.visible = false;
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  target.display.visible = true;
  target.display.component.style = { opacity: 0 };
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  target.display.component.style = { opacity: 1 };
  target.display.geometry!.clippedOut = true;
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  target.display.geometry!.clippedOut = false;
  target.layers[0].pageId = 'other_page';
  assert.deepEqual(preview.hotspots(stage, target.options), []);
});

test('outlet selection retains page instance identity across replacement and inherited zero opacity', () => {
  const { project, stage, preview } = fixture(true), target = outlet(project);
  target.layers[0].instance = 8;
  assert.deepEqual(preview.hotspots(stage, target.options), []);
  target.options.outlet = uiStagePreviewOutlet(target.layers);
  bounds(preview.hotspots(stage, target.options), [626, 280, 48, 40]);
  const frame = { ...target.frame.component, x: .8, y: 1 / 6, width: .4, height: .5, style: { opacity: 0 } };
  target.layers[0].components = resolveUiHierarchy([frame, { ...target.display.component, x: 0, y: 0, width: 1, height: 1 }], { viewport: project });
  assert.deepEqual(preview.hotspots(stage, target.options), []);
});

test('object visibility and closed preview keep suppressing mapped hotspots', () => {
  const { stage, preview } = fixture(), host = preview.host(() => 'stage:actor:hero');
  host.hide('stage:actor:hero', true);
  assert.deepEqual(preview.hotspots(stage), []);
  host.hide('stage:actor:hero', false);
  bounds(preview.hotspots(stage), [450, 240, 100, 120]);
  preview.close();
  assert.deepEqual(preview.hotspots(stage), []);
});
