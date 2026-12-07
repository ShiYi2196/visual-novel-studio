import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createUiEventGraph, createUiParameterBinding, draftUiEventGraph, ensureUiClickEvent, uiEventAuthoringGraph, uiPageGraphs } from '../src/core/ui-logic';
import { editWithUiEventDraft, hasOwnedUiAuthoringGraph, projectWithUiEventDraft } from '../src/core/ui-event-graph-draft';
import { mutateProject } from '../src/core/project-mutation';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiEventSchemeFixture } from '../scripts/lib/ui-event-scheme-fixture';

const fixture = () => {
  const project = createProject('自动页面事件图');
  project.ui.customPages.push({ id: 'test_page', name: '交互页', modal: false, components: [
    { id: 'trigger', kind: 'button', page: 'custom', name: '切换按钮', text: '切换', x: .1, y: .2, width: .3, height: .1 },
    { id: 'label', kind: 'text', page: 'custom', text: '说明', x: .1, y: .4, width: .3, height: .1 },
  ] });
  return project;
};
const historyFor = (project: Project, allow: (before: Project, next: Project) => boolean = () => true) => new ProjectEditHistory(project, { allow, reset() {} }, () => {});

test('opening an automatic graph only projects a stable graph and does not create saved resources', () => {
  const project = fixture(), before = structuredClone(project), graph = draftUiEventGraph(project, 'test_page', '交互页');
  const view = projectWithUiEventDraft(project, graph);
  assert.deepEqual(project, before);
  assert.equal(view.ui, project.ui);
  assert.equal(view.contentBrowser, project.contentBrowser);
  assert.equal(view.blueprints.at(-1), graph);
  assert.equal(uiPageGraphs(view, 'test_page')[0].id, graph.id);
  assert.equal(projectWithUiEventDraft(view, graph), view);
  const history = historyFor(project);
  history.commitUi('浏览空图', draft => editWithUiEventDraft(draft, graph, () => {}));
  assert.equal(history.project, project);
  assert.equal(history.dirty, false);
  assert.equal(history.canUndo, false);
});

test('the first click event and graph are one undoable transaction and repeated locate does not duplicate', () => {
  const project = fixture(), graph = draftUiEventGraph(project, 'test_page', '交互页'), history = historyFor(project);
  const add = () => history.commitUi('添加点击事件', draft => editWithUiEventDraft(draft, graph, draft => {
    const owner = uiEventAuthoringGraph(draft, 'test_page', '交互页', graph.id);
    ensureUiClickEvent(draft, owner, 'trigger', 'test_page');
  }));
  add(); const saved = history.project;
  assert.equal(saved.blueprints.length, project.blueprints.length + 1);
  assert.equal(saved.blueprints.at(-1)?.id, graph.id);
  assert.equal(saved.blueprints.at(-1)?.nodes.filter(node => node.type === 'eventClick').length, 1);
  projectSchema.parse(saved);
  add(); assert.equal(history.project, saved);
  history.undo(); assert.equal(history.project, project); assert.equal(history.dirty, false);
  history.redo(); assert.equal(history.project, saved);
  assert.equal(graph.nodes.length, 1);
});

test('page data edits do not save the projected graph, but graph-local declarations do', () => {
  const project = fixture(), graph = draftUiEventGraph(project, 'test_page', '交互页'), history = historyFor(project);
  history.commitUi('页面状态', draft => editWithUiEventDraft(draft, graph, draft => {
    draft.ui.pageVariables = { test_page: [{ id: 'opened', name: '已打开', type: 'boolean', initial: false }] };
  }));
  assert.equal(history.project.blueprints.length, 0);
  history.commitUi('图内参数', draft => editWithUiEventDraft(draft, graph, draft => {
    draft.blueprints.find(item => item.id === graph.id)!.localVariables = [{ id: 'counter', name: '次数', type: 'number', initial: 0 }];
  }));
  assert.equal(history.project.blueprints.at(-1)?.localVariables?.[0].id, 'counter');
});

test('a stored reference materializes an unchanged entry graph instead of leaving a dangling ID', () => {
  const project = fixture(), graph = draftUiEventGraph(project, 'test_page', '交互页');
  const saved = mutateProject(project, draft => editWithUiEventDraft(draft, graph, draft => { draft.ui.customPages[0].onShowBlueprintId = graph.id; }));
  assert.equal(saved.blueprints.at(-1)?.id, graph.id);
});

test('empty child-scheme workspaces keep inherited and shared graphs intact', () => {
  const { project, parent } = uiEventSchemeFixture(), before = structuredClone(parent);
  const graph = draftUiEventGraph(project, 'ui:preferences', '设置');
  assert.equal(hasOwnedUiAuthoringGraph(project, 'ui:preferences'), false);
  const view = projectWithUiEventDraft(project, graph);
  assert.deepEqual(uiPageGraphs(view, 'ui:preferences').map(item => item.id), [parent.id, graph.id]);
  const result = mutateProject(project, draft => editWithUiEventDraft(draft, graph, draft => {
    ensureUiClickEvent(draft, uiEventAuthoringGraph(draft, 'ui:preferences', '设置', parent.id), 'trigger', 'ui:preferences');
  }));
  assert.deepEqual(result.blueprints[0], before);
  assert.equal(result.blueprints.at(-1)?.uiInstanceId, 'child');
  assert.equal(result.blueprints.at(-1)?.nodes.at(-1)?.properties.uiInstanceId, 'child');
  project.ui.activeInstanceId = 'sibling';
  assert.throws(() => mutateProject(project, draft => editWithUiEventDraft(draft, graph, () => {})), /方案已变化/);
});

test('parameter-binding graphs are not repurposed and existing multiple event graphs are not merged', () => {
  const project = fixture();
  project.variables.push({ id: 'visible', name: '显示说明', type: 'boolean', initial: true, persistent: false });
  const binding = createUiParameterBinding(project, 'label', 'visible', 'visible', 'test_page');
  assert.equal(hasOwnedUiAuthoringGraph(project, 'test_page'), false);
  const graph = draftUiEventGraph(project, 'test_page', '交互页');
  assert.equal(projectWithUiEventDraft(project, graph).blueprints.length, 2);
  const first = createUiEventGraph(project, 'test_page', '第一张'), second = createUiEventGraph(project, 'test_page', '第二张');
  assert.equal(projectWithUiEventDraft(project, graph), project);
  assert.equal(uiEventAuthoringGraph(project, 'test_page', '交互页', second.id).id, second.id);
  assert.deepEqual(project.blueprints.map(item => item.id), [binding.id, first.id, second.id]);
  assert.throws(() => mutateProject(project, draft => editWithUiEventDraft(draft, graph, () => {})), /已创建/);
});

test('failed, refused and over-limit edits never publish half a graph', () => {
  const project = fixture(), graph = draftUiEventGraph(project, 'test_page', '交互页'), history = historyFor(project, () => false);
  assert.throws(() => history.commitUi('失败编辑', draft => editWithUiEventDraft(draft, graph, () => { throw new Error('fixture rejection'); })), /fixture rejection/);
  const rejected = history.commitUi('受保护编辑', draft => editWithUiEventDraft(draft, graph, draft => { draft.blueprints.at(-1)!.description = '不能写入'; }));
  assert.equal(rejected, false); assert.equal(history.project, project); assert.equal(history.canUndo, false);
  for (let index = 0; index < 256; index++) project.blueprints.push(createBlueprintGraph('function', '已有模块 ' + index));
  assert.throws(() => mutateProject(project, draft => editWithUiEventDraft(draft, graph, draft => { draft.blueprints.at(-1)!.description = '超限'; })), /数量已达到上限/);
  assert.equal(project.blueprints.length, 256);
});

test('persisted automatic graph has ordinary show and click semantics and executes its click once', () => {
  const project = fixture(), graph = draftUiEventGraph(project, 'test_page', '交互页');
  const saved = mutateProject(project, draft => editWithUiEventDraft(draft, graph, draft => {
    const owner = draft.blueprints.find(item => item.id === graph.id)!;
    const click = ensureUiClickEvent(draft, owner, 'trigger', 'test_page');
    const setter = blueprintNodeDefaults('setUiProperty'); setter.properties = { componentId: 'label', property: 'visible', value: false };
    owner.nodes.push(setter); assert.equal(connectBlueprintPins(owner, click.id, 'exec', setter.id, 'exec_in'), undefined);
  }));
  const components = saved.ui.customPages[0].components;
  assert.equal(previewUiLogic(saved, components, 'test_page').components.find(item => item.component.id === 'label')?.visible, true);
  const preview = previewUiLogic(saved, components, 'test_page', {}, [{ kind: 'click', componentId: 'trigger' }]);
  assert.equal(preview.components.find(item => item.component.id === 'label')?.visible, false);
  assert.equal(preview.incomplete, false);
  assert.equal(uiPageGraphs(saved, 'test_page').length, 1);
});
