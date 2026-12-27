import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createExtensionEditGuard, extensionEditConfirmationMessage, extensionEditImpacts } from '../src/core/extension-edit-guard';
import type { ManagedExtensionResource } from '../src/core/extension-state';
import { extensionThemeIds } from '../src/core/extension-theme';
import { extensionResourceModified } from '../src/core/extensions';
import { createProject, type Project } from '../src/core/model';
import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import { currentScriptText } from '../src/core/script-text';
import { createTimelinePreset } from '../src/core/timeline-component';
import { createUiPageParameter } from '../src/core/ui-page-interface';
import { createUiEventGraph, uiGraphOnPage } from '../src/core/ui-logic';
import { adopt, control, expectCandidate, install, livelyPage, objectControls, objectPageProject, packageSource, sayControls, sayPage } from './helpers/extension-packages';

function graphWork(timeline = false): Project {
  const author = createProject('扩展作者');
  const graph = timeline ? createTimelinePreset(author, '共享演出') : createBlueprintGraph('function', '共享演出');
  graph.id = 'shared';
  addProjectGraphs(author, graph);
  return expectCandidate(install(createProject('接收作品'), packageSource('fixture.guard', '1.0.0', author, [{ kind: 'blueprint', id: graph.id, name: graph.name }])));
}

function held(project: Project, kind: ManagedExtensionResource['kind'] = 'blueprint') {
  const resource = project.extensions!.installed[0].resources.find(item => item.kind === kind);
  assert.ok(resource);
  return resource;
}

function editedGraph(project: Project) {
  const result = structuredClone(project);
  projectGraphs(result).find(graph => graph.id === held(result).projectId)!.name = '本作品的演出';
  return result;
}

function movedGraph(project: Project) {
  const result = structuredClone(project), state = result.contentBrowser ?? { folders: [], assignments: {}, favorites: [] };
  result.contentBrowser = { ...state, folders: [...state.folders, { id: 'local_destination', name: '本作品的目录' }], assignments: { ...state.assignments, ['blueprint:' + held(result).projectId]: 'local_destination' } };
  return result;
}

test('蓝图和时间轴的内容变化均能确认，等值编辑与资源浏览不会触发', () => {
  for (const timeline of [false, true]) {
    const before = graphWork(timeline), after = editedGraph(before);
    const impacts = extensionEditImpacts(before, after);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].resourceKindName, timeline ? '时间轴预设' : '蓝图');
    assert.equal(impacts[0].contentChanged, true);
    assert.equal(impacts[0].locationChanged, false);
    assert.deepEqual(extensionEditImpacts(before, structuredClone(before)), []);
    const browsed = structuredClone(before);
    browsed.contentBrowser = { folders: [], assignments: {}, favorites: [`${timeline ? 'timeline' : 'blueprint'}:${held(before).projectId}`] };
    browsed.ui.activeInstanceId = 'night';
    assert.deepEqual(extensionEditImpacts(before, browsed), []);
  }
});

test('资源移动、父目录改名及父目录移动都识别为位置变化', () => {
  const before = graphWork(), key = 'blueprint:' + held(before).projectId;
  before.contentBrowser = { folders: [{ id: 'parent', name: '甲' }, { id: 'child', name: '乙', parentId: 'parent' }, { id: 'another', name: '丙' }], assignments: { [key]: 'child' }, favorites: [] };
  for (const change of [
    (draft: Project) => { draft.contentBrowser!.assignments[key] = 'another'; },
    (draft: Project) => { draft.contentBrowser!.folders[0].name = '新名称'; },
    (draft: Project) => { draft.contentBrowser!.folders[0].parentId = 'another'; },
  ]) {
    const after = structuredClone(before); change(after);
    const impacts = extensionEditImpacts(before, after);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].contentChanged, false);
    assert.equal(impacts[0].locationChanged, true);
    const message = extensionEditConfirmationMessage(impacts);
    assert.match(message, /只调整当前作品资源管理器中的位置，不移动共享原文件/);
    assert.doesNotMatch(message, /本地修改|覆盖/);
  }
  const unrelated = structuredClone(before);
  unrelated.contentBrowser!.folders[2].name = '其他目录';
  assert.deepEqual(extensionEditImpacts(before, unrelated), []);
});

test('页面的控件、设置、事件逻辑、页面变量、动画及输入改名都会保护', () => {
  const authored = livelyPage();
  createUiPageParameter(authored.project, 'ui:say', 'inputs', '标题', 'string');
  const source = packageSource('fixture.page-guard', '1.0.0', authored.project, [sayPage()]);
  const before = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const page = held(before, 'page');
  assert.equal(page.kind, 'page');
  if (page.kind !== 'page') return;
  const importedNote = before.extensions!.installed[0].idMap['say_page/control/note'];
  const importedGraph = page.baseline.logic!.graphs[0].id;
  const importedVariable = page.baseline.logic!.variables[0].id;
  const importedClip = page.baseline.logic!.animations[0].id;
  for (const change of [
    (draft: Project) => { draft.ui.components.find(item => item.id === importedNote)!.text = '本地文字'; },
    (draft: Project) => { draft.ui.pages!.say!.background = '#123456'; },
    (draft: Project) => { projectGraphs(draft).find(graph => graph.id === importedGraph)!.name = '本地事件'; },
    (draft: Project) => { draft.ui.pageVariables!['ui:say'].find(variable => variable.id === importedVariable)!.initial = 8; },
    (draft: Project) => { draft.ui.animations!.find(clip => clip.id === importedClip)!.name = '本地动画'; },
    (draft: Project) => { draft.ui.pageInterfaces!['ui:say']!.inputs[0].name = '本作标题'; },
  ]) {
    const after = structuredClone(before); change(after);
    const impacts = extensionEditImpacts(before, after);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].resourceKind, 'page');
    assert.equal(impacts[0].contentChanged, true);
  }
  const navigated = structuredClone(before);
  navigated.ui.activeInstanceId = undefined;
  assert.deepEqual(extensionEditImpacts(before, navigated), []);
});

test('页面事件资源的父目录变化归属于采用页', () => {
  const source = packageSource('fixture.page-location', '1.0.0', livelyPage().project, [sayPage()]);
  const before = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const page = held(before, 'page');
  assert.equal(page.kind, 'page');
  if (page.kind !== 'page') return;
  const key = 'blueprint:' + page.baseline.logic!.graphs[0].id;
  before.contentBrowser = { folders: [{ id: 'events', name: '扩展事件' }], assignments: { [key]: 'events' }, favorites: [] };
  const after = structuredClone(before); after.contentBrowser!.folders[0].name = '我的事件';
  assert.equal(extensionEditImpacts(before, after)[0].resourceKind, 'page');
  assert.equal(extensionEditImpacts(before, after)[0].locationChanged, true);
});

test('只保护正在采用的基础主题值，节点外观内容也在保护内', () => {
  const author = createProject();
  author.ui.dialogueHeight = .4;
  author.ui.flowStyles = [{ id: 'style', name: '共享外观', style: { fontSize: 30 } }];
  const source = packageSource('fixture.appearance-guard', '1.0.0', author, [
    { kind: 'theme', id: extensionThemeIds.dialogueHeight, name: '对白高度', slot: 'dialogueHeight' },
    { kind: 'flowStyle', id: 'style', name: '共享外观' },
  ]);
  const installed = expectCandidate(install(createProject(), source));
  const inactive = structuredClone(installed); inactive.ui.dialogueHeight = .7;
  assert.deepEqual(extensionEditImpacts(installed, inactive), []);
  const before = adopt(installed, source.manifest.id, extensionThemeIds.dialogueHeight);
  const after = structuredClone(before); after.ui.dialogueHeight = .7;
  assert.equal(extensionEditImpacts(before, after)[0].resourceKind, 'theme');
  const styled = structuredClone(before); styled.ui.flowStyles![0].style!.fontSize = 40;
  assert.equal(extensionEditImpacts(before, styled)[0].resourceKind, 'flowStyle');
});

test('随包带来的素材改名和位置变化受到保护，发行方工程保持原值', () => {
  const author = createProject('素材作者');
  author.assets = [{ id: 'music', name: '对白图标', kind: 'image', path: 'assets/prompt.png' }];
  author.ui.continueIndicatorId = 'music';
  const source = packageSource('fixture.asset-guard', '1.0.0', author, [{ kind: 'theme', id: extensionThemeIds.continueIndicator, name: '对白图标', slot: 'continueIndicator' }]);
  const sourceSnapshot = structuredClone(source.project);
  const before = expectCandidate(install(createProject(), source));
  const resource = held(before, 'asset'), renamed = structuredClone(before);
  renamed.assets.find(asset => asset.id === resource.projectId)!.name = '本地音乐';
  assert.equal(extensionEditImpacts(before, renamed)[0].resourceKind, 'asset');
  const moved = structuredClone(before);
  moved.contentBrowser = { folders: [{ id: 'local', name: '本地素材' }], assignments: { ['asset:' + resource.projectId]: 'local' }, favorites: [] };
  assert.equal(extensionEditImpacts(before, moved)[0].locationChanged, true);
  assert.deepEqual(source.project, sourceSnapshot);
});

test('确认按作品、扩展资源和基准版本记忆，取消可重试且不改变快照', () => {
  const before = graphWork(), after = editedGraph(before), snapshot = structuredClone(before);
  let allowed = false, confirmations = 0;
  const guard = createExtensionEditGuard((message, impacts) => {
    confirmations++;
    assert.equal(impacts.length, 1);
    assert.match(message, /将作为当前作品的本地修改。以后更新默认保留；选择新版替换会覆盖。/);
    return allowed;
  });
  assert.equal(guard.allow(before, after), false);
  assert.equal(confirmations, 1);
  assert.deepEqual(before, snapshot);
  allowed = true;
  assert.equal(guard.allow(before, after), true);
  assert.equal(confirmations, 2);
  assert.equal(guard.allow(before, after), true);
  assert.equal(confirmations, 2);
  const version = structuredClone(before); held(version).baselineVersion = '2.0.0';
  assert.equal(guard.allow(version, editedGraph(version)), true);
  assert.equal(confirmations, 3);
  const another = structuredClone(before); another.id = 'another_work';
  assert.equal(guard.allow(another, editedGraph(another)), true);
  assert.equal(confirmations, 4);
  guard.reset();
  assert.equal(guard.allow(before, after), true);
  assert.equal(confirmations, 5);
});

test('一次操作集中确认多个资源，已有本地修改仍在本轮首次修改时提醒', () => {
  const before = graphWork(), resource = held(before), second = structuredClone(resource);
  assert.equal(second.kind, 'blueprint');
  if (second.kind !== 'blueprint') return;
  second.id = 'second'; second.projectId = 'second_graph'; second.baseline.id = second.projectId;
  before.extensions!.installed[0].resources.push(second);
  before.blueprints.push({ ...structuredClone(second.baseline), name: '已有本地修改' });
  const after = editedGraph(before); after.blueprints.find(graph => graph.id === second.projectId)!.nodes[0].x = 99;
  let confirmations = 0;
  const guard = createExtensionEditGuard((_message, impacts) => { confirmations++; assert.equal(impacts.length, 2); return true; });
  assert.equal(guard.allow(before, after), true);
  assert.equal(confirmations, 1);
  assert.match(extensionEditConfirmationMessage(extensionEditImpacts(before, after)), /基准 v1\.0\.0/);
});

test('剧本文字和无关页面的编辑在分支筛选时结束，不提取扩展页面基准', () => {
  const source = packageSource('fixture.guard-branches', '1.0.0', objectPageProject(sayControls()), [sayPage()]);
  const before = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const resource = held(before, 'page');
  Object.defineProperty(resource, 'baseline', { get: () => { throw new Error('不应提取无变化的页面'); } });
  const guard = createExtensionEditGuard(() => { throw new Error('不应确认无关编辑'); });
  const text: Project = { ...before, scriptText: currentScriptText('# 本地剧本文字') };
  assert.equal(guard.allow(before, text), true);
  const unrelated: Project = { ...before, ui: { ...before.ui, components: [...before.ui.components, ...objectControls(control('local_title', 'main', 'text', { text: '作品标题' }))] } };
  assert.equal(guard.allow(before, unrelated), true);
});

test('资源基准已确认后直接跳过它，不为后续输入再次提取页面内容', () => {
  const source = packageSource('fixture.guard-approved', '1.0.0', objectPageProject(sayControls()), [sayPage()]);
  const before = adopt(expectCandidate(install(createProject(), source)), source.manifest.id, 'say_page');
  const note = before.extensions!.installed[0].idMap['say_page/control/note'];
  const first: Project = { ...before, ui: { ...before.ui, components: before.ui.components.map(component => component.id === note ? { ...component, text: '初稿' } : component) } };
  let confirmations = 0;
  const guard = createExtensionEditGuard(() => { confirmations++; return true; });
  assert.equal(guard.allow(before, first), true);
  assert.equal(confirmations, 1);
  Object.defineProperty(held(first, 'page'), 'baseline', { get: () => { throw new Error('不应再次提取已确认页面'); } });
  const continued: Project = { ...first, ui: { ...first.ui, components: first.ui.components.map(component => component.id === note ? { ...component, text: '继续输入' } : component) } };
  assert.equal(guard.allow(first, continued), true);
  assert.equal(confirmations, 1);
});

test('便宜的分支筛选仍能识别采用页继承的上级设置变化', () => {
  const source = packageSource('fixture.guard-inheritance', '1.0.0', objectPageProject(sayControls()), [sayPage()]);
  const target = createProject();
  target.ui.instances = [{ id: 'parent', name: '上级', components: [] }, { id: 'adopter', name: '采用方案', baseUiId: 'parent', components: [] }];
  target.ui.activeInstanceId = 'adopter';
  const before = adopt(expectCandidate(install(target, source)), source.manifest.id, 'say_page');
  const next: Project = { ...before, ui: { ...before.ui, instances: before.ui.instances!.map(scheme => scheme.id === 'parent' ? { ...scheme, pages: { ...scheme.pages, say: { background: '#222222' } } } : scheme) } };
  const impacts = extensionEditImpacts(before, next);
  assert.equal(impacts.length, 1);
  assert.equal(impacts[0].resourceKind, 'page');
});

test('基础页采用事件明确属于base，未限定方案的作品共享事件独立保留', () => {
  const source = packageSource('fixture.guard-base-scope', '1.0.0', livelyPage().project, [sayPage()]);
  const target = createProject(), shared = createUiEventGraph(target, 'ui:say', '作品共享事件');
  delete shared.uiInstanceId;
  const before = adopt(expectCandidate(install(target, source)), source.manifest.id, 'say_page');
  const resource = held(before, 'page');
  assert.equal(resource.kind, 'page');
  if (resource.kind !== 'page') return;
  const owned = projectGraphs(before).find(graph => graph.id === resource.baseline.logic!.graphs[0].id)!;
  assert.equal(owned.uiInstanceId, 'base');
  assert.equal(uiGraphOnPage(before, owned, 'ui:say'), true);
  const variation: Project = { ...before, ui: { ...before.ui, activeInstanceId: 'night', instances: [{ id: 'night', name: '另一方案', components: [] }] } };
  assert.equal(uiGraphOnPage(variation, owned, 'ui:say'), false);
  assert.equal(uiGraphOnPage(before, shared, 'ui:say'), true);
  assert.equal(uiGraphOnPage(variation, shared, 'ui:say'), true);
  const after: Project = { ...before, blueprints: before.blueprints.map(graph => graph.id === shared.id ? { ...graph, name: '作品共享事件的新名称' } : graph) };
  assert.deepEqual(extensionEditImpacts(before, after), []);
});

test('先确认位置后首次修改内容仍会说明更新覆盖后果', () => {
  const before = graphWork(), moved = movedGraph(before), changed = editedGraph(moved);
  const messages: string[] = [];
  const guard = createExtensionEditGuard((message, impacts) => {
    messages.push(message);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].locationChanged, messages.length === 1);
    assert.equal(impacts[0].contentChanged, messages.length === 2);
    return true;
  });
  assert.equal(guard.allow(before, moved), true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /不移动共享原文件/);
  assert.doesNotMatch(messages[0], /本地修改|覆盖/);
  assert.equal(guard.allow(moved, changed), true);
  assert.equal(messages.length, 2);
  assert.match(messages[1], /以后更新默认保留；选择新版替换会覆盖/);
  assert.equal(guard.allow(moved, changed), true);
  assert.equal(messages.length, 2);
});

test('先确认内容后首次调整位置仍会单独说明目录影响', () => {
  const before = graphWork(), changed = editedGraph(before), moved = movedGraph(changed);
  const messages: string[] = [];
  const guard = createExtensionEditGuard((message, impacts) => {
    messages.push(message);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].contentChanged, messages.length === 1);
    assert.equal(impacts[0].locationChanged, messages.length === 2);
    return true;
  });
  assert.equal(guard.allow(before, changed), true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /以后更新默认保留；选择新版替换会覆盖/);
  assert.equal(guard.allow(changed, moved), true);
  assert.equal(messages.length, 2);
  assert.match(messages[1], /不移动共享原文件/);
  assert.doesNotMatch(messages[1], /本地修改|覆盖/);
  assert.equal(guard.allow(changed, moved), true);
  assert.equal(messages.length, 2);
});

test('一次混合修改可同时确认内容和位置，后续同类操作不重复确认', () => {
  const before = graphWork(), mixed = movedGraph(editedGraph(before));
  let confirmations = 0;
  const guard = createExtensionEditGuard((message, impacts) => {
    confirmations++;
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].contentChanged, true);
    assert.equal(impacts[0].locationChanged, true);
    assert.match(message, /以后更新默认保留；选择新版替换会覆盖/);
    assert.match(message, /不移动共享原文件/);
    return true;
  });
  assert.equal(guard.allow(before, mixed), true);
  assert.equal(confirmations, 1);
  assert.equal(guard.allow(before, mixed), true);
  assert.equal(confirmations, 1);
});

test('仅改页面事件图或变量名称仍确认，但不错误承诺更新默认保留', () => {
  const authored = livelyPage(), packageId = 'fixture.guard-page-names';
  const source = packageSource(packageId, '1.0.0', authored.project, [sayPage()]);
  const before = adopt(expectCandidate(install(createProject(), source)), packageId, 'say_page');
  const resource = held(before, 'page');
  assert.equal(resource.kind, 'page');
  if (resource.kind !== 'page') return;
  const importedGraphId = resource.baseline.logic!.graphs.find(graph => graph.nodes.some(node => node.type === 'setVariable'))!.id;
  const importedVariableId = resource.baseline.logic!.variables[0].id;
  const incoming = structuredClone(authored.project);
  incoming.blueprints.find(graph => graph.id === authored.graph.id)!.name = '新版页面事件';
  incoming.ui.pageVariables!['ui:say'].find(variable => variable.id === authored.count.id)!.name = '新版页面变量';
  const nextSource = packageSource(packageId, '2.0.0', incoming, [sayPage()]);
  assert.equal(extensionResourceModified(before, packageId, resource.id), false);
  for (const name of ['graph', 'variable'] as const) {
    const renamed = structuredClone(before);
    if (name === 'graph') projectGraphs(renamed).find(graph => graph.id === importedGraphId)!.name = '本作品的页面事件';
    else renamed.ui.pageVariables!['ui:say'].find(variable => variable.id === importedVariableId)!.name = '本作品的页面变量';
    assert.equal(extensionResourceModified(renamed, packageId, resource.id), false);
    const impacts = extensionEditImpacts(before, renamed);
    assert.equal(impacts.length, 1);
    assert.equal(impacts[0].contentChanged, true);
    assert.equal(impacts[0].contentRetainedByDefault, false);
    const messages: string[] = [];
    const guard = createExtensionEditGuard(message => { messages.push(message); return true; });
    assert.equal(guard.allow(before, renamed), true);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /按当前更新规则不计入需要保留的本地内容/);
    assert.match(messages[0], /更新可能采用新版并覆盖/);
    assert.doesNotMatch(messages[0], /更新默认保留|将作为当前作品的本地修改/);
    const review = install(renamed, nextSource), updated = expectCandidate(review);
    assert.doesNotMatch(review.impacts.join('\n'), /保留本地修改/);
    assert.equal(held(updated, 'page').baselineVersion, '2.0.0');
    assert.equal(projectGraphs(updated).find(graph => graph.id === importedGraphId)!.name, '新版页面事件');
    assert.equal(updated.ui.pageVariables!['ui:say'].find(variable => variable.id === importedVariableId)!.name, '新版页面变量');
  }
});
