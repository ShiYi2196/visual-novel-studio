import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, type UiComponent } from '../src/core/model';
import { projectUiControllersForPlayback, resolveUiControllerProject } from '../src/core/ui-controller-project';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { addUiObjectInputReceiver, insertUiObject, uiObjectInputReceiverProblem } from '../src/core/ui-objects';
import { hasStageViewport, stageViewport } from '../src/core/stage-viewport';
import { uiPageCapabilities } from '../src/core/ui-page-capabilities';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';

function item(id: string, page: UiComponent['page'], kind: UiComponent['kind'], fields: Partial<UiComponent> = {}): UiComponent {
  return { id, name: id, page, kind, text: '', x: .125, y: .25, width: .5, height: .5, ...fields };
}

function controller(id: string, page: UiComponent['page'], ...routes: UiControllerRoute[]): UiComponent {
  return item(id, page, 'panel', { objectRoot: true, controller: { version: 1, routes } });
}

test('compiled dialogue uses the real speech widget at the referenced object without changing the editable component', () => {
  const project = createProject(); project.schemaVersion = 14;
  const words = item('words', 'say', 'text', { text: '设计占位' });
  project.ui.components = [words, controller('dialogue_logic', 'say', { kind: 'text', binding: 'dialogue', targetId: words.id })];
  project.ui.pages = { say: { layout: 'custom' } };
  const snapshot = structuredClone(project);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(entry => entry.severity === 'error'), []);
  assert.match(compiled.files['game/screens.rpy'], /vn_dialogue_text vn_ui_bound_display\("words", what\) id "what"/);
  assert.deepEqual(project, snapshot);
  assert.ok(uiPageCapabilities(project, 'ui:say').data.some(entry => entry.id === 'host:dialogue' && entry.sources.includes(words.name!)));
});

test('derived schemes can reroute inherited targets, remove a stage and hide a target without leaking parent projection', () => {
  const project = createProject(); project.schemaVersion = 14;
  const stage = item('scene_frame', 'say', 'panel', { objectRoot: true }), first = item('first', 'say', 'text'), second = item('second', 'say', 'text');
  const logic = controller('logic', 'say', { kind: 'stage', targetId: stage.id }, { kind: 'text', binding: 'dialogue', targetId: first.id });
  project.ui.components = [first, logic, stage, second];
  project.ui.instances = [{ id: 'child', name: '派生', components: [controller(logic.id, 'say', { kind: 'text', binding: 'dialogue', targetId: second.id })] },
    { id: 'grandchild', name: '孙方案', baseUiId: 'child', components: [], hiddenComponentIds: [first.id] }];
  project.ui.activeInstanceId = 'grandchild';
  const { project: play, diagnostics } = resolveUiControllerProject(project);
  assert.deepEqual(diagnostics, []);
  const find = (instanceId?: string) => effectiveUiComponents({ ...play.ui, activeInstanceId: instanceId });
  assert.equal(find().find(component => component.binding === 'dialogue')?.id, first.id);
  assert.deepEqual(find('child').map(component => component.id), [first.id, logic.id, stage.id, second.id]);
  assert.deepEqual(find('child').filter(component => component.binding === 'dialogue').map(component => component.id), [second.id]);
  assert.ok(!find('grandchild').some(component => component.id === first.id));
  assert.equal(stageViewport({ ...project, ui: { ...project.ui, activeInstanceId: undefined } }).x, .125);
  assert.equal(stageViewport({ ...play, ui: { ...play.ui, activeInstanceId: undefined } }).objectId, stage.id);
  assert.equal(hasStageViewport(play), false);
  assert.equal(project.ui.pages?.say?.stageViewport, undefined);
  assert.equal(projectUiControllersForPlayback(play), play);
});

test('independent custom pages never resolve another page’s targets or advertise rejected writes', () => {
  const project = createProject(); project.schemaVersion = 14;
  project.variables.push({ id: 'score', name: '进度', type: 'number', initial: .5, persistent: false });
  const progress = item('meter', 'custom', 'progress');
  const route: UiControllerRoute = { kind: 'display', property: 'value', parameterId: 'score', targetId: progress.id };
  project.ui.customPages = [{ id: 'one', name: '甲', modal: false, components: [progress, controller('logic_one', 'custom', route)] }, { id: 'two', name: '乙', modal: false, components: [controller('logic_two', 'custom', route)] }];
  const playback = resolveUiControllerProject(project);
  assert.equal(playback.project.ui.customPages[0].components[0].propertyControls?.value?.parameterId, 'score');
  assert.deepEqual(playback.diagnostics.map(diagnostic => diagnostic.ui?.customPageId), ['two']);
  const usage = uiPageCapabilities(project, 'two');
  assert.ok(!usage.data.some(entry => entry.id === 'variable:score'));
  assert.ok(usage.notes.some(note => note.includes('未生效')));
  assert.ok(validateProject(project).some(entry => entry.code === 'ui.controller.route' && entry.ui?.componentId === 'logic_two'));
  assert.deepEqual(compileProject(project).files, {});
});

test('an unconnected input is authored without a variable and only accepts game input after connecting its controller', () => {
  const project = createProject();
  assert.equal(projectUiControllersForPlayback(project), project);
  const root = insertUiObject(project, 'ui:main'), receiver = addUiObjectInputReceiver(project, 'ui:main', root.id, 'preference');
  assert.equal(project.schemaVersion, 14);
  assert.equal(receiver.preference, undefined);
  assert.match(uiObjectInputReceiverProblem(project, 'ui:main', root.id, 'preferenceChoice')!, /一个接收输入/);
  assert.equal(projectUiControllersForPlayback(project).ui.components.find(component => component.id === receiver.id)?.kind, 'panel');
  project.variables.push({ id: 'user_name', name: '玩家名', type: 'string', initial: '', persistent: false });
  project.ui.components.push(controller('name_entry', 'main', { kind: 'input', parameterId: 'user_name', targetId: receiver.id }));
  const connected = resolveUiControllerProject(project);
  assert.deepEqual(connected.diagnostics, []);
  assert.equal(connected.project.ui.components.find(component => component.id === receiver.id)?.parameterId, 'user_name');
  assert.ok(uiPageCapabilities(project, 'ui:main').actions.some(entry => entry.id === 'variable:user_name'));
  assert.equal(receiver.parameterId, undefined);
});
