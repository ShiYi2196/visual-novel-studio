import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { ensureUiButtonEvent, ensureUiClickEvent } from '../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { addReadingMedia, addReadingResources } from './fixtures/godot-reading-media';

type Role = 'pause' | 'preferences' | 'voiceSettings' | 'staff';

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'], entry?: BlueprintNode) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  if (entry) {
    const issue = connectBlueprintPins(graph, entry.id, 'exec', node.id, 'exec_in');
    assert.equal(issue, undefined);
  }
  return node;
}

function panel(project: Project, role: Role, assigned: boolean) {
  const pageId = assigned ? 'screen_' + role.toLowerCase() : 'ui:' + role;
  if (assigned) {
    project.ui.customPages.push({ id: pageId, name: pageId, components: [], modal: true });
    const owner = insertUiObject(project, pageId);
    addUiSystemPresenter(project, pageId, owner.id, role, false);
    assignSystemPage(project, role, pageId);
  } else project.ui.pages = { ...project.ui.pages, [role]: { layout: 'custom' } };
  const source = addReadingMedia(project, pageId, role);
  const { graph } = source;
  const owner = insertUiObject(project, pageId);
  const back = addUiObjectComponent(project, pageId, owner.id, 'button', {
    action: 'return', confirmBeforeClick: { inputs: { message: '退出放映？' } },
  });
  const initial = pageId.length;
  (project.ui.pageVariables ??= {})[pageId] = [{ id: 'count', name: '观看次数', type: 'number', initial }];
  const local = { scope: 'page', pageId, variableId: 'count' };
  addNode(graph, 'setVariable', { ...local, value: 1 }, graph.nodes[0]);
  const timer = addNode(graph, 'eventTimer', { pageId, interval: .25, repeat: false });
  addNode(graph, 'setUiProperty', { componentId: source.video.id, property: 'visible', value: false }, timer);
  const click = ensureUiClickEvent(project, graph, back.id, pageId);
  addNode(graph, 'setVariable', { ...local, value: 2 }, click);
  const hover = ensureUiButtonEvent(project, graph, back.id, pageId, 'hover');
  addNode(graph, 'stopUiVideo', { componentId: source.video.id }, hover);
  return { ...source, back, initial, timer, click, hover };
}

function panelProject(assigned = false) {
  const project = createProject('海边放映', { confirmationLayout: true });
  addReadingResources(project);
  project.ui.menuShortcutPage = 'pause';
  const pause = panel(project, 'pause', assigned);
  const preferences = panel(project, 'preferences', assigned);
  const voice = panel(project, 'voiceSettings', assigned);
  const staff = panel(project, 'staff', assigned);
  insertUiObject(project, pause.pageId, 'button', { action: 'preferences', text: '设置' });
  insertUiObject(project, preferences.pageId, 'preference', { preference: 'musicVolume' });
  insertUiObject(project, preferences.pageId, 'button', { action: 'voiceSettings', text: '角色音量' });
  insertUiObject(project, preferences.pageId, 'button', { action: 'staff', text: '制作人员' });
  insertUiObject(project, voice.pageId, 'preference', { preference: 'characterVolume' });
  insertUiObject(project, staff.pageId, 'staffRoll', { text: '海边工作室' });
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, pause, preferences, voice, staff };
}

for (const assigned of [false, true]) {
  test((assigned ? '改绑到自定义页面的' : '内置') + '暂停、设置、角色音量与制作人员布局共享采样，事件和属性按页隔离', () => {
    const { project, pause, preferences, voice, staff } = panelProject(assigned);
    const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    const before = structuredClone(parsed);
    const { book, media, diagnostics, warnings } = compileGodotStory(parsed, {}, 'panel-media');
    assert.deepEqual([...diagnostics, ...warnings], []);
    assert.deepEqual(parsed, before);
    assert.equal(media.get('tide')?.asset.kind, 'video');
    assert.equal(media.get('poster')?.asset.kind, 'image');
    assert.equal(media.has('gull'), false);
    assert.equal(book.pageSpines?.length, 2);
    assert.equal(book.ui.confirmations?.length, 1);
    const voicePage = book.voiceSettingsPage;
    assert.ok(book.pausePage && book.preferencesPage && voicePage && 'layers' in voicePage && book.staffPage && book.uiEvents);
    assert.deepEqual(Object.values(book.preferencesPage.controls).map(control => control.identity), ['musicVolume']);
    assert.deepEqual(Object.values(voicePage.controls).map(control => control.identity), ['characterVolume:']);
    assert.ok(book.staffPage.layers.some(layer => layer.kind === 'staffRoll' && layer.text === '海边工作室'));
    const { entries } = book.uiEvents;
    for (const [page, source] of [[book.pausePage, pause], [book.preferencesPage, preferences], [voicePage, voice], [book.staffPage, staff]] as const) {
      assert.equal(page.pageId, source.pageId);
      assert.deepEqual(page.pageDefaults, { count: source.initial });
      const back = page.layers.find(layer => layer.id === source.back.id)?.button;
      assert.ok(back && back.action === 'return');
      assert.equal(back.confirmation?.message, '退出放映？');
      const video = page.layers.find(layer => layer.id === source.video.id);
      const spine = page.layers.find(layer => layer.id === source.spine.id);
      assert.ok(video?.kind === 'video' && spine?.kind === 'spine' && spine.spineIndex !== undefined);
      assert.deepEqual([video.assetId, video.posterId, video.loop, video.style.imageFit], ['tide', 'poster', false, 'cover']);
      assert.equal(page.pageProperties?.['visible:' + video.id].initial, true);
      assert.ok(video.gates?.length);
      assert.deepEqual(Object.values(page.videoControls!).map(control => control.operation).sort(), ['pause', 'play', 'stop']);
      assert.deepEqual(page.spineControls?.['playSpine:' + spine.id].animations, ['fly']);
      assert.deepEqual(spine.spineVariants?.map(variant => variant.name), ['fly']);
      assert.equal(book.pageSpines?.[spine.spineIndex].spine?.animation, 'idle');
      assert.equal(book.pageSpines?.[spine.spineVariants![0].index].spine?.animation, 'fly');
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
      program(back.events, source.click);
      program(back.triggers?.handlers.hover, source.hover);
      for (const key of ['V', 'P', 'T', 'G', 'H', 'S']) program(page.keys?.[key]);
      program(video.videoEvents?.ended, source.ended);
      program(video.videoEvents?.failed, source.videoFailed);
      program(spine.spineEvents?.completed, source.completed);
      program(spine.spineEvents?.failed, source.spineFailed);
    }
  });
}

test('同一对象上的视频、骨骼和点击交互共用按钮状态，只有按钮皮肤登记图片', () => {
  const { project, pause } = panelProject(true);
  const owner = pause.spine.objectId!;
  const video = addUiObjectComponent(project, pause.pageId, owner, 'video', { assetId: 'tide' });
  const button = addUiObjectComponent(project, pause.pageId, owner, 'button', { action: 'return', skin: { hover: 'poster' } });
  const { book, media, diagnostics, warnings } = compileGodotStory(project, {}, 'interactive-media');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const layers = book.pausePage!.layers;
  for (const member of [pause.spine, video]) {
    const layer = layers.find(item => item.id === member.id);
    assert.equal(layer?.owner, button.id);
    assert.equal(layer?.assetId, member.assetId);
    assert.equal(layer?.states, undefined);
  }
  assert.equal(layers.find(item => item.id === button.id)?.states?.hover, 'poster');
  assert.equal(media.has('gull'), false);
  assert.equal(media.get('tide')?.asset.kind, 'video');
  assert.equal(media.get('poster')?.asset.kind, 'image');
});

function assertNoPanelMedia({ book, media, diagnostics }: ReturnType<typeof compileGodotStory>) {
  assert.deepEqual(diagnostics, []);
  assert.equal(book.pageSpines, undefined);
  assert.equal(book.uiEvents, undefined);
  assert.equal(book.ui.confirmations, undefined);
  assert.ok(!media.has('tide') && !media.has('poster'));
}

test('未接入口和停用的暂停菜单不会将子页、媒体、确认框或事件带入成品', () => {
  const { project } = panelProject(true);
  for (const route of ['停用', '无入口']) {
    project.ui.disabledPages = route === '停用' ? ['pause'] : [];
    if (route === '无入口') delete project.ui.menuShortcutPage;
    const result = compileGodotStory(project, { blueprintDebug: false }, 'unused-panels');
    assertNoPanelMedia(result);
    const { pausePage, preferencesPage, voiceSettingsPage, staffPage } = result.book;
    assert.deepEqual([pausePage, preferencesPage, voiceSettingsPage, staffPage], [undefined, undefined, undefined, undefined]);
  }
});

for (const role of ['pause', 'preferences', 'voiceSettings', 'staff'] as const) {
  test(role + ' 布局无效时丢弃已绑定的按钮、媒体事件和确认页资源', () => {
    const project = createProject('空白菜单', { confirmationLayout: true });
    addReadingResources(project);
    const target = panel(project, role, false);
    target.back.disabled = true;
    insertUiObject(project, 'ui:messageBox', 'image', { assetId: 'poster' });
    project.ui.menuShortcutPage = role === 'pause' ? 'pause' : 'preferences';
    if (role === 'voiceSettings' || role === 'staff') {
      project.ui.pages!.preferences = { layout: 'custom' };
      insertUiObject(project, 'ui:preferences', 'button', { action: role });
      insertUiObject(project, 'ui:preferences', 'button', { action: 'return' });
    }
    synchronizeBlueprintSignatures(project);
    requireProjectFormat(project, pageAndBindingFormat(project));
    const result = compileGodotStory(project, {}, 'fallback-panel');
    assertNoPanelMedia(result);
    assert.ok(result.warnings.some(issue => issue.ui?.page === role));
    assert.equal(result.book.pausePage, undefined);
    assert.equal(result.book.staffPage, undefined);
    if (role === 'preferences') assert.equal(result.book.preferencesPage, undefined);
    if (role === 'voiceSettings') assert.deepEqual(result.book.voiceSettingsPage, { native: true, pageId: target.pageId });
  });
}

test('角色音量回退不留下专属程序，也不破坏父页和后续名单页的事件与确认框索引', () => {
  const { project, pause, preferences, voice, staff } = panelProject();
  const helper = createBlueprintGraph('function', '仅在角色音量页执行');
  project.blueprints.push(helper);
  const press = ensureUiButtonEvent(project, voice.graph, voice.back.id, voice.pageId, 'press');
  addNode(voice.graph, 'callFunction', { graphId: helper.id, wait: true }, press);
  voice.back.disabled = true;
  voice.video.assetId = 'discarded_video';
  project.ui.components.find(item => item.page === 'voiceSettings' && item.kind === 'preference')!.visible = false;
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics } = compileGodotStory(project, {}, 'panel-rollback');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(book.voiceSettingsPage, { native: true, pageId: voice.pageId });
  assert.ok(book.uiEvents && book.pausePage && book.preferencesPage && book.staffPage);
  assert.ok(!book.uiEvents.entries.some(entry => entry.graphId === voice.graph.id));
  assert.equal(book.uiEvents.helpers[helper.id], undefined);
  assert.equal(book.ui.confirmations?.length, 1);
  for (const [page, source] of [[book.pausePage, pause], [book.preferencesPage, preferences], [book.staffPage, staff]] as const) {
    const back = page.layers.find(layer => layer.id === source.back.id)?.button;
    assert.ok(back?.events && back.confirmation?.page === 0);
    assert.equal(book.uiEvents.entries[back.events[0]].graphId, source.graph.id);
  }
});

test('改绑面板的视频、封面和骨骼素材问题保留实际页面与控件定位', () => {
  const { project, pause, preferences, voice, staff } = panelProject(true);
  pause.video.assetId = 'poster';
  preferences.video.posterId = 'missing_cover';
  voice.spine.assetId = 'missing_rig';
  staff.video.assetId = 'missing_film';
  const { diagnostics, warnings, book } = compileGodotStory(project, {}, 'panel-media-errors');
  assert.equal(diagnostics.length, 3);
  for (const [source, assetId] of [[pause, 'poster'], [preferences, 'missing_cover'], [staff, 'missing_film']] as const) {
    assert.ok(diagnostics.some(issue => issue.assetId === assetId && issue.ui?.customPageId === source.pageId
      && issue.ui.componentId === source.video.id));
  }
  assert.ok(warnings.some(issue => issue.assetId === 'missing_rig' && issue.ui?.customPageId === voice.pageId
    && issue.ui.componentId === voice.spine.id));
  const voicePage = book.voiceSettingsPage;
  assert.ok(voicePage && 'layers' in voicePage);
  assert.ok(voicePage.layers.find(layer => layer.id === voice.spine.id)?.spineEvents?.failed);
  assert.ok(book.pageSpines?.every(sample => sample.assetId === 'gull'));
});

test('改绑的系统页拒绝进入剧情、关闭游戏页和跨页控制，同图其他入口仍可执行', () => {
  const { project, pause, preferences, voice, staff } = panelProject(true);
  const play = addNode(pause.graph, 'eventKey', { key: 'K_a', pageId: pause.pageId });
  addNode(pause.graph, 'playStory', { mode: 'call', nodeId: project.nodes.find(node => node.kind === 'passage')!.id }, play);
  const close = addNode(preferences.graph, 'eventKey', { key: 'K_b', pageId: preferences.pageId });
  addNode(preferences.graph, 'closeUiPage', { pageId: preferences.pageId }, close);
  voice.pauseSpine.properties.componentId = staff.spine.id;
  staff.pauseVideo.properties.componentId = voice.video.id;
  synchronizeBlueprintSignatures(project);
  const { book, warnings, diagnostics } = compileGodotStory(project, {}, 'panel-permissions');
  assert.deepEqual(diagnostics, []);
  const voicePage = book.voiceSettingsPage;
  assert.ok(voicePage && 'layers' in voicePage && book.pausePage && book.preferencesPage && book.staffPage);
  for (const [page, key, reason] of [[book.pausePage, 'A', '进入剧情'], [book.preferencesPage, 'B', '关闭本页'],
    [voicePage, 'H', '骨骼'], [book.staffPage, 'P', '视频']] as const) {
    assert.equal(page.keys?.[key], undefined);
    assert.ok(page.keys?.V && page.keys.G);
    assert.ok(warnings.some(issue => issue.ui?.customPageId === page.pageId && issue.message.includes(reason)));
  }
});
