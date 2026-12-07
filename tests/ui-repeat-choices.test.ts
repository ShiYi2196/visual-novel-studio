import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractiveListsFixture } from '../scripts/lib/interactive-lists-fixture';
import { addGameDataParameter, gameListEntry } from '../src/core/game-data';
import { createProject, projectSchema } from '../src/core/model';
import { uiPageCapabilities } from '../src/core/ui-page-capabilities';
import { prepareUiComponentsForPaste } from '../src/core/ui-component-page';
import { uiRecordActionProblem, uiRepeatProblem } from '../src/core/ui-repeat';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { uiChoicePreviewRecords, uiHistoryRepeatRecords, uiRepeatPreviewRows, uiRepeatRecordCanActivate } from '../src/core/ui-repeat-preview';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { packageContents, placePackage } from '../src/core/extension-package';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';

function fixture() {
  const project = createInteractiveListsFixture(), components = project.ui.components.filter(component => component.page === 'choice');
  const row = components.find(component => component.id === 'qa_choice_row')!, button = components.find(component => component.id === 'qa_choice_button')!;
  return { project, components, row, button };
}

test('current choice lists opt into format 12 and expose read-only per-record data', () => {
  const { project, row, button } = fixture();
  assert.equal(project.schemaVersion, 12);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(validateProject(project).filter(issue => issue.code === 'ui.button.unbound'), []);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(saved.ui.components.find(component => component.id === row.id)?.repeat?.source, 'choices');
  assert.equal(saved.ui.components.find(component => component.id === button.id)?.recordAction, 'activate');
  assert.equal(projectSchema.safeParse({ ...saved, schemaVersion: 11 }).success, false);
  const onlyData = createProject();
  addGameDataParameter(onlyData, 'choiceText');
  assert.equal(onlyData.schemaVersion, 12);
  assert.equal(gameListEntry('choices').action?.id, 'activate');
  assert.equal(project.variables.find(variable => variable.id === button.propertyControls?.text?.parameterId)?.source, 'choiceText');
  assert.equal(project.variables.find(variable => variable.id === button.propertyControls?.enabled?.parameterId)?.source, 'choiceEnabled');
  const capabilities = uiPageCapabilities(project, 'ui:choice');
  assert.deepEqual(capabilities.hostActions, []);
  assert.ok(capabilities.actions.some(action => action.id === 'list:activate'));
});

test('choice rows allow any page but reject hidden routes, ordinary callbacks and out-of-row actions', () => {
  const { components, row, button } = fixture();
  assert.equal(uiRepeatProblem(components, row), undefined);
  assert.equal(uiRecordActionProblem(components, button), undefined);
  assert.ok(prepareUiComponentsForPaste(components, 'main').every(component => component.page === 'main'));
  const custom = components.map(component => ({ ...component, page: 'custom' as const }));
  assert.equal(uiRepeatProblem(custom, custom.find(component => component.id === row.id)!), undefined);
  assert.match(uiRepeatProblem(components, { ...row, repeat: { source: 'choices', limit: 1 } })!, /不能限制/);
  button.action = 'start';
  assert.match(uiRepeatProblem(components, row)!, /移除普通点击动作/);
  delete button.action;
  button.shortcut = 'K_SPACE';
  assert.match(uiRepeatProblem(components, row)!, /快捷键/);
  delete button.shortcut;
  button.parentId = undefined;
  assert.match(uiRecordActionProblem(components, button)!, /重复列表内/);
});

test('unbound-button diagnostics recognize only valid record actions', () => {
  const { project, button } = fixture();
  assert.equal(validateProject(project).some(issue => issue.code === 'ui.button.unbound' && issue.ui?.componentId === button.id), false);
  delete button.parentId;
  assert.equal(validateProject(project).some(issue => issue.code === 'ui.button.unbound' && issue.ui?.componentId === button.id), true);
});

test('custom choice pages require an intact list with a record action button', () => {
  for (const change of [
    ({ button }: ReturnType<typeof fixture>) => { delete button.recordAction; },
    ({ row }: ReturnType<typeof fixture>) => { delete row.parentId; },
    ({ button }: ReturnType<typeof fixture>) => { button.action = 'start'; },
    ({ project, button }: ReturnType<typeof fixture>) => { project.ui.components = project.ui.components.filter(component => component.id !== button.id && component.parentId !== button.id); },
  ]) {
    const current = fixture();
    change(current);
    assert.ok(validateProject(current.project).some(issue => issue.severity === 'error' && /完整“当前选项”重复列表/.test(issue.message)));
    assert.deepEqual(compileProject(current.project).files, {});
  }
});

test('same captions and conditional filtering preserve route identity and reject outdated preview actions', () => {
  const { project, components, button } = fixture();
  const records = uiChoicePreviewRecords(project, { show_hidden: false }, 'qa_choice');
  assert.equal(records[0].values.choiceText, records[1].values.choiceText);
  assert.deepEqual(records.slice(0, 2).map(record => [record.key, record.targetId]), [['qa_choice:first', 'qa_route_first'], ['qa_choice:third', 'qa_route_third']]);
  const revealed = uiChoicePreviewRecords(project, { show_hidden: true }, 'qa_choice');
  assert.equal(revealed[2].key, records[1].key);
  assert.equal(uiRepeatRecordCanActivate(project, components, button.id, { ...records[1], enabled: false }, {}), false);
  const initial = previewUiLogic(project, components, 'ui:choice');
  const event: UiPreviewEvent = { kind: 'record', componentId: button.id, pageInstance: initial.layers[0].instance, recordKey: records[1].key, generation: initial.repeatPreview.choiceGeneration };
  const selected = previewUiLogic(project, components, 'ui:choice', {}, [event]);
  assert.equal(selected.repeatPreview.choiceSelection?.targetId, 'qa_route_third');
  assert.deepEqual(selected.repeatPreview.choices, []);
  const reopened = previewUiLogic(project, components, 'ui:choice', {}, [event, { kind: 'choiceData', nodeId: 'qa_choice' }, event]);
  assert.equal(reopened.repeatPreview.choiceSelection, undefined);
  assert.ok(reopened.repeatPreview.choices.length > 0);
  assert.equal(previewUiLogic(project, components, 'ui:choice', {}, [{ ...event, pageInstance: -1 }]).repeatPreview.choiceSelection, undefined);
  assert.equal(previewUiLogic(project, components, 'ui:choice', {}, [{ ...event, recordKey: 'qa_choice:hidden' }]).repeatPreview.choiceSelection, undefined);
  assert.equal(previewUiLogic(project, components, 'ui:choice', {}, [{ kind: 'click', componentId: button.id }]).repeatPreview.choiceSelection, undefined);
});

test('each preview row resolves its own text and conditions, and long records grow without mutating the template', () => {
  const { project, components, row, button } = fixture(), before = structuredClone(components);
  const records = uiChoicePreviewRecords(project, {}, 'qa_choice').slice(0, 3);
  const plan = uiRepeatPreviewRows(project, components, row, records, {}, 1006, 1006, 86.4, component => component.text.length > 40 ? 320 : 40);
  assert.equal(plan.rows.length, 3);
  for (const item of plan.rows) assert.equal(item.components.find(part => part.component.id === button.id)?.component.text, item.record.values.choiceText);
  assert.ok(plan.rows[2].height > plan.rows[0].height * 2);
  assert.equal(plan.rows[1].top, plan.rows[0].height + 8);
  assert.deepEqual(components, before);
  const speaker = addGameDataParameter(project, 'historyHasSpeaker');
  const page = project.ui.customPages[0], historyRow = page.components.find(component => component.repeat)!;
  const words = page.components.find(component => component.kind === 'text')!;
  words.visibleWhen = { kind: 'compare', variableId: speaker, operator: 'eq', value: true };
  const history = uiHistoryRepeatRecords(project, {});
  assert.ok(history.length > 0);
  assert.ok(history.every(record => !record.enabled));
  assert.equal(uiRepeatProblem(page.components, historyRow), undefined);
});

test('whole lists can become ordinary prefabs and retain list data when shared across projects', () => {
  const { project } = fixture();
  const prefab = createUiPrefab(project, 'ui:choice', ['qa_choice_area'], '可复用的选项列表');
  assert.deepEqual(prefab.bindings, []);
  const first = instantiateUiPrefab(project, prefab.id, 'ui:choice', {}), second = instantiateUiPrefab(project, prefab.id, 'ui:choice', {});
  assert.notEqual(first, second);
  const generic = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  assert.ok(project.ui.components.some(component => component.id === generic && component.page === 'main'));
  const selection = { pages: [], blueprints: [], prefabs: [prefab.id] }, metadata = { id: 'test.choice-list', name: '选项列表', version: '1.0.0', author: '验收', license: 'MIT' };
  assert.deepEqual(draftExtension(project, selection, metadata).problems, []);
  const built = buildExtension(project, selection, metadata, {});
  assert.deepEqual(built.problems, []);
  const source = { project: built.project!, manifest: { ...built.manifest!, project: '1'.repeat(64) } }, contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.gameData.map(item => item.source).sort(), ['choiceEnabled', 'choiceText']);
  const target = createProject(), variables = new Map(contents.gameData.map(item => [item.id, { id: addGameDataParameter(target, item.source), persistent: false }]));
  const identities = new Map<string, string>();
  const placed = placePackage(source, contents, { variables, idFor: key => { if (!identities.has(key)) identities.set(key, 'imported_' + identities.size); return identities.get(key)!; } });
  const resource = placed.find(item => item.kind === 'prefab');
  assert.ok(resource?.kind === 'prefab');
  target.ui.prefabs = [resource.baseline];
  instantiateUiPrefab(target, resource.baseline.id, 'ui:choice', {});
  assert.equal(target.ui.components.find(component => component.recordAction)?.recordAction, 'activate');
  assert.equal(target.schemaVersion, 12);
  assert.deepEqual(validateProject(target).filter(issue => issue.severity === 'error'), []);
});

test('prefab definitions and instance baselines preserve each record reader context', () => {
  const { project } = fixture();
  const prefab = createUiPrefab(project, 'ui:choice', ['qa_choice_area'], '记录上下文');
  instantiateUiPrefab(project, prefab.id, 'ui:choice', {});
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  for (const source of ['prefab', 'baseline'] as const) {
    const broken = structuredClone(project);
    const stored = source === 'prefab' ? broken.ui.prefabs![0] : broken.ui.prefabInstances![0].baseline;
    const button = stored.components.find(component => component.recordAction)!;
    button.parentId = stored.rootId;
    assert.ok(validateProject(broken).some(issue => issue.severity === 'error' && /只有按「当前选项」重复的面板里的控件才读得到/.test(issue.message)), source);
  }
});

test('compiled rows use native record actions and instance-local interaction state', () => {
  const { project, row } = fixture();
  const originalCount = project.ui.components.length;
  const [clickId] = addUiRepeatContent(project, row.id), added = project.ui.components.slice(originalCount);
  const owner = added.find(component => component.objectRoot)!, click = added.find(component => component.id === clickId)!, title = added.find(component => component.kind === 'text')!;
  assert.equal(owner.parentId, row.id);
  assert.deepEqual(added.filter(component => component.objectId === owner.id).map(component => component.kind).sort(), ['button', 'image', 'text']);
  assert.equal(click.recordAction, 'activate');
  assert.equal(project.variables.filter(variable => variable.source === 'choiceText').length, 1);
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.match(compiled.files['game/screens.rpy'], /screen choice\(items\):\n    zorder 10/);
  assert.match(compiled.files['game/screens.rpy'], /vn_component_id None/);
  assert.match(compiled.files['game/screens.rpy'], /VnUiRecordAction\("qa_choice_button", _vn_record, _vn_layout\)/);
  assert.ok(compiled.files['game/screens.rpy'].includes(`VnUiRecordAction("${click.id}", _vn_record, _vn_layout)`));
  assert.ok(compiled.files['game/screens.rpy'].includes(`alt vn_ui_literal(vn_ui_get("${title.id}", "text"))`));
  assert.match(compiled.files['game/00-vn-ui.rpy'], /session\.get\("token"\) != self\.token/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /return getattr\(item, "action", None\), record/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /return renpy\.display\.behavior\.run\(item\)/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /class VnUiRepeatScroll\(object\)/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /repeatScroll=positions/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /saved = vn_ui_state_records\.get\(owner, \{\}\)\.get\("repeatScroll", \{\}\)\.get\(component_id\)/);
});
