import test from 'node:test';
import assert from 'node:assert/strict';
import { uiControlValue } from '../src/core/ui-control-value';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { createUiEventGraph } from '../src/core/ui-logic';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { compileProject } from '../src/runtime/compiler';

test('control shortcuts retain binding identity, typed data flow and defaults through save and preview', () => {
 const project = createProject('Control values');
 project.variables.push({id:'flag', name:'Flag', type:'boolean', initial:false, persistent:false}, {id:'text', name:'Text', type:'string', initial:'初始', persistent:false});
 project.characters.push({id:'hero', name:'角色', color:'#ffffff', expressions:[]}, {id:'other', name:'其他角色', color:'#ffffff', expressions:[]});
 project.playerDefaults = {musicVolume:.7};
 const graph = createUiEventGraph(project, 'ui:preferences', 'Values');
 let previous = graph.nodes[0];
 for (const [index, binding] of [{parameterId:'flag', preference:'musicVolume'}, {parameterId:'text'}, {preference:'musicVolume'}, {preference:'characterVolume', preferenceCharacterId:'hero'}, {preference:'characterVolume'}].entries()) {
  const component = {id:'control'+index,kind:'preference',page:'preferences',x:0,y:index*.15,width:.8,height:.1,...binding} as UiComponent;
  project.ui.components.push(component);
  const value = uiControlValue(project,component)!; assert.ok(value.read && value.write);
  const read = blueprintNodeDefaults(value.read.type), write = blueprintNodeDefaults(value.write.type);
  Object.assign(read.properties,value.read.properties); Object.assign(write.properties,value.write.properties);
  graph.nodes.push(read,write); synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph,previous.id,previous===graph.nodes[0]?'exec':'exec_out',write.id,'exec_in'),undefined);
  assert.equal(connectBlueprintPins(graph,read.id,'value',write.id,'value'),undefined); previous=write;
  if(index===2) assert.equal(value.write.properties.value,.7);
  if(index===3) assert.equal(value.read.properties.characterId,'hero');
  if(index===4) assert.equal(value.read.properties.characterId,'');
 }
 const saved=projectSchema.parse(JSON.parse(JSON.stringify(project)));
 assert.deepEqual(compileProject(saved).diagnostics.filter(d=>d.severity==='error'),[]);
 const result=previewUiLogic(saved,saved.ui.components,'ui:preferences',{flag:true,text:'现值'});
 assert.equal(result.incomplete,false); assert.equal(result.variables.flag,true); assert.equal(result.variables.text,'现值');
 assert.equal(result.preferences.musicVolume,.7); assert.equal(result.characterVolumes!.hero,1); assert.equal(result.characterVolumes![''],1); assert.equal(result.characterVolumes!.other,undefined);
});

test('missing bindings cannot silently create nodes for a different variable or character', () => {
 const project=createProject('Missing binding'), control={id:'c',kind:'preference',page:'preferences',x:0,y:0,width:.8,height:.1} as UiComponent;
 for(const binding of [{}, {parameterId:'missing',preference:'musicVolume'}, {preference:'characterVolume',preferenceCharacterId:'missing'}]) {
  const result=uiControlValue(project,{...control,...binding} as UiComponent)!;
  assert.ok(result.error); assert.equal(result.read,undefined); assert.equal(result.write,undefined);
 }
 assert.equal(uiControlValue(project,{...control,kind:'text'}),undefined);
});

for (const mode of ['follow', 'sync'] as const) test(`current-value shortcuts use the ${mode} parameter instead of changing the original music volume`, () => {
  const project = createProject('事件图音量来源');
  project.playerDefaults = { musicVolume: .7 };
  project.variables.push(
    { id: 'preview_volume', name: '预览音量', type: 'number', initial: .9, persistent: false },
    { id: 'slider_limit', name: '滑条上限', type: 'number', initial: .5, persistent: false },
  );
  const slider: UiComponent = {
    id: 'music_slider', kind: 'preference', page: 'preferences', text: '音量', preference: 'musicVolume',
    x: 0, y: 0, width: .6, height: .1,
    propertyControls: { normalizedValue: { mode, parameterId: 'preview_volume' }, maximum: { mode: 'follow', parameterId: 'slider_limit' } },
  };
  project.ui.components.push(slider);
  const value = uiControlValue(project, slider);
  assert.ok(value?.shortcuts);
  assert.equal(value.mode, mode);
  assert.equal(value.read.properties.variableId, 'preview_volume');
  assert.deepEqual(value.write, { type: 'setVariable', properties: { variableId: 'preview_volume', value: .9 } });
  assert.equal(value.shortcuts.some(action => action.id === 'override-control-value'), false);
  const componentWrites = value.shortcuts.filter(action => action.node.type === 'setUiProperty');
  assert.equal(componentWrites.length, mode === 'sync' ? 1 : 0);
  if (mode === 'sync') assert.deepEqual(componentWrites[0].node.properties, { componentId: slider.id, property: 'numberValue', value: .5, writeMode: 'source' });

  const action = mode === 'sync' ? componentWrites[0].node : value.write;
  const graph = createUiEventGraph(project, 'ui:preferences', '页面显示时设置音量');
  const write = blueprintNodeDefaults(action.type);
  Object.assign(write.properties, action.properties, { value: .3 });
  graph.nodes.push(write);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in'), undefined);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const result = previewUiLogic(saved, saved.ui.components, 'ui:preferences');
  assert.equal(result.incomplete, false);
  assert.equal(result.controlValues[slider.id], .3);
  assert.equal(result.variables.preview_volume, .3);
  assert.equal(result.preferences.musicVolume, .7);

  delete slider.propertyControls!.normalizedValue;
  const restored = uiControlValue(project, slider);
  assert.equal(restored?.write?.type, 'setPlayerPreference');
  assert.equal(restored.write.properties.preference, 'musicVolume');
  assert.ok(restored.shortcuts?.some(action => action.id === 'override-control-value'));
});

test('broken and ambiguous current-value links never offer a shortcut to the original setting', () => {
  const project = createProject('修复音量来源');
  project.variables.push({ id: 'flag', type: 'boolean', name: '开关', initial: false, persistent: false }, { id: 'number', type: 'number', name: '音量', initial: .4, persistent: false });
  const slider: UiComponent = { id: 'slider', page: 'preferences', kind: 'preference', preference: 'musicVolume', text: '', x: 0, y: 0, width: 1, height: .1 };
  const links: NonNullable<UiComponent['propertyControls']>[] = [
    { numberValue: { mode: 'follow', parameterId: 'missing' } },
    { numberValue: { mode: 'sync', parameterId: 'flag' } },
    { numberValue: { mode: 'sync', parameterId: 'number' }, normalizedValue: { mode: 'sync', parameterId: 'number' } },
  ];
  for (const propertyControls of links) {
    const value = uiControlValue(project, { ...slider, propertyControls });
    assert.ok(value?.error);
    assert.equal(value.shortcuts, undefined);
    assert.equal(value.write, undefined);
  }
});
