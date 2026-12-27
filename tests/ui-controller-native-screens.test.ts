import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { chapterTitleRect } from '../src/core/chapter';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { hasStageViewport, stageViewportMapping } from '../src/core/stage-viewport';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';

function component(id: string, page: UiComponent['page'], kind: UiComponent['kind']): UiComponent {
  return { id, page, kind, text: '', x: .15, y: .2, width: .65, height: .5 };
}

function controller(id: string, page: UiComponent['page'], ...routes: UiControllerRoute[]): UiComponent {
  return { ...component(id, page, 'panel'), objectRoot: true, controller: { version: 1, routes } };
}

test('a nested stage route uses the actual project pixels in preview and export, including a derived layout', () => {
  const project = createProject(); project.schemaVersion = 14;
  project.width = 1000; project.height = 500;
  const outer = { ...component('outer', 'say', 'panel'), objectRoot: true, x: .125, y: .125, width: .75, height: .75,
    layout: { version: 1, paddingLeft: 50, paddingRight: 50, paddingTop: 25, paddingBottom: 25 } } satisfies UiComponent;
  const stage: UiComponent = { ...component('nested', 'say', 'panel'), objectRoot: true, parentId: outer.id, x: 0, y: 0, width: .5, height: .5 };
  project.ui.components = [outer, stage, controller('stage_control', 'say', { kind: 'stage', targetId: stage.id })];
  project.ui.instances = [{ id: 'wide', name: '宽舞台', components: [{ ...outer, x: .25 }] }];
  project.ui.activeInstanceId = 'wide';
  const before = structuredClone(project), play = projectUiControllersForPlayback(project);
  assert.deepEqual(stageViewportMapping(project).viewport, { x: 300, y: 87.5, width: 325, height: 162.5 });
  assert.deepEqual(stageViewportMapping(play), stageViewportMapping(project));
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
  assert.deepEqual(project, before);

  // The design-size default (1920px) would still leave room after this padding.
  outer.layout.paddingLeft = 550; outer.layout.paddingRight = 550;
  project.ui.activeInstanceId = undefined;
  assert.equal(hasStageViewport(project), false);
  assert.deepEqual(stageViewportMapping(project).viewport, { x: 0, y: 0, width: 1000, height: 500 });
  assert.ok(validateProject(project).some(item => item.code === 'ui.controller.route' && item.ui?.componentId === 'stage_control'));
});

test('chapter effects use the projected title component’s parent bounds and revert when its page is disabled', () => {
  const project = createProject();
  const frame: UiComponent = { ...component('chapter_frame', 'chapterTitle', 'panel'), objectRoot: true, x: .25, y: .375, width: .5, height: .25 };
  const title = { ...component('words', 'chapterTitle', 'panel'), objectId: frame.id, x: 0, y: 0, width: 1, height: 1 };
  project.ui.components = [frame, title, controller('chapter_router', 'chapterTitle', { kind: 'view', view: 'chapterTitle', targetId: title.id })];
  assert.deepEqual(chapterTitleRect(projectUiControllersForPlayback(project)), { x: .25, y: .375, width: .5, height: .25 });
  project.ui.disabledPages = ['chapterTitle'];
  assert.deepEqual(chapterTitleRect(projectUiControllersForPlayback(project)), { x: .1, y: .4, width: .8, height: .16 });
});
