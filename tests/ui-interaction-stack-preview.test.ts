import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { interactionBlueprintPins } from '../src/core/blueprint-interaction';
import { createProject, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../src/core/model';
import { createUiActionModule } from '../src/core/ui-action-module';
import { uiClickLiteral } from '../src/core/ui-click-steps-authoring';
import type { UiClickPlan, UiClickStep } from '../src/core/ui-interaction-stack-schema';
import { uiGeometryContains } from '../src/core/ui-layout';
import { ensureUiPageEvent } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { uiRepeatPreviewRows } from '../src/core/ui-repeat-preview';
import type { UiValueStack } from '../src/core/ui-value-stack-schema';

const click = (componentId:string, pageInstance?:number): UiPreviewEvent => ({kind:'click', componentId, pageInstance});
const tick = (seconds:number): UiPreviewEvent => ({kind:'advance',seconds});
const output = (stepId:string, outputId:string, type:UiValueStack['type'] = 'string'): UiValueStack => ({version:1, type, base:{kind:'stepOutput',stepId,outputId}});
const makeButton = (id:string, page:UiComponent['page'], top:number): UiComponent => ({id, page, kind:'button', x:.2, y:top, width:.4, height:.12, text:id});

function fixture() {
  const project = createProject('交互步骤预演');
  project.ui.instances = []; project.ui.activeInstanceId = undefined;
  const button = makeButton('ask', 'main', .3), buy = makeButton('buy', 'custom', .2), later = makeButton('later', 'custom', .4), cancel = makeButton('dismiss', 'custom', .6);
  button.action = 'quit'; cancel.action = 'confirmNo';
  project.ui.pages = { main:{layout:'custom'}, save:{layout:'custom'} }; project.ui.components = [button];
  project.ui.customPages = [{id:'offer', name:'选择处理方式', modal:true, opening:{...uiPageOpeningPresets.dialog.value}, components:[buy,later,cancel]}];
  project.ui.pageInterfaces = {offer:{version:1, inputs:[{id:'price',name:'价格',direction:'input',dataType:'number',required:true}],
    outputs:[{id:'receipt',name:'回执',direction:'output',dataType:'string',required:false,defaultValue:'没有回执'}],
    dialogActions:[{id:'purchase',label:'购买',role:'accept'},{id:'reserve',label:'保留',role:'other'},{id:'leave',label:'离开',role:'cancel'}]}};
  project.variables.push({id:'result_text',name:'处理结果',type:'string',initial:'未选择',persistent:false}, {id:'next_value',name:'累计',type:'number',initial:0,persistent:false}, {id:'shown',name:'显示原始按钮',type:'boolean',initial:true,persistent:false});
  const plan = (id:string, steps:UiClickStep[], target?:UiComponent) => {
    const definition: UiClickPlan = {version:1,id,name:id,steps}; (project.ui.clickPlans ??= []).push(definition);
    if (target) target.scriptBehaviors = [{id:'mount_' + id, graphId:'',event:'click',inputs:{},builtin:{type:'clickSteps',version:1,fields:{plan:id}}}];
    return definition;
  };
  plan('pay', [{id:'pick',kind:'finishDialog',actionId:'purchase',outputs:{receipt:uiClickLiteral('string','交易完成')}}], buy);
  plan('reserve_offer', [{id:'pick',kind:'finishDialog',actionId:'reserve',outputs:{receipt:uiClickLiteral('string','已保留')}}], later);
  const dialog = (): Extract<UiClickStep,{kind:'dialog'}> => ({id:'prompt',kind:'dialog',pageId:'offer',inputs:{price:uiClickLiteral('number',17)}});
  const setResult = (id:string, value:UiValueStack): UiClickStep => ({id,kind:'setVariable',variableId:'result_text',value});
  const view = (events:UiPreviewEvent[] = [], pageId = 'ui:main') => previewUiLogic(project, project.ui.components, pageId, {}, events, {host:'title',timed:true,trace:true});
  return {project,button,buy,later,cancel,plan,dialog,setResult,view};
}

const wire = (graph:BlueprintGraph, from:BlueprintNode, fromPinId:string, to:BlueprintNode, toPinId:string) => graph.links.push({id:'wire_'+graph.links.length,fromNodeId:from.id,fromPinId,toNodeId:to.id,toPinId});

test('多结果弹窗只得到声明的输入；其他结果分支可读自己的回执，取消不用伪造 confirmed', () => {
  const {project,button,buy,later,cancel,plan,dialog,setResult,view} = fixture();
  const request = dialog(); request.branches = ['purchase','reserve','leave'].map(value => ({value,steps:[setResult('write_'+value,output('prompt','receipt'))]}));
  plan('ask_first', [request,{id:'count',kind:'setVariable',variableId:'next_value',value:uiClickLiteral('number',1)}], button);
  const open = view([click(button.id)]), top = open.layers.at(-1)!;
  assert.deepEqual(top.inputs,{price:17}); assert.equal(top.message,undefined); assert.equal(open.clickPlanSessions[0].instance,open.layers[0].instance);
  assert.equal(open.clickPlanSessions[0].frames[0].cursor,1);
  assert.deepEqual(JSON.parse(JSON.stringify(open.clickPlanSessions)), open.clickPlanSessions);
  const before = structuredClone(project);
  for (const [source,id,receipt,reason] of [[buy,'purchase','交易完成','completed'],[later,'reserve','已保留','completed'],[cancel,'leave','没有回执','cancelled']] as const) {
    const result = view([click(button.id),click(source.id,top.instance),click(source.id,top.instance)]);
    assert.deepEqual(result.pageResults.map(row => [row.actionId,row.result,row.reason,row.outputs]),[[id,source === cancel ? '取消' : '',reason,{receipt}]]);
    assert.equal(result.variables.result_text,receipt); assert.equal(result.variables.next_value,1); assert.equal(result.closed,false); assert.equal(result.incomplete,false);
    assert.equal(result.clickPlanSessions.length,0);
  }
  assert.deepEqual(project,before);
});

test('直线只接受放行结果；来源按钮隐藏后再次显示或退场重复输入都不能恢复旧步骤', () => {
  const {project,button,buy,later,plan,dialog,setResult,view} = fixture();
  button.propertyControls = {visible:{mode:'follow',stack:{version:1,type:'boolean',base:{kind:'variable',variableId:'shown'}}}};
  plan('guard', [dialog(),setResult('record',output('prompt','receipt'))], button);
  assert.equal(view([click(button.id),click(later.id)]).variables.result_text,'未选择');
  const opened = [click(button.id)], token = view(opened).layers.at(-1)!.instance;
  const hide:UiPreviewEvent = {kind:'parameter',id:'shown',value:false}, show:UiPreviewEvent = {kind:'parameter',id:'shown',value:true};
  const replaced = view([...opened,hide,show,click(button.id),click(buy.id,token)]);
  assert.notEqual(replaced.layers.at(-1)!.instance,token); assert.equal(replaced.pageResults[0].reason,'parentClosed'); assert.equal(replaced.variables.result_text,'未选择');
  project.ui.customPages[0].dialogMotion = {preset:'fade',duration:.25};
  const exiting = [...opened,tick(.1),click(buy.id),click(buy.id)], pending = view(exiting);
  assert.equal(pending.variables.result_text,'未选择'); assert.equal(pending.layers.at(-1)?.interactive,false);
  const finished = view([...exiting,tick(.3)]);
  assert.equal(finished.variables.result_text,'交易完成'); assert.equal(finished.pageResults.length,1);
});

test('蓝图调用预设接回类型化输出，动作模块的布尔放行分开处理，执行后不保留临时组件挂载', () => {
  const {project,button,plan,view} = fixture();
  const moduleId = createUiActionModule(project,'script'), module = project.blueprints.find(graph => graph.id === moduleId)!;
  const nested = plan('public_stack',[{id:'action',kind:'module',graphId:moduleId}]); nested.reusable = true;
  nested.outputs = [{id:'allowed',name:'允许',type:'boolean',value:output('action','result','boolean')}];
  const graph = createBlueprintGraph('function','执行步骤'), entry = graph.nodes[0]; graph.id = 'caller';
  const call = blueprintNodeDefaults('runClickPlan'), completed = blueprintNodeDefaults('setVariable'), aborted = blueprintNodeDefaults('setVariable');
  call.properties.planId = nested.id; call.pins = interactionBlueprintPins(call,project,graph)!;
  completed.properties = {variableId:'shown'}; aborted.properties = {variableId:'result_text',value:'已中止'};
  graph.nodes.push(call,completed,aborted); wire(graph,entry,'exec',call,'exec_in'); wire(graph,call,'exec_out',completed,'exec_in'); wire(graph,call,'out_allowed',completed,'value'); wire(graph,call,'aborted',aborted,'exec_in');
  project.blueprints.push(graph); button.action = 'blueprint'; button.blueprintId = graph.id;
  project.variables.find(variable => variable.id === 'shown')!.initial = false;
  const success = view([click(button.id)]);
  assert.equal(success.variables.shown,true); assert.equal(success.variables.result_text,'未选择'); assert.equal(success.incomplete,false);
  assert.deepEqual(success.componentRuntime.instances,{});
  module.script!.source = module.script!.source.replace('return true','return false');
  const denied = view([click(button.id)]);
  assert.equal(denied.variables.shown,false); assert.equal(denied.variables.result_text,'已中止'); assert.equal(denied.incomplete,false);
  assert.deepEqual(denied.componentRuntime.instances,{});
});

test('蓝图数据弹窗产生稳定动作和输出；错误实例不能越权提交，不在场的分支无伪默认值', () => {
  const {project,button,buy,view} = fixture();
  const graph = createBlueprintGraph('function','选择'), open = blueprintNodeDefaults('openDataDialog'), write = blueprintNodeDefaults('setVariable');
  open.properties = {pageId:'offer',arg_price:0}; open.pins = interactionBlueprintPins(open,project,graph)!;
  write.properties = {variableId:'result_text'}; graph.nodes.push(open,write); wire(graph,graph.nodes[0],'exec',open,'exec_in'); wire(graph,open,'exec_out',write,'exec_in'); wire(graph,open,'actionId',write,'value');
  button.action = 'blueprint'; button.blueprintId = graph.id; project.blueprints.push(graph);
  const shown = view([click(button.id)]); assert.deepEqual(shown.layers.at(-1)?.inputs,{price:0});
  const result = view([click(button.id),click(buy.id)]); assert.equal(result.variables.result_text,'purchase'); assert.equal(result.incomplete,false);
  open.type = 'finishDataDialog'; open.properties = {pageId:'offer',actionId:'purchase'}; open.pins = interactionBlueprintPins(open,project,graph)!;
  const invalid = view([click(button.id)]); assert.equal(invalid.pageResults.length,0); assert.equal(invalid.incomplete,true); assert.equal(invalid.variables.result_text,'未选择');
});

test('预设在动态布局底值上叠加，同一帧的可见几何、命中和来源参数一致', () => {
  const {project,button,plan,view} = fixture();
  project.variables.push({id:'offset',name:'偏移',type:'number',initial:.05,persistent:false});
  button.propertyControls = {x:{mode:'follow',stack:{version:1,type:'number',base:{kind:'variable',variableId:'offset'},modifiers:[{id:'move',kind:'number',operation:'add',value:.1}]}}};
  project.ui.animationPresets = [{id:'move_clip',name:'相对位移',duration:1,tracks:[{property:'x',keys:[{time:1,value:.2,easing:'linear'}]}]}];
  const motion: Extract<UiClickStep,{kind:'animation'}> = {id:'travel',kind:'animation',presetId:'move_clip'};
  plan('move_it',[motion, {id:'done',kind:'setVariable',variableId:'next_value',value:uiClickLiteral('number',1)}],button);
  const point = (x:number) => ({x:x*project.width,y:(button.y+.02)*project.height});
  for (const wait of [true,false]) {
    motion.wait = wait;
    const events = [click(button.id),tick(.5)];
    if (wait) events.push(click(button.id));
    const middle = view(events), row = middle.components.find(row => row.component.id === button.id)!;
    assert.ok(Math.abs(row.component.x-.25)<1e-8); assert.equal(middle.variables.offset,.05); assert.equal(middle.variables.next_value,wait ? 0 : 1);
    assert.ok(uiGeometryContains(row.geometry!,point(.27))); assert.equal(uiGeometryContains(row.geometry!,point(.16)),false);
    const resumed = view([...events,{kind:'parameter',id:'offset',value:.2},tick(.51)]), finalRow = resumed.components.find(row => row.component.id === button.id)!;
    assert.ok(Math.abs(finalRow.component.x-.5)<1e-8); assert.equal(resumed.variables.offset,.2);
    assert.ok(uiGeometryContains(finalRow.geometry!,point(.52))); assert.equal(uiGeometryContains(finalRow.geometry!,point(.27)),false);
    assert.equal(resumed.variables.next_value,1); assert.equal(resumed.clickFeedback.length,1); assert.equal(resumed.incomplete,false);
  }
});

test('系统路由把槽位上下文传给无 message 的页面，取消和无效参数均不触发读档', () => {
  const {project,buy,cancel,view} = fixture();
  project.ui.pageInterfaces!.offer.inputs.push({id:'address',name:'槽位地址',direction:'input',dataType:'string',required:false});
  const address: UiValueStack = {version:1,type:'string',base:{kind:'template',parts:[{kind:'system',field:'slot'},' / ',{kind:'system',field:'slotName'},' / ',{kind:'system',field:'slotPage'}]}};
  project.ui.confirmation = {routes:{loadSave:{pageId:'offer',acceptActionId:'purchase',inputs:{address,price:{version:1,type:'number',base:{kind:'system',field:'slotIndex'}}}}}};
  const load: UiPreviewEvent = {kind:'saveSample',pageInstance:1,action:'loadSave'};
  const active = view([load],'ui:save'); assert.deepEqual(active.layers.at(-1)?.inputs,{price:1,address:'1-1 / 1 / 1'});
  assert.match(view([load,click(buy.id)],'ui:save').layers[0].repeatNotice ?? '',/读取/);
  assert.equal(view([load,click(cancel.id)],'ui:save').layers[0].repeatNotice,undefined);
  project.ui.confirmation.routes!.loadSave!.inputs!.price = {version:1,type:'number',base:{kind:'system',field:'slotTitle'}};
  const invalid = view([load],'ui:save'); assert.equal(invalid.pageId,'ui:save'); assert.equal(invalid.layers[0].repeatNotice,undefined); assert.equal(invalid.incomplete,true);
});

test('旧的执行前确认仍先于点击步骤；原按钮隐藏后重显不能用旧确认答复放行，旧主动作不再控制可用性', () => {
  const {project,button,plan,setResult,view} = fixture();
  project.ui.disabledPages = ['preferences']; button.action = 'preferences';
  button.confirmBeforeClick = {inputs:{message:'要继续吗？'}};
  button.propertyControls = {visible:{mode:'follow',stack:{version:1,type:'boolean',base:{kind:'variable',variableId:'shown'}}}};
  plan('after_confirm',[setResult('record',uiClickLiteral('string','已继续'))],button);
  const events = [click(button.id)], first = view(events).layers.at(-1)!;
  assert.equal(first.pageId,'ui:messageBox'); assert.equal(first.message,'要继续吗？');
  const change: UiPreviewEvent[] = [{kind:'parameter',id:'shown',value:false},{kind:'parameter',id:'shown',value:true}];
  const answer = (requestId:number): UiPreviewEvent => ({kind:'confirm',requestId,value:true});
  const stale = view([...events,...change,click(button.id),answer(first.instance)]), current = stale.layers.at(-1)!;
  assert.equal(current.pageId,first.pageId); assert.notEqual(current.instance,first.instance);
  assert.equal(stale.variables.result_text,'未选择'); assert.equal(stale.pageResults[0]?.reason,'parentClosed');
  const accepted = view([...events,...change,click(button.id),answer(first.instance),answer(current.instance),answer(current.instance)]);
  assert.equal(accepted.variables.result_text,'已继续'); assert.equal(accepted.pageId,'ui:main'); assert.equal(accepted.incomplete,false);
});

test('蓝图省略弹窗页时按引脚契约选择默认页；等待中原按钮失效不会运行蓝图的后续节点', () => {
  const {project,button,view} = fixture();
  const graph = createBlueprintGraph('function','默认弹窗'), dialog = blueprintNodeDefaults('openDataDialog'), write = blueprintNodeDefaults('setVariable');
  dialog.properties = {arg_message:'请选择'}; dialog.pins = interactionBlueprintPins(dialog,project,graph)!;
  write.properties = {variableId:'result_text'}; graph.nodes.push(dialog,write);
  wire(graph,graph.nodes[0],'exec',dialog,'exec_in'); wire(graph,dialog,'exec_out',write,'exec_in'); wire(graph,dialog,'actionId',write,'value');
  project.blueprints.push(graph); button.action = 'blueprint'; button.blueprintId = graph.id; button.enabledWhen = {kind:'compare',variableId:'shown',operator:'eq',value:true};
  const events = [click(button.id)], first = view(events).layers.at(-1)!;
  assert.equal(first.pageId,'ui:messageBox'); assert.equal(first.message,'请选择');
  const answer:UiPreviewEvent = {kind:'confirm',requestId:first.instance,value:true};
  assert.equal(view([...events,answer]).variables.result_text,'confirm');
  const stale = view([...events,{kind:'parameter',id:'shown',value:false},{kind:'parameter',id:'shown',value:true},answer]);
  assert.equal(stale.variables.result_text,'未选择'); assert.equal(stale.pageResults.length,1); assert.equal(stale.pageResults[0].reason,'parentClosed');
  const next = view([...events,{kind:'parameter',id:'shown',value:false},{kind:'parameter',id:'shown',value:true},click(button.id)]);
  assert.equal(next.pageId,first.pageId); assert.notEqual(next.layers.at(-1)?.instance,first.instance);
});

test('蓝图动作模块的真实布尔结果决定是否继续；未返回放行值时不借用默认值或泄漏临时实例', () => {
  const {project,button,plan,setResult,view} = fixture();
  const id = createUiActionModule(project,'blueprint'), graph = project.blueprints.find(candidate => candidate.id === id)!;
  const pass = graph.nodes.find(node => node.type === 'setOutput')!;
  plan('action_chain',[{id:'module_step',kind:'module',graphId:id},{id:'echo',kind:'setVariable',variableId:'shown',value:output('module_step','allow','boolean')},setResult('write',uiClickLiteral('string','已放行'))],button);
  const success = view([click(button.id)]); assert.equal(success.variables.result_text,'已放行'); assert.equal(success.incomplete,false); assert.deepEqual(success.componentRuntime.instances,{});
  pass.properties.value = false;
  const stopped = view([click(button.id)]); assert.equal(stopped.variables.result_text,'未选择'); assert.equal(stopped.incomplete,false); assert.deepEqual(stopped.componentRuntime.instances,{});
  graph.links = graph.links.filter(link => link.toNodeId !== pass.id);
  const missing = view([click(button.id)]); assert.equal(missing.variables.result_text,'未选择'); assert.equal(missing.incomplete,true); assert.deepEqual(missing.componentRuntime.instances,{});
});

test('数据弹窗自身收到 closeRequested：退场结束才恢复原步骤，否决后不提交动作或回执', () => {
  for (const veto of [false,true]) {
    const {project,button,buy,plan,dialog,setResult,view} = fixture();
    plan('wait_then_record',[dialog(),setResult('record',output('prompt','receipt'))],button);
    const {graph,node} = ensureUiPageEvent(project,'offer','处理方式','closeRequested'), animate = blueprintNodeDefaults('playUiAnimationPreset');
    animate.properties = {componentId:buy.id,presetId:'builtin_fade_out',duration:.4,wait:true};
    graph.nodes.push(animate); wire(graph,node,'exec',animate,'exec_in');
    if (veto) {
      const prevent = blueprintNodeDefaults('preventPageClose'); prevent.properties = {pageId:'offer'};
      graph.nodes.push(prevent); wire(graph,animate,'exec_out',prevent,'exec_in');
    }
    const events = [click(button.id),click(buy.id),tick(.2),click(buy.id)], pending = view(events);
    assert.equal(pending.variables.result_text,'未选择'); assert.equal(pending.layers.at(-1)?.interactive,false);
    const resolved = view([...events,tick(.3)]);
    assert.equal(resolved.incomplete,false); assert.equal(resolved.pageResults.length,veto ? 0 : 1);
    assert.equal(resolved.pageId,veto ? 'offer' : 'ui:main'); assert.equal(resolved.variables.result_text,veto ? '未选择' : '交易完成');
    if (veto) { assert.equal(resolved.layers.at(-1)?.interactive,true); assert.equal(resolved.layers.at(-1)?.outputs.receipt,'没有回执'); }
  }
});

test('同一弹窗两次嵌套时，重复行只组合自己的价格、页面状态与本条历史', () => {
  const {project,button,plan,dialog,view} = fixture(), popup = project.ui.customPages[0];
  const area: UiComponent = {...makeButton('history_area','custom',0),kind:'panel',width:.7,height:.65};
  const row: UiComponent = {...makeButton('history_row','custom',0),kind:'panel',parentId:area.id,repeat:{source:'history'}};
  const caption: UiComponent = {...makeButton('history_caption','custom',0),kind:'text',parentId:row.id,propertyControls:{text:{mode:'follow',stack:{version:1,type:'string',base:{kind:'template',parts:[
    {kind:'pageInput',pageId:popup.id,parameterId:'price'},' / ',{kind:'pageState',pageId:popup.id,variableId:'note'},' / ',{kind:'row',field:'historyDialogue'},
  ]}}}}};
  const mark = makeButton('mark','custom',.7), another = makeButton('another','custom',.85);
  const markGraph = createBlueprintGraph('function','标记当前弹窗'), write = blueprintNodeDefaults('setVariable');
  write.properties = {scope:'page',pageId:popup.id,variableId:'note',value:'已标记'};
  markGraph.nodes.push(write); wire(markGraph,markGraph.nodes[0],'exec',write,'exec_in'); project.blueprints.push(markGraph);
  mark.action = 'blueprint'; mark.blueprintId = markGraph.id;
  popup.components.push(area,row,caption,mark,another);
  project.ui.pageVariables = {[popup.id]:[{id:'note',name:'本页备注',type:'string',initial:'初始'}]};
  plan('outer_offer',[dialog()],button); plan('inner_offer',[{...dialog(),inputs:{price:uiClickLiteral('number',33)}}],another);
  const events = [click(button.id),click(mark.id),click(another.id)], shown = view(events), [outer,inner] = shown.layers.filter(layer => layer.pageId === popup.id);
  assert.equal(shown.incomplete,false); assert.notEqual(outer.instance,inner.instance);
  const history = shown.repeatPreview.history; assert.ok(history.length);
  for (const [layer,expected] of [[outer,'17 / 已标记'],[inner,'33 / 初始']] as const) {
    assert.equal(layer.repeatContext?.page?.instance,layer.instance);
    const drawn = uiRepeatPreviewRows(project,layer.repeatComponents!,row,history,shown.variables,640,400,60,undefined,undefined,layer.repeatContext);
    assert.deepEqual(drawn.rows.map(item => item.components.find(part => part.component.id === caption.id)?.component.text),history.map(record => `${expected} / ${record.values.historyDialogue}`));
  }
  const stale = view([...events,click(mark.id,outer.instance)]); assert.equal(stale.layers.at(-1)?.variables.note,'初始');
});

test('选项记录用同一页面实例读取动态来源；画面已禁用的选项不能从事件直接选中', () => {
  const {project} = fixture(), pageId = 'ui:choice';
  project.ui.pageInterfaces![pageId] = {version:1,inputs:[{id:'canpick',name:'允许选择',direction:'input',dataType:'boolean',required:true}],outputs:[]};
  const area:UiComponent = {...makeButton('choice_area','choice',0),kind:'panel',width:1,height:1};
  const row:UiComponent = {...makeButton('choice_row','choice',0),kind:'panel',parentId:area.id,repeat:{source:'choices'}};
  const button:UiComponent = {...makeButton('choose_row','choice',0),parentId:row.id,recordAction:'activate',propertyControls:{enabled:{mode:'follow',stack:{version:1,type:'boolean',base:{kind:'select',condition:{kind:'pageInput',pageId,parameterId:'canpick'},whenTrue:{kind:'row',field:'choiceEnabled'},whenFalse:{kind:'literal',value:false}}}}}};
  project.ui.components.push(area,row,button);
  project.nodes.push({kind:'choice',id:'choose',name:'选择',sceneId:project.scenes[0].id,x:0,y:0,prompt:'灵感',choices:[{id:'left',text:'左侧'}]});
  for (const canpick of [false,true]) {
    const view = (events:UiPreviewEvent[]) => previewUiLogic(project,[area,row,button],pageId,{},events,{host:'story',pageInputs:{canpick}});
    const events:UiPreviewEvent[] = [{kind:'choiceData',nodeId:'choose'}], base = view(events), layer = base.layers[0];
    assert.equal(base.incomplete,false);
    const record = base.repeatPreview.choices[0], drawn = uiRepeatPreviewRows(project,layer.repeatComponents!,row,[record],base.variables,640,400,60,undefined,undefined,layer.repeatContext);
    assert.equal(drawn.rows[0].components.find(part => part.component.id === button.id)?.state === 'disabled',!canpick);
    const selection = {kind:'record',componentId:button.id,pageInstance:layer.instance,generation:base.repeatPreview.choiceGeneration,recordKey:record.key} as const;
    assert.equal(view([...events,{...selection,pageInstance:layer.instance+1}]).repeatPreview.choiceSelection,undefined);
    assert.equal(view([...events,selection]).repeatPreview.choiceSelection?.key,canpick ? record.key : undefined);
  }
});
