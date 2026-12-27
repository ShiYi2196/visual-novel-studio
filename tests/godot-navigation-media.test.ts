import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { newStartupPage } from '../src/core/game-flow';
import { addGameFlowStep } from '../src/core/game-flow-graph';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent, uiPageComponents } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import type { GodotUiLayer } from '../src/runtime/godot-ui-page';
import { addReadingMedia, addReadingResources } from './fixtures/godot-reading-media';

const roles = ['chapterSelect', 'flowchart'] as const;
type Role = typeof roles[number];

function fixture() {
  const project = createProject('海上航线', { confirmationLayout: true });
  addReadingResources(project);
  project.nodes.find(node => node.kind === 'passage')!.flowchart = { visible: true, name: '启航' };
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  insertUiObject(project, 'ui:main', 'button', { action: 'start' });
  return project;
}

function button(project: Project, pageId: string, action: UiComponent['action']) {
  return addUiObjectComponent(project, pageId, insertUiObject(project, pageId).id, 'button', { action });
}

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'], entry?: BlueprintNode) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  if (entry) {
    const problem = connectBlueprintPins(graph, entry.id, 'exec', node.id, 'exec_in');
    assert.equal(problem, undefined);
  }
  return node;
}

function navigationHost(project: Project, role: Role, assigned = false) {
  const pageId = assigned ? 'route_' + role.toLowerCase() : 'ui:' + role;
  const kind = role === 'chapterSelect' ? 'chapterList' : 'flowchart';
  let control: UiComponent;
  if (assigned) {
    project.ui.customPages.push({ id: pageId, name: pageId, modal: true, components: [] });
    const owner = insertUiObject(project, pageId, undefined, { x: 0, y: 0, width: 1, height: 1 });
    addUiSystemPresenter(project, pageId, owner.id, role, true);
    assignSystemPage(project, role, pageId);
    const components = uiPageComponents(project, pageId);
    const route = components.flatMap(item => item.controller?.routes ?? []).find(item => item.kind === 'view' && item.view === kind);
    assert.ok(route);
    control = components.find(item => item.id === route.targetId)!;
    assert.equal(control.kind, 'panel');
  } else {
    project.ui.pages![role] = { layout: 'custom' };
    const owner = insertUiObject(project, pageId, undefined, { x: .1, y: .2, width: .8, height: .65 });
    control = addUiObjectComponent(project, pageId, owner.id, kind);
  }
  control.list = role === 'flowchart' ? { layout: 'flow', confirmJump: true } : { columns: 1, rows: 2, lockUnread: true };
  return { pageId, control };
}

function navigationPage(project: Project, role: Role, assigned = false) {
  const { pageId, control } = navigationHost(project, role, assigned);
  const source = addReadingMedia(project, pageId, role, role === 'flowchart');
  const { graph } = source;
  const back = button(project, pageId, 'return');
  back.shortcut = 'K_RIGHT';
  back.confirmBeforeClick = { inputs: { message: '离开航线？' } };
  (project.ui.pageVariables ??= {})[pageId] = [{ id: 'visits', type: 'number', name: '浏览次数', initial: pageId.length }];
  (project.ui.pageInterfaces ??= {})[pageId] = { version: 1, outputs: [], inputs: [
    { id: 'label', direction: 'input', dataType: 'string', name: '栏目', required: false, defaultValue: role },
  ] };
  insertUiObject(project, pageId, 'text', { propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string',
    base: { kind: 'pageInput', pageId, parameterId: 'label' } } } } });
  const local = { pageId, scope: 'page', variableId: 'visits' };
  addNode(graph, 'setVariable', { ...local, value: 1 }, graph.nodes[0]);
  const arrow = addNode(graph, 'eventKey', { pageId, key: 'K_LEFT' });
  addNode(graph, 'setVariable', { ...local, value: 2 }, arrow);
  const timer = addNode(graph, 'eventTimer', { pageId, interval: .25, repeat: false });
  addNode(graph, 'setUiProperty', { componentId: source.video.id, property: 'visible', value: false }, timer);
  const click = ensureUiClickEvent(project, graph, back.id, pageId);
  addNode(graph, 'setVariable', { ...local, value: 3 }, click);
  const hover = ensureUiButtonEvent(project, graph, back.id, pageId, 'hover');
  addNode(graph, 'stopUiVideo', { componentId: source.video.id }, hover);
  return { ...source, role, control, back, arrow, timer, click, hover };
}

for (const assigned of [false, true]) {
  test((assigned ? '替换页' : '内置页') + '的章节列表和分支图保留两侧媒体，事件、变量和确认绑定实际页面', () => {
    const project = fixture();
    const chapters = navigationPage(project, 'chapterSelect', assigned);
    const chart = navigationPage(project, 'flowchart', assigned);
    const background = { background: '#123456', backgroundId: 'poster' };
    if (assigned) Object.assign(project.ui.customPages.find(page => page.id === chart.pageId)!, background);
    else project.ui.pages!.flowchart = { layout: 'custom', ...background, backgroundOpacity: .45 };
    for (const role of roles) button(project, 'ui:main', role);
    synchronizeBlueprintSignatures(project);
    requireProjectFormat(project, pageAndBindingFormat(project));
    const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    const original = structuredClone(parsed);
    const { book, diagnostics, warnings, media } = compileGodotStory(parsed, { flowStart: 'title' }, 'navigation-media');
    assert.deepEqual([...diagnostics, ...warnings], []);
    assert.deepEqual(parsed, original);
    const chapterPage = book.chapterSelectPage;
    const flow = book.flowchart;
    assert.ok(chapterPage && flow && 'page' in flow && book.uiEvents);
    assert.equal(chapterPage.pageSize, 2);
    assert.ok(chapterPage.lockUnread && chapterPage.confirmJump && flow.confirmJump);
    assert.equal(chapterPage.row.item.button?.action, 'recordRow');
    assert.equal(chapterPage.row.item.button?.events, undefined);
    assert.equal(book.ui.confirmations?.length, 1);
    assert.equal(chapterPage.confirmation?.page, 0);
    assert.equal(flow.confirmation?.page, 0);
    assert.deepEqual([flow.page.background, flow.page.backgroundId, flow.page.backgroundOpacity], ['#123456', 'poster', assigned ? 1 : .45]);
    assert.equal(book.pageSpines?.length, 2);
    assert.ok(media.has('tide') && media.has('poster') && !media.has('gull'));
    const { entries } = book.uiEvents;
    const slot = flow.page.layers.find(layer => 'graph' in layer);
    assert.ok(slot?.graph && slot.id === chart.control.id && !('button' in slot));
    assert.ok(slot.graph.views.some(view => view.nodes.some(node => node.name === '启航')));
    assert.ok(chapterPage.before.some(layer => layer.id === chapters.video.id));
    assert.ok(chapterPage.after.some(layer => layer.id === chapters.spine.id));
    const chartLayers = flow.page.layers.filter((layer): layer is GodotUiLayer => !('graph' in layer));
    const slotIndex = flow.page.layers.indexOf(slot);
    assert.ok(flow.page.layers.findIndex(layer => layer.id === chart.spine.id) < slotIndex);
    assert.ok(flow.page.layers.findIndex(layer => layer.id === chart.video.id) > slotIndex);
    for (const [page, source, layers] of [[chapterPage, chapters, [...chapterPage.before, ...chapterPage.after]],
      [flow.page, chart, chartLayers]] as const) {
      assert.equal(page.pageId, source.pageId);
      assert.deepEqual(page.pageDefaults, { visits: source.pageId.length });
      assert.deepEqual(page.inputs, { label: source.role });
      assert.ok(layers.some(layer => layer.bindings?.text?.initial === source.role));
      const video = layers.find(layer => layer.id === source.video.id);
      const spine = layers.find(layer => layer.id === source.spine.id);
      assert.ok(video?.gates?.length && spine?.spineIndex !== undefined);
      assert.deepEqual([video.assetId, video.posterId, video.loop], ['tide', 'poster', false]);
      assert.equal(page.pageProperties?.['visible:' + video.id].initial, true);
      assert.deepEqual(Object.values(page.videoControls!).map(item => item.operation).sort(), ['pause', 'play', 'stop']);
      assert.deepEqual(page.spineControls?.['playSpine:' + spine.id].animations, ['fly']);
      assert.equal(book.pageSpines?.[spine.spineIndex].spine?.animation, 'idle');
      assert.equal(book.pageSpines?.[spine.spineVariants![0].index].spine?.animation, 'fly');
      const back = layers.find(layer => layer.id === source.back.id)?.button;
      assert.ok(back && !back.disabled && back.action === 'return' && back.shortcut === 'RIGHT');
      assert.equal(back.confirmation?.message, '离开航线？');
      assert.equal(back.confirmation?.page, 0);
      function program(indices?: number[], event?: BlueprintNode) {
        assert.ok(indices?.length === 1);
        const entry = entries[indices[0]];
        assert.equal(entry.graphId, source.graph.id);
        if (event) assert.equal(entry.entries[0].id, 'entry:' + event.id);
        return entry;
      }
      const show = program(page.onShow, source.graph.nodes[0]);
      assert.ok(show.blocks.some(block => block.statements.some(step => step.kind === 'effect' && step.capabilityScope === 'page')));
      assert.ok(page.timers?.length === 1 && page.timers[0].interval === .25 && !page.timers[0].repeat);
      program([page.timers[0].entry], source.timer);
      program(page.keys?.LEFT, source.arrow);
      for (const key of ['V', 'P', 'T', 'G', 'H', 'S']) program(page.keys?.[key]);
      program(back.events, source.click);
      program(back.triggers?.handlers.hover, source.hover);
      program(video.videoEvents?.ended, source.ended);
      program(video.videoEvents?.failed, source.videoFailed);
      program(spine.spineEvents?.completed, source.completed);
      program(spine.spineEvents?.failed, source.spineFailed);
    }
  });
}

function assertNoNavigationMedia({ book, media, diagnostics }: ReturnType<typeof compileGodotStory>) {
  assert.deepEqual(diagnostics, []);
  assert.equal(book.pageSpines, undefined);
  assert.equal(book.uiEvents, undefined);
  assert.equal(book.ui.confirmations, undefined);
  assert.ok(!media.has('tide') && !media.has('poster'));
}

test('分支图独立收集页面背景图，完全透明时跳过背景资源', () => {
  const project = fixture();
  button(project, 'ui:main', 'flowchart');
  const { pageId } = navigationHost(project, 'flowchart');
  button(project, pageId, 'return');
  for (const opacity of [.6, 0]) {
    project.ui.pages!.flowchart = { layout: 'custom', backgroundOpacity: opacity, backgroundId: 'poster' };
    const { book, media, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'navigation-background');
    assert.deepEqual(diagnostics, []);
    assert.ok(book.flowchart && 'page' in book.flowchart);
    assert.equal(book.flowchart.page.backgroundOpacity, opacity);
    assert.equal(book.flowchart.page.backgroundId, opacity ? 'poster' : undefined);
    assert.equal(media.has('poster'), opacity > 0);
  }
});

test('开场和新游戏前共用分支图页面，直达剧情跳过开场专属的资源和事件', () => {
  const project = fixture();
  const chart = navigationPage(project, 'flowchart', true);
  for (const phase of ['beforeTitle', 'beforeNewGame'] as const) addGameFlowStep(project, phase, newStartupPage(project, chart.pageId));
  synchronizeBlueprintSignatures(project);
  const { book, media, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'launch' }, 'navigation-startup');
  assert.deepEqual([...diagnostics, ...warnings], []);
  assert.ok(book.startup && book.flowchart && 'page' in book.flowchart);
  for (const step of [book.startup.beforeTitle[0], book.startup.beforeNewGame[0]]) assert.ok(step.kind === 'menu' && step.menu === 'flowchart');
  const { page } = book.flowchart;
  assert.ok(page.onShow && book.uiEvents && page.keys?.G);
  assert.equal(book.uiEvents.entries[page.onShow[0]].graphId, chart.graph.id);
  assert.equal(book.pageSpines?.length, 2);
  assert.equal(book.ui.confirmations?.length, 1);
  assert.equal(media.get('tide')?.location.ui?.customPageId, chart.pageId);
  const direct = compileGodotStory(project, { entryId: project.entryId }, 'navigation-direct');
  assertNoNavigationMedia(direct);
  assert.equal(direct.book.flowchart, undefined);
});

test('隐藏和停用的标题入口只检查是否能打开，不登记导航页面的资源和事件', () => {
  const project = fixture();
  const openers = roles.map(role => {
    navigationPage(project, role);
    return button(project, 'ui:main', role);
  });
  synchronizeBlueprintSignatures(project);
  for (const hidden of [false, true]) {
    for (const item of openers) Object.assign(item, { visible: !hidden, disabled: !hidden });
    const result = compileGodotStory(project, { flowStart: 'title' }, 'navigation-disabled');
    assertNoNavigationMedia(result);
    assert.ok(!result.book.chapterSelectPage && !result.book.flowchart);
  }
});

test('系统章节布局和进度列表保留原生操作，忽略作者的页面变量、按键和额外媒体', () => {
  const project = fixture();
  for (const role of roles) button(project, 'ui:main', role);
  const pageId = 'ui:chapterSelect';
  project.ui.pageVariables = { [pageId]: [{ id: 'seen', type: 'boolean', name: '已看', initial: false }] };
  const graph = createUiEventGraph(project, pageId, '系统章节');
  addNode(graph, 'setVariable', { variableId: 'known', value: true }, graph.nodes[0]);
  const key = addNode(graph, 'eventKey', { pageId, key: 'K_LEFT' });
  addNode(graph, 'setVariable', { variableId: 'known', value: false }, key);
  const chart = navigationHost(project, 'flowchart');
  chart.control.list = { layout: 'grid' };
  insertUiObject(project, chart.pageId, 'video', { assetId: 'tide', posterId: 'poster' });
  insertUiObject(project, chart.pageId, 'spine', { assetId: 'gull' });
  synchronizeBlueprintSignatures(project);
  const { book, media, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'navigation-native');
  assert.deepEqual(diagnostics, []);
  const page = book.chapterSelectPage;
  assert.ok(page?.confirmation && page.entries.length && !page.onShow && !page.keys && !page.pageDefaults);
  assert.ok(book.flowchart?.nodes.length && !('page' in book.flowchart));
  assert.ok(!book.pageSpines && !book.uiEvents && !media.has('tide') && !media.has('poster'));
});

test('无效章节布局和无法挂载的分支图撤销媒体、确认及事件，保留进度列表', () => {
  const project = fixture();
  for (const role of roles) button(project, 'ui:main', role);
  const chapters = navigationPage(project, 'chapterSelect');
  const chart = navigationPage(project, 'flowchart');
  project.ui.pages!.flowchart!.backgroundId = 'missing_backdrop';
  chapters.control.list = { rows: 4, gapY: 300 };
  chapters.control.skin = { idle: 'poster' };
  insertUiObject(project, 'ui:messageBox', 'image', { assetId: 'poster' });
  synchronizeBlueprintSignatures(project);
  const owner = project.ui.components.find(item => item.id === chart.control.objectId)!;
  owner.x = 2;
  const invalid = compileGodotStory(project, { flowStart: 'title' }, 'navigation-fallback');
  assertNoNavigationMedia(invalid);
  assert.equal(invalid.book.chapterSelectPage, undefined);
  assert.ok(invalid.book.flowchart?.nodes.length && !('page' in invalid.book.flowchart));
  for (const control of [chapters.control, chart.control]) assert.ok(invalid.warnings.some(issue => issue.ui?.componentId === control.id));
  owner.x = .1;
  const port = project.ui.pageInterfaces![chart.pageId].inputs[0];
  port.required = true;
  delete port.defaultValue;
  const missing = compileGodotStory(project, { flowStart: 'title' }, 'navigation-input');
  assertNoNavigationMedia(missing);
  assert.ok(missing.book.flowchart && !('page' in missing.book.flowchart));
  assert.ok(missing.warnings.some(issue => issue.ui?.componentId === chart.control.id && issue.message.includes('默认值')));
});

test('替换导航页拒绝进入剧情、打开普通页、写回游戏页结果、跨页控制及修改托管控件', () => {
  const project = fixture();
  for (const role of roles) button(project, 'ui:main', role);
  project.ui.customPages.push({ id: 'ordinary', name: '普通页面', modal: true, components: [] });
  const chapters = navigationPage(project, 'chapterSelect', true);
  const chart = navigationPage(project, 'flowchart', true);
  for (const [source, other] of [[chapters, chart], [chart, chapters]]) {
    const { graph, pageId } = source;
    project.ui.pageInterfaces![pageId].outputs.push({ id: 'answer', name: '回答', direction: 'output', dataType: 'string', required: false });
    const key = (name: string) => addNode(graph, 'eventKey', { pageId, key: 'K_' + name });
    addNode(graph, 'playStory', { mode: 'call', nodeId: project.nodes.find(node => node.kind === 'passage')!.id }, key('a'));
    addNode(graph, 'closeUiPage', { pageId }, key('b'));
    addNode(graph, 'showUiPage', { pageId: 'ordinary' }, key('c'));
    addNode(graph, 'setPageOutput', { pageId, parameterId: 'answer', value: '覆盖' }, key('d'));
    addNode(graph, 'setUiProperty', { componentId: source.control.id, property: 'visible', value: false }, key('e'));
    source.pauseVideo.properties.componentId = other.video.id;
    source.pauseSpine.properties.componentId = other.spine.id;
  }
  chapters.video.assetId = 'poster';
  chart.video.posterId = 'missing_cover';
  chart.spine.assetId = 'missing_rig';
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'navigation-permissions');
  assert.ok(book.chapterSelectPage && book.flowchart && 'page' in book.flowchart);
  assert.equal(book.pageCalls, undefined);
  for (const [page, source] of [[book.chapterSelectPage, chapters], [book.flowchart.page, chart]] as const) {
    assert.ok(page.keys?.V && page.keys.LEFT);
    for (const key of ['A', 'B', 'C', 'D', 'E', 'H', 'P']) assert.equal(page.keys[key], undefined, key);
    assert.equal(page.pageProperties?.['visible:' + source.control.id], undefined);
    assert.ok(!('outputs' in page) && !('playbacks' in page));
    const issues = warnings.filter(issue => issue.ui?.customPageId === source.pageId);
    for (const reason of ['进入剧情', '关闭本页', '视频播放操作', '骨骼播放操作']) {
      assert.ok(issues.some(issue => issue.message.includes(reason)), reason);
    }
  }
  for (const [source, assetId] of [[chapters, 'poster'], [chart, 'missing_cover']] as const) {
    assert.ok(diagnostics.some(issue => issue.assetId === assetId && issue.ui?.customPageId === source.pageId && issue.ui.componentId === source.video.id));
  }
  assert.ok(warnings.some(issue => issue.assetId === 'missing_rig' && issue.ui?.customPageId === chart.pageId && issue.ui.componentId === chart.spine.id));
  assert.ok(book.pageSpines?.every(item => item.assetId === 'gull'));
});

for (const role of roles) {
  test(role + ' 的无效点击撤销已登记的悬停程序、辅助蓝图和确认资源，后续入口索引正确', () => {
    const project = fixture();
    button(project, 'ui:main', role);
    const { control, pageId } = navigationHost(project, role);
    control.list!.confirmJump = false;
    insertUiObject(project, 'ui:messageBox', 'image', { assetId: 'poster' });
    const graph = createUiEventGraph(project, pageId, '导航');
    const helper = createBlueprintGraph('function', '仅在错误按钮上调用');
    project.blueprints.push(helper);
    const broken = button(project, pageId, 'return');
    broken.confirmBeforeClick = {};
    const hover = ensureUiButtonEvent(project, graph, broken.id, pageId, 'hover');
    addNode(graph, 'callFunction', { graphId: helper.id, wait: true }, hover);
    const click = ensureUiClickEvent(project, graph, broken.id, pageId);
    addNode(graph, 'closeUiPage', { pageId }, click);
    for (const componentId of [control.id, project.entryId]) {
      const fake = addNode(graph, 'eventClick', { componentId });
      addNode(graph, 'setVariable', { variableId: 'known', value: false }, fake);
    }
    const back = button(project, pageId, 'return');
    const valid = ensureUiClickEvent(project, graph, back.id, pageId);
    addNode(graph, 'setVariable', { variableId: 'known', value: true }, valid);
    synchronizeBlueprintSignatures(project);
    const { book, diagnostics, media, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'navigation-buttons');
    assert.deepEqual(diagnostics, []);
    assert.ok(!book.ui.confirmations && !media.has('poster'));
    assert.ok(book.uiEvents && book.uiEvents.entries.length === 1);
    assert.equal(book.uiEvents.helpers[helper.id], undefined);
    assert.equal(book.uiEvents.entries[0].entries[0].id, 'entry:' + valid.id);
    assert.ok(warnings.some(issue => issue.ui?.componentId === broken.id && issue.message.includes('关闭本页')));
    const layers = book.chapterSelectPage ? [...book.chapterSelectPage.before, ...book.chapterSelectPage.after]
      : book.flowchart && 'page' in book.flowchart ? book.flowchart.page.layers.filter((layer): layer is GodotUiLayer => !('graph' in layer)) : [];
    const rejected = layers.find(item => item.id === broken.id)?.button;
    assert.ok(rejected?.disabled && rejected.action === 'unsupported' && !rejected.triggers);
    assert.deepEqual(layers.find(item => item.id === back.id)?.button?.events, [0]);
  });

  test(role + ' 的重复行屏蔽行内媒体、触发器和显示回调，行外按键仍可用', () => {
    const project = fixture();
    button(project, 'ui:main', role);
    const source = navigationPage(project, role);
    const viewport = insertUiObject(project, source.pageId);
    const row = insertUiObject(project, source.pageId, undefined, { parentId: viewport.id });
    row.repeat = { source: 'history' };
    for (const target of [source.video, source.spine]) {
      project.ui.components.find(item => item.id === target.objectId)!.parentId = row.id;
    }
    const show = createBlueprintGraph('function', '行内显示');
    project.blueprints.push(show);
    addNode(show, 'setVariable', { variableId: 'known', value: true }, show.nodes[0]);
    source.video.events = { onShow: show.id };
    synchronizeBlueprintSignatures(project);
    const { book, media, diagnostics } = compileGodotStory(project, { flowStart: 'title' }, 'navigation-row');
    assert.deepEqual(diagnostics, []);
    const page = book.chapterSelectPage ?? (book.flowchart && 'page' in book.flowchart ? book.flowchart.page : undefined);
    assert.ok(page && book.uiEvents && page.keys?.LEFT);
    assert.ok(!book.pageSpines && !media.has('tide') && !media.has('poster'));
    assert.ok(!page.spineControls && !page.videoControls && !page.timers && !page.pageProperties);
    assert.deepEqual(Object.keys(page.keys), ['LEFT']);
    assert.equal(page.onShow?.length, 1);
    assert.ok(book.uiEvents.entries.every(entry => entry.graphId === source.graph.id));
  });
}
