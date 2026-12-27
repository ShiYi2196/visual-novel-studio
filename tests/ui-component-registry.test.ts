import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, editableUiComponent, effectiveUiComponents, projectSchema, uiComponentSchema, type Project, type UiComponent } from '../src/core/model';
import { createUiComponent, uiComponentCatalog, uiComponentKinds, uiNativePageKinds, uiPaletteKinds } from '../src/core/ui-component-catalog';
import { uiComponentContract, uiComponentEvents } from '../src/core/ui-component-registry';
import { uiPlaybackComponent, uiPlaybackGuidance, uiPlaybackPlacementHint, uiPlaybackRowProblem, uiPlaybackSystemPages, uiPlayerLayerSupported } from '../src/core/ui-player-capabilities';
import { buildManagedUiList } from '../src/core/ui-managed-list-build';
import { resolveFlowchartSource } from '../src/core/ui-menu-content';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { assignSystemPage } from '../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { addUiObjectComponent, insertUiObject, removeUiObjectComponent, uiObjectMembers } from '../src/core/ui-objects';
import { createParameterControl, uiParameterCandidates } from '../src/core/ui-parameter-object-authoring';
import { restoreHiddenUiObject } from '../src/core/ui-page-media-transfer';
import { prepareUiComponentsForPaste, uiComponentPageProblems } from '../src/core/ui-component-page';
import { uiControlDefinition } from '../src/core/ui-control-properties';
import { changeUiControlBinding } from '../src/core/ui-control-authoring';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { setUiBehaviorDefinition } from '../src/core/ui-behavior-definition';
import { componentName } from '../src/core/ui-names';
import { createUiEventGraph } from '../src/core/ui-logic';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';

const recordControls = [
  ['history', 'historyList'], ['save', 'saveSlots'], ['gallery', 'galleryGrid'],
  ['musicRoom', 'musicTrackList'], ['voiceCollection', 'voiceCollection'], ['chapterSelect', 'chapterList'],
] as const;

test('视频与骨骼共用播放范围，只有设置和角色音量支持输入控件', () => {
  const playable = ['gamePage', 'title', 'ending', 'hud', 'dialogue', 'choice', 'preferences', 'voiceSettings', 'pause', 'staff', 'records', 'flowchart'] as const;
  const unsupported = ['confirmation', 'narration'] as const;
  for (const kind of ['spine', 'video'] as const) {
    assert.equal(uiPlaybackComponent(kind), true);
    for (const surface of playable) assert.equal(uiPlayerLayerSupported(kind, surface), true, kind + ':' + surface);
    for (const surface of unsupported) assert.equal(uiPlayerLayerSupported(kind, surface), false, kind + ':' + surface);
  }
  for (const kind of ['preference', 'preferenceChoice'] as const) {
    for (const surface of [...playable, ...unsupported]) {
      assert.equal(uiPlayerLayerSupported(kind, surface), surface === 'preferences' || surface === 'voiceSettings', kind + ':' + surface);
    }
  }
  for (const [, kind] of recordControls) assert.equal(uiPlayerLayerSupported(kind, 'records'), false, kind);
  assert.equal(uiPlayerLayerSupported('flowchart', 'flowchart'), false);
  for (const label of ['对话页', '选项页', '设置页', '角色音量页', '暂停菜单', '制作人员页', '回顾', '存读档', '画廊', '音乐室', '语音收藏', '列表行外', '章节选择', '剧情流程图', '分支图']) {
    assert.ok(uiPlaybackGuidance.includes(label), label);
  }
});

test('创建提示和控制入口识别作者布局，停用的系统页不提供播放入口', () => {
  const project = createProject('跨页媒体');
  assert.ok(!uiPlaybackSystemPages(project).has('ui:gameOver'));
  const menus = ['preferences', 'voiceSettings', 'pause', 'staff', 'gameOver', 'flowchart', ...recordControls.map(([role]) => role)] as const;
  for (const role of menus) (project.ui.pages ??= {})[role] = { layout: 'custom' };
  for (const [role, kind] of recordControls) insertUiObject(project, 'ui:' + role, kind);
  insertUiObject(project, 'ui:flowchart', 'flowchart', { list: { layout: 'flow' } });
  const pages = uiPlaybackSystemPages(project);
  for (const role of ['main', 'say', 'choice', ...menus] as const) {
    assert.ok(pages.has('ui:' + role), role);
    assert.equal(uiPlaybackPlacementHint(project, role), undefined, role);
  }
  assert.ok(!pages.has('ui:messageBox'));
  assert.match(uiPlaybackPlacementHint(project, 'messageBox') ?? '', /暂不支持播放/);
  project.ui.disabledPages = [...menus];
  const remaining = uiPlaybackSystemPages(project);
  for (const role of menus) {
    assert.ok(!remaining.has('ui:' + role), role);
    assert.match(uiPlaybackPlacementHint(project, role) ?? '', /已停用/, role);
  }
});

test('记录页和章节选择按当前方案的实际列表开放播放，系统音频布局和缺失列表分别提示', () => {
  for (const [role, kind] of recordControls) {
    const project = createProject('记录页布局');
    const address = 'ui:' + role;
    insertUiObject(project, address, 'video');
    assert.ok(!uiPlaybackSystemPages(project).has(address), role);
    if (role === 'musicRoom' || role === 'voiceCollection') {
      assert.match(uiPlaybackPlacementHint(project, role) ?? '', /系统布局.*自定义布局/, role);
    }
    const list = insertUiObject(project, address, kind);
    assert.ok(uiPlaybackSystemPages(project).has(address), role);
    assert.equal(uiPlaybackPlacementHint(project, role), undefined, role);
    list.visible = false;
    assert.ok(!uiPlaybackSystemPages(project).has(address), role);
    list.visible = true;
    list.disabled = true;
    assert.ok(!uiPlaybackSystemPages(project).has(address), role);
    assert.ok(uiPlaybackPlacementHint(project, role)?.includes(uiComponentCatalog[kind].name), role);
    delete list.disabled;
    project.ui.instances = [{ id: 'empty', name: '隐藏列表', components: [], hiddenComponentIds: [list.id], pages: { [role]: { layout: 'custom' } } }];
    project.ui.activeInstanceId = 'empty';
    assert.ok(!uiPlaybackSystemPages(project).has(address), role);
    assert.ok(uiPlaybackPlacementHint(project, role)?.includes(uiComponentCatalog[kind].name), role);
  }
});

test('自定义记录页和章节选择需要对应用途的列表，取消改绑后恢复原页面', () => {
  for (const [role, kind] of recordControls) {
    const project = createProject('替换记录页');
    const address = 'ui:' + role, replacement = 'custom_records';
    insertUiObject(project, address, kind);
    project.ui.customPages.push({ id: replacement, name: '随笔', modal: true, components: [] });
    const owner = insertUiObject(project, replacement);
    addUiSystemPresenter(project, replacement, owner.id, role, false);
    assignSystemPage(project, role, replacement);
    assert.match(uiPlaybackPlacementHint(project, role) ?? '', /已改用/, role);
    assert.ok(!uiPlaybackSystemPages(project).has(replacement), role);
    assert.ok(uiPlaybackPlacementHint(project, 'custom', replacement)?.includes(uiComponentCatalog[kind].name), role);
    insertUiObject(project, replacement, kind);
    const pages = uiPlaybackSystemPages(project);
    assert.ok(pages.has(replacement) && !pages.has(address), role);
    assert.equal(uiPlaybackPlacementHint(project, 'custom', replacement), undefined, role);
    owner.active = false;
    const inactive = uiPlaybackSystemPages(project);
    assert.ok(!inactive.has(address) && !inactive.has(replacement), role);
    assert.match(uiPlaybackPlacementHint(project, role) ?? '', /替换页.*呈现组件/, role);
    assert.equal(uiPlaybackPlacementHint(project, 'custom', replacement), undefined, role);
    assignSystemPage(project, role);
    const restored = uiPlaybackSystemPages(project);
    assert.ok(restored.has(address) && !restored.has(replacement), role);
  }
});

test('替换页从启用的控制器接收列表，停用接线后不再开放记录页播放', () => {
  for (const role of ['history', 'save', 'voiceCollection', 'chapterSelect'] as const) {
    const project = createProject('记录页接线');
    const replacement = 'custom_records';
    project.ui.customPages.push({ id: replacement, name: '记录', modal: true, components: [] });
    const owner = insertUiObject(project, replacement);
    addUiSystemPresenter(project, replacement, owner.id, role, true);
    assignSystemPage(project, role, replacement);
    const components = project.ui.customPages.find(page => page.id === replacement)!.components;
    const controller = components.find(item => item.controller?.routes.some(route => route.kind === 'view'))?.controller;
    assert.ok(controller, role);
    assert.ok(uiPlaybackSystemPages(project).has(replacement), role);
    assert.equal(uiPlaybackPlacementHint(project, 'custom', replacement), undefined, role);
    controller.enabled = false;
    assert.ok(!uiPlaybackSystemPages(project).has(replacement), role);
    assert.match(uiPlaybackPlacementHint(project, 'custom', replacement) ?? '', /添加或启用/, role);
  }
});

test('系统章节列表和剧情进度列表保留原有内容，只有作者放置的章节列表和分支图开放播放', () => {
  const project = createProject('剧情菜单布局');
  const pages = uiPlaybackSystemPages(project);
  assert.ok(!pages.has('ui:chapterSelect') && !pages.has('ui:flowchart'));
  assert.match(uiPlaybackPlacementHint(project, 'chapterSelect') ?? '', /系统布局.*自定义布局/);
  assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /玩家剧情图.*分支图/);
  assert.ok(resolveFlowchartSource(project).graph);
  const owner = insertUiObject(project, 'ui:flowchart', 'flowchart');
  const control = uiObjectMembers(project.ui.components, owner.id).find(item => item.kind === 'flowchart')!;
  for (const layout of [undefined, 'grid', 'staggered'] as const) {
    control.list = { layout };
    assert.ok(resolveFlowchartSource(project).graph);
    assert.ok(!uiPlaybackSystemPages(project).has('ui:flowchart'));
    assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /展示方式.*分支图/);
  }
  control.list = { layout: 'flow' };
  assert.equal(uiPlaybackPlacementHint(project, 'flowchart'), undefined);
  assert.ok(uiPlaybackSystemPages(project).has('ui:flowchart'));
  control.list.flowContent = { mode: 'custom', custom: { entries: [] } };
  assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /添加有效的剧情条目/);
  assert.ok(!uiPlaybackSystemPages(project).has('ui:flowchart'));
  delete control.list.flowContent;
  project.chapters[0].flowchart = { visible: false };
  assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /选择.*章节或段落/);
  delete project.chapters[0].flowchart;
  project.ui.instances = [{ id: 'directory', name: '目录', components: [{ ...control, list: { layout: 'grid' } }] }];
  project.ui.activeInstanceId = 'directory';
  assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /分支图/);
  assert.ok(!uiPlaybackSystemPages(project).has('ui:flowchart'));
});

test('剧情图替换页按控制器实际呈现的展示方式开放媒体和页面显示事件', () => {
  const project = createProject('自定义路线图');
  const replacement = 'story_map';
  project.ui.customPages.push({ id: replacement, name: '航海日志', modal: true, components: [] });
  const owner = insertUiObject(project, replacement);
  addUiSystemPresenter(project, replacement, owner.id, 'flowchart', true);
  assignSystemPage(project, 'flowchart', replacement);
  const components = project.ui.customPages[0].components;
  const controller = components.find(item => item.controller?.routes.some(route => route.kind === 'view' && route.view === 'flowchart'))?.controller;
  const route = controller?.routes.find(item => item.kind === 'view' && item.view === 'flowchart');
  assert.ok(controller && route);
  const target = components.find(item => item.id === route.targetId);
  assert.ok(target && target.kind === 'panel');
  createUiEventGraph(project, replacement, '剧情图');
  assert.match(uiPlaybackPlacementHint(project, 'flowchart') ?? '', /已改用/);
  assert.match(uiPlaybackPlacementHint(project, 'custom', replacement) ?? '', /展示方式.*分支图/);
  assert.match(resolveFlowchartSource(project).problem ?? '', /页面显示蓝图.*分支图/);
  target.list = { ...target.list, layout: 'flow' };
  assert.equal(uiPlaybackPlacementHint(project, 'custom', replacement), undefined);
  const pages = uiPlaybackSystemPages(project);
  assert.ok(pages.has(replacement) && !pages.has('ui:flowchart'));
  const source = resolveFlowchartSource(project);
  assert.equal(source.control?.id, target.id);
  assert.ok(source.graph?.root.entries.length);
  controller.enabled = false;
  assert.ok(!uiPlaybackSystemPages(project).has(replacement));
  assert.match(uiPlaybackPlacementHint(project, 'custom', replacement) ?? '', /添加或启用.*玩家剧情图/);
  assert.match(resolveFlowchartSource(project).problem ?? '', /没有可显示.*玩家剧情图/);
});

test('章节列表和分支图必须能显示且位于重复行和托管行外', () => {
  for (const [role, kind] of [['chapterSelect', 'chapterList'], ['flowchart', 'flowchart']] as const) {
    const project = createProject('剧情菜单区域');
    const address = 'ui:' + role;
    const owner = insertUiObject(project, address, kind, kind === 'flowchart' ? { list: { layout: 'flow' } } : {});
    const blocked = () => {
      assert.ok(!uiPlaybackSystemPages(project).has(address), role);
      assert.ok(uiPlaybackPlacementHint(project, role)?.includes(uiComponentCatalog[kind].name), role);
    };
    owner.active = false;
    blocked();
    owner.active = true;
    owner.style = { opacity: 0 };
    blocked();
    delete owner.style;
    const width = owner.width;
    owner.width = 0;
    blocked();
    owner.width = width;
    const left = owner.x;
    owner.x = 1.1;
    blocked();
    owner.x = left;
    const area = insertUiObject(project, address);
    const row = insertUiObject(project, address, undefined, { parentId: area.id });
    row.repeat = { source: 'history' };
    owner.parentId = row.id;
    blocked();
    const host = insertUiObject(project, address);
    project.assets.push({ id: 'track', name: '航行', kind: 'audio', path: 'assets/track.ogg' });
    project.ui.components.push(...buildManagedUiList(project, host, 'music', [{ assetId: 'track' }]));
    const list = host.scriptBehaviors![0].builtin!.list!;
    for (const parentId of [list.templateRootId, list.cells[0].rootId]) {
      owner.parentId = parentId;
      blocked();
    }
    delete owner.parentId;
    assert.ok(uiPlaybackSystemPages(project).has(address), role);
    if (role === 'chapterSelect') {
      project.chapters = [];
      assert.match(uiPlaybackPlacementHint(project, role) ?? '', /添加.*章节/);
      assert.ok(!uiPlaybackSystemPages(project).has(address));
    }
  }
});

test('重复列表只开放行外媒体，存档和读档各自的行都受限', () => {
  for (const [role, source] of [['history', 'history'], ['save', 'saveSlots'], ['gallery', 'galleryEntries']] as const) {
    const project = createProject('重复记录');
    const address = 'ui:' + role;
    const area = insertUiObject(project, address);
    const modes = role === 'save' ? ['save', 'load'] as const : [undefined];
    for (const saveMode of modes) {
      const row = insertUiObject(project, address, undefined, { parentId: area.id, saveMode });
      row.repeat = { source };
      const [partId] = addUiRepeatContent(project, row.id);
      const part = project.ui.components.find(item => item.id === partId)!;
      assert.match(uiPlaybackRowProblem(project, project.ui.components, row) ?? '', /重复行/);
      assert.match(uiPlaybackRowProblem(project, project.ui.components, part) ?? '', /重复行/);
      for (const kind of ['video', 'spine'] as const) assert.throws(() => addUiObjectComponent(project, address, row.id, kind), /按数据重复/);
    }
    const media = insertUiObject(project, address, 'video');
    assert.equal(uiPlaybackRowProblem(project, project.ui.components, media), undefined);
    assert.equal(uiPlaybackPlacementHint(project, role), undefined, role);
    assert.ok(uiPlaybackSystemPages(project).has(address), role);
  }
});

test('托管音乐列表允许在行外播放，行预制体和生成行仍受限', () => {
  const project = createProject('托管音乐');
  project.assets.push({ id: 'track', name: '归航', kind: 'audio', path: 'assets/track.ogg' });
  const host = insertUiObject(project, 'ui:musicRoom');
  const parts = buildManagedUiList(project, host, 'music', [{ assetId: 'track' }]);
  project.ui.components.push(...parts);
  const mount = host.scriptBehaviors![0], list = mount.builtin!.list!;
  assert.equal(uiPlaybackPlacementHint(project, 'musicRoom'), undefined);
  assert.ok(uiPlaybackSystemPages(project).has('ui:musicRoom'));
  assert.equal(uiPlaybackRowProblem(project, project.ui.components, host), undefined);
  for (const id of [list.templateRootId, list.cells[0].rootId]) {
    const row = parts.find(part => part.id === id)!;
    assert.match(uiPlaybackRowProblem(project, project.ui.components, row) ?? '', /重复行/);
    const media = createUiComponent(project, 'musicRoom', 'video', 'extra', [], { objectId: row.id });
    assert.match(uiPlaybackRowProblem(project, [...project.ui.components, media], media) ?? '', /重复行/);
  }
  mount.enabled = false;
  assert.ok(!uiPlaybackSystemPages(project).has('ui:musicRoom'));
  assert.match(uiPlaybackPlacementHint(project, 'musicRoom') ?? '', /启用.*音乐列表/);
});

test('设置页的系统布局不显示额外控件，切换方案后按实际布局开放播放', () => {
  const project = createProject('设置布局');
  insertUiObject(project, 'ui:preferences', 'video');
  project.ui.instances = [{ id: 'authored', name: '自定义方案', components: [], pages: { preferences: { layout: 'custom' } } }];
  assert.match(uiPlaybackPlacementHint(project, 'preferences') ?? '', /系统布局.*额外控件.*自定义布局/);
  assert.ok(!uiPlaybackSystemPages(project).has('ui:preferences'));
  project.ui.activeInstanceId = 'authored';
  assert.equal(uiPlaybackPlacementHint(project, 'preferences'), undefined);
  assert.ok(uiPlaybackSystemPages(project).has('ui:preferences'));
});

test('设置控件完整替换系统布局后，即使未指定布局也可以播放', () => {
  const project = createProject('完整设置布局');
  const settings = 'ui:preferences';
  for (const preference of ['textSpeed', 'autoForwardTime', 'musicVolume', 'soundVolume', 'voiceVolume'] as const) {
    insertUiObject(project, settings, 'preference', { preference });
  }
  for (const action of ['window', 'fullscreen', 'skipSeen', 'skipAll', 'transitions'] as const) insertUiObject(project, settings, 'button', { action });
  assert.ok(!uiPlaybackSystemPages(project).has(settings));
  insertUiObject(project, settings, 'button', { action: 'mute' });
  assert.ok(uiPlaybackSystemPages(project).has(settings));
  assert.equal(uiPlaybackPlacementHint(project, 'preferences'), undefined);
});

test('改绑按实际页面归并播放入口，一页多用只提示仍生效的不支持用途', () => {
  const project = createProject('共用菜单');
  const shared = 'shared_menu';
  project.ui.customPages.push({ id: shared, name: '共用菜单', modal: true, components: [] });
  const owner = insertUiObject(project, shared);
  const menus = ['preferences', 'voiceSettings', 'pause', 'staff', 'history'] as const;
  for (const role of menus) {
    addUiSystemPresenter(project, shared, owner.id, role, role === 'history');
    assignSystemPage(project, role, shared);
  }
  const pages = uiPlaybackSystemPages(project);
  assert.ok(pages.has(shared));
  for (const role of menus) {
    assert.ok(!pages.has('ui:' + role), role);
    assert.match(uiPlaybackPlacementHint(project, role) ?? '', /已改用/, role);
  }
  assert.equal(uiPlaybackPlacementHint(project, 'custom', shared), undefined);
  addUiSystemPresenter(project, shared, owner.id, 'messageBox', false);
  assignSystemPage(project, 'messageBox', shared);
  assert.match(uiPlaybackPlacementHint(project, 'custom', shared) ?? '', /确认对话框.*无法播放/);
  addUiSystemPresenter(project, shared, owner.id, 'flowchart', false);
  assignSystemPage(project, 'flowchart', shared);
  assert.match(uiPlaybackPlacementHint(project, 'custom', shared) ?? '', /部分系统页面/);
  const presenter = owner.scriptBehaviors?.find(item => item.builtin?.fields.role === 'flowchart');
  assert.ok(presenter);
  presenter.enabled = false;
  project.ui.disabledPages = ['messageBox', 'history', 'preferences', 'voiceSettings', 'pause'];
  assert.equal(uiPlaybackPlacementHint(project, 'custom', shared), undefined);
  assert.ok(uiPlaybackSystemPages(project).has(shared));
  assignSystemPage(project, 'staff');
  const restored = uiPlaybackSystemPages(project);
  assert.ok(restored.has('ui:staff'));
  assert.ok(!restored.has(shared));
  assert.equal(uiPlaybackPlacementHint(project, 'custom', 'another'), undefined);
});

const pageId = 'ui:main';
const memberKinds = ['progress', 'video', 'spine', 'preference'] as const;

function fixture() {
  const project = createProject('可组合组件');
  project.variables = [
    { id: 'amount', name: '进度', type: 'number', initial: .25, persistent: false, setting: { min: 0, max: 1, step: .01 } },
    { id: 'other', name: '另一进度', type: 'number', initial: .6, persistent: false },
    { id: 'enabled', name: '显示详情', type: 'boolean', initial: true, persistent: false },
    { id: 'name', name: '角色姓名', type: 'string', initial: '小雨', persistent: false },
    { id: 'style', name: '风格', type: 'string', initial: '纸色', persistent: false, setting: { options: ['纸色', '墨蓝'] } },
    { id: 'source', name: '当前说话人', type: 'string', initial: '', persistent: false, source: 'speaker' },
    { id: 'picture', name: '图片来源', type: 'asset', initial: '', persistent: false, assetKind: 'image' },
  ];
  project.assets = [
    { id: 'video_asset', name: '背景视频', kind: 'video', path: 'assets/background.webm' },
    { id: 'spine_asset', name: '角色动画', kind: 'spine', path: 'assets/actor.json' },
  ];
  const root = insertUiObject(project, pageId, undefined, { name: '宿主', x: .1, y: .2, width: .5, height: .2 });
  const other = insertUiObject(project, pageId, 'text', { text: '其他文字' });
  const [sibling] = uiObjectMembers(project.ui.components, other.id);
  project.ui.pages = { main: { layout: 'custom' } };
  return { project, root, sibling };
}

function current(project: Project, id: string) {
  const component = effectiveUiComponents(project.ui).find(item => item.id === id);
  assert.ok(component);
  return component;
}

function installed(project: Project, rootId: string, kind: UiComponent['kind']) {
  const member = uiObjectMembers(effectiveUiComponents(project.ui), rootId).find(item => item.kind === kind);
  assert.ok(member);
  return member;
}

function addMember(project: Project, rootId: string, kind: typeof memberKinds[number]) {
  return addUiObjectComponent(project, pageId, rootId, kind, kind === 'preference' ? { parameterId: 'amount' } : {});
}

test('component factories create valid defaults on their allowed pages and retain explicit author patches', () => {
  const { project } = fixture();
  for (const kind of uiComponentKinds) {
    const entry = uiComponentCatalog[kind];
    const page = entry.requiredPage ?? (entry.palette === 'settings' ? 'preferences' : 'main');
    const component = createUiComponent(project, page, kind, 'created_' + kind.toLowerCase());
    assert.equal(uiComponentSchema.safeParse(component).success, true, kind);
    assert.deepEqual(uiComponentPageProblems(component), [], kind);
    assert.equal(component.kind, kind);
  }
  assert.equal(createUiComponent(project, 'main', 'button', 'start').action, 'start');
  assert.equal(createUiComponent(project, 'custom', 'button', 'back').action, 'return');
  assert.equal(createUiComponent(project, 'main', 'video', 'movie').assetId, 'video_asset');
  assert.equal(createUiComponent(project, 'main', 'spine', 'actor').assetId, 'spine_asset');
  const changed = createUiComponent(project, 'main', 'button', 'patched', [], { x: .8, text: '自定文字', action: 'preferences', style: { background: '#123456' } });
  assert.equal(changed.x, .8); assert.equal(changed.action, 'preferences');
  assert.deepEqual(changed.style, { background: '#123456', textColor: '#f5f7f7' });
});

test('page palettes and cross-page paste follow the same system component contract', () => {
  const { project } = fixture();
  const history = createUiComponent(project, 'history', 'historyList', 'history');
  assert.ok(uiPaletteKinds('history').includes('historyList'));
  assert.equal(uiPaletteKinds('main').includes('historyList'), true);
  assert.equal(uiNativePageKinds.history, 'historyList');
  const before = structuredClone(history);
  assert.equal(prepareUiComponentsForPaste([history], 'main')[0].kind, 'historyList');
  assert.deepEqual(history, before);
  const variable = createUiComponent(project, 'main', 'preference', 'input', [], { preference: undefined, parameterId: 'amount' });
  assert.deepEqual(uiComponentPageProblems(variable), []);
  assert.deepEqual(uiComponentPageProblems({ ...variable, parameterId: undefined }), []);
  assert.equal(uiComponentSchema.safeParse({ ...variable, parameterId: undefined }).success, false);
});

test('component contracts expose applicable properties and typed read/write references', () => {
  const { project, root } = fixture();
  const video = addUiObjectComponent(project, pageId, root.id, 'video');
  video.posterId = 'poster';
  const contract = uiComponentContract(project, video);
  assert.ok(contract.events.some(event => event.type === 'eventVideo' && event.trigger === 'ended'));
  assert.ok(contract.properties.some(property => property.id === 'video'));
  assert.equal(contract.properties.some(property => property.id === 'numberValue'), false);
  assert.ok(contract.references.some(reference => reference.kind === 'asset' && reference.id === 'video_asset' && reference.role === 'use'));
  assert.ok(contract.references.some(reference => reference.kind === 'asset' && reference.id === 'poster'));
  const input = addMember(project, root.id, 'preference');
  const reference = uiComponentContract(project, input).references.find(reference => reference.kind === 'variable');
  assert.equal(reference?.id, 'amount'); assert.equal(reference?.writes, true);
});

for (const kind of memberKinds) {
  test(`${kind} 成员保存重开后可独立移除，保留宿主、子树、兄弟对象和素材`, () => {
    const { project, root, sibling } = fixture();
    insertUiObject(project, pageId, 'text', { parentId: root.id, text: '保留子对象' });
    const original = structuredClone(project.ui.components), assets = structuredClone(project.assets);
    const member = addMember(project, root.id, kind);
    assert.notEqual(member.id, root.id);
    assert.equal(member.objectId, root.id);
    assert.equal(member.parentId, undefined);
    assert.equal(project.schemaVersion, 13);
    const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    assert.equal(installed(reopened, root.id, kind).id, member.id);
    assert.equal(projectSchema.safeParse({ ...reopened, schemaVersion: 12 }).success, false);
    removeUiObjectComponent(reopened, pageId, member.id);
    assert.deepEqual(reopened.ui.components, original);
    assert.deepEqual(current(reopened, sibling.id), sibling);
    assert.deepEqual(reopened.assets, assets);
  });
}

test('variable input requires an explicit writable source and adapts events and input mode to its type', () => {
  const { project, root } = fixture();
  assert.deepEqual(uiParameterCandidates(project).map(variable => variable.id), ['amount', 'other', 'enabled', 'name', 'style']);
  for (const invalid of ['missing', 'source', 'picture']) {
    const before = structuredClone(project);
    assert.throws(() => addUiObjectComponent(project, pageId, root.id, 'preference', { parameterId: invalid }), /可写/);
    assert.throws(() => createParameterControl(project, invalid, pageId), /不存在|可写|素材参数/);
    assert.deepEqual(project, before);
  }
  const input = current(project, createParameterControl(project, 'amount', pageId));
  assert.ok(input.objectId);
  const before = structuredClone(project);
  assert.equal(createParameterControl(project, 'amount', pageId), input.id);
  assert.deepEqual(project, before);
  assert.equal(uiControlDefinition(project, input)?.slider, true);
  changeUiControlBinding(project, input, 'parameter:enabled');
  assert.equal(uiControlDefinition(project, input)?.type, 'boolean');
  changeUiControlBinding(project, input, 'parameter:name');
  assert.equal(uiControlDefinition(project, input)?.textInput, true);
  assert.deepEqual(uiComponentEvents(project, input).map(event => event.type), ['eventValueChanged', 'eventTextCommitted']);
  changeUiControlBinding(project, input, 'parameter:style');
  assert.equal(uiControlDefinition(project, input)?.choice, true);
  assert.equal(uiControlDefinition(project, input)?.textInput, false);
  assert.deepEqual(uiComponentEvents(project, input).map(event => event.type), ['eventValueChanged']);
  for (const invalid of ['parameter:source', 'parameter:picture', 'fullscreen']) {
    const before = structuredClone(input);
    assert.throws(() => changeUiControlBinding(project, input, invalid), /可写|数值玩家设置/);
    assert.deepEqual(input, before);
  }
  changeUiControlBinding(project, input, 'musicVolume');
  assert.equal(input.parameterId, undefined);
  assert.equal(input.preference, 'musicVolume');
  assert.equal(uiControlDefinition(project, input)?.slider, true);
});

for (const kind of memberKinds) {
  test(`隐藏继承的 ${kind} 只影响当前方案，恢复后仍使用原成员及局部覆盖`, () => {
    const { project, root } = fixture();
    const part = addMember(project, root.id, kind);
    project.ui.instances = [{ id: 'parent', name: '父方案', components: [] }, { id: 'derived', name: '派生', baseUiId: 'parent', components: [] }, { id: 'parallel', name: '旁系', baseUiId: 'parent', components: [] }];
    project.ui.activeInstanceId = 'derived';
    const edited = editableUiComponent(project.ui, part.id)!;
    edited.name = '局部组件';
    const local = structuredClone(edited), base = structuredClone(project.ui.components), siblingScheme = structuredClone(project.ui.instances[2]);
    removeUiObjectComponent(project, pageId, part.id);
    assert.ok(project.ui.instances![1].hiddenComponentIds?.includes(part.id));
    assert.deepEqual(project.ui.instances[1].components, [local]);
    assert.equal(effectiveUiComponents(project.ui).some(component => component.id === part.id), false);
    assert.ok(effectiveUiComponents({ ...project.ui, activeInstanceId: 'parallel' }).some(component => component.id === part.id));
    restoreHiddenUiObject(project, part.id);
    assert.deepEqual(installed(project, root.id, kind), local);
    assert.deepEqual(project.ui.components, base); assert.deepEqual(project.ui.instances![2], siblingScheme);
  });
}

test('进度成员被动画或蓝图引用时拒绝移除，保留其参数关联', () => {
  for (const dependency of ['animation', 'blueprint'] as const) {
    const { project, root } = fixture();
    const progress = addUiObjectComponent(project, pageId, root.id, 'progress', { propertyControls: { value: { mode: 'follow', parameterId: 'amount' } } });
    if (dependency === 'animation') addUiAnimationTrack(createUiAnimationClip(project, pageId), progress, 'value');
    else {
      const graph = createUiEventGraph(project, pageId, '读取进度');
      const read = blueprintNodeDefaults('getUiProperty'); read.properties = { componentId: progress.id, property: 'value' }; graph.nodes.push(read);
    }
    const before = structuredClone(project);
    assert.throws(() => removeUiObjectComponent(project, pageId, progress.id), dependency === 'animation' ? /动画/ : /蓝图.*读取进度/);
    assert.deepEqual(project, before);
  }
});

for (const [kind, operation] of [['video', 'playUiVideo'], ['video', 'pauseUiVideo'], ['video', 'stopUiVideo'], ['spine', 'playSpine'], ['spine', 'pauseSpine'], ['spine', 'setSpineSpeed'], ['video', 'eventVideo'], ['spine', 'eventSpine']] as const) {
  test(`${operation} protects the media capability, including targets supplied by typed literals`, () => {
    const { project, root } = fixture(), graph = createUiEventGraph(project, pageId, '媒体使用');
    const media = addMember(project, root.id, kind);
    const node = blueprintNodeDefaults(operation); node.properties.componentId = media.id; graph.nodes.push(node);
    if (!operation.startsWith('event')) {
      const literal = blueprintNodeDefaults('literal'); literal.pins[0].dataType = 'component'; literal.properties.value = media.id;
      graph.nodes.push(literal); delete node.properties.componentId;
      assert.equal(connectBlueprintPins(graph, literal.id, literal.pins[0].id, node.id, 'componentId'), undefined);
    }
    const before = structuredClone(project);
    assert.throws(() => removeUiObjectComponent(project, pageId, media.id), /蓝图.*媒体使用/);
    assert.deepEqual(project, before);
  });
}

test('文字组件的脚本引用保护同页对象或子对象上的进度成员', () => {
  for (const useChild of [true, false]) for (const inherited of [false, true]) for (const published of [false, true]) {
    const { project, root, sibling } = fixture();
    const owner = useChild ? insertUiObject(project, pageId, undefined, { parentId: root.id }) : root;
    const target = addMember(project, owner.id, 'progress');
    let graphId = 'missing_old_script';
    if (published) {
      const graph = createBlueprintGraph('function', '读取进度');
      graph.exposedInputs = [{ id: 'target', name: '目标', direction: 'input', dataType: 'component', required: false }];
      project.blueprints.push(graph); setUiBehaviorDefinition(project, graph.id, true);
      graph.componentDefinition!.targets = { target: 'progress' }; graphId = graph.id;
    }
    if (inherited) {
      project.ui.instances = [{ id: 'color_scheme', name: '另一种配色', components: [] }];
      project.ui.activeInstanceId = 'color_scheme';
    }
    const host = inherited ? editableUiComponent(project.ui, sibling.id)! : current(project, sibling.id);
    host.scriptBehaviors = [{ id: 'external_script', graphId, ...(published && { definition: true }), event: 'show', inputs: { target: { source: 'component', componentId: target.id } } }];
    const before = structuredClone(project);
    assert.throws(() => removeUiObjectComponent(project, pageId, target.id), (failure: Error) => {
      assert.ok(failure.message.includes(componentName(host)) && failure.message.includes(componentName(target)), failure.message);
      assert.match(failure.message, /(?:使用|引用)/);
      return true;
    });
    assert.deepEqual(project, before);
    delete host.scriptBehaviors[0].inputs.target;
    removeUiObjectComponent(project, pageId, target.id);
    assert.equal(effectiveUiComponents(project.ui).some(component => component.id === target.id), false);
    assert.equal(current(project, owner.id).objectRoot, true);
    if (inherited) assert.equal(effectiveUiComponents({ ...project.ui, activeInstanceId: undefined }).find(component => component.id === target.id)?.kind, 'progress');
  }
});

test('copying a composite and instantiating its prefab retain media while remapping object and variable identities', () => {
  const { project, root } = fixture();
  for (const kind of memberKinds) addMember(project, root.id, kind);
  const original = structuredClone(project.ui.components), assets = structuredClone(project.assets);
  const [copy] = pasteUiSelection(project, captureUiSelection(project, pageId, [root.id]), pageId);
  for (const kind of memberKinds) {
    const part = installed(project, copy, kind), source = installed(project, root.id, kind);
    assert.equal(part.objectId, copy);
    assert.notEqual(part.id, source.id); assert.equal(part.assetId, source.assetId); assert.equal(part.parameterId, source.parameterId);
  }
  const prefab = createUiPrefab(project, pageId, [root.id], '通用组合');
  assert.equal(prefab.bindings.find(binding => binding.id === 'amount')?.access, 'readWrite');
  const instanceRoot = instantiateUiPrefab(project, prefab.id, pageId, { amount: 'other' });
  assert.equal(installed(project, instanceRoot, 'preference').parameterId, 'other');
  assert.equal(installed(project, instanceRoot, 'video').assetId, 'video_asset');
  for (const source of original) assert.deepEqual(current(project, source.id), source);
  assert.deepEqual(project.assets, assets);
  assert.equal(projectSchema.parse(project).schemaVersion, 13);
});
