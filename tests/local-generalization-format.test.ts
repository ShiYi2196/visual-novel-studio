import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiComponent, type UiPrefab } from '../src/core/model';
import { projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { checkProjectFormatError, localGeneralizationVersionMessage, pageAndBindingFormat, UnsupportedProjectFormatError } from '../src/core/project-format';
import { collectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { parseProject } from '../src/desktop/project-store';
import { changeParameterKind } from '../src/core/parameter-usages';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';

function textControl(): UiComponent {
  return { id: 'formatted_text', kind: 'text', page: 'say', text: '', x: 0, y: 0, width: .3, height: .1,
    propertyControls: { text: { mode: 'follow', parameterId: 'amount', format: { version: 1, decimals: 0, suffix: ' 天' } } } };
}

function fixture(): Project {
  const project = createProject('格式保护');
  project.variables.push({ id: 'amount', name: '日程', type: 'number', initial: 2, persistent: false });
  return project;
}

function prefab(component: UiComponent): UiPrefab {
  return { id: 'format_prefab', version: 1, revision: 1, name: '数字显示', rootId: component.id, components: [component], graphs: [], animations: [],
    bindings: [{ id: 'amount', name: '日程', type: 'number', access: 'read' }], exposed: [] };
}

function rejectedVersion(project: Project) {
  project.schemaVersion = 11;
  const before = JSON.stringify(project);
  assert.equal(pageAndBindingFormat(project), 12);
  assert.throws(() => parseProject(project), error => error instanceof UnsupportedProjectFormatError && error.message === localGeneralizationVersionMessage);
  const draft = projectRecoveryOptionsSchema.safeParse({ uiDraft: project });
  assert.equal(draft.success, false);
  if (!draft.success) assert.throws(() => checkProjectFormatError(draft.error), UnsupportedProjectFormatError);
  assert.equal(JSON.stringify(project), before);
  project.schemaVersion = 12;
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(projectRecoveryOptionsSchema.safeParse({ uiDraft: project }).success, true);
}

test('new display settings in live pages, definitions and inactive instance baselines reject older project formats', () => {
  const placements: ((project: Project, component: UiComponent) => void)[] = [
    (project, component) => { project.ui.components.push(component); },
    (project, component) => { project.ui.instances = [{ id: 'night', name: '夜间', components: [component] }]; },
    (project, component) => { project.ui.customPages.push({ id: 'profile', name: '人物资料', modal: false, components: [{ ...component, page: 'custom' }] }); },
    (project, component) => { project.ui.prefabs = [prefab(component)]; },
    (project, component) => {
      project.ui.prefabs = [prefab({ ...component, propertyControls: undefined })];
      project.ui.components.push({ ...component, propertyControls: undefined });
      project.ui.prefabInstances = [{ id: 'number_instance', prefabId: 'format_prefab', rootId: component.id, pageId: 'ui:say', uiInstanceId: 'base',
        ids: { [component.id]: component.id }, bindings: { amount: 'amount' }, baseline: prefab(component) }];
    },
  ];
  for (const place of placements) {
    const project = fixture(); place(project, textControl()); rejectedVersion(project);
  }
});

test('automatic number and boolean display cannot be saved as an older project just by omitting the optional format', () => {
  for (const type of ['number', 'boolean'] as const) {
    const project = fixture(); project.variables[0] = { ...project.variables[0], type, initial: type === 'number' ? 2 : true };
    const component = textControl(); delete component.propertyControls!.text.format;
    project.ui.components.push(component); rejectedVersion(project);
  }
  const ordinary = fixture(); ordinary.variables[0] = { ...ordinary.variables[0], type: 'string', initial: '文字' };
  const component = textControl(); delete component.propertyControls!.text.format;
  ordinary.ui.components.push(component);
  assert.equal(pageAndBindingFormat(ordinary), 1);
  assert.equal(parseProject(ordinary).project.schemaVersion, 1);
});

test('new record data, repeat actions, component parts and even an empty native package list require format twelve', () => {
  const changes: ((project: Project) => void)[] = [
    project => { project.runtimeExtensions = []; },
    project => { project.ui.components.push({ ...textControl(), kind: 'button', recordAction: 'activate', propertyControls: undefined }); },
    ...(['choiceText', 'choiceEnabled', 'choiceSelected'] as const).map(source => (project: Project) => {
      project.variables.push({ id: 'record_value', name: '记录内容', source, type: source === 'choiceText' ? 'string' : 'boolean', initial: source === 'choiceText' ? '选项' : true, persistent: false });
    }),
    ...(['progress', 'video', 'spine', 'parameterControl'] as const).map(templatePart => (project: Project) => {
      project.ui.components.push({ ...textControl(), templatePart, propertyControls: undefined });
    }),
    project => { project.ui.components.push({ ...textControl(), kind: 'panel', page: 'choice', propertyControls: undefined, repeat: { source: 'choices' } }); },
  ];
  for (const change of changes) { const project = fixture(); change(project); rejectedVersion(project); }
  const plain = fixture();
  assert.equal(pageAndBindingFormat(plain), 1);
  assert.equal(parseProject(plain).project.schemaVersion, 1);
});

test('unknown format and package versions in recovery drafts are refused without falling back to earlier content', () => {
  const withText = fixture(); withText.schemaVersion = 12; withText.ui.components.push(textControl());
  const invalidText = JSON.parse(JSON.stringify(withText)); invalidText.ui.components[0].propertyControls.text.format.version = 2;
  const invalidPackage = { ...fixture(), schemaVersion: 12, runtimeExtensions: [{ format: 'vns-runtime-extension', formatVersion: 2 }] };
  for (const project of [invalidText, invalidPackage]) {
    assert.throws(() => parseProject(project), UnsupportedProjectFormatError);
    const result = projectRecoveryOptionsSchema.safeParse({ uiDraft: project });
    assert.equal(result.success, false);
    if (!result.success) assert.throws(() => checkProjectFormatError(result.error), UnsupportedProjectFormatError);
  }
});

test('character-volume display references follow character copies while native public identities stay fixed', () => {
  const project = { ui: { components: [{ id: 'volume_label', propertyControls: { text: { mode: 'follow', preference: 'characterVolume', preferenceCharacterId: 'speaker', format: { version: 1, prefix: 'speaker' } } } }] },
    blueprints: [{ id: 'native_function', native: { packageId: 'author.package', entryId: 'speaker' } }],
    runtimeExtensions: [{ entries: [{ id: 'speaker', inputs: [{ id: 'speaker' }], outputs: [{ id: 'speaker' }] }] }] };
  const references = collectReferences(project, projectShape);
  assert.deepEqual(references.filter(reference => reference.kind === 'character').map(reference => reference.id), ['speaker']);
  const rewritten = rewriteReferences(project, projectShape, reference => reference.kind === 'character' ? 'new_speaker' : undefined);
  assert.equal(rewritten.ui.components[0].propertyControls.text.preferenceCharacterId, 'new_speaker');
  assert.equal(rewritten.ui.components[0].propertyControls.text.format.prefix, 'speaker');
  assert.deepEqual(rewritten.runtimeExtensions, project.runtimeExtensions);
  assert.deepEqual(rewritten.blueprints, project.blueprints);
});

test('changing a text source type and pasting a copied display after undo retain the required format', () => {
  const project = fixture();
  project.variables[0] = { ...project.variables[0], type: 'string', initial: '2' };
  const component = textControl(); delete component.propertyControls!.text.format;
  project.ui.components.push(component);
  changeParameterKind(project, 'amount', 'number');
  assert.equal(project.schemaVersion, 12);
  assert.doesNotThrow(() => parseProject(project));
  const clipboard = captureUiSelection(project, 'ui:say', [component.id]);
  const undone = fixture(); undone.id = project.id;
  assert.equal(undone.schemaVersion, 1);
  const pasted = pasteUiSelection(undone, clipboard, 'ui:say');
  assert.equal(pasted.length, 1);
  assert.equal(undone.schemaVersion, 12);
  assert.doesNotThrow(() => parseProject(undone));
});
