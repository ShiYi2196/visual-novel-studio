import assert from 'node:assert/strict';
import test from 'node:test';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';
import { blueprintTransformPins } from '../src/core/blueprint-ui-transform';
import { buildUiConfirmationLayout } from '../src/core/ui-confirmation-layout';
import { confirmationMessageParameter } from '../src/core/ui-confirmation';
import { uiGeometryContains } from '../src/core/ui-layout';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiPageNodePins } from '../src/core/ui-page-interface';
import { uiPageOpeningPresets } from '../src/core/ui-page-opening';
import { previewAudioAt } from '../src/core/preview-audio';
import { dialogueIndicatorForTarget } from '../src/core/ui-page-media';
import type { PageValue } from '../src/core/model';

const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
const advance = (seconds: number): UiPreviewEvent => ({ kind: 'advance', seconds });
const set = (id: string, value: boolean): UiPreviewEvent => ({ kind: 'parameter', id, value });

function fixture() {
  const setup = createUiConfirmPreviewFixture(), { project, graph, prompt } = setup;
  const id = 'purchase', layout = buildUiConfirmationLayout({ pageId: id, colors: project.ui, makeId: role => 'purchase_' + role });
  project.ui.customPages.push({ id, name: '购买确认', modal: true, opening: uiPageOpeningPresets.dialog.value, components: layout.components });
  const page = project.ui.customPages.at(-1)!;
  const transform = { pageId: id, parameterId: 'pose' };
  layout.components.find(component => component.id === layout.windowRootId)!.transformInput = transform;
  (project.ui.pageInterfaces ??= {})[id] = { version: 1, inputs: [confirmationMessageParameter(),
    { id:'pose', name:'窗口变换', direction:'input', dataType:'uiTransform', required:false, defaultValue:{} },
    { id:'cancel', name:'取消文案', direction:'input', dataType:'string', required:false, defaultValue:'稍后' }],
    outputs: [{ id:'receipt', name:'回执', direction:'output', dataType:'string', required:false, defaultValue:'未写入' }] };
  prompt.properties.pageId = id; prompt.pins = uiPageNodePins(project, graph, prompt)!;
  const sample = (events: UiPreviewEvent[] = [], timed = false) => previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { timed });
  const standalone = (inputs: Record<string, PageValue>, canCancel = true, events: UiPreviewEvent[] = []) => previewUiLogic(project, page.components, id, {}, events, { pageInputs: inputs, confirmationCanCancel: canCancel });
  return { ...setup, id, layout, page, sample, standalone };
}

test('confirmation reads literal message, computes sparse transform and returns only completed custom outputs', () => {
  const { project, graph, prompt, add, addGraph, chain, link, layout, id, sample } = fixture();
  const make = add(graph, 'makeUiTransform', { fields:'x,scaleX,rotation,opacity', x:0, scaleX:.75, rotation:12, opacity:0 });
  make.pins = blueprintTransformPins(make); link(graph, make, 'result', prompt, 'arg_pose');
  const write = addGraph('设置回执'), output = add(write, 'setPageOutput', { pageId:id, parameterId:'receipt', value:'物品已交付' });
  output.pins = uiPageNodePins(project, write, output)!; chain(write, write.nodes[0], output);
  const yes = layout.components.find(component => component.id === layout.buttonIds.confirmYes)!;
  yes.events = { beforeClick: write.id };
  for (const branch of ['yes', 'no']) {
    const target = graph.nodes.find(node => node.id === graph.links.find(link => link.fromNodeId === prompt.id && link.fromPinId === branch)!.toNodeId)!;
    link(graph, prompt, 'out_receipt', target, 'value');
  }
  const before = structuredClone(project), open = sample([click('ask')]), layer = open.layers.at(-1)!;
  assert.equal(layer.pageId, id); assert.equal(layer.interactive, true); assert.equal(open.layers[0].interactive, false);
  assert.deepEqual(layer.inputs.pose, { x:0, scaleX:.75, rotation:12, opacity:0 });
  assert.equal(layer.components.find(row => row.component.id === layout.textId)!.component.text, open.variables.message);
  const window = layer.components.find(row => row.component.id === layout.windowRootId)!;
  assert.equal(window.component.style?.opacity, 0); assert.equal(window.component.layout?.scaleX, .75);
  assert.equal(window.component.layout?.rotation, 12); assert.equal(window.component.layout?.anchorX, .5);
  const geometry = layer.components.find(row => row.component.id === yes.id)!.geometry!;
  assert.ok(uiGeometryContains(geometry, { x:geometry.bounds.x + geometry.bounds.width / 2, y:geometry.bounds.y + geometry.bounds.height / 2 }));
  const accepted = sample([click('ask'), click(yes.id)]), cancelled = sample([click('ask'), click(layout.buttonIds.confirmNo!)]);
  assert.equal(accepted.variables.result, '物品已交付'); assert.deepEqual(accepted.pageResults.at(-1)?.outputs, {receipt:'物品已交付'});
  assert.equal(cancelled.variables.result, '未写入'); assert.equal(cancelled.pageResults.at(-1)?.reason, 'cancelled');
  assert.equal(accepted.incomplete, false); assert.deepEqual(project, before);
});

test('button guard delays the original action and honors modal backdrop, escape and locked timed exit', () => {
  const { project, page, id, layout, sample } = fixture();
  const button = project.ui.components.find(component => component.id === 'open_menu')!;
  button.confirmBeforeClick = { pageId:id, inputs:{message:'打开设置？'} };
  project.ui.confirmation = { cancelOnBackdrop:true, cancelOnEscape:false };
  page.dialogMotion = { preset:'scale', duration:.4, windowId:layout.windowRootId };
  const start = [click(button.id), advance(.2)], open = sample(start, true), layer = open.layers.at(-1)!;
  assert.equal(layer.message, '打开设置？'); assert.equal(layer.motionProgress, .75);
  const blocked = sample([...start, {kind:'key', key:'K_ESCAPE'}], true); assert.equal(blocked.pageId, id);
  const waiting = [...start, click(layout.buttonIds.confirmYes!), {kind:'confirm' as const, requestId:layer.instance, value:false}];
  assert.equal(sample(waiting,true).layers.at(-1)!.interactive, false);
  const done = sample([...waiting, advance(.4)], true); assert.equal(done.pageId, 'ui:preferences'); assert.equal(done.pageResults.filter(result => result.pageId === id).length, 1);
  const cancelled = sample([...start, {kind:'confirmBackdrop', requestId:layer.instance}, advance(.4)], true);
  assert.equal(cancelled.pageId,'ui:main'); assert.equal(cancelled.pageResults.at(-1)?.reason,'cancelled');
});

test('an absent cancel action or an empty bound caption hides the whole cancel object, not its neighbors', () => {
  const { id, layout, standalone } = fixture();
  layout.components.find(component => component.id === 'purchase_no_text')!.propertyControls = {
    text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'pageInput', pageId: id, parameterId: 'cancel' }, modifiers: [] } },
  };
  for (const result of [standalone({cancel:''}), standalone({cancel:'稍后'},false)]) {
    for (const id of ['purchase_no','purchase_no_image','purchase_no_text','purchase_no_click']) assert.equal(result.components.find(row=>row.component.id===id)?.visible,false,id);
    assert.equal(result.components.find(row=>row.component.id===layout.buttonIds.confirmYes)?.visible,true);
  }
  assert.equal(standalone({cancel:'稍后'}).components.find(row=>row.component.id==='purchase_no_image')?.visible,true);
  const disabled = layout.components.find(component => component.id === layout.buttonIds.confirmNo)!; disabled.active = false;
  const result = standalone({cancel:'稍后'}); assert.equal(result.components.find(row=>row.component.id==='purchase_no_image')?.visible,true);
  assert.equal(result.components.find(row=>row.component.id===disabled.id)?.visible,false);
});

test('source activity owns waiting callbacks but ordinary visibility does not stop their work', () => {
  const { project, id, layout, sample, addGraph, add, chain } = fixture();
  const source = project.ui.components.find(component => component.id === 'open_menu')!;
  project.variables.push({ id:'alive', name:'启用', type:'boolean', initial:true, persistent:false }, {id:'shown',name:'显示',type:'boolean',initial:true,persistent:false});
  source.propertyControls = {active:{mode:'follow',parameterId:'alive'},visible:{mode:'follow',parameterId:'shown'}};
  const wait = addGraph('等待后写入'), delay = add(wait,'delay',{seconds:.5}), write = add(wait,'setVariable',{variableId:'result',value:'已继续'});
  chain(wait,wait.nodes[0],delay,write); source.blueprintId = wait.id;
  assert.equal(sample([click(source.id),set('shown',false),advance(1)],true).variables.result,'已继续');
  assert.equal(sample([click(source.id),set('alive',false),set('alive',true),advance(1)],true).variables.result,'尚未返回');
  source.confirmBeforeClick = {pageId:id};
  const stale = sample([click(source.id),set('alive',false),set('alive',true),click(layout.buttonIds.confirmYes!),advance(1)],true);
  assert.equal(stale.variables.result,'尚未返回'); assert.equal(stale.pageResults.at(-1)?.reason,'parentClosed');
});

test('system route chooses its page, honors defaults and cannot navigate when cancelled', () => {
  const { project, sample, id, layout } = fixture();
  const button = project.ui.components.find(component=>component.id==='open_menu')!;
  button.action='quit'; delete button.blueprintId;
  project.ui.confirmation={routes:{quit:{enabled:true,pageId:id,message:'关闭作品？'}}};
  const open=sample([click(button.id)]); assert.equal(open.pageId,id); assert.equal(open.layers.at(-1)?.message,'关闭作品？');
  assert.equal(sample([click(button.id),click(layout.buttonIds.confirmNo!)]).closed,false);
  assert.equal(sample([click(button.id),click(layout.buttonIds.confirmYes!)]).closed,true);
  project.ui.confirmation.routes!.quit!.enabled=false;
  const direct=sample([click(button.id)]); assert.equal(direct.closed,true); assert.ok(!direct.pageResults.some(result=>result.pageId===id));
});

test('title load bypasses only an absent or disabled route and otherwise waits for the configured confirmation', () => {
  const {project,id,layout}=fixture();
  const view=(events:UiPreviewEvent[]=[])=>previewUiLogic(project,project.ui.components,'ui:save',{},events,{host:'title'});
  const load: UiPreviewEvent={kind:'saveSample',pageInstance:view().layers[0].instance,action:'loadSave'};
  const direct=view([load]); assert.equal(direct.pageId,'ui:save'); assert.match(direct.layers[0].repeatNotice ?? '',/读取示例槽位/);
  project.ui.confirmation={routes:{loadSave:{pageId:id,message:'读取这个进度？'}}};
  const open=view([load]); assert.equal(open.pageId,id); assert.equal(open.layers.at(-1)?.message,'读取这个进度？'); assert.equal(open.layers[0].repeatNotice,undefined);
  assert.equal(view([load,click(layout.buttonIds.confirmNo!)]).layers[0].repeatNotice,undefined);
  assert.match(view([load,click(layout.buttonIds.confirmYes!)]).layers[0].repeatNotice ?? '',/读取示例槽位/);
  project.ui.confirmation.routes!.loadSave={}; assert.equal(view([load]).pageId,'ui:messageBox');
  project.ui.confirmation.routes!.loadSave={enabled:false,pageId:id}; assert.match(view([load]).layers[0].repeatNotice ?? '',/读取示例槽位/);
});

test('an invalid selected system confirmation reports the contract error without opening a substitute or accepting', () => {
  const {project,id}=fixture(); project.ui.confirmation={routes:{loadSave:{pageId:id}}};
  project.ui.pageInterfaces![id].inputs.push({id:'price',name:'价格',direction:'input',dataType:'number',required:true});
  const view=(events:UiPreviewEvent[]=[])=>previewUiLogic(project,project.ui.components,'ui:save',{},events,{host:'title',trace:true});
  const result=view([{kind:'saveSample',pageInstance:view().layers[0].instance,action:'loadSave'}]);
  assert.equal(result.incomplete,true); assert.deepEqual(result.layers.map(layer=>layer.pageId),['ui:save']); assert.equal(result.layers[0].repeatNotice,undefined);
  assert.ok(result.trace?.entries.some(entry=>entry.kind==='stop' && entry.pageId===id && entry.reason?.includes('价格') && entry.reason.includes('默认值')));
});

test('object visibility leaves page music playing; disabling or resuming starts distinct media lifetimes', () => {
  const {project,sample} = fixture();
  project.assets.push({id:'theme',name:'主题曲',kind:'audio',path:'assets/theme.ogg'});
  project.variables.push({id:'audible',name:'启用',type:'boolean',initial:true,persistent:false},{id:'paint',name:'显示',type:'boolean',initial:true,persistent:false});
  project.ui.components.push({id:'audio_owner',kind:'panel',objectRoot:true,page:'main',x:0,y:0,width:0,height:0,text:'',propertyControls:{active:{mode:'follow',parameterId:'audible'},visible:{mode:'follow',parameterId:'paint'}}},
    {id:'audio',kind:'panel',objectId:'audio_owner',page:'main',x:0,y:0,width:1,height:1,text:'',audioSource:{version:1,assetId:'theme',mixer:'music',autoplay:true,volume:.5,loop:true,fadeIn:0,fadeOut:0}});
  const track = (events:UiPreviewEvent[]) => { const view=sample(events,true); return previewAudioAt(view.stage.audio,view.elapsed*1000).find(item=>item.source.id==='theme')?.source; };
  assert.equal(track([advance(.2),set('paint',false)])?.at,0);
  assert.equal(track([advance(.2),set('paint',false),set('audible',false)]),undefined);
  assert.equal(track([advance(.2),set('audible',false),advance(.3),set('audible',true)])?.at,500);
});

test('page feedback defaults remain lower priority than explicit button overrides', () => {
  const {project,sample} = fixture(), button = project.ui.components.find(component => component.id === 'open_menu')!;
  delete button.action; delete button.blueprintId;
  project.assets.push(...['page_click','page_hover','base_click','base_hover'].map(id => ({id,name:id,kind:'audio' as const,path:`assets/${id}.ogg`})));
  project.ui.clickSoundId='base_click'; project.ui.hoverSoundId='base_hover';
  project.variables.push({id:'audioOn',name:'音效启用',type:'boolean',initial:false,persistent:false},{id:'showAudio',name:'音效对象显示',type:'boolean',initial:true,persistent:false});
  project.ui.components.push({id:'sound_root',page:'main',kind:'panel',objectRoot:true,text:'',x:0,y:0,width:0,height:0,propertyControls:{active:{mode:'follow',parameterId:'audioOn'},visible:{mode:'follow',parameterId:'showAudio'}}},
    {id:'sound_member',page:'main',kind:'panel',objectId:'sound_root',text:'',x:0,y:0,width:1,height:1,audioSource:{version:1,mixer:'sound',autoplay:false,volume:1,loop:false,fadeIn:0,fadeOut:0}});
  const clicked = (events:UiPreviewEvent[]) => sample([...events,click(button.id)]);
  const enabled = [set('audioOn',true),set('showAudio',false)];
  assert.equal(clicked([]).clickFeedback.at(-1)?.assetId,'base_click');
  let view = clicked(enabled); assert.equal(view.clickFeedback.at(-1)?.assetId,'base_click');
  assert.equal(view.components.find(row => row.component.id===button.id)?.component.hoverSoundId,'base_hover');
  assert.equal(view.layers[0].sounds.hoverSoundId,'base_hover');
  view = clicked([...enabled,set('audioOn',false)]); assert.equal(view.clickFeedback.at(-1)?.assetId,'base_click'); assert.equal(view.layers[0].sounds.hoverSoundId,'base_hover');
  button.clickSoundId=null; button.hoverSoundId='base_hover'; view=clicked(enabled);
  assert.equal(view.clickFeedback.at(-1)?.assetId,''); assert.equal(view.components.find(row=>row.component.id===button.id)?.component.hoverSoundId,'base_hover');
});

test('dialogue preview resolves the cue from live activity and both participants’ current visibility', () => {
  const {project} = fixture();
  project.variables.push({id:'cueOn',name:'提示启用',type:'boolean',initial:false,persistent:false}, {id:'paintCue',name:'显示提示',type:'boolean',initial:true,persistent:false}, {id:'paintWords',name:'显示台词',type:'boolean',initial:true,persistent:false});
  project.ui.pages={...project.ui.pages,say:{layout:'custom'}};
  project.ui.components.push({id:'words',page:'say',kind:'text',binding:'dialogue',text:'',x:.1,y:.7,width:.8,height:.2,propertyControls:{visible:{mode:'follow',parameterId:'paintWords'}}},
    {id:'cue_root',page:'say',kind:'panel',objectRoot:true,text:'',x:0,y:0,width:0,height:0,propertyControls:{active:{mode:'follow',parameterId:'cueOn'},visible:{mode:'follow',parameterId:'paintCue'}}},
    {id:'cue',page:'say',kind:'panel',objectId:'cue_root',text:'',x:0,y:0,width:0,height:0,dialogueIndicator:{version:1,targetId:'words',assetId:'cue_image'}});
  const cue = (events:UiPreviewEvent[]) => {
    const layer=previewUiLogic(project,project.ui.components,'ui:say',{},events).layers[0];
    assert.ok(layer.effectiveStates); return dialogueIndicatorForTarget(project,'words',layer.effectiveStates).assetId;
  };
  assert.equal(cue([]),undefined); assert.equal(cue([set('cueOn',true)]),'cue_image');
  assert.equal(cue([set('cueOn',true),set('paintCue',false)]),undefined); assert.equal(cue([set('cueOn',true),set('paintWords',false)]),undefined);
  assert.equal(cue([set('cueOn',true),set('paintWords',false),set('paintWords',true)]),'cue_image');
});
