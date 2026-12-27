import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { uiClickLiteral, updateUiButtonActionSlot } from '../src/core/ui-click-steps-authoring';
import { createUiEventGraph, ensureUiButtonEvent, ensureUiClickEvent } from '../src/core/ui-logic';
import { buildManagedUiList } from '../src/core/ui-managed-list-build';
import { addUiObjectComponent, insertUiObject } from '../src/core/ui-objects';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { addReadingMedia, addReadingResources } from './fixtures/godot-reading-media';
import { recordPagesProject } from './fixtures/godot-record-pages';

type Role = 'history' | 'save' | 'gallery' | 'musicRoom' | 'voiceCollection';
const area = { x: .1, y: .2, width: .8, height: .65 };

function addNode(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'], entry?: BlueprintNode) {
  const node = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(node.properties, properties);
  graph.nodes.push(node);
  if (entry) assert.equal(connectBlueprintPins(graph, entry.id, 'exec', node.id, 'exec_in'), undefined);
  return node;
}

function fixture() {
  const project = createProject('航海日志', { confirmationLayout: true });
  project.assets.push({ id: 'track', kind: 'audio', name: '潮声', category: 'bgm', path: 'assets/tide.ogg' },
    { id: 'voice', kind: 'audio', name: '播报', category: 'voice', path: 'assets/voice.ogg' });
  addReadingResources(project);
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' } };
  insertUiObject(project, 'ui:main', 'button', { action: 'start' });
  return project;
}

function button(project: Project, pageId: string, action: UiComponent['action']) {
  return addUiObjectComponent(project, pageId, insertUiObject(project, pageId).id, 'button', { action });
}

function screen(project: Project, role: Role, assigned = false) {
  const pageId = assigned ? 'archive_' + role.toLowerCase() : 'ui:' + role;
  if (assigned) {
    project.ui.customPages.push({ id: pageId, name: pageId, modal: true, components: [] });
    addUiSystemPresenter(project, pageId, insertUiObject(project, pageId).id, role, false);
    assignSystemPage(project, role, pageId);
  } else project.ui.pages = { ...project.ui.pages, [role]: { layout: 'custom' } };
  if (role === 'gallery') {
    const list = { galleryGroups: [{ id: 'album', name: '海景', assetIds: ['poster'] }] };
    if (assigned) insertUiObject(project, pageId, 'galleryGrid', { ...area, list });
    else {
      const viewport = insertUiObject(project, pageId, undefined, area);
      const row = insertUiObject(project, pageId, undefined, { parentId: viewport.id, x: 0, y: 0, width: 1, height: .8 });
      row.repeat = { source: 'galleryEntries', pageSize: 1 };
      row.list = list;
      addUiRepeatContent(project, row.id);
    }
    button(project, pageId, 'music');
  } else if (role === 'history') insertUiObject(project, pageId, 'historyList', area);
  else if (role === 'save') insertUiObject(project, pageId, 'saveSlots', { ...area, list: { columns: 3, rows: 1, fixedAutoSlot: true, showDelete: false } });
  else {
    const music = role === 'musicRoom';
    insertUiObject(project, pageId, music ? 'musicTrackList' : 'voiceCollection', { ...area,
      list: { columns: 1, rows: 2, assetIds: [music ? 'track' : 'voice'] } });
    if (music) button(project, pageId, 'voiceCollection');
  }
  const source = addReadingMedia(project, pageId, role, role === 'save' || role === 'musicRoom');
  const { graph } = source;
  const back = button(project, pageId, 'return');
  back.confirmBeforeClick = { inputs: { message: '退出查看？' } };
  (project.ui.pageVariables ??= {})[pageId] = [{ id: 'count', name: '浏览量', type: 'number', initial: pageId.length }];
  (project.ui.pageInterfaces ??= {})[pageId] = { version: 1, outputs: [], inputs: [
    { id: 'label', direction: 'input', dataType: 'string', required: false, name: '栏目', defaultValue: role },
  ] };
  insertUiObject(project, pageId, 'text', { propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string',
    base: { kind: 'pageInput', pageId, parameterId: 'label' } } } } });
  const local = { scope: 'page', pageId, variableId: 'count' };
  addNode(graph, 'setVariable', { ...local, value: 1 }, graph.nodes[0]);
  const timer = addNode(graph, 'eventTimer', { pageId, interval: .25, repeat: false });
  addNode(graph, 'setUiProperty', { componentId: source.video.id, property: 'visible', value: false }, timer);
  const click = ensureUiClickEvent(project, graph, back.id, pageId);
  addNode(graph, 'setVariable', { ...local, value: 2 }, click);
  const hover = ensureUiButtonEvent(project, graph, back.id, pageId, 'hover');
  addNode(graph, 'stopUiVideo', { componentId: source.video.id }, hover);
  return { ...source, role, timer, click, hover, back };
}

for (const assigned of [false, true]) {
  test((assigned ? '替换页' : '内置页') + '的六种记录布局共享媒体，列表两侧的事件、默认输入与局部变量绑定到实际页面', () => {
    const project = fixture();
    button(project, 'ui:main', 'gallery');
    const history = screen(project, 'history', assigned);
    const slots = screen(project, 'save', assigned);
    const gallery = screen(project, 'gallery', assigned);
    const music = screen(project, 'musicRoom', assigned);
    const voice = screen(project, 'voiceCollection', assigned);
    synchronizeBlueprintSignatures(project);
    requireProjectFormat(project, pageAndBindingFormat(project));
    const parsed = parseProject(JSON.parse(serializeProjectForSave(project))).project;
    assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
    const original = structuredClone(parsed);
    const { book, diagnostics, warnings, media } = compileGodotStory(parsed, { flowStart: 'title' }, 'record-media');
    assert.deepEqual([...diagnostics, ...warnings], []);
    assert.deepEqual(parsed, original);
    const pages = book.recordPages;
    assert.ok(pages && book.uiEvents);
    const { entries } = book.uiEvents;
    assert.deepEqual([pages.save?.mode, pages.load?.mode, pages.save?.pageSize, pages.load?.pageSize], ['save', 'load', 2, 2]);
    assert.deepEqual(pages.save?.keys, pages.load?.keys);
    assert.ok(pages.history?.startsAtEnd && pages.gallery?.row.layers.some(layer => layer.button?.action === 'recordRow'));
    assert.equal(book.title?.gallery?.[0].variants[0].id, 'poster');
    assert.equal(book.ui.confirmations?.length, 1);
    assert.equal(book.pageSpines?.length, 2);
    assert.equal(media.has('gull'), false);
    for (const id of ['tide', 'poster', 'track', 'voice']) assert.ok(media.has(id), id);
    for (const [page, source] of [[pages.history, history], [pages.save, slots], [pages.load, slots], [pages.gallery, gallery],
      [pages.music, music], [pages.voiceCollection, voice]] as const) {
      assert.ok(page?.layout);
      assert.equal(page.pageId, source.pageId);
      assert.deepEqual(page.pageDefaults, { count: source.pageId.length });
      assert.deepEqual(page.inputs, { label: source.role });
      const layers = [...page.before, ...page.after];
      assert.ok(layers.some(layer => layer.bindings?.text?.initial === source.role));
      const front = source === slots || source === music;
      const video = (front ? page.after : page.before).find(layer => layer.id === source.video.id);
      const spine = (front ? page.before : page.after).find(layer => layer.id === source.spine.id);
      assert.ok(video?.gates?.length && spine?.spineIndex !== undefined);
      assert.deepEqual([video.assetId, video.posterId, video.loop, video.style.imageFit], ['tide', 'poster', false, 'cover']);
      assert.equal(page.pageProperties?.['visible:' + video.id].initial, true);
      assert.deepEqual(Object.values(page.videoControls!).map(control => control.operation).sort(), ['pause', 'play', 'stop']);
      assert.deepEqual(page.spineControls?.['playSpine:' + spine.id].animations, ['fly']);
      assert.equal(book.pageSpines?.[spine.spineIndex].spine?.animation, 'idle');
      assert.equal(book.pageSpines?.[spine.spineVariants![0].index].spine?.animation, 'fly');
      const back = layers.find(layer => layer.id === source.back.id)?.button;
      assert.ok(back && !back.disabled && back.action === 'return' && back.confirmation?.message === '退出查看？');
      function program(indices?: number[], event?: BlueprintNode) {
        assert.equal(indices?.length, 1);
        const entry = entries[indices![0]];
        assert.equal(entry.graphId, source.graph.id);
        if (event) assert.equal(entry.entries[0].id, 'entry:' + event.id);
      }
      program(page.onShow, source.graph.nodes[0]);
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

test('存读档按祖先模式隔离层、页面显示回调、同图按键、定时器及属性表', () => {
  const project = recordPagesProject();
  addReadingResources(project);
  const pageId = 'ui:save';
  const { video, spine, graph } = addReadingMedia(project, pageId, '档案投影');
  const saveOnly = insertUiObject(project, pageId, undefined, { saveMode: 'save', x: 0, y: 0, width: 1, height: 1 });
  project.ui.components.find(item => item.id === video.objectId)!.parentId = saveOnly.id;
  project.ui.components.find(item => item.id === spine.objectId)!.saveMode = 'load';
  const show = createBlueprintGraph('function', '只在保存时显示');
  project.blueprints.push(show);
  addNode(show, 'setVariable', { variableId: 'known', value: true }, show.nodes[0]);
  video.events = { onShow: show.id };
  const timer = addNode(graph, 'eventTimer', { pageId, interval: 1, repeat: false });
  addNode(graph, 'setUiProperty', { componentId: video.id, property: 'visible', value: false }, timer);
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'record-modes');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const { save, load } = book.recordPages!;
  assert.ok(save && load && book.uiEvents);
  assert.deepEqual([save.pageSize, load.pageSize], [1, 2]);
  assert.deepEqual(Object.keys(save.keys!).sort(), ['P', 'T', 'V']);
  assert.deepEqual(Object.keys(load.keys!).sort(), ['G', 'H', 'S']);
  assert.equal(book.uiEvents.entries[save.onShow![0]].graphId, show.id);
  assert.ok(save.timers?.length && save.pageProperties && save.videoControls && load.spineControls);
  assert.deepEqual([load.timers, load.onShow, load.pageProperties, load.videoControls, save.spineControls], Array(5).fill(undefined));
  const media = (page: NonNullable<typeof save>) => [...page.before, ...page.after].filter(layer => layer.kind === 'video' || layer.kind === 'spine');
  assert.deepEqual(media(save).map(layer => layer.id), [video.id]);
  assert.deepEqual(media(load).map(layer => layer.id), [spine.id]);
  assert.deepEqual(media(load)[0].spineVariants?.map(variant => variant.name), ['fly']);
});

function assertNoMedia({ book, diagnostics, media }: ReturnType<typeof compileGodotStory>) {
  assert.deepEqual(diagnostics, []);
  assert.equal(book.pageSpines, undefined);
  assert.equal(book.uiEvents, undefined);
  assert.equal(book.ui.confirmations, undefined);
  assert.ok(!media.has('tide') && !media.has('poster') && !media.has('gull'));
}

test('直达剧情、停用入口或缺少有效画廊时不沿收藏导航收集媒体、确认和事件', () => {
  const project = fixture();
  const opener = button(project, 'ui:main', 'gallery');
  screen(project, 'gallery');
  screen(project, 'musicRoom');
  screen(project, 'voiceCollection');
  synchronizeBlueprintSignatures(project);
  for (const route of ['direct', 'disabled', 'invalid']) {
    opener.disabled = route === 'disabled';
    if (route === 'invalid') project.ui.disabledPages = ['gallery'];
    const result = compileGodotStory(project, route === 'direct' ? { entryId: project.entryId } : { flowStart: 'title' }, route);
    assertNoMedia(result);
    assert.ok(!result.book.recordPages?.music && !result.book.recordPages?.voiceCollection);
    assert.ok(!result.media.has('track') && !result.media.has('voice'));
  }
});

test('系统音频布局保留原生列表，不编译额外控件或其页面事件', () => {
  const project = fixture();
  for (const role of ['musicRoom', 'voiceCollection'] as const) {
    button(project, 'ui:main', role === 'musicRoom' ? 'music' : role);
    const pageId = 'ui:' + role;
    const { graph } = addReadingMedia(project, pageId, role);
    addNode(graph, 'setVariable', { variableId: 'known', value: true }, graph.nodes[0]);
    button(project, pageId, 'return').confirmBeforeClick = {};
  }
  synchronizeBlueprintSignatures(project);
  const result = compileGodotStory(project, { flowStart: 'title' }, 'record-native');
  assertNoMedia(result);
  const pages = result.book.recordPages!;
  for (const page of [pages.music, pages.voiceCollection]) {
    assert.ok(page);
    assert.ok(page.list.id.startsWith('studio_') && !page.onShow && !page.keys && !page.videoControls && !page.spineControls);
    assert.ok(result.warnings.some(issue => 'ui:' + issue.ui?.page === page.pageId && issue.message.includes('系统布局')));
  }
});

test('无效存档布局回退时不保留媒体、按钮确认和事件', () => {
  const project = fixture();
  screen(project, 'save');
  const list = project.ui.components.find(item => item.kind === 'saveSlots')!;
  list.list = { columns: 99, rows: 99 };
  list.skin = { idle: 'poster' };
  insertUiObject(project, 'ui:messageBox', 'image', { assetId: 'poster' });
  synchronizeBlueprintSignatures(project);
  const result = compileGodotStory(project, {}, 'record-fallback');
  assertNoMedia(result);
  assert.ok(!result.book.recordPages?.save && !result.book.recordPages?.load);
  assert.equal(result.warnings.filter(issue => issue.ui?.componentId === list.id && issue.message.includes('默认界面')).length, 1);
});

test('任一播放组件移入重复行即回退该页，其他记录行保留，行外媒体和事件也随页撤销', () => {
  for (const kind of ['video', 'spine'] as const) {
    const project = recordPagesProject();
    addReadingResources(project);
    const media = addReadingMedia(project, 'ui:history', '行外放映');
    button(project, 'ui:history', 'return').confirmBeforeClick = {};
    const row = project.ui.components.find(item => item.repeat?.source === 'history')!;
    project.ui.components.find(item => item.id === media[kind].objectId)!.parentId = row.id;
    const result = compileGodotStory(project, { entryId: project.entryId }, 'record-row');
    assertNoMedia(result);
    assert.ok(!result.book.recordPages?.history && result.book.recordPages?.load);
    assert.ok(result.warnings.some(issue => issue.ui?.componentId === row.id && issue.message.includes('行外')));
  }
});

test('音乐室的嵌套询问分支同时保留语音收藏入口和返回，不误补安全返回', () => {
  const project = fixture();
  button(project, 'ui:main', 'music');
  const music = screen(project, 'musicRoom');
  screen(project, 'voiceCollection');
  project.ui.components.find(item => item.page === 'musicRoom' && item.action === 'voiceCollection')!.visible = false;
  delete music.back.confirmBeforeClick;
  synchronizeBlueprintSignatures(project);
  updateUiButtonActionSlot(project, music.pageId, music.back.id, plan => {
    plan.steps = [{ id: 'route', kind: 'dialog', pageId: 'ui:messageBox', inputs: { message: uiClickLiteral('string', '查看收藏？') },
      branches: [{ value: 'confirm', steps: [{ id: 'open', kind: 'builtin', action: 'voiceCollection' }] },
        { value: 'cancel', steps: [{ id: 'back', kind: 'builtin', action: 'return' }] }] }];
  });
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'record-dialog');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const page = book.recordPages?.music;
  assert.ok(page && book.recordPages?.voiceCollection);
  const opener = [...page.before, ...page.after].find(layer => layer.id === music.back.id)?.button;
  const dialog = opener?.clickPlan?.steps[0];
  assert.ok(opener?.events?.length && !opener.disabled && dialog?.kind === 'dialog');
  assert.equal(dialog.confirmation.message, '查看收藏？');
  assert.equal(book.ui.confirmations?.[dialog.confirmation.page].pageId, 'ui:messageBox');
});

test('托管音乐列表排除生成行的附加子树，外围停止按钮仍执行点击和确认', () => {
  const project = fixture();
  button(project, 'ui:main', 'music');
  const pageId = 'ui:musicRoom';
  project.ui.pages!.musicRoom = { layout: 'custom' };
  const host = insertUiObject(project, pageId, undefined, area);
  const parts = buildManagedUiList(project, host, 'music', [{ id: 'song', assetId: 'track', label: '潮声' }], { rows: 2 });
  project.ui.components.push(...parts);
  const list = host.scriptBehaviors![0].builtin!.list!;
  const stop = parts.find(part => part.id === list.chrome.stop)!;
  stop.confirmBeforeClick = { inputs: { message: '停止播放？' } };
  button(project, pageId, 'return');
  const { video, spine, graph } = addReadingMedia(project, pageId, '音乐鉴赏');
  project.ui.components.find(item => item.id === video.objectId)!.parentId = list.cells[0].rootId;
  const click = ensureUiClickEvent(project, graph, stop.id, pageId);
  addNode(graph, 'pauseSpine', { componentId: spine.id, paused: true }, click);
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics, warnings, media } = compileGodotStory(project, { flowStart: 'title' }, 'record-managed');
  assert.deepEqual([...diagnostics, ...warnings], []);
  const page = book.recordPages?.music;
  assert.ok(page && book.uiEvents && media.has('track') && !media.has('tide') && !media.has('poster'));
  assert.ok(!page.videoControls && !page.keys?.V && page.keys?.G);
  const action = [...page.before, ...page.after].find(layer => layer.id === stop.id)?.button;
  assert.ok(action?.action === 'musicStop' && action.events?.length && action.confirmation?.message === '停止播放？');
  assert.equal(book.uiEvents.entries[action.events[0]].entries[0].id, 'entry:' + click.id);
});

test('替换记录页不获得游戏页权限，跨页命令与失效媒体定位到实际页面', () => {
  const project = fixture();
  const history = screen(project, 'history', true);
  const slots = screen(project, 'save', true);
  const { graph, pageId } = history;
  const play = addNode(graph, 'eventKey', { pageId, key: 'K_a' });
  addNode(graph, 'playStory', { mode: 'call', nodeId: project.nodes.find(node => node.kind === 'passage')!.id }, play);
  const close = addNode(graph, 'eventKey', { pageId, key: 'K_b' });
  addNode(graph, 'closeUiPage', { pageId }, close);
  history.pauseVideo.properties.componentId = slots.video.id;
  history.video.assetId = 'poster';
  history.video.posterId = 'missing_cover';
  history.spine.assetId = 'missing_rig';
  synchronizeBlueprintSignatures(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'record-permissions');
  const page = book.recordPages?.history;
  assert.ok(page?.keys?.V && book.recordPages?.save?.keys?.P);
  for (const [key, message] of [['A', '进入剧情'], ['B', '关闭本页'], ['P', '视频播放操作']]) {
    assert.equal(page.keys[key], undefined);
    assert.ok(warnings.some(issue => issue.ui?.customPageId === pageId && issue.message.includes(message)));
  }
  for (const assetId of ['poster', 'missing_cover']) assert.ok(diagnostics.some(issue => issue.assetId === assetId
    && issue.ui?.customPageId === pageId && issue.ui.componentId === history.video.id));
  assert.ok(warnings.some(issue => issue.assetId === 'missing_rig' && issue.ui?.customPageId === pageId && issue.ui.componentId === history.spine.id));
  assert.ok(book.pageSpines?.every(sample => sample.assetId === 'gull'));
});

test('不执行点击脚本，也不保留失败点击先登记的悬停程序、确认页及其图片', () => {
  const project = fixture();
  const pageId = 'ui:history';
  project.ui.pages!.history = { layout: 'custom' };
  insertUiObject(project, pageId, 'historyList', area);
  insertUiObject(project, 'ui:messageBox', 'image', { assetId: 'poster' });
  const graph = createUiEventGraph(project, pageId, '禁止部分执行');
  const script = button(project, pageId, 'return');
  script.scriptBehaviors = [{ id: 'unsupported_click', graphId: graph.id, event: 'click', inputs: {} }];
  script.confirmBeforeClick = {};
  const broken = button(project, pageId, 'return');
  broken.confirmBeforeClick = {};
  const hover = ensureUiButtonEvent(project, graph, broken.id, pageId, 'hover');
  addNode(graph, 'setVariable', { variableId: 'known', value: true }, hover);
  const click = ensureUiClickEvent(project, graph, broken.id, pageId);
  addNode(graph, 'closeUiPage', { pageId }, click);
  button(project, pageId, 'return');
  synchronizeBlueprintSignatures(project);
  const result = compileGodotStory(project, {}, 'record-side-effects');
  assertNoMedia(result);
  const page = result.book.recordPages!.history!;
  for (const target of [script, broken]) {
    const action = [...page.before, ...page.after].find(layer => layer.id === target.id)?.button;
    assert.ok(action?.disabled && action.action === 'unsupported');
    assert.ok(result.warnings.some(issue => issue.ui?.componentId === target.id));
  }
});
