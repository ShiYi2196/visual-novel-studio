import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema, uiComponentSchema, type Project, type UiComponent } from '../src/core/model';
import { projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { checkProjectFormatError, pageAndBindingFormat, uiStageDisplayProjectFormat, uiStageDisplayVersionMessage, UnsupportedProjectFormatError } from '../src/core/project-format';
import { componentShape, rewriteReferences } from '../src/core/project-references';
import { stageViewport } from '../src/core/stage-viewport';
import { isUiStageDisplayActive } from '../src/core/ui-stage-display';
import { projectUiControllersForPlayback, resolveUiControllerProject } from '../src/core/ui-controller-project';
import { resolveUiControllerPage, uiControllerChoices, uiControllerTargetMatches } from '../src/core/ui-controller-routes';
import type { UiControllerRoute } from '../src/core/ui-controller-schema';
import { captureUiControllerLogic, mergeUiControllerLogic, parseUiControllerLogic, serializeUiControllerLogic } from '../src/core/ui-controller-sharing';
import { prepareUiDraftSave } from '../src/core/ui-draft';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiPropertyControlSnapshot } from '../src/core/ui-property-control-snapshot';
import { parseProject } from '../src/desktop/project-store';

function fixture(page: UiComponent['page'] = 'say') {
  const project = createProject();
  project.schemaVersion = uiStageDisplayProjectFormat;
  const size = { text: '', x: 0, y: 0, width: 1, height: 1 };
  const panel = { ...size, kind: 'panel' as const, page };
  const frame: UiComponent = { ...panel, id: 'stage_frame', objectRoot: true, x: .1, y: .2, width: .4, height: .6 };
  const display: UiComponent = { ...panel, id: 'stage_display', objectId: frame.id, stageDisplay: { version: 1, fit: 'cover' } };
  const route: UiControllerRoute = { kind: 'stageDisplay', targetId: display.id };
  const owner: UiComponent = { ...panel, id: 'page_controller', objectRoot: true, controller: { version: 1, routes: [route] } };
  const components = [frame, display, owner];
  const pageId = page === 'custom' ? 'custom_stage' : `ui:${page}`;
  if (page === 'custom') project.ui.customPages = [{ id: pageId, name: '演出页', components, modal: true }];
  else project.ui.components = components;
  return { project, pageId, frame, display, owner, route, components };
}

function activeIds(components: readonly UiComponent[]) {
  return components.filter(isUiStageDisplayActive).map(component => component.id);
}

test('stage display selects a same-page panel attachment on builtin or custom pages, without static geometry restrictions', () => {
  for (const page of ['say', 'main', 'preferences', 'custom'] as const) {
    const { project, pageId, components, frame, display, route } = fixture(page);
    frame.layout = { version: 1, rotation: 15, scroll: 'horizontal' };
    assert.ok(uiControllerChoices(project, page, pageId).some(choice => choice.key === 'stageDisplay'));
    assert.ok(uiControllerTargetMatches(project, route, display, components, pageId));
    assert.equal(uiControllerTargetMatches(project, route, frame, components, pageId), false);
    const otherPage = { ...display, page: 'save' as const };
    assert.equal(uiControllerTargetMatches(project, route, otherPage, components, pageId), false);
    const result = resolveUiControllerPage(project, components, pageId);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(activeIds(result.components), [display.id]);
    assert.deepEqual(activeIds(components), []);
    assert.equal(result.stageObjectId, undefined);
  }
});

test('stage display slots do not claim playback until connected, and all connected same-page conflicts are reported', () => {
  const { project, components, frame, display, owner, route } = fixture();
  const other = { ...display, id: 'other_display' };
  components.push(other);
  owner.controller!.openSlots = [{ kind: 'stageDisplay' }, { kind: 'stage' }];
  assert.deepEqual(activeIds(resolveUiControllerPage(project, components).components), [display.id]);
  for (const second of [{ kind: 'stage', targetId: frame.id }, { kind: 'stageDisplay', targetId: other.id }] satisfies UiControllerRoute[]) {
    owner.controller!.routes = [route, second];
    const result = resolveUiControllerPage(project, components);
    assert.deepEqual(result.problems.map(problem => problem.routeIndex), [0, 1]);
    assert.ok(result.problems.every(problem => /不能同时/.test(problem.message)));
    assert.deepEqual(activeIds(result.components), []);
    assert.equal(result.stageObjectId, undefined);
    assert.deepEqual(stageViewport(project), { x: 0, y: 0, width: 1, height: 1, fit: 'contain' });
  }
  owner.controller!.routes = [{ kind: 'stage', targetId: frame.id }];
  assert.equal(resolveUiControllerPage(project, components).stageObjectId, frame.id);
  assert.equal(stageViewport(project).objectId, frame.id);
});

test('stage display ownership and repeated-row ancestry are checked independently of the route', () => {
  const { project, pageId, components, frame, display, owner } = fixture('choice');
  for (const change of [{ objectId: undefined }, { objectRoot: true }, { kind: 'text' }, { repeat: { source: 'choices' } }]) {
    assert.equal(uiComponentSchema.safeParse({ ...display, ...change }).success, false);
  }
  owner.controller!.routes = [];
  frame.repeat = { source: 'choices' };
  const detached = resolveUiControllerPage(project, components, pageId);
  assert.deepEqual(activeIds(detached.components), []);
  assert.ok(detached.problems.some(problem => problem.ownerId === display.id && /重复/.test(problem.message)));
  owner.controller!.routes.push({ kind: 'stageDisplay', targetId: display.id });
  assert.ok(resolveUiControllerPage(project, components, pageId).problems.some(problem => problem.routeIndex === 0 && /重复/.test(problem.message)));
  assert.ok(resolveUiControllerProject(project).diagnostics.some(problem => problem.ui?.componentId === display.id));
});

test('active identity survives re-projection and runtime snapshots, but never becomes authored data', () => {
  const { project, display, frame, owner } = fixture('main');
  project.variables.push({ id: 'show_stage', name: '显示演出', type: 'boolean', initial: true, persistent: false });
  display.propertyControls = { visible: { mode: 'follow', parameterId: 'show_stage' } };
  const other: UiComponent = { ...display, id: 'other_display' };
  project.ui.components.push(other);
  project.ui.instances = [
    { id: 'empty', name: '无演出', components: [{ ...owner, controller: { version: 1, routes: [] } }] },
    { id: 'alternate', name: '另一目标', baseUiId: 'empty', components: [{ ...owner, controller: { version: 1, routes: [{ kind: 'stageDisplay', targetId: other.id }] } }] },
  ];
  const before = JSON.stringify(project);
  const first = projectUiControllersForPlayback(project), second = projectUiControllersForPlayback(first);
  for (const view of [first, second]) {
    assert.deepEqual(activeIds(effectiveUiComponents(view.ui)), [display.id]);
    assert.deepEqual(activeIds(effectiveUiComponents({ ...view.ui, activeInstanceId: 'empty' })), []);
    assert.deepEqual(activeIds(effectiveUiComponents({ ...view.ui, activeInstanceId: 'alternate' })), [other.id]);
    const active = view.ui.components.find(component => component.id === display.id)!;
    assert.equal(isUiStageDisplayActive(uiPropertyControlSnapshot(view, active, { show_stage: true }).component), true);
    assert.equal(isUiStageDisplayActive(uiComponentSchema.parse(JSON.parse(JSON.stringify(active)))), false);
    assert.equal(active.objectId, frame.id);
  }
  const preview = previewUiLogic(project, project.ui.components, 'ui:main', {}, []);
  assert.deepEqual(activeIds(preview.layers[0].components.map(row => row.component)), [display.id]);
  assert.equal(JSON.stringify(project), before);
});

test('format 16 is opt-in in saved and recovered projects, slots and reusable snapshots', () => {
  const base = createProject(), { project, display, owner, frame } = fixture();
  const needsFormat = (candidate: Project) => {
    assert.equal(pageAndBindingFormat(candidate), uiStageDisplayProjectFormat);
    const old = { ...candidate, schemaVersion: 15 as const };
    assert.throws(() => parseProject(old), error => error instanceof UnsupportedProjectFormatError && error.message === uiStageDisplayVersionMessage);
    const draft = projectRecoveryOptionsSchema.safeParse({ uiDraft: old });
    assert.ok(!draft.success);
    assert.throws(() => checkProjectFormatError(draft.error), UnsupportedProjectFormatError);
    assert.equal(projectSchema.parse({ ...candidate, schemaVersion: uiStageDisplayProjectFormat }).schemaVersion, uiStageDisplayProjectFormat);
  };
  needsFormat(project);
  needsFormat({ ...project, ui: { ...project.ui, components: [owner] } });
  const pending = { ...owner, controller: { version: 1 as const, routes: [], openSlots: [{ kind: 'stageDisplay' as const }] } };
  needsFormat({ ...project, ui: { ...project.ui, components: [], instances: [{ id: 'pending', name: '待接', components: [pending] }] } });
  needsFormat({ ...project, ui: { ...project.ui, components: [], prefabs: [{ version: 1, id: 'stage_prefab', name: '演出显示', revision: 1, rootId: frame.id, components: [frame, display], graphs: [], animations: [], bindings: [], exposed: [] }] } });
  const saved = prepareUiDraftSave(base, { base, value: { ...base, ui: project.ui } });
  assert.deepEqual(saved.conflicts, []);
  assert.equal(saved.project.schemaVersion, uiStageDisplayProjectFormat);
  assert.equal(parseProject(saved.project).project.ui.components.find(component => component.id === display.id)?.stageDisplay?.fit, 'cover');
  assert.equal(parseProject(base).project.schemaVersion, base.schemaVersion);
  const broken = { ...project, ui: { ...project.ui, components: [{ ...display, stageDisplay: { version: 2, fit: 'cover' } }] } };
  assert.throws(() => parseProject(broken), UnsupportedProjectFormatError);
  const unsupportedDraft = projectRecoveryOptionsSchema.safeParse({ uiDraft: broken });
  assert.ok(!unsupportedDraft.success);
  assert.throws(() => checkProjectFormatError(unsupportedDraft.error), UnsupportedProjectFormatError);
});

test('stage display logic text shares a target-free singleton and generic copying remaps the local target', () => {
  const { project, pageId, owner, display } = fixture('custom');
  const logic = captureUiControllerLogic(project, 'custom', owner.controller!, pageId);
  const text = serializeUiControllerLogic(logic);
  assert.doesNotMatch(text, /targetId|stage_display|cover/);
  assert.deepEqual(parseUiControllerLogic(text).slots, [{ kind: 'stageDisplay' }]);
  const received = mergeUiControllerLogic(project, 'custom', undefined, logic, new Map(), pageId);
  assert.deepEqual(received, { version: 1, routes: [], openSlots: [{ kind: 'stageDisplay' }] });
  assert.throws(() => mergeUiControllerLogic(project, 'custom', received, logic, new Map(), pageId), /相同的系统专用槽位/);
  const copy = rewriteReferences(owner, componentShape, reference => reference.id === display.id ? 'local_display' : undefined);
  assert.equal(copy.controller?.routes[0].targetId, 'local_display');
  assert.equal(owner.controller?.routes[0].targetId, display.id);
});
