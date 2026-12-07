import { z } from 'zod';
const slot=z.enum(['left','top','bottom','right']);
const dock=z.object({workspace:z.enum(['ui','timeline']),reset:z.boolean().optional(),sizes:z.object({left:z.number().min(12).max(30).optional(),right:z.number().min(15).max(32).optional(),top:z.number().min(35).max(85).optional()}).strict().optional(),swap:z.tuple([slot,slot]).optional()}).strict();
const blueprint=z.object({workspace:z.literal('blueprint'),reset:z.boolean().optional(),sizes:z.object({palette:z.number().min(140).max(500).optional(),properties:z.number().min(180).max(600).optional()}).strict().optional(),swap:z.boolean().optional()}).strict();
export const uiEventLayoutBounds={directoryMin:172,directoryMax:400,propertiesMin:199,propertiesMax:560,canvasMin:320,divider:6,rail:36} as const;
const uiEventSizes=z.object({directoryWidth:z.number().min(uiEventLayoutBounds.directoryMin).max(uiEventLayoutBounds.directoryMax),propertiesWidth:z.number().min(uiEventLayoutBounds.propertiesMin).max(uiEventLayoutBounds.propertiesMax)}).strict();
const uiEvent=z.object({workspace:z.literal('uiLogic'),reset:z.boolean().optional(),sizes:uiEventSizes.partial().optional(),propertiesCollapsed:z.boolean().optional(),directoryCollapsed:z.boolean().optional()}).strict();
export const editorLayoutSchema=z.union([dock,blueprint,uiEvent])
 .refine(v=>v.reset||v.sizes&&Object.keys(v.sizes).length>0||(v.workspace==='uiLogic'?v.propertiesCollapsed!==undefined||v.directoryCollapsed!==undefined:v.swap),'缺少布局调整内容。')
 .refine(v=>!v.reset||!v.sizes&&(v.workspace==='uiLogic'?v.propertiesCollapsed===undefined&&v.directoryCollapsed===undefined:!v.swap),'恢复默认布局不能同时指定调整。');
export type EditorLayoutAction=z.infer<typeof editorLayoutSchema>;
export const editorLayoutKeys={ui:'vns-ui-dock-v1',uiLogic:'vns-ui-logic-dock-v1',timeline:'vns-performance-dock-v1',blueprint:'vns-blueprint-panel-widths-v1'};
export const editorLayoutNames={ui:'界面',uiLogic:'界面事件图',timeline:'时间轴',blueprint:'蓝图'};
export const editorLayoutEvent='vns-editor-layout-change';
const uiPanel=z.enum(['hierarchy','canvas','settings','inspector']);
const timelinePanel=z.enum(['library','preview','timeline','inspector']);
const dimensions=z.object({left:z.number().min(12).max(30),right:z.number().min(15).max(32),top:z.number().min(35).max(85)});
const panelMap=<T extends z.ZodType<string>>(panel:T)=>z.object({left:panel,top:panel,bottom:panel,right:panel}).strict().refine(p=>new Set(Object.values(p)).size===4);
export const editorLayoutStateSchema=z.object({
 ui:dimensions.extend({panels:panelMap(uiPanel),inspectorCollapsed:z.boolean().optional()}).strict(),
 uiLogic:uiEventSizes.extend({propertiesCollapsed:z.boolean(),directoryCollapsed:z.boolean()}).strict(),
 timeline:dimensions.extend({panels:panelMap(timelinePanel),inspectorFullHeight:z.boolean().optional()}).strict(),
 blueprint:z.object({palette:z.number().min(140).max(500),properties:z.number().min(180).max(600),reversed:z.boolean()}).strict(),
}).strict();
export type EditorLayoutState=z.infer<typeof editorLayoutStateSchema>;
type LayoutReader=Pick<Storage,'getItem'>;
type LayoutWriter=Pick<Storage,'setItem'>;
type DockWorkspace='ui'|'timeline';
const inspectorLayoutVersion=3;
const eventSidebarVersion=2;
function storedLayout(storage:LayoutReader,key:string):unknown {try{return JSON.parse(storage.getItem(key)??'null');}catch{return null;}}
function dimension(value:unknown,fallback:number,min:number,max:number){return typeof value==='number'&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;}
export function defaultDockLayout<W extends DockWorkspace>(workspace:W,defaultTop?:number):EditorLayoutState[W]{
 const panels=workspace==='timeline'?{left:'library',top:'preview',bottom:'timeline',right:'inspector'}:{left:'hierarchy',top:'canvas',bottom:'settings',right:'inspector'};
 return {left:18,right:24,top:dimension(defaultTop,workspace==='timeline'?60:74,35,85),panels} as EditorLayoutState[W];
}
export function defaultUiEventLayout():EditorLayoutState['uiLogic']{return {directoryWidth:224,propertiesWidth:340,propertiesCollapsed:false,directoryCollapsed:false};}
function defaultBlueprintLayout():EditorLayoutState['blueprint']{return {palette:194,properties:280,reversed:false};}
export function readDockLayout<W extends DockWorkspace>(storage:LayoutReader,workspace:W,defaultTop?:number):EditorLayoutState[W]{
 const defaults=defaultDockLayout(workspace,defaultTop);
 const raw=storedLayout(storage,editorLayoutKeys[workspace]);
 const stored=raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
 const candidate=editorLayoutStateSchema.shape[workspace].shape.panels.safeParse(stored.panels);
 return {left:dimension(stored.left,defaults.left,12,30),right:dimension(stored.right,defaults.right,15,32),top:dimension(stored.top,defaults.top,35,85),panels:candidate.success?{...candidate.data}:{...defaults.panels},...(workspace==='timeline'&&stored.inspectorFullHeight===true?{inspectorFullHeight:true}:{}),...(workspace==='ui'&&stored.inspectorCollapsed===true?{inspectorCollapsed:true}:{})} as EditorLayoutState[W];
}
/** Read without writing. Mounting the workspace or an explicit layout change persists the migration. */
export function readUiEventLayout(storage:LayoutReader):EditorLayoutState['uiLogic']{
 const defaults=defaultUiEventLayout(),raw=storedLayout(storage,editorLayoutKeys.uiLogic);
 const stored=raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
 const {directoryMin,directoryMax,propertiesMin,propertiesMax}=uiEventLayoutBounds;
 if(stored.eventSidebarVersion===eventSidebarVersion)return {
  directoryWidth:dimension(stored.directoryWidth,defaults.directoryWidth,directoryMin,directoryMax),
  propertiesWidth:dimension(stored.propertiesWidth,defaults.propertiesWidth,propertiesMin,propertiesMax),
  propertiesCollapsed:typeof stored.propertiesCollapsed==='boolean'?stored.propertiesCollapsed:defaults.propertiesCollapsed,
  directoryCollapsed:typeof stored.directoryCollapsed==='boolean'?stored.directoryCollapsed:defaults.directoryCollapsed,
 };
 if(stored.eventSidebarVersion===1)return {
  ...defaults,
  propertiesWidth:dimension(stored.sidebarWidth,defaults.propertiesWidth,propertiesMin,propertiesMax),
  propertiesCollapsed:stored.sidebarCollapsed===true,
  directoryCollapsed:stored.sidebarCollapsed===true||stored.directoryCollapsed===true,
 };
 const candidate=panelMap(uiPanel).safeParse(stored.panels);
 if(!candidate.success)return defaults;
 const widthFor=(panel:'hierarchy'|'inspector',fallback:number,min:number,max:number)=>{
  const side=(['left','right'] as const).find(key=>candidate.data[key]===panel);
  if(!side||typeof stored[side]!=='number'||!Number.isFinite(stored[side]))return fallback;
  const percent=dimension(stored[side],24,side==='left'?12:15,side==='left'?30:32);
  return dimension(Math.round(percent*14.4),fallback,min,max);
 };
 return {...defaults,directoryWidth:widthFor('hierarchy',defaults.directoryWidth,directoryMin,directoryMax),propertiesWidth:widthFor('inspector',defaults.propertiesWidth,propertiesMin,propertiesMax)};
}
export function uiEventWorkspaceWidths(preferred:EditorLayoutState['uiLogic'],available:number){
 const {directoryMin,directoryMax,propertiesMin,propertiesMax,canvasMin,divider,rail}=uiEventLayoutBounds;
 const defaults=defaultUiEventLayout();
 const width=Number.isFinite(available)?Math.max(0,Math.floor(available)):0;
 const directory=dimension(preferred.directoryWidth,defaults.directoryWidth,directoryMin,directoryMax);
 const properties=dimension(preferred.propertiesWidth,defaults.propertiesWidth,propertiesMin,propertiesMax);
 const narrow=width<directoryMin+propertiesMin+2*divider+canvasMin;
 const railWidth=Math.min(rail,Math.floor(width/3));
 if(narrow)return {narrow,railWidth,directoryWidth:Math.min(directory,width-railWidth),propertiesWidth:Math.min(properties,width-railWidth),maxDirectoryWidth:directoryMax,maxPropertiesWidth:propertiesMax};
 const leftMin=preferred.directoryCollapsed?rail:directoryMin,rightMin=preferred.propertiesCollapsed?rail:propertiesMin;
 const leftExtra=preferred.directoryCollapsed?0:directory-directoryMin,rightExtra=preferred.propertiesCollapsed?0:properties-propertiesMin;
 const budget=width-canvasMin-(preferred.directoryCollapsed?0:divider)-(preferred.propertiesCollapsed?0:divider)-leftMin-rightMin;
 const ratio=Math.min(1,budget/Math.max(1,leftExtra+rightExtra));
 const directoryWidth=leftMin+Math.floor(leftExtra*ratio),propertiesWidth=rightMin+Math.floor(rightExtra*ratio);
 return {narrow,railWidth,directoryWidth,propertiesWidth,maxDirectoryWidth:Math.min(directoryMax,leftMin+budget-(propertiesWidth-rightMin)),maxPropertiesWidth:Math.min(propertiesMax,rightMin+budget-(directoryWidth-leftMin))};
}
export function readBlueprintLayout(storage:LayoutReader):EditorLayoutState['blueprint']{
 const defaults=defaultBlueprintLayout();
 const raw=storedLayout(storage,editorLayoutKeys.blueprint);
 const stored=raw&&typeof raw==='object'?raw as Record<string,unknown>:{};
 let reversed=defaults.reversed;
 if(stored.inspectorLayoutVersion===2||stored.inspectorLayoutVersion===inspectorLayoutVersion)try{const value=storage.getItem(editorLayoutKeys.blueprint+':reversed');if(value==='true'||value==='false')reversed=value==='true';}catch{}
 return {palette:dimension(stored.palette,defaults.palette,140,500),properties:dimension(stored.properties,defaults.properties,180,600),reversed};
}
export function writeDockLayout<W extends DockWorkspace>(storage:LayoutWriter,workspace:W,layout:EditorLayoutState[W],storageKey=editorLayoutKeys[workspace]):string{
 const state=editorLayoutStateSchema.shape[workspace].parse(layout);
 storage.setItem(storageKey,JSON.stringify(state));
 return storageKey;
}
export function writeUiEventLayout(storage:LayoutWriter,layout:EditorLayoutState['uiLogic']):string{
 const state=editorLayoutStateSchema.shape.uiLogic.parse(layout),key=editorLayoutKeys.uiLogic;
 storage.setItem(key,JSON.stringify({...state,eventSidebarVersion}));return key;
}
/** Keep the original width key and separate direction preference. */
export function writeBlueprintLayout(storage:LayoutWriter,layout:EditorLayoutState['blueprint']):string{
 const {palette,properties,reversed}=editorLayoutStateSchema.shape.blueprint.parse(layout),key=editorLayoutKeys.blueprint;
 storage.setItem(key,JSON.stringify({palette,properties,inspectorLayoutVersion}));storage.setItem(key+':reversed',String(reversed));
 return key;
}
/** Read only the four public layout preferences; never copy unrelated local storage. */
export function readEditorLayouts(storage:LayoutReader):EditorLayoutState{
 return {ui:readDockLayout(storage,'ui'),uiLogic:readUiEventLayout(storage),timeline:readDockLayout(storage,'timeline'),blueprint:readBlueprintLayout(storage)};
}
export function editorLayoutDescription(action:EditorLayoutAction){
 if(action.reset)return action.workspace==='uiLogic'?'恢复事件图目录与属性栏的宽度和展开状态':'恢复此工作区的默认尺寸和面板位置';
 const descriptions:string[]=[];
 if(action.workspace==='blueprint'){
  if(action.sizes?.palette!==undefined)descriptions.push(`节点库 ${action.sizes.palette} px`);
  if(action.sizes?.properties!==undefined)descriptions.push(`属性 ${action.sizes.properties} px`);
  if(action.swap)descriptions.push('交换左右侧栏');
 }else if(action.workspace==='uiLogic'){
  if(action.sizes?.directoryWidth!==undefined)descriptions.push(`目录宽度 ${action.sizes.directoryWidth} px`);
  if(action.sizes?.propertiesWidth!==undefined)descriptions.push(`属性宽度 ${action.sizes.propertiesWidth} px`);
  if(action.propertiesCollapsed!==undefined)descriptions.push(action.propertiesCollapsed?'收起属性栏':'展开属性栏');
  if(action.directoryCollapsed!==undefined)descriptions.push(action.directoryCollapsed?'收起目录':'展开目录');
 }else{
  const names={left:'左侧宽度',right:'右侧宽度',top:'中间上方高度'};
  for(const axis of ['left','right','top'] as const)if(action.sizes?.[axis]!==undefined)descriptions.push(`${names[axis]} ${action.sizes[axis]}%`);
  const slots={left:'左侧',right:'右侧',top:'中间上方',bottom:'中间下方'};
  if(action.swap)descriptions.push(`交换${slots[action.swap[0]]}与${slots[action.swap[1]]}`);
 }
 return descriptions.join('；');
}
export function editorLayoutLabel(action:EditorLayoutAction){return (action.reset?'恢复默认布局：':'调整布局：')+editorLayoutNames[action.workspace];}
export function updateEditorLayout(storage:Pick<Storage,'getItem'|'setItem'>,raw:EditorLayoutAction){
 const action=editorLayoutSchema.parse(raw);
 if(action.workspace==='blueprint'){
  const layout=action.reset?defaultBlueprintLayout():readBlueprintLayout(storage);
  Object.assign(layout,action.sizes);if(action.swap)layout.reversed=!layout.reversed;
  return writeBlueprintLayout(storage,layout);
 }
 if(action.workspace==='uiLogic'){
  const layout=action.reset?defaultUiEventLayout():readUiEventLayout(storage);
  Object.assign(layout,action.sizes);
  if(action.propertiesCollapsed!==undefined)layout.propertiesCollapsed=action.propertiesCollapsed;
  if(action.directoryCollapsed!==undefined)layout.directoryCollapsed=action.directoryCollapsed;
  return writeUiEventLayout(storage,layout);
 }
 const layout=action.reset?defaultDockLayout(action.workspace):readDockLayout(storage,action.workspace);
 Object.assign(layout,action.sizes);if(action.swap){const [a,b]=action.swap;[layout.panels[a],layout.panels[b]]=[layout.panels[b],layout.panels[a]];}
 return writeDockLayout(storage,action.workspace,layout);
}
