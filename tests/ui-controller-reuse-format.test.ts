import assert from 'node:assert/strict';
import test from 'node:test';
import { finalizeProjectEdits } from '../src/core/ai-project-edit';
import { gameDataEntry } from '../src/core/game-data';
import { createProject, uiPrefabSchema, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { checkProjectFormatError, latestProjectFormat, pageAndBindingFormat, uiControllerReuseVersionMessage, UnsupportedProjectFormatError } from '../src/core/project-format';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { systemRowData } from '../src/core/ui-system-list-schema';
import { parseProject } from '../src/desktop/project-store';
import { adopt, control, expectCandidate, install, packageSource, pageProject, sayControls, sayPage } from './helpers/extension-packages';

function owner(): UiComponent {
  return control('logic', 'say', 'panel', { objectRoot: true, controller: { version: 1, routes: [] } });
}

function logicPrefab(): UiPrefab {
  const root = owner();
  return { version: 1, id: 'dialogue_logic', revision: 1, name: '对白逻辑', controllerOnly: true, rootId: root.id, components: [root], graphs: [], animations: [], bindings: [], exposed: [] };
}

function withOwners(controls: UiComponent[]): UiComponent[] {
  return controls.flatMap((item): UiComponent[] => {
    if (item.objectRoot) return [item];
    if (item.kind === 'panel') return [{ ...item, objectRoot: true }];
    const objectId = `owner_${item.id}`;
    return [control(objectId, item.page, 'panel', { objectRoot: true }), { ...item, objectId, x: 0, y: 0, width: 1, height: 1 }];
  });
}

function checkRoundTrip(project: Project) {
  const oldHeader = { ...project, schemaVersion: 14 as const }, before = JSON.stringify(oldHeader);
  assert.equal(pageAndBindingFormat(oldHeader), 15);
  assert.throws(() => parseProject(oldHeader), error => error instanceof UnsupportedProjectFormatError && error.message === uiControllerReuseVersionMessage);
  const rejected = projectDraftSchema.safeParse(oldHeader);
  assert.ok(!rejected.success && rejected.error.issues.some(issue => issue.path.join('.') === 'schemaVersion' && issue.message === uiControllerReuseVersionMessage));
  assert.equal(JSON.stringify(oldHeader), before);
  const saved = { ...project, schemaVersion: 15 as const };
  assert.equal(parseProject(saved).project.schemaVersion, 15);
  assert.equal(projectDraftSchema.parse(saved).schemaVersion, 15);
}

test('only new slot declarations, page ports, dialogue advance and system row data require format 15', () => {
  const project = createProject();
  assert.equal(parseProject(project).project.schemaVersion, 1);
  assert.equal(pageAndBindingFormat({ ...project, ui: { ...project.ui, components: [owner()] } }), 14);
  const controls = [control('label', 'say', 'text'), control('advance', 'say', 'button')];
  for (const component of [
    { ...owner(), controller: { version: 1, routes: [], openSlots: [{ kind: 'text', binding: 'dialogue' }] } },
    { ...owner(), controller: { version: 1, routes: [{ kind: 'pageInput', pageId: 'ui:say', parameterId: 'caption', property: 'text', targetId: 'label' }] } },
    { ...owner(), controller: { version: 1, routes: [{ kind: 'pageOutput', pageId: 'ui:say', parameterId: 'result', targetId: 'receiver' }] } },
    { ...owner(), controller: { version: 1, routes: [{ kind: 'action', action: 'advanceDialogue', targetId: 'advance' }] } },
    control('more', 'say', 'button', { action: 'advanceDialogue' }), control('picture', 'gallery', 'image', { recordImage: 'thumbnail' }),
    control('saved', 'save', 'panel', { repeat: { source: 'saveSlots' } }), control('gallery', 'gallery', 'panel', { repeat: { source: 'galleryEntries', pageSize: 4 } }),
  ] satisfies UiComponent[]) {
    const candidate = structuredClone(project);
    candidate.ui.components = withOwners([...controls, component]);
    checkRoundTrip(candidate);
  }
  for (const source of systemRowData) {
    const candidate = structuredClone(project), { type, sample } = gameDataEntry(source);
    candidate.variables.push({ id: 'row_sample', name: '样例', type, source, initial: sample, persistent: false });
    checkRoundTrip(candidate);
  }
});

test('controller-only definitions, inactive instances and the restore snapshot of an adopted page cannot be mislabeled as 14', () => {
  const prefab = logicPrefab(), project = createProject();
  project.ui.prefabs = [prefab];
  checkRoundTrip(project);
  project.ui.prefabs = undefined;
  project.ui.prefabInstances = [{ id: 'instance', rootId: 'inactive_root', pageId: 'ui:say', uiInstanceId: 'night', prefabId: prefab.id, bindings: {}, ids: { [prefab.rootId]: 'inactive_root' }, baseline: prefab }];
  checkRoundTrip(project);
  const source = packageSource('studio.sample-page', '1.0.0', { ...pageProject(withOwners(sayControls())), schemaVersion: 13 }, [sayPage()]);
  const adopted = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const snapshot = adopted.extensions!.adoptions[0].previous;
  snapshot.effective = { settings: { layout: 'custom' }, components: [], prefabInstances: project.ui.prefabInstances };
  checkRoundTrip(adopted);
});

test('a logic prefab may not carry a connected target, appearance, or child even in recovery; unknown list and action fields prevent fallback', () => {
  for (const change of [
    (prefab: UiPrefab) => { prefab.components[0].controller!.routes.push({ kind: 'text', binding: 'speaker', targetId: 'private_label' }); },
    (prefab: UiPrefab) => { prefab.components[0].style = { background: '#ffffff' }; },
    (prefab: UiPrefab) => { prefab.components.push(control('child', 'say', 'text', { parentId: prefab.rootId })); },
  ]) {
    const prefab = logicPrefab(); change(prefab);
    assert.equal(uiPrefabSchema.safeParse(prefab).success, false);
    const candidate = createProject(); candidate.schemaVersion = 15; candidate.ui.prefabs = [prefab];
    assert.throws(() => parseProject(candidate), UnsupportedProjectFormatError);
  }
  for (const override of [{ recordImage: 'new_image_kind' }, { action: 'future_action' }, { repeat: { source: 'saveSlots', pageSize: 25 } }]) {
    const candidate = createProject(), component = control('row_control', 'save', 'image');
    const raw = { ...candidate, schemaVersion: 15, ui: { ...candidate.ui, components: [{ ...component, ...override }] } };
    assert.throws(() => parseProject(raw), UnsupportedProjectFormatError);
    const rejected = projectDraftSchema.safeParse(raw);
    assert.ok(!rejected.success);
    assert.throws(() => checkProjectFormatError(rejected.error), UnsupportedProjectFormatError);
  }
});
