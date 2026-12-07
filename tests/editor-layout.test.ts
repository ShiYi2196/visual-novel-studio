import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultDockLayout, defaultUiEventLayout, editorLayoutDescription, editorLayoutSchema, updateEditorLayout, editorLayoutKeys, readBlueprintLayout, readDockLayout, readEditorLayouts, readUiEventLayout, editorLayoutStateSchema, uiEventWorkspaceWidths, writeBlueprintLayout, writeDockLayout, writeUiEventLayout } from '../src/core/editor-layout';
function memory(){const data=new Map<string,string>();return {data,getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value);}};}
test('界面属性栏收起保留宽度和换位，损坏偏好忽略，重置展开且不污染时间轴',()=>{
 const storage=memory(),layout=defaultDockLayout('ui');
 writeDockLayout(storage,'ui',{...layout,right:29,inspectorCollapsed:true});
 updateEditorLayout(storage,{workspace:'ui',swap:['top','right'],sizes:{left:22}});
 assert.deepEqual(readDockLayout(storage,'ui'),{...layout,left:22,right:29,inspectorCollapsed:true,panels:{...layout.panels,top:'inspector',right:'canvas'}});
 assert.equal('inspectorCollapsed' in readDockLayout(storage,'timeline'),false);
 updateEditorLayout(storage,{workspace:'ui',reset:true});assert.deepEqual(readDockLayout(storage,'ui'),layout);
 for(const invalid of ['true',1,null]){storage.setItem(editorLayoutKeys.ui,JSON.stringify({...layout,inspectorCollapsed:invalid}));assert.deepEqual(readDockLayout(storage,'ui'),layout);}
});
test('时间轴属性通高仅是本机布局，换位和改宽度不清除偏好，重置后恢复通栏',()=>{
 const storage=memory(),layout=defaultDockLayout('timeline');
 writeDockLayout(storage,'timeline',{...layout,inspectorFullHeight:true});
 updateEditorLayout(storage,{workspace:'timeline',swap:['left','right'],sizes:{right:28}});
 const changed=readEditorLayouts(storage);
 assert.equal(changed.timeline.inspectorFullHeight,true);assert.equal(changed.timeline.panels.left,'inspector');
 assert.equal(changed.timeline.right,28);assert.equal('inspectorFullHeight' in changed.ui,false);
 updateEditorLayout(storage,{workspace:'timeline',reset:true});assert.deepEqual(readEditorLayouts(storage).timeline,layout);
 storage.setItem(editorLayoutKeys.timeline,JSON.stringify({...layout,inspectorFullHeight:'yes'}));
 assert.deepEqual(readDockLayout(storage,'timeline'),layout);
});
test('layout changes retain other dimensions, swap panels and recover defaults without touching unrelated preferences',()=>{
 const storage=memory();storage.setItem('unrelated','kept');updateEditorLayout(storage,{workspace:'timeline',sizes:{left:25,top:80}});updateEditorLayout(storage,{workspace:'timeline',swap:['left','right']});let layout=JSON.parse(storage.getItem(editorLayoutKeys.timeline)!);assert.equal(layout.left,25);assert.equal(layout.right,24);assert.equal(layout.panels.right,'library');assert.equal(layout.top,80);
 updateEditorLayout(storage,{workspace:'timeline',reset:true});layout=JSON.parse(storage.getItem(editorLayoutKeys.timeline)!);assert.equal(layout.left,18);assert.equal(layout.panels.left,'library');assert.equal(storage.getItem('unrelated'),'kept');
 updateEditorLayout(storage,{workspace:'uiLogic',sizes:{propertiesWidth:400}});assert.equal(storage.getItem(editorLayoutKeys.ui),null);assert.equal(JSON.parse(storage.getItem(editorLayoutKeys.uiLogic)!).propertiesWidth,400);
 updateEditorLayout(storage,{workspace:'blueprint',sizes:{palette:350},swap:true});assert.equal(storage.getItem(editorLayoutKeys.blueprint+':reversed'),'true');updateEditorLayout(storage,{workspace:'blueprint',reset:true});assert.equal(storage.getItem(editorLayoutKeys.blueprint+':reversed'),'false');assert.equal(JSON.parse(storage.getItem(editorLayoutKeys.blueprint)!).palette,194);
});
test('invalid layout requests do not write preferences and corrupt stored layouts recover safely',()=>{
 const storage=memory();for(const raw of [{workspace:'timeline',sizes:{top:99}},{workspace:'ui',sizes:{}},{workspace:'blueprint',reset:true,swap:true},{workspace:'ui',swap:['left','missing']},{workspace:'unknown',reset:true}]){assert.equal(editorLayoutSchema.safeParse(raw).success,false);assert.throws(()=>updateEditorLayout(storage,raw as any));}assert.equal(storage.data.size,0);
 storage.setItem(editorLayoutKeys.ui,JSON.stringify({left:999,panels:{left:'unknown'}}));updateEditorLayout(storage,{workspace:'ui',sizes:{top:50}});const result=JSON.parse(storage.getItem(editorLayoutKeys.ui)!);assert.equal(result.left,30);assert.equal(result.top,50);assert.equal(result.panels.left,'hierarchy');
});


test('layout snapshots read only public preferences, normalize damage and refresh after changes',()=>{
 const storage=memory();storage.setItem('unrelated-secret','must-not-be-sent');
 storage.setItem(editorLayoutKeys.ui,JSON.stringify({left:100,top:50,panels:{left:'hierarchy'}}));
 storage.setItem(editorLayoutKeys.blueprint,'broken json');const before=[...storage.data];
 const initial=readEditorLayouts(storage);assert.equal(editorLayoutStateSchema.safeParse(initial).success,true);
 assert.equal(initial.ui.left,30);assert.equal(initial.ui.top,50);assert.equal(initial.ui.panels.left,'hierarchy');
 assert.equal(initial.blueprint.palette,194);assert.deepEqual([...storage.data],before);assert.ok(!JSON.stringify(initial).includes('must-not-be-sent'));
 updateEditorLayout(storage,{workspace:'timeline',swap:['top','bottom'],sizes:{top:50}});
 const next=readEditorLayouts(storage);assert.equal(next.timeline.panels.top,'timeline');assert.equal(next.timeline.top,50);assert.equal(initial.timeline.panels.top,'preview');
 assert.deepEqual(next.ui,initial.ui);
 const inaccessible=readEditorLayouts({getItem(){throw new Error('unavailable');}});assert.equal(inaccessible.timeline.top,60);
});

test('UI events have independent left directory and right properties and preserve other workspaces',()=>{
 const storage=memory();
 assert.deepEqual(readBlueprintLayout(storage),{palette:194,properties:280,reversed:false});
 assert.deepEqual(defaultUiEventLayout(),{directoryWidth:224,propertiesWidth:340,propertiesCollapsed:false,directoryCollapsed:false});
 assert.deepEqual(defaultDockLayout('ui'),{left:18,right:24,top:74,panels:{left:'hierarchy',top:'canvas',bottom:'settings',right:'inspector'}});
 assert.deepEqual(defaultDockLayout('timeline'),{left:18,right:24,top:60,panels:{left:'library',top:'preview',bottom:'timeline',right:'inspector'}});
 assert.deepEqual(readDockLayout(storage,'ui',60),defaultDockLayout('ui',60));
 assert.deepEqual(readUiEventLayout(storage),defaultUiEventLayout());assert.equal(storage.data.size,0);
 const first=defaultUiEventLayout();first.directoryCollapsed=true;
 assert.equal(defaultUiEventLayout().directoryCollapsed,false);
});

test('legacy blueprint widths preserve explicit directions while new layouts put properties on the right',()=>{
 for(const previous of ['true','false']){
  const storage=memory();storage.setItem(editorLayoutKeys.blueprint,JSON.stringify({palette:355,properties:412}));storage.setItem(editorLayoutKeys.blueprint+':reversed',previous);
  const before=[...storage.data],migrated=readBlueprintLayout(storage);
  assert.deepEqual(migrated,{palette:355,properties:412,reversed:false});assert.deepEqual([...storage.data],before);
  assert.equal(writeBlueprintLayout(storage,migrated),editorLayoutKeys.blueprint);
  assert.equal(JSON.parse(storage.getItem(editorLayoutKeys.blueprint)!).inspectorLayoutVersion,3);
  assert.deepEqual(readBlueprintLayout(storage),migrated);
  writeBlueprintLayout(storage,{...migrated,reversed:false});assert.equal(storage.getItem(editorLayoutKeys.blueprint+':reversed'),'false');assert.equal(readBlueprintLayout(storage).reversed,false);
  updateEditorLayout(storage,{workspace:'blueprint',sizes:{palette:400}});assert.deepEqual(readBlueprintLayout(storage),{palette:400,properties:412,reversed:false});
  updateEditorLayout(storage,{workspace:'blueprint',swap:true});assert.equal(readBlueprintLayout(storage).reversed,true);
  updateEditorLayout(storage,{workspace:'blueprint',reset:true});assert.deepEqual(readBlueprintLayout(storage),{palette:194,properties:280,reversed:false});
 }
});

test('legacy event docks migrate directory and inspector widths without writing on read',()=>{
 const storage=memory(),legacy={left:20,right:28,top:51,panels:{left:'hierarchy',top:'settings',bottom:'canvas',right:'inspector'}};
 storage.setItem(editorLayoutKeys.uiLogic,JSON.stringify(legacy));const before=[...storage.data];
 assert.deepEqual(readUiEventLayout(storage),{directoryWidth:288,propertiesWidth:403,propertiesCollapsed:false,directoryCollapsed:false});
 assert.deepEqual([...storage.data],before);
});

test('event layout preferences retain both fixed-side widths and migrate the previous single inspector sidebar',()=>{
 const storage=memory(),explicit={directoryWidth:300,propertiesWidth:420,propertiesCollapsed:true,directoryCollapsed:true};
 writeUiEventLayout(storage,explicit);assert.deepEqual(readUiEventLayout(storage),explicit);
 const raw=JSON.parse(storage.getItem(editorLayoutKeys.uiLogic)!);assert.equal(raw.eventSidebarVersion,2);
 updateEditorLayout(storage,{workspace:'uiLogic',directoryCollapsed:false,propertiesCollapsed:false});
 assert.deepEqual(readUiEventLayout(storage),{...explicit,directoryCollapsed:false,propertiesCollapsed:false});
 storage.setItem(editorLayoutKeys.uiLogic,JSON.stringify({eventSidebarVersion:1,sidebarWidth:500,sidebarCollapsed:true,directoryCollapsed:false}));
 assert.deepEqual(readUiEventLayout(storage),{directoryWidth:224,propertiesWidth:500,propertiesCollapsed:true,directoryCollapsed:true});
});

test('event layout actions reject obsolete side swaps, out-of-range sizes and conflicting resets',()=>{
 const storage=memory();storage.setItem(editorLayoutKeys.uiLogic,JSON.stringify({legacy:'kept'}));const before=[...storage.data];
 for(const raw of [
  {workspace:'uiLogic',swap:['left','right']},{workspace:'uiLogic',sizes:{right:30}},
  {workspace:'uiLogic',sizes:{}},{workspace:'uiLogic',sizes:{directoryWidth:500}},
  {workspace:'uiLogic',sizes:{propertiesWidth:150}},{workspace:'uiLogic',reset:true,directoryCollapsed:false},
  {workspace:'uiLogic',reset:true,sizes:{directoryWidth:360}},{workspace:'uiLogic',propertiesCollapsed:'false'},
 ]){
  assert.equal(editorLayoutSchema.safeParse(raw).success,false);assert.throws(()=>updateEditorLayout(storage,raw as any));assert.deepEqual([...storage.data],before);
 }
 const action={workspace:'uiLogic' as const,sizes:{directoryWidth:360,propertiesWidth:400},directoryCollapsed:false};
 assert.equal(editorLayoutSchema.safeParse(action).success,true);updateEditorLayout(storage,action);
 assert.equal(editorLayoutDescription(action),'目录宽度 360 px；属性宽度 400 px；展开目录');
 assert.equal(editorLayoutStateSchema.shape.uiLogic.safeParse({...defaultUiEventLayout(),right:20}).success,false);
});

test('event widths remain stable at desktop size and become right-side overlays in narrow windows',()=>{
 const storage=memory();writeUiEventLayout(storage,{...defaultUiEventLayout(),directoryWidth:320,propertiesWidth:400});
 const before=[...storage.data],layout=readUiEventLayout(storage);
 const desktop=uiEventWorkspaceWidths(layout,1440);
 assert.equal(desktop.narrow,false);assert.equal(desktop.directoryWidth,320);assert.equal(desktop.propertiesWidth,400);
 assert.equal(uiEventWorkspaceWidths(layout,500).narrow,true);
 assert.equal(uiEventWorkspaceWidths(layout,20).railWidth,6);
 const noSpace=uiEventWorkspaceWidths(layout,Number.NaN);assert.equal(noSpace.narrow,true);assert.equal(noSpace.directoryWidth,0);assert.equal(noSpace.propertiesWidth,0);
 assert.deepEqual([...storage.data],before);assert.equal(readUiEventLayout(storage).directoryWidth,320);assert.equal(readUiEventLayout(storage).propertiesWidth,400);
});

test('shared writers keep custom keys and migration metadata outside the public read-only state',()=>{
 const storage=memory(),customKey='custom-ui-animation-layout',custom=defaultDockLayout('ui',60);
 custom.left=23;assert.equal(writeDockLayout(storage,'ui',custom,customKey),customKey);assert.equal(storage.getItem(editorLayoutKeys.ui),null);
 assert.deepEqual(readDockLayout({getItem:()=>storage.getItem(customKey)},'ui',60),custom);
 const logic=defaultUiEventLayout();assert.equal(writeUiEventLayout(storage,logic),editorLayoutKeys.uiLogic);
 writeBlueprintLayout(storage,{palette:222,properties:333,reversed:false});const before=[...storage.data];
 const snapshot=readEditorLayouts({getItem:key=>storage.getItem(key)});
 assert.deepEqual(snapshot.uiLogic,logic);assert.equal(snapshot.blueprint.reversed,false);assert.equal(JSON.stringify(snapshot).includes('inspectorLayoutVersion'),false);assert.equal(JSON.stringify(snapshot).includes('eventSidebarVersion'),false);
 assert.equal(editorLayoutStateSchema.safeParse(snapshot).success,true);assert.deepEqual([...storage.data],before);
 const unavailable=readEditorLayouts({getItem(){throw new Error('storage unavailable');}});
 assert.deepEqual(unavailable.uiLogic,defaultUiEventLayout());assert.equal(unavailable.blueprint.reversed,false);
 const timeline=defaultDockLayout('timeline');writeDockLayout(storage,'timeline',timeline);assert.deepEqual(JSON.parse(storage.getItem(editorLayoutKeys.timeline)!),timeline);
 writeDockLayout(storage,'ui',defaultDockLayout('ui'));assert.deepEqual(JSON.parse(storage.getItem(editorLayoutKeys.ui)!),defaultDockLayout('ui'));
});
