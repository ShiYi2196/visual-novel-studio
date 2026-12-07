import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { chapterTitleRect } from '../src/core/chapter';
import { projectUiControllersForPlayback } from '../src/core/ui-controller-project';
import { hasStageViewport, stageViewportMapping } from '../src/core/stage-viewport';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { compileProject } from '../src/runtime/compiler';
import { createScreens } from '../src/runtime/screens';

function component(id: string, page: UiComponent['page'], kind: UiComponent['kind']): UiComponent {
  return { id, page, kind, text: '', x: .15, y: .2, width: .65, height: .5 };
}

function controller(id: string, page: UiComponent['page'], ...routes: UiControllerRoute[]): UiComponent {
  return { ...component(id, page, 'panel'), objectRoot: true, controller: { version: 1, routes } };
}

function screen(source: string, name: string): string {
  const index = source.indexOf(`\nscreen ${name}(`);
  assert.notEqual(index, -1, `missing ${name} screen`);
  return source.slice(index + 1).split(/\n(?=screen |init |default |define |style )/)[0];
}

test('native confirmation preserves unclaimed slots and dispatches the actual confirm action', () => {
  const project = createProject();
  const caption = component('prompt', 'messageBox', 'text');
  const yes = component('yes_button', 'messageBox', 'button');
  const no = component('no_button', 'messageBox', 'button');
  const routes = controller('dialogue_router', 'messageBox',
    { kind: 'text', binding: 'confirmation', targetId: caption.id },
    { kind: 'action', action: 'confirmYes', targetId: yes.id },
  );
  project.ui.components = [caption, yes, no, routes];
  const before = structuredClone(project), source = createScreens(project), host = screen(source, 'confirm');
  assert.doesNotMatch(host, /text _\(message\)|vn_confirm_yes/);
  assert.match(host, /id "vn_confirm_no"/);
  assert.match(host, /modal True[\s\S]*use vn_components_messageBox\(message, yes_action, no_action\)[\s\S]*key "game_menu" action no_action/);
  assert.match(screen(source, 'vn_components_messageBox_component_prompt'), /use vn_confirmation_text\(vn_ui_bound_display\("prompt", _\(message\)\)/);
  assert.match(screen(source, 'vn_components_messageBox_component_yes_button'), /VnUiContextAction\("ui:messageBox", "confirmYes", _vn_context\)/);
  assert.equal(createScreens(projectUiControllersForPlayback(project)), source);
  assert.deepEqual(project, before);

  routes.controller!.routes.push({ kind: 'action', action: 'confirmNo', targetId: no.id });
  const complete = createScreens(project), completeHost = screen(complete, 'confirm');
  assert.doesNotMatch(completeHost, /\bframe:|vn_confirm_(?:yes|no)/);
  assert.match(completeHost, /add Solid\("#000000aa"\)/);
  assert.match(completeHost, /key "game_menu" action no_action/);
  assert.match(screen(complete, 'vn_components_messageBox_component_no_button'), /VnUiContextAction\("ui:messageBox", "confirmNo", _vn_context\)/);
});

test('legacy confirmation supplements and invalid controller routes do not replace native slots', () => {
  const project = createProject();
  project.ui.components = [
    { ...component('legacy_prompt', 'messageBox', 'text'), binding: 'confirmation' },
    { ...component('legacy_yes', 'messageBox', 'button'), action: 'confirmYes' },
  ];
  const legacy = screen(createScreens(project), 'confirm');
  assert.match(legacy, /text _\(message\)[\s\S]*vn_confirm_yes[\s\S]*vn_confirm_no/);
  project.ui.components.push(controller('invalid_router', 'messageBox',
    { kind: 'text', binding: 'confirmation', targetId: 'missing_caption' },
    { kind: 'action', action: 'confirmYes', targetId: 'legacy_prompt' },
  ));
  assert.equal(screen(createScreens(project), 'confirm'), legacy);
});

test('chapter and choice views replace native duplicates, while the keyboard keeps real input', () => {
  const project = createProject();
  for (const [page, view] of [['chapterTitle', 'chapterTitle'], ['choice', 'choiceList'], ['keyboard', 'keyboard']] as const) {
    const id = `${page.toLowerCase()}_area`;
    project.ui.components.push(component(id, page, 'panel'), controller(`${id}_router`, page, { kind: 'view', view, targetId: id }));
  }
  const source = createScreens(project), chapter = screen(source, 'vn_chapter_title'), choice = screen(source, 'choice');
  assert.doesNotMatch(chapter, /text (?:title|subtitle) size|add Transform\(title_image,/);
  assert.match(chapter, /vn_chapter_presence\(duration, effect\)[\s\S]*use vn_components_chapterTitle\(title, subtitle, effect, duration, title_image\)[\s\S]*timer duration action/);
  assert.match(screen(source, 'vn_components_chapterTitle_component_chaptertitle_area'), /use vn_context_component\("chapterTitle",[^\n]+title_image=title_image/);
  assert.doesNotMatch(choice, /vn_native_choice_/);
  assert.match(choice, /use vn_components_choice\(items\)/);
  assert.match(screen(source, 'vn_components_choice_component_choice_area'), /use vn_choice_items\(items,/);
  assert.equal(screen(source, 'input').match(/\binput id "input"/g)?.length, 1);
  assert.match(screen(source, 'vn_components_keyboard_component_keyboard_area'), /use vn_context_component\("keyboard",[^\n]+native_input=\(_vn_context\["role"\] == "keyboard"\)/);
  const native = createScreens(createProject());
  assert.match(screen(native, 'vn_chapter_title'), /text title size/);
  assert.match(screen(native, 'choice'), /vn_native_choice_/);
});

test('title and preference routes replace individual native controls without hiding their siblings', () => {
  const project = createProject();
  const start = component('start_button', 'main', 'button');
  const volume = component('volume_slider', 'preferences', 'preference');
  project.ui.components = [
    start, controller('title_router', 'main', { kind: 'action', action: 'start', targetId: start.id }),
    volume, controller('settings_router', 'preferences', { kind: 'preference', preference: 'musicVolume', targetId: volume.id }),
  ];
  const source = createScreens(project), main = screen(source, 'main_menu'), preferences = screen(source, 'preferences');
  assert.doesNotMatch(main, /id "vn_main_start"/);
  assert.match(main, /id "vn_main_load"/);
  assert.match(screen(source, 'vn_components_main_component_start_button'), /action [^\n]+\bVnStartGame\(\)/);
  assert.doesNotMatch(preferences, /VnPreferenceValue\("musicVolume"\)/);
  assert.match(preferences, /VnPreferenceValue\("soundVolume"\)/);
  assert.match(screen(source, 'vn_components_preferences_component_volume_slider'), /use vn_preference_slider\("musicVolume",/);
});

test('a controller stage slot is resolved before choosing whether to generate stage transforms', () => {
  const project = createProject();
  const stage: UiComponent = { ...component('stage_slot', 'say', 'panel'), objectRoot: true };
  project.ui.components = [stage, controller('stage_router', 'say', { kind: 'stage', targetId: stage.id })];
  const fromRoute = screen(createScreens(project), 'vn_chapter_title');
  assert.match(fromRoute, /at \(vn_stage_viewport_master if _vn_layer != "master" else None\)/);
  assert.doesNotMatch(screen(createScreens(project, false), 'vn_chapter_title'), /vn_stage_viewport_master/);
  assert.doesNotMatch(screen(createScreens(createProject()), 'vn_chapter_title'), /vn_stage_viewport_master/);
});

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
  const game = compileProject(project);
  assert.deepEqual(game.diagnostics.filter(item => item.severity === 'error'), []);
  assert.match(game.files['game/options.rpy'], /pos=\(300, 88\), xysize=\(325, 162\), clipping=True/);
  assert.deepEqual(project, before);

  // The design-size default (1920px) would still leave room after this padding.
  outer.layout.paddingLeft = 550; outer.layout.paddingRight = 550;
  project.ui.activeInstanceId = undefined;
  assert.equal(hasStageViewport(project), false);
  assert.deepEqual(stageViewportMapping(project).viewport, { x: 0, y: 0, width: 1000, height: 500 });
  assert.ok(compileProject(project).diagnostics.some(item => item.code === 'ui.controller.route' && item.ui?.componentId === 'stage_control'));
});

test('chapter effects use the projected title component’s parent bounds and revert when its page is disabled', () => {
  const project = createProject();
  const frame: UiComponent = { ...component('chapter_frame', 'chapterTitle', 'panel'), objectRoot: true, x: .25, y: .375, width: .5, height: .25 };
  const title = { ...component('words', 'chapterTitle', 'panel'), objectId: frame.id, x: 0, y: 0, width: 1, height: 1 };
  project.ui.components = [frame, title, controller('chapter_router', 'chapterTitle', { kind: 'view', view: 'chapterTitle', targetId: title.id })];
  assert.deepEqual(chapterTitleRect(projectUiControllersForPlayback(project)), { x: .25, y: .375, width: .5, height: .25 });
  project.ui.disabledPages = ['chapterTitle'];
  assert.deepEqual(chapterTitleRect(projectUiControllersForPlayback(project)), { x: .1, y: .4, width: .8, height: .16 });
  assert.match(screen(createScreens(project), 'vn_chapter_title'), /text title size/);
});
