import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { mutateProject } from '../src/core/project-mutation';
import { collectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { managedListAction, managedListDescendants, managedListIndex, managedListPresentation, managedUiListProblems, projectManagedVoiceSliders } from '../src/core/ui-managed-list';
import { buildManagedUiList, editManagedUiList, removeManagedUiList } from '../src/core/ui-managed-list-authoring';
import { createAudioSourcePlayback } from '../src/core/audio-source-playback';
import { updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { galleryEntries } from '../src/core/gallery';
import { managedMusicCollectionAssetIds } from '../src/core/ui-managed-collection-data';
import { managedListSchema } from '../src/core/ui-managed-list-schema';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { createScreens } from '../src/runtime/screens';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { validateProject } from '../src/core/validate';
import { fixtureList, managedListFixture } from '../scripts/lib/managed-lists-fixture';

const host = (project: Project, id = 'voice_host') => project.ui.components.find(node => node.id === id)!;
const mount = (project: Project, id = 'voice_host') => host(project,id).scriptBehaviors![0].id;
const component = (id: string): UiComponent => ({ id, objectRoot:true, name:id, text:'', kind:'panel', page:'main', x:0, y:0, width:.8, height:.8 });
const edit = (project: Project, hostId: string, operation: Parameters<typeof editManagedUiList>[4]) => mutateProject(project, draft => editManagedUiList(draft, 'ui:main', hostId, mount(draft,hostId), operation));

test('列表行及浏览操作的指定按钮不误报未绑定，未指定按钮和失效接线仍提示', () => {
  const project = managedListFixture(), owner = host(project, 'gallery_left'), list = fixtureList(project, 'gallery_left');
  project.ui.components = managedListDescendants(project.ui.components, owner.id);
  const source = host(project, list.slots.activate!);
  project.ui.components.push({ ...source, id: 'extra_unbound_button' });
  const missing = () => validateProject(project).filter(issue => issue.code === 'ui.button.unbound').map(issue => issue.ui?.componentId);
  assert.ok(!missing().includes(source.id));
  assert.ok(missing().includes('extra_unbound_button'));
  const chromeButtons = Object.values(list.chrome).filter(target => host(project, target)?.kind === 'button');
  assert.ok(chromeButtons.length >= 6);
  assert.ok(chromeButtons.every(target => !missing().includes(target)));
  const previousPage = list.chrome.previousPage!;
  delete list.chrome.previousPage;
  assert.ok(missing().includes(previousPage));
  list.chrome.previousPage = previousPage;
  const behavior = owner.scriptBehaviors!.find(item => item.builtin?.list === list)!;
  const originalType = behavior.builtin!.type;
  behavior.builtin!.type = 'ui.musicList';
  assert.ok(missing().includes(previousPage));
  behavior.builtin!.type = originalType;
  list.slots.activate = 'missing_target';
  assert.ok(missing().includes(source.id));
  assert.ok(chromeButtons.every(target => missing().includes(target)));
});

test('列表强类型结构按使用升版；旧项目不引入配置，重复角色和无图条目拒绝', () => {
  const project = managedListFixture(); assert.doesNotThrow(() => projectSchema.parse(project)); assert.equal(pageAndBindingFormat(project),32);
  assert.equal(pageAndBindingFormat(createProject()),1);
  const list = fixtureList(project,'voice_host'); assert.equal(managedListSchema.safeParse({ ...list, items:[list.items[0],list.items[0]] }).success,false);
  const gallery = fixtureList(project,'gallery_left'); assert.equal(managedListSchema.safeParse({ ...gallery, items:[{id:'empty',variants:[]}] }).success,false);
  const constructorKey = { ...gallery, items:[{id:'constructor',variants:['jade']}] }; assert.equal(managedListSchema.safeParse(constructorKey).success,false);
  assert.deepEqual(managedUiListProblems(project,host(project),list,project.ui.components),[]);
});

test('工程校验按作者滑条检查名单接线；未绑定范本与停用行在播放时仍是无输入面板', () => {
  const project = managedListFixture(), list = fixtureList(project,'voice_host'), owner = host(project), source = list.slots.slider!, actual = list.items[0].row!.parts[source];
  project.ui.components = managedListDescendants(project.ui.components,owner.id);
  for (const node of project.ui.components) node.page = 'voiceSettings';
  project.ui.pages = {voiceSettings:{layout:'custom'}};
  const isolated = {...component('unbound_owner'),page:'voiceSettings' as const};
  project.ui.components.push(isolated,{...host(project,source),id:'unbound_slider',objectId:isolated.id});
  const errors = () => validateProject(project).filter(issue => issue.severity === 'error' && issue.ui?.componentId === owner.id).map(issue => issue.message);
  const runtime = () => resolveUiControllerProject(project).project;
  const playing = runtime();
  assert.deepEqual(errors(),[]); assert.equal(host(playing,source).kind,'panel'); assert.equal(host(playing,'unbound_slider').kind,'panel');
  assert.equal(host(playing,actual).kind,'preference'); assert.equal(host(playing,actual).preferenceCharacterId,'lin');
  owner.scriptBehaviors![0].enabled = false;
  assert.equal(host(runtime(),actual).kind,'panel'); assert.deepEqual(errors(),[]);
  const slider = host(project,source); slider.controller = {version:1,routes:[]};
  assert.match(errors().join('；'),/controller.*独立条目行/u); delete slider.controller;
  host(project,actual).kind = 'panel'; delete host(project,actual).slider;
  assert.match(errors().join('；'),/已生成行中的指定组件缺失或类型已改变/u);
  slider.kind = 'panel'; delete slider.slider;
  assert.match(errors().join('；'),/行预制体的音量滑条缺失或类型已改变/u);
});

test('名单组件和独立玩家设置控件均可在普通页面管理角色音量', () => {
  const project = managedListFixture(), before = structuredClone(project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(project, before);
  const list = fixtureList(project, 'voice_host');
  const actual = host(project, list.items[0].row!.parts[list.slots.slider!]);
  project.ui.components.push({ ...actual, id: 'standalone_volume', preference: 'characterVolume', preferenceCharacterId: 'lin' });
  assert.ok(!validateProject(project).some(issue => issue.severity === 'error' && issue.ui?.componentId === 'standalone_volume' && issue.message.includes('玩家设置控件')));
});

test('条目先按稳定身份排序再定位，手调框和装饰不重建，删除单项不动相邻行', () => {
  const original = managedListFixture(), list = fixtureList(original,'voice_host'), [first,second] = list.items;
  const row = host(original, first.row!.rootId), textId = first.row!.parts[list.slots.label!];
  row.x += .14; host(original,textId).style!.textColor = '#ac717b';
  original.ui.components.push({...component('local_decoration'),parentId:row.id});
  const sorted = edit(original,'voice_host', next => next.items.reverse());
  const sortedList = fixtureList(sorted,'voice_host'); assert.deepEqual(sortedList.items.map(item => item.id), [second.id,first.id]);
  assert.equal(sortedList.items[1].row!.rootId,row.id); assert.equal(host(sorted,row.id).x,row.x); assert.equal(host(sorted,textId).style!.textColor,'#ac717b');
  assert.equal(host(sorted,'local_decoration').parentId,row.id); assert.equal(fixtureList(original,'voice_host').items[0].id,first.id);
  const removed = edit(sorted,'voice_host', next => { next.items = next.items.filter(item => item.id !== first.id); });
  assert.ok(!host(removed,row.id)); assert.equal(host(removed,'local_decoration').parentId,sortedList.viewportId); assert.ok(host(removed,second.row!.rootId));
});

test('行范本三方合并保留独立字段和子树，新增部件同批下发；删除未修改部件不留悬挂', () => {
  const original = managedListFixture(), list = fixtureList(original,'voice_host'), source = list.slots.label!, [first,second] = list.items;
  const firstLabel = first.row!.parts[source], secondLabel = second.row!.parts[source];
  const changed = mutateProject(original,draft => { host(draft,firstLabel).style!.fontSize = 33; host(draft,source).style!.fontSize = 25; host(draft,source).style!.textColor = '#aeaabb'; draft.ui.components.push({...component('source_decoration'),parentId:list.templateRootId}); });
  assert.equal(host(changed,firstLabel).style!.fontSize,33); assert.equal(host(changed,secondLabel).style!.fontSize,25); assert.equal(host(changed,firstLabel).style!.textColor,'#aeaabb'); assert.equal(host(original,firstLabel).style!.fontSize,21);
  const [firstAdded,secondAdded] = fixtureList(changed,'voice_host').items.map(item => item.row!.parts.source_decoration);
  assert.ok(firstAdded && secondAdded && firstAdded !== secondAdded);
  const removed = mutateProject(changed,draft => { draft.ui.components.push({...component('personal'),parentId:firstAdded}); draft.ui.components = draft.ui.components.filter(node => node.id !== 'source_decoration'); });
  assert.equal(host(removed,'personal').parentId,firstAdded); assert.ok(host(removed,firstAdded)); assert.ok(!host(removed,secondAdded));
  assert.equal(fixtureList(removed,'voice_host').items[0].row!.parts.source_decoration,undefined);
  assert.throws(() => mutateProject(original,draft => { host(draft,source).controller = { version:1, routes:[] }; }), /controller.*独立条目行/u);
  const unbound = mutateProject(original,draft => { draft.ui.components = draft.ui.components.filter(node => node.id !== source); });
  assert.match(managedUiListProblems(unbound,host(unbound),fixtureList(unbound,'voice_host'),unbound.ui.components).join('；'),/名称文字缺失/u);
});

test('库中纯外观预制体建立真实实例；替换源不丢已有条目/根，须由作者指定新目标', () => {
  const original = managedListFixture(), old = fixtureList(original,'voice_host'), root = component('row_template');
  const play = {...component('play_object'),parentId:root.id}, slider = {...component('slider_object'),parentId:root.id};
  const member = (id: string, kind: UiComponent['kind'], owner: UiComponent): UiComponent => ({...component(id), kind, objectRoot:undefined, objectId:owner.id, width:1, height:1});
  original.ui.prefabs = [{version:1,revision:1,id:'module',name:'定制行',rootId:root.id,components:[root,member('new_label','text',root),slider,member('new_slider','preference',slider),play,member('new_button','button',play)],graphs:[],animations:[],bindings:[],exposed:[]}];
  const changed = edit(original,'voice_host', (_next, tools) => tools.usePrefab(original.ui.prefabs![0]));
  const fresh = fixtureList(changed,'voice_host'), source = changed.ui.prefabInstances!.find(instance => instance.prefabId === 'module')!;
  assert.equal(source.rootId,old.templateRootId); assert.deepEqual(fresh.items.map(item => item.row!.rootId),old.items.map(item => item.row!.rootId)); assert.deepEqual(fresh.slots,{});
  const label = source.ids.new_label; assert.ok(fresh.items.every(item => item.row!.parts[label]));
  assert.match(managedUiListProblems(changed,host(changed),fresh,changed.ui.components).join('；'),/重新连接/u);
  const wired = edit(changed,'voice_host', next => { next.slots = {label,slider:source.ids.new_slider,activate:source.ids.new_button}; });
  assert.deepEqual(managedUiListProblems(wired,host(wired),fixtureList(wired,'voice_host'),wired.ui.components),[]);
  const customLabel = fixtureList(wired,'voice_host').items[0].row!.parts[label];
  const upgraded = mutateProject(wired, draft => { host(draft,customLabel).style = {fontSize:32}; const prefab = draft.ui.prefabs![0]; prefab.revision++; prefab.components.find(node => node.id === 'new_label')!.style = {fontSize:26,textColor:'#ffeedd'}; updateUiPrefabInstance(draft,source.id); });
  assert.equal(host(upgraded,customLabel).style!.fontSize,32); assert.equal(host(upgraded,customLabel).style!.textColor,'#ffeedd');
  const prior = structuredClone(wired);
  assert.throws(() => edit(wired,'voice_host',(_list,tools) => tools.usePrefab(wired.ui.prefabs![0])),/同步行预制体/u); assert.deepEqual(wired,prior);
});

test('卸载仅移除功能：有来源的角色滑条保留准确绑定，失效行停用，不删除占用的目标', () => {
  const original = managedListFixture(), list = fixtureList(original,'voice_host'), slider = list.items[0].row!.parts[list.slots.slider!], orphan = list.items[1].row!.parts[list.slots.slider!];
  const otherPage = mutateProject(original,draft => removeManagedUiList(draft,'ui:main','voice_host',mount(draft)));
  assert.notEqual(host(otherPage,slider).active,false); assert.notEqual(host(otherPage,slider).readOnly,true);
  assert.deepEqual([host(otherPage,slider).preference,host(otherPage,slider).preferenceCharacterId],['characterVolume','lin']);
  assert.doesNotThrow(() => projectSchema.parse(otherPage));
  for (const node of managedListDescendants(original.ui.components,'voice_host')) node.page = 'voiceSettings';
  original.characters = original.characters.filter(character => character.id !== 'yu');
  const sourceButton = list.items[0].row!.parts[list.slots.activate!]; host(original,sourceButton).action = 'preferences';
  const changed = mutateProject(original,draft => removeManagedUiList(draft,'ui:voiceSettings','voice_host',mount(draft)));
  assert.equal(changed.ui.components.length,original.ui.components.length); assert.equal(host(changed).scriptBehaviors,undefined);
  assert.deepEqual([host(changed,slider).preference,host(changed,slider).preferenceCharacterId],['characterVolume','lin']);
  assert.equal(host(changed,orphan).active,false); assert.equal(host(changed,orphan).readOnly,true); assert.equal(host(changed,sourceButton).action,'preferences');
  assert.equal(host(original,slider).preference,undefined); assert.equal(host(original,orphan).active,undefined); assert.equal(fixtureList(original,'voice_host'),list);
  host(original,list.items[0].row!.rootId).editor = {locked:true}; assert.throws(() => mutateProject(original,draft => removeManagedUiList(draft,'ui:voiceSettings','voice_host',mount(draft))),/请先解锁“林”/u);
});

test('大画廊按页复用真实格；单项独立外观仅替换自己的格，隔页旧点击不能作用于新项', () => {
  const project = createProject(), owner = component('collection'); let next = 0;
  project.ui.components.push(owner,...buildManagedUiList(project,owner,'gallery',Array.from({length:1800},(_,index) => ({id:`item_${index}`,variants:['green','gold']})),{rows:2,columns:2,makeId:prefix => `${prefix}_${++next}`}));
  const raw = fixtureList(project,'collection'); assert.equal(raw.cells.length,4); assert.ok(project.ui.components.length < 100);
  const changed = edit(project,'collection',(_list,tools) => tools.localize('item_4')); const list = fixtureList(changed,'collection');
  const indexed = managedListIndex(changed,changed.ui.components), spec = indexed.specs.get('collection')!, face = indexed.parts.get(list.cells[0].parts[list.slots.activate!])!, second = indexed.parts.get(list.items[4].row!.parts[list.slots.activate!])!;
  const unlocks = new Set(['green']), firstPage = { page:0 }, nextPage = { page:1 };
  assert.equal(managedListPresentation(spec,face,firstPage,unlocks).item?.id,'item_0'); assert.equal(managedListPresentation(spec,face,nextPage,unlocks).visible,false);
  assert.equal(managedListPresentation(spec,second,nextPage,unlocks).item?.id,'item_4'); assert.equal(managedListAction(spec,face,nextPage,'item_0',unlocks),nextPage);
  assert.equal(managedListAction(spec,second,nextPage,'item_4',unlocks).variant,'green');
  assert.equal(managedListPresentation(spec,second,nextPage,new Set()).enabled,false);
});

test('撤下原外观名单会写回分组差分、封面、解锁条件和曲目顺序；原快照保留完整挂载', () => {
  const project = managedListFixture(), gallery = fixtureList(project,'gallery_left'), music = fixtureList(project,'music_host');
  for (const node of managedListDescendants(project.ui.components,'gallery_left')) node.page = 'gallery';
  for (const node of managedListDescendants(project.ui.components,'music_host')) node.page = 'musicRoom';
  const widget = (id:string,kind:UiComponent['kind'],objectId:string):UiComponent => ({id,page:host(project,objectId).page,kind,text:'',x:0,y:0,width:1,height:1,objectId});
  const grid = widget('old_grid','galleryGrid','gallery_left'), tracks = widget('old_tracks','musicTrackList','music_host');
  grid.list = {galleryGroups:[{id:'first',name:'旧名称',assetIds:['jade','amber'],unlockWhen:{kind:'all',conditions:[]},variantUnlockWhen:{amber:{kind:'any',conditions:[]}}}]};
  tracks.list = {rows:2}; project.ui.components.push(grid,tracks); gallery.legacyWidgetId = grid.id; music.legacyWidgetId = tracks.id;
  gallery.items.reverse(); gallery.items[1].label = '新名称'; gallery.items[1].thumbnailAssetId = 'ink'; music.items[0].unlocked = undefined; music.items.unshift({id:'new',assetId:'bed'});
  const before = structuredClone(project), expected = galleryEntries(project,grid);
  const remove = (original:Project,id:string) => mutateProject(original,draft => removeManagedUiList(draft,'ui:'+host(draft,id).page,id,mount(draft,id)));
  const changed = remove(remove(project,'gallery_left'),'music_host');
  assert.deepEqual(galleryEntries(changed,host(changed,grid.id)),expected); assert.deepEqual(managedMusicCollectionAssetIds(changed,host(changed,tracks.id)),['bed','tone']);
  assert.equal(host(changed,tracks.id).list?.rows,2); assert.equal(host(changed,'gallery_left').scriptBehaviors,undefined); assert.deepEqual(project,before);
  const custom = structuredClone(before), nodes = managedListDescendants(custom.ui.components,'gallery_left'), ids = new Set(nodes.map(node => node.id));
  const presenter = {...component('presenter'),page:'custom' as const};
  custom.ui.components = custom.ui.components.filter(node => !ids.has(node.id)); for (const node of nodes) node.page = 'custom';
  custom.ui.customPages.push({id:'album',name:'相册',modal:true,components:[...nodes,presenter]});
  const customMount = nodes[0].scriptBehaviors![0].id;
  const detach = () => mutateProject(custom,draft => removeManagedUiList(draft,'album','gallery_left',customMount));
  assert.doesNotThrow(detach);
  presenter.scriptBehaviors = [{id:'present_album',graphId:'',event:'show',inputs:{},builtin:{type:'systemPresenter',version:1,fields:{role:'gallery'}}}];
  const detached = detach(), customGrid = detached.ui.customPages[0].components.find(node => node.id === grid.id)!;
  assert.deepEqual(galleryEntries(detached,customGrid),expected); assert.doesNotThrow(() => projectSchema.parse(detached));
  gallery.items[1].label = '长'.repeat(121); assert.throws(() => remove(project,'gallery_left'),/无法保存当前名单/u); assert.ok(fixtureList(project,'gallery_left').items.length);
});

test('原画廊与音乐名单停用只隐藏所关联的呈现；保留名单并独立遵守宿主激活状态', () => {
  for (const [hostId, page, kind] of [['gallery_left','gallery','galleryGrid'],['music_host','musicRoom','musicTrackList']] as const) {
    const project = managedListFixture(), owner = host(project,hostId), behavior = owner.scriptBehaviors![0], list = behavior.builtin!.list!;
    project.ui.components = managedListDescendants(project.ui.components,owner.id);
    for (const node of project.ui.components) node.page = page;
    project.ui.pages = { [page]: { layout:'custom' } };
    const widget: UiComponent = {id:'original_list',kind,page,objectId:owner.id,text:'',x:0,y:0,width:1,height:1};
    const caption: UiComponent = {...widget,id:'sibling_caption',kind:'text',text:'标题'};
    project.ui.components.push(widget,caption); list.legacyWidgetId = widget.id;
    const authored = structuredClone(list.items), entries = () => kind === 'galleryGrid' ? galleryEntries(project,widget).map(entry => entry.id) : managedMusicCollectionAssetIds(project,widget);
    const expected = kind === 'galleryGrid' ? ['first','second'] : ['tone'];
    const visibility = () => {
      const rows = previewUiLogic(project,project.ui.components,'ui:'+page).components;
      return [widget,caption].map(node => rows.find(row => row.component.id === node.id)!.visible);
    };
    assert.deepEqual(entries(),expected); assert.deepEqual(visibility(),[true,true]);
    behavior.enabled = false;
    assert.deepEqual(entries(),[]); assert.deepEqual(visibility(),[false,true]);
    const raw = project.ui.components.map(node => node.id === widget.id ? {...node,kind:'panel' as const} : node);
    assert.deepEqual([...managedListIndex(project,raw).disabledWidgets],[widget.id]);
    const screens = createScreens(project);
    const body = (id:string) => screens.split(`screen vn_components_${page}_component_${id}(`)[1].split('\nscreen ')[0];
    assert.match(body(widget.id),/^    if False and /m); assert.doesNotMatch(body(caption.id),/^    if False and /m);
    behavior.enabled = true; owner.active = false;
    assert.deepEqual(entries(),expected); assert.deepEqual(visibility(),[false,false]);
    owner.active = true;
    assert.deepEqual(visibility(),[true,true]); assert.deepEqual(list.items,authored);
  }
});

test('复制重映射模板、实际行、角色、差分与试听，但不重写列表私有条目键或同名显示文字', () => {
  const project = managedListFixture(), list = fixtureList(project,'voice_host'), first = list.items[0], slot = list.slots.slider!, actual = first.row!.parts[slot];
  const refs = collectReferences(project,projectShape); assert.ok(refs.some(ref => ref.kind === 'character' && ref.id === 'lin' && ref.path.includes('items')));
  const remapped = rewriteReferences(project, projectShape, ref => ref.kind === 'character' && ref.id === 'lin' ? 'new_lin' : ref.kind === 'component' && ref.id === slot ? 'new_slot' : ref.kind === 'component' && ref.id === actual ? 'new_target' : ref.kind === 'asset' && ref.id === 'jade' ? 'new_jade' : undefined);
  const copied = fixtureList(remapped,'voice_host'); assert.equal(copied.items[0].id,first.id); assert.equal(copied.items[0].characterId,'new_lin'); assert.equal(copied.slots.slider,'new_slot'); assert.equal(copied.items[0].row!.parts.new_slot,'new_target'); assert.deepEqual(fixtureList(remapped,'gallery_left').items[0].variants,['new_jade','amber']);
  project.characters = project.characters.filter(character => character.id !== 'lin'); const orphan = projectManagedVoiceSliders(project,project.ui.components).find(node => node.id === actual)!;
  assert.equal(orphan.preference,undefined); assert.match(managedUiListProblems(project,host(project),list,project.ui.components).join('；'),/角色缺失/u);
});

test('TS 交互预演：同页两画廊各自翻页、差分不泄露、按实例和条目标识拒绝陈旧事件', () => {
  const project = managedListFixture(), left = fixtureList(project,'gallery_left'), right = fixtureList(project,'gallery_right');
  const action = (id: string, item?: string, instance = 1): UiPreviewEvent => ({kind:'click',componentId:id,pageInstance:instance,listItemId:item});
  const preview = (events: UiPreviewEvent[]) => previewUiLogic(project,project.ui.components,'ui:main',{},events,{galleryUnlocks:['jade']});
  const original = structuredClone(project), leftImage = left.cells[0].parts[left.slots.image!], rightButton = right.cells[0].parts[right.slots.activate!];
  const events = [action(left.chrome.nextPage!),action(left.cells[0].parts[left.slots.activate!],'first'),action(rightButton,'first',99)];
  const state = preview(events); assert.equal(state.layers[0].managedItems[leftImage],'second'); assert.equal(state.layers[0].managedItems[rightButton],'first');
  assert.equal(state.components.find(row => row.component.id === leftImage)!.component.assetId,'ink');
  const detail = preview([...events,action(rightButton,'first')]); assert.equal(detail.components.find(row => row.component.id === right.chrome.viewerImage)!.component.assetId,'jade');
  assert.equal(detail.components.find(row => row.component.id === right.chrome.nextImage)!.state,'disabled'); assert.deepEqual(project,original);
});

test('TS 交互预演：专用角色偏好与试听按实例归属，未来播放可读调整后的值', () => {
  const project = managedListFixture(), voice = fixtureList(project,'voice_host'), row = voice.items[0].row!, slider = row.parts[voice.slots.slider!], button = row.parts[voice.slots.activate!];
  const before = previewUiLogic(project,project.ui.components,'ui:main',{},[]);
  const events: UiPreviewEvent[] = [{kind:'control',componentId:slider,pageInstance:1,listItemId:'first',value:.36},{kind:'click',componentId:button,listItemId:'first',pageInstance:1},{kind:'control',componentId:slider,pageInstance:1,listItemId:'first',value:.61},{kind:'control',componentId:slider,pageInstance:1,listItemId:'second',value:.85},{kind:'control',componentId:slider,pageInstance:99,listItemId:'first',value:.89}];
  const state = previewUiLogic(project,project.ui.components,'ui:main',{},events);
  assert.equal(state.characterVolumes?.lin,.61); assert.equal(state.characterVolumes?.yu,before.characterVolumes?.yu); assert.equal(state.voice.playback?.entryId,'first'); assert.equal(state.voice.playback?.characterGain,.61); assert.equal(project.playerDefaults,undefined);
});

test('试听归还原位置，但不能覆盖后来重新播放的同一首歌', () => {
  const audio = createAudioSourcePlayback(), setting = {version:1 as const,assetId:'page_music',mixer:'music' as const,autoplay:false,background:true as const,loop:true,volume:.7,fadeIn:0,fadeOut:0};
  const playing = audio.play('bed','game',setting,0); audio.report({...playing,status:'started'},0); const held = audio.holdBackground(2);
  assert.equal(audio.events.at(-1)?.id,undefined); held.release(4);
  assert.equal(audio.events.at(-1)?.id,'page_music'); assert.equal(audio.events.at(-1)?.offset,2000);
  const next = audio.holdBackground(5); audio.play('bed','game',setting,6,{restart:true}); const count = audio.events.length;
  assert.equal(next.active(),false); next.release(7); assert.equal(audio.events.length,count);
});
