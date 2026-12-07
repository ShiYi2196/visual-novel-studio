import assert from 'node:assert/strict';
import test from 'node:test';
import { createUiConfirmPreviewFixture } from '../scripts/lib/ui-confirm-preview-fixture';
import { blueprintPin, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import type { UiComponent } from '../src/core/model';
import { ensureUiPageEvent } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';

const click = (componentId: string): UiPreviewEvent => ({ kind:'click', componentId });
const advance = (seconds: number): UiPreviewEvent => ({ kind:'advance', seconds });
const part = (page: UiComponent['page'], id: string, kind: UiComponent['kind'], props: Partial<UiComponent> = {}): UiComponent => ({ id, page, kind, name:'同名', text:id, x:.1, y:.1, width:.2, height:.12, ...props });

function fixture(page: 'main' | 'messageBox' = 'main') {
  const setup = createUiConfirmPreviewFixture(), { project, add, link } = setup;
  const frame = part(page, 'frame', 'panel', { objectRoot:true, style:{opacity:.8} });
  const other = part(page, 'sibling', 'panel', { objectRoot:true });
  const text = part(page, 'body_text', 'text', { objectId:frame.id });
  const decoy = part(page, 'other_text', 'text', { objectId:other.id });
  project.ui.components.push(frame, other, text, decoy);
  const pageId = 'ui:' + page;
  const {graph} = ensureUiPageEvent(project, pageId, '对象引用', 'show');
  const object = add(graph, 'getUiObject', { pageId, objectId:frame.id });
  const member = add(graph, 'getUiObjectComponent', { pageId, memberId:text.id, memberKind:text.kind });
  link(graph, object, 'object', member, 'object');
  const view = (events: UiPreviewEvent[] = []) => previewUiLogic(project, project.ui.components, 'ui:main', {}, events, { timed:true, trace:true });
  return { ...setup, pageId, graph, frame, other, text, decoy, object, member, view };
}

test('对象和组件输出是真实操作目标：改名、读取设计值和现值、写入、属性动画与重置均不命中同名兄弟', () => {
  const {project, graph, add, chain, link, object, member, frame, text, decoy, view} = fixture();
  const read = add(graph, 'getUiProperty', { componentId:decoy.id, property:'text' });
  const original = add(graph, 'getUiDefault', { componentId:decoy.id, property:'text' });
  const write = add(graph, 'setUiProperty', { componentId:decoy.id, property:'text', value:'已修改' });
  const snapshot = add(graph, 'setVariable', { variableId:'result' }), baseline = add(graph, 'setVariable', { variableId:'nested' });
  const animate = add(graph, 'animateUiProperty', { componentId:decoy.id, property:'opacity', value:.4, duration:1, easing:'linear', wait:true });
  const reset = add(graph, 'resetUiProperty', { componentId:decoy.id, property:'text' });
  for (const operation of [read, original, write, reset]) link(graph, member, 'component', operation, 'componentId');
  link(graph, object, 'object', animate, 'componentId');
  link(graph, read, 'value', snapshot, 'value'); link(graph, original, 'value', baseline, 'value');
  chain(graph, graph.nodes[0], write, snapshot, baseline, animate, reset);
  frame.name = '窗口改名'; text.name = '正文改名';
  const middle = view([advance(.5)]), find = (id: string) => middle.components.find(row => row.component.id === id)!.component;
  assert.equal(middle.incomplete, false); assert.equal(middle.variables.result, '已修改'); assert.equal(middle.variables.nested, text.text);
  assert.equal(find(text.id).text, '已修改'); assert.equal(find(decoy.id).text, decoy.text);
  assert.ok(Math.abs(find(frame.id).style!.opacity! - .6) < 1e-7);
  const finished = view([advance(1.01)]);
  assert.equal(finished.components.find(row => row.component.id === text.id)!.component.text, text.text);
  assert.equal(finished.incomplete, false); assert.equal(project.ui.components.find(component => component.id === text.id)!.text, text.text);
});

test('焦点操作消费指定输入组件连线，不会使用节点上残留的同名输入框', () => {
  const {project, graph, add, chain, link, object, frame, other, pageId, view} = fixture();
  const input = part('main', 'member_input', 'preference', {objectId:frame.id,parameterId:'result'});
  const decoy = part('main', 'other_input', 'preference', {objectId:other.id,parameterId:'nested'});
  project.ui.components.push(input,decoy);
  const member = add(graph,'getUiObjectComponent',{pageId,memberId:input.id,memberKind:input.kind});
  const focus = add(graph,'focusUiComponent',{componentId:decoy.id,focused:true});
  link(graph,object,'object',member,'object'); link(graph,member,'component',focus,'componentId'); chain(graph,graph.nodes[0],focus);
  const result = view([advance(.01)]);
  assert.equal(result.incomplete,false); assert.equal(result.focusedComponentId,input.id);
  assert.deepEqual(result.inputFocusCommand?.active,{componentId:input.id,pageInstance:result.layers[0].instance});
});

test('失效对象、脱挂、改种类、错误页面、缺线和伪造输入都停止当前执行且不退回静态目标', () => {
  for (const invalid of ['missing', 'detached', 'kind', 'foreignPage', 'rewired', 'unlinked', 'literal', 'repeat'] as const) {
    const {project, graph, add, chain, link, text, decoy, member, object, other, frame, view} = fixture();
    const write = add(graph, 'setUiProperty', { componentId:decoy.id, property:'text', value:'不应出现' });
    link(graph, member, 'component', write, 'componentId'); chain(graph, graph.nodes[0], write, add(graph, 'setVariable', { variableId:'after', value:99 }));
    if (invalid === 'missing') project.ui.components = project.ui.components.filter(component => component.id !== frame.id);
    if (invalid === 'detached') text.objectId = other.id;
    if (invalid === 'kind') member.properties.memberKind = 'image';
    if (invalid === 'foreignPage') object.properties.pageId = 'ui:preferences';
    if (invalid === 'rewired') object.properties.objectId = other.id;
    if (invalid === 'repeat') frame.repeat = { source:'choices' };
    if (invalid === 'unlinked' || invalid === 'literal') {
      graph.links = graph.links.filter(edge => edge.toNodeId !== member.id); member.properties.object = frame.id;
      if (invalid === 'literal') graph.links.push({ id:'invalid_object', fromNodeId:add(graph, 'literal', {value:frame.id}).id, fromPinId:'value', toNodeId:member.id, toPinId:'object' });
    }
    const result = view(); assert.equal(result.incomplete, true, invalid); assert.equal(result.variables.after, 0, invalid);
    assert.equal(result.components.find(row => row.component.id === decoy.id)?.component.text, decoy.text, invalid);
    assert.ok(result.trace?.entries.some(entry => entry.kind === 'stop' && entry.reason?.includes('对象')), invalid);
  }
});

test('上层页面误调用底层事件图时，不会借用仍在屏幕上的原页对象', () => {
  const {project, graph, add, link, chain, increment, member, text, view} = fixture();
  const read = add(graph, 'getUiProperty', {property:'text'}), write = add(graph, 'setVariable', {variableId:'result'});
  link(graph, member, 'component', read, 'componentId'); link(graph, read, 'value', write, 'value'); chain(graph, graph.nodes[0], write); increment(graph, write, 'after');
  const foreign = part('messageBox', 'foreign_call', 'button', { action:'blueprint', blueprintId:graph.id }); project.ui.components.push(foreign);
  const opened = view([click('ask')]); assert.equal(opened.incomplete, false); assert.equal(opened.variables.result, text.text); assert.equal(opened.variables.after, 1);
  const rejected = view([click('ask'),click(foreign.id)]);
  assert.deepEqual(rejected.layers.map(layer => layer.pageId), ['ui:main','ui:messageBox']);
  assert.equal(rejected.incomplete, true); assert.equal(rejected.variables.after, 1);
  assert.ok(rejected.trace?.entries.some(entry => entry.reason?.includes('当前事件图和页面实例')));
});

test('同页双实例用各自的对象引用播放入场预设；共享控件状态操作遇到歧义时不能写另一实例', () => {
  const {project, graph, add, chain, link, nestedGraph, frame, object, member, text, view} = fixture('messageBox');
  const again = part('messageBox', 'ask_again', 'button', { action:'blueprint', blueprintId:nestedGraph.id });
  const edit = part('messageBox', 'edit_text', 'button'); project.ui.components.push(again, edit);
  project.ui.animationPresets = [{id:'entry',name:'入场',duration:1,tracks:[{property:'opacity',keys:[{time:0,value:0,easing:'linear'},{time:1,value:1,easing:'linear'}]}]}];
  const play = add(graph, 'playUiAnimationPreset', { componentId:text.id, presetId:'entry', wait:false });
  link(graph, object, 'object', play, 'componentId'); chain(graph, graph.nodes[0], play);
  const write = add(graph, 'setUiProperty', { property:'text', value:'只写一次' });
  link(graph, member, 'component', write, 'componentId'); chain(graph, add(graph, 'eventClick', {componentId:edit.id}), write);
  const checkpoint = [click('ask'), advance(.25), click(again.id), advance(.25)], both = view(checkpoint);
  const opacity = (index: number) => both.layers[index].components.find(row => row.component.id === frame.id)?.component.style?.opacity ?? NaN;
  assert.equal(both.incomplete, false); assert.notEqual(both.layers[1].instance, both.layers[2].instance);
  assert.ok(Math.abs(opacity(1) - .4) < 1e-7); assert.ok(Math.abs(opacity(2) - .2) < 1e-7);
  const rejected = view([...checkpoint, click(edit.id)]);
  assert.equal(rejected.incomplete, true); assert.ok(rejected.trace?.entries.some(entry => entry.reason?.includes('多个活动实例')));
  for (const layer of rejected.layers.slice(1)) assert.equal(layer.components.find(row => row.component.id === text.id)?.component.text, text.text);
  const single = view([...checkpoint, {kind:'confirm',requestId:both.layers[2].instance,value:false}, click(edit.id)]);
  assert.equal(single.incomplete, false); assert.equal(single.components.find(row => row.component.id === text.id)?.component.text, '只写一次');
});

test('后台函数保留引用所属页面和启停版本；同一 ID 停用后重启不会让旧任务恢复写入', () => {
  const {project, graph, add, addGraph, link, chain, member, frame, text, view} = fixture();
  project.variables.push({id:'root_active',name:'启用对象',type:'boolean',initial:true,persistent:false});
  frame.propertyControls = {active:{mode:'follow',parameterId:'root_active'}};
  const worker = addGraph('稍后写入'); worker.kind = 'function';
  worker.exposedInputs = [blueprintPin('target', '目标', 'input', 'component')];
  worker.exposedOutputs = [blueprintPin('used', '写入组件', 'output', 'component')];
  const input = add(worker, 'getInput', {inputId:'target'}), write = add(worker, 'setUiProperty', {property:'text',value:'任务已写'});
  const used = add(worker, 'setOutput', {outputId:'used'});
  chain(worker, worker.nodes[0], write, add(worker, 'setVariable', {variableId:'after',value:1}), used);
  const launch = add(graph, 'startTask', { graphId:worker.id, scope:'page', pageId:'ui:main', seconds:.2 });
  synchronizeBlueprintSignatures(project); link(worker, input, 'value', write, 'componentId'); link(worker,input,'value',used,'value'); link(graph, member, 'component', launch, 'arg_target'); chain(graph, graph.nodes[0], launch);
  const ok = view([advance(.5)]); assert.equal(ok.incomplete, false); assert.equal(ok.variables.after, 1); assert.deepEqual(ok.tasks[0]?.outputs,{used:text.id});
  assert.equal(ok.components.find(row => row.component.id === text.id)?.component.text, '任务已写');
  const stale = view([{kind:'parameter',id:'root_active',value:false},{kind:'parameter',id:'root_active',value:true},advance(.5)]);
  assert.equal(stale.tasks[0]?.status, 'failed'); assert.equal(stale.variables.after, 0); assert.equal(stale.incomplete, true);
  assert.equal(stale.components.find(row => row.component.id === text.id)?.component.text, text.text);
});
