import assert from 'node:assert/strict';
import test from 'node:test';
import { addGameDataParameter, gameListEntry } from '../src/core/game-data';
import { createProject, projectSchema } from '../src/core/model';
import { addUiObjectComponent, insertUiObject, uiObjectRoot } from '../src/core/ui-objects';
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

function fixture() {
  const project = createProject('重复选项');
  project.variables.push({ id: 'show_hidden', name: '显示隐藏路线', type: 'boolean', initial: false, persistent: false });
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '请选择路线。';
  passage.next = 'qa_choice';
  const options = [
    { id: 'first', text: '相同的选项' },
    { id: 'hidden', text: '隐藏路线', condition: { kind: 'compare' as const, variableId: 'show_hidden', operator: 'eq' as const, value: true } },
    { id: 'third', text: '相同的选项' },
    { id: 'long', text: '这是一条很长的剧情选项。'.repeat(30) },
  ];
  project.nodes.push({ id: 'qa_choice', kind: 'choice', name: '路线选择', sceneId: passage.sceneId, x: 450, y: 100, prompt: '',
    choices: options.map(option => ({ ...option, target: 'qa_route_' + option.id })) });
  for (const [index, option] of options.entries()) {
    project.nodes.push({ id: 'qa_route_' + option.id, kind: 'passage', name: '路线 ' + option.id, sceneId: passage.sceneId, x: 800, y: index * 160,
      lines: [{ id: 'qa_line_' + option.id, text: '进入路线 ' + option.id, actions: [] }], next: 'qa_choice' });
  }
  project.ui.pages = { choice: { layout: 'custom' } };
  const area = insertUiObject(project, 'ui:choice', undefined, { name: '选项区域', x: .1, y: .2, width: .8, height: .6 });
  const row = insertUiObject(project, 'ui:choice', undefined, { name: '一行选项', parentId: area.id, x: 0, y: 0, width: 1, height: .2 });
  row.repeat = { source: 'choices', gap: 8, scrollbar: true };
  const owner = insertUiObject(project, 'ui:choice', undefined, { name: '本行选项', parentId: row.id, x: 0, y: 0, width: 1, height: 1 });
  const title = addUiObjectComponent(project, 'ui:choice', owner.id, 'text', { text: '选择这一项', style: { fontSize: 24 },
    propertyControls: { text: { mode: 'follow', parameterId: addGameDataParameter(project, 'choiceText') } } });
  const button = addUiObjectComponent(project, 'ui:choice', owner.id, 'button', { recordAction: 'activate',
    propertyControls: { enabled: { mode: 'follow', parameterId: addGameDataParameter(project, 'choiceEnabled') } } });
  const components = project.ui.components.filter(component => component.page === 'choice');
  return { project, components, area, row, owner, title, button };
}

test('choice objects require format 13 and their read-only record data alone requires format 12', () => {
  const { project, row, owner, title, button } = fixture();
  assert.equal(project.schemaVersion, 13);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(validateProject(project).filter(issue => issue.code === 'ui.button.unbound'), []);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(saved.ui.components.find(component => component.id === row.id)?.repeat?.source, 'choices');
  assert.equal(saved.ui.components.find(component => component.id === button.id)?.recordAction, 'activate');
  assert.deepEqual(saved.ui.components.filter(item => item.objectId === owner.id).map(item => item.id), [title.id, button.id]);
  assert.equal(projectSchema.safeParse({ ...saved, schemaVersion: 12 }).success, false);
  const onlyData = createProject();
  addGameDataParameter(onlyData, 'choiceText');
  assert.equal(onlyData.schemaVersion, 12);
  projectSchema.parse(onlyData);
  assert.equal(projectSchema.safeParse({ ...onlyData, schemaVersion: 11 }).success, false);
  assert.equal(gameListEntry('choices').action?.id, 'activate');
  assert.equal(project.variables.find(variable => variable.id === title.propertyControls?.text?.parameterId)?.source, 'choiceText');
  assert.equal(project.variables.find(variable => variable.id === button.propertyControls?.enabled?.parameterId)?.source, 'choiceEnabled');
  const capabilities = uiPageCapabilities(project, 'ui:choice');
  assert.deepEqual(capabilities.hostActions, []);
  assert.ok(capabilities.actions.some(action => action.id === 'list:activate'));
});

test('choice rows allow any page but reject hidden routes, ordinary callbacks and out-of-row actions', () => {
  const { components, row, owner, button } = fixture();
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
  delete owner.parentId;
  assert.match(uiRecordActionProblem(components, button)!, /重复列表内/);
});

test('unbound-button diagnostics recognize only valid record actions', () => {
  const { project, owner, button } = fixture();
  assert.equal(validateProject(project).some(issue => issue.code === 'ui.button.unbound' && issue.ui?.componentId === button.id), false);
  delete owner.parentId;
  assert.equal(validateProject(project).some(issue => issue.code === 'ui.button.unbound' && issue.ui?.componentId === button.id), true);
});

test('custom choice pages require an intact list with a record action button', () => {
  for (const change of [
    ({ button }: ReturnType<typeof fixture>) => { delete button.recordAction; },
    ({ row }: ReturnType<typeof fixture>) => { delete row.parentId; },
    ({ button }: ReturnType<typeof fixture>) => { button.action = 'start'; },
    ({ project, button }: ReturnType<typeof fixture>) => { project.ui.components = project.ui.components.filter(component => component.id !== button.id); },
  ]) {
    const current = fixture();
    change(current);
    assert.ok(validateProject(current.project).some(issue => issue.severity === 'error' && /完整“当前选项”重复列表/.test(issue.message)));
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
  const { project, components, row, title } = fixture(), before = structuredClone(components);
  const records = uiChoicePreviewRecords(project, {}, 'qa_choice').slice(0, 3);
  const plan = uiRepeatPreviewRows(project, components, row, records, {}, 1006, 1006, 86.4, component => component.text.length > 40 ? 320 : 40);
  assert.equal(plan.rows.length, 3);
  for (const item of plan.rows) assert.equal(item.components.find(part => part.component.id === title.id)?.component.text, item.record.values.choiceText);
  assert.ok(plan.rows[2].height > plan.rows[0].height * 2);
  assert.equal(plan.rows[1].top, plan.rows[0].height + 8);
  assert.deepEqual(components, before);
  const speaker = addGameDataParameter(project, 'historyHasSpeaker');
  project.ui.customPages.push({ id: 'qa_history', name: '非模态记录', modal: false, components: [] });
  const page = project.ui.customPages[0];
  const historyArea = insertUiObject(project, page.id, undefined, { name: '记录区域' });
  const historyRow = insertUiObject(project, page.id, undefined, { name: '一行记录', parentId: historyArea.id });
  historyRow.repeat = { source: 'history', gap: 8, scrollbar: true };
  const [speakerId] = addUiRepeatContent(project, historyRow.id);
  const speakerObject = uiObjectRoot(page.components, speakerId)!;
  speakerObject.visibleWhen = { kind: 'compare', variableId: speaker, operator: 'eq', value: true };
  const history = uiHistoryRepeatRecords(project, {});
  assert.ok(history.length > 0);
  assert.ok(history.every(record => !record.enabled));
  assert.equal(uiRepeatProblem(page.components, historyRow), undefined);
  const rows = uiRepeatPreviewRows(project, page.components, historyRow, history, {}, 1006, 1006, 86.4);
  assert.equal(rows.rows.length, history.length);
  for (const item of rows.rows) assert.equal(item.components.find(part => part.component.id === speakerObject.id)?.visible, item.record.values.historyHasSpeaker);
});

test('whole lists can become ordinary prefabs and retain list data when shared across projects', () => {
  const { project, area } = fixture();
  const prefab = createUiPrefab(project, 'ui:choice', [area.id], '可复用的选项列表');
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
  assert.equal(target.schemaVersion, 13);
  assert.deepEqual(validateProject(target).filter(issue => issue.severity === 'error'), []);
});

test('prefab definitions and instance baselines preserve each record reader context', () => {
  const { project, area } = fixture();
  const prefab = createUiPrefab(project, 'ui:choice', [area.id], '记录上下文');
  instantiateUiPrefab(project, prefab.id, 'ui:choice', {});
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  for (const source of ['prefab', 'baseline'] as const) {
    const broken = structuredClone(project);
    const stored = source === 'prefab' ? broken.ui.prefabs![0] : broken.ui.prefabInstances![0].baseline;
    const button = stored.components.find(component => component.recordAction)!;
    stored.components.find(component => component.id === button.objectId)!.parentId = stored.rootId;
    projectSchema.parse(broken);
    assert.ok(validateProject(broken).some(issue => issue.severity === 'error' && /只有按「当前选项」重复的面板里的控件才读得到/.test(issue.message)), source);
  }
});

test('compiled rows use native record actions and instance-local interaction state', () => {
  const { project, row, button } = fixture();
  const originalCount = project.ui.components.length;
  const [clickId] = addUiRepeatContent(project, row.id), added = project.ui.components.slice(originalCount);
  const owner = added.find(component => component.objectRoot)!, click = added.find(component => component.id === clickId)!, title = added.find(component => component.kind === 'text')!;
  assert.equal(owner.parentId, row.id);
  assert.deepEqual(added.filter(component => component.objectId === owner.id).map(component => component.kind).sort(), ['button', 'image', 'text']);
  assert.equal(click.recordAction, 'activate');
  assert.equal(project.variables.filter(variable => variable.source === 'choiceText').length, 1);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});
