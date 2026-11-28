import test from 'node:test';
import assert from 'node:assert/strict';
import { effectiveUiComponents, projectSchema, type UiComponent } from '../src/core/model';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { reparentUiComponent } from '../src/core/ui-hierarchy';
import { replacesPreferenceSlider } from '../src/core/preferences';
import { createScreens } from '../src/runtime/screens';
import { nativeMainButtons } from '../src/core/ui-native-main';
import { insertUiTemplate, readUiTemplate, setUiTemplateChannel, setUiTemplateSlot } from '../src/core/ui-component-templates';
import { nativePreferencePreview } from '../src/core/ui-native-preview';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiNativePreferencesFixture } from '../scripts/lib/ui-native-preferences-fixture';

test('standard settings controls share values with blueprints, options and character volumes without writing the project',()=>{
 const project=uiNativePreferencesFixture(),before=structuredClone(project),events:UiPreviewEvent[]=[{kind:'click',componentId:'open'}];
 const sample=()=>previewUiLogic(project,project.ui.components.filter(c=>c.page==='main'),'ui:main',{},events);
 const id=(text:string)=>sample().components.find(row=>row.component.text===text)!.component.id;
 const click=(text:string)=>events.push({kind:'click',componentId:id(text)}),control=(text:string,value:number)=>events.push({kind:'control',componentId:id(text),value});
 assert.ok(sample().layers[0].nativeLayout);control('音乐音量',.25);assert.equal(sample().preferences.musicVolume,.25);assert.equal(sample().components.find(c=>c.component.id==='linked_volume')?.component.value,.25);
 control('文字速度',0);assert.equal(sample().preferences.textSpeed,0);click('全屏');assert.equal(sample().preferences.fullscreen,true);const size=sample().components.find(r=>r.component.preference==='windowSize')!;assert.equal(size.state,'disabled');events.push({kind:'click',componentId:size.component.id});assert.equal(sample().preferences.windowSize,'1280x720');click('窗口');click('960 × 540');assert.equal(sample().preferences.windowSize,'960x540');
 click('全部文本');assert.equal(sample().preferences.skipAll,true);click('跳过转场');assert.equal(sample().transitions,false);click('全部静音');assert.equal(sample().muted,true);click('全部静音');assert.equal(sample().muted,false);
 click('角色音量');control('小雨',.3);assert.equal(sample().characterVolumes?.hero,.3);assert.equal(sample().characterVolumes?.other,undefined);events.push({kind:'key',key:'K_ESCAPE'});assert.equal(sample().pageId,'ui:preferences');assert.equal(sample().preferences.musicVolume,.25);assert.equal(sample().incomplete,false);assert.deepEqual(project,before);
});

test('reset waits for confirmation, cancels safely and restores only settings to authored defaults',()=>{
 const project=uiNativePreferencesFixture(),events:UiPreviewEvent[]=[{kind:'click',componentId:'open'},{kind:'parameter',id:'story',value:8},{kind:'parameter',id:'custom',value:44},{kind:'parameter',id:'hidden',value:false}];
 const sample=()=>previewUiLogic(project,project.ui.components.filter(c=>c.page==='main'),'ui:main',{},events),id=(text:string)=>sample().components.find(r=>r.component.text===text)!.component.id;
 events.push({kind:'control',componentId:id('音乐音量'),value:.2},{kind:'click',componentId:id('全部静音')});const reset=id('恢复初始设置');events.push({kind:'click',componentId:reset});const first=sample().layers.at(-1)!;assert.equal(first.message,'恢复全部初始设置吗？');assert.equal(sample().preferences.musicVolume,.2);
 events.push({kind:'key',key:'K_ESCAPE'});assert.equal(sample().preferences.musicVolume,.2);events.push({kind:'click',componentId:reset});const second=sample().layers.at(-1)!;events.push({kind:'confirm',requestId:first.instance,value:true});assert.equal(sample().preferences.musicVolume,.2);events.push({kind:'confirm',requestId:second.instance,value:true});assert.equal(sample().preferences.musicVolume,.7);assert.equal(sample().muted,false);assert.equal(sample().variables.custom,25);assert.equal(sample().variables.hidden,true);assert.equal(sample().variables.story,8);assert.equal(sample().pageId,'ui:preferences');assert.equal(sample().incomplete,false);
});

test('native layout respects replacements and custom pages without adding variable controls',()=>{
 const project=uiNativePreferencesFixture();project.ui.components.push({id:'replace',page:'preferences',kind:'preference',text:'',preference:'musicVolume',x:0,y:0,width:.2,height:.1});
 const native=nativePreferencePreview(project,'ui:preferences',effectiveUiComponents(project.ui).filter(c=>c.page==='preferences'))!;assert.equal(native.components.filter(c=>c.preference==='musicVolume').length,0);assert.equal(native.components.some(c=>c.parameterId),false);assert.ok(native.contentHeight>native.height);
 project.ui.instances=[{id:'custom-scheme',name:'自定义方案',components:[],pages:{preferences:{layout:'custom'}}}];project.ui.activeInstanceId='custom-scheme';assert.equal(nativePreferencePreview(project,'ui:preferences',[]),undefined);assert.ok(nativePreferencePreview(project,'ui:voiceSettings',[]));
 const result=previewUiLogic(project,[],'ui:preferences');assert.equal(result.layers[0].nativeLayout,undefined);assert.equal(result.components.length,0);
});

test('a volume row only replaces its chosen system slot, independently of its audio channel', () => {
  const project = uiNativePreferencesFixture();
  const pageId = 'ui:preferences';
  const root = insertUiTemplate(project, pageId, 'volumeRow');
  const controls = () => nativePreferencePreview(project, pageId, project.ui.components.filter(c => c.page === 'preferences'))!.components;
  const nativeCount = (channel: 'musicVolume' | 'soundVolume') => controls().filter(c => c.preference === channel).length;
  assert.equal(nativeCount('musicVolume'), 1);
  setUiTemplateSlot(project, pageId, root.id, 'musicVolume');
  setUiTemplateChannel(project, pageId, root.id, 'soundVolume');
  assert.equal(nativeCount('musicVolume'), 0);
  assert.equal(nativeCount('soundVolume'), 1);

  const slider = readUiTemplate(project, pageId, root.id)!.slider!;
  const preview = previewUiLogic(project, project.ui.components.filter(c => c.page === 'preferences'), pageId, {}, [{ kind: 'control', componentId: slider.id, value: .21 }]);
  const sound = controls().find(c => c.preference === 'soundVolume')!;
  assert.equal(preview.preferences.soundVolume, .21);
  assert.equal(preview.controlValues[sound.id], .21);
  assert.equal(preview.preferences.musicVolume, project.playerDefaults?.musicVolume);
  setUiTemplateSlot(project, pageId, root.id);
  assert.equal(nativeCount('musicVolume'), 1);
});

test('an extra image button keeps the original system button after assigning its action', () => {
  const project = uiNativePreferencesFixture();
  project.ui.components = [];
  const extra = insertUiTemplate(project, 'ui:main', 'imageButton');
  extra.action = 'preferences';
  assert.ok(nativeMainButtons(project).some(c => c.action === 'preferences'));
  const reset = insertUiTemplate(project, 'ui:preferences', 'imageButton');
  reset.action = 'resetPreferences';
  assert.ok(nativePreferencePreview(project, 'ui:preferences', [reset])?.components.some(c => c.action === 'resetPreferences'));
});

test('an additional volume slider detached by reparenting keeps the native row, percentage and live channel after reopening', () => {
  const project = uiNativePreferencesFixture(), pageId = 'ui:preferences';
  const row = insertUiTemplate(project, pageId, 'volumeRow');
  const slider = readUiTemplate(project, pageId, row.id)!.slider!;
  Object.assign(slider, reparentUiComponent(project.ui.components, slider.id, undefined, project));
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const detached = saved.ui.components.find(component => component.id === slider.id)!;
  assert.equal(detached.templatePart, undefined); assert.equal(detached.parentId, undefined); assert.equal(detached.slider?.showPercentage, true);
  const authored = saved.ui.components.filter(c => c.page === 'preferences');
  const native = nativePreferencePreview(saved, pageId, authored)!.components.find(c => c.preference === 'musicVolume');
  assert.ok(native, 'the native music slider remains present');
  const result = previewUiLogic(saved, authored, pageId, {}, [{ kind: 'control', componentId: detached.id, value: .26 }]);
  assert.equal(result.preferences.musicVolume, .26); assert.equal(result.controlValues[native.id], .26);
  const sliderCall = createScreens(saved).split('\n').find(line => line.includes('use vn_preference_slider(') && line.includes(detached.id));
  assert.ok(sliderCall); assert.match(sliderCall, /"showPercentage":\s*True/);
});

test('a detached replacement keeps its chosen slot on cut, but a copy or cross-page move releases that slot without changing its channel', () => {
  const project = uiNativePreferencesFixture(), settings = 'ui:preferences';
  const row = insertUiTemplate(project, settings, 'volumeRow');
  setUiTemplateChannel(project, settings, row.id, 'soundVolume'); setUiTemplateSlot(project, settings, row.id, 'musicVolume');
  const id = readUiTemplate(project, settings, row.id)!.slider!.id;
  const cut = captureUiSelection(project, settings, [id], { cut: true });
  assert.deepEqual(pasteUiSelection(project, cut, settings), [id]);
  const original = project.ui.components.find(c => c.id === id)!;
  assert.equal(original.parentId, undefined); assert.equal(original.preference, 'soundVolume'); assert.equal(original.slider?.showPercentage, true);
  assert.equal(replacesPreferenceSlider(original, 'musicVolume'), true); assert.equal(replacesPreferenceSlider(original, 'soundVolume'), false);
  const [copyId] = pasteUiSelection(project, captureUiSelection(project, settings, [id]), settings);
  const copy = project.ui.components.find(c => c.id === copyId)!;
  assert.equal(copy.preference, 'soundVolume'); assert.equal(copy.slider?.showPercentage, true);
  assert.equal(replacesPreferenceSlider(copy, 'musicVolume'), false); assert.equal(replacesPreferenceSlider(copy, 'soundVolume'), false);
  pasteUiSelection(project, captureUiSelection(project, settings, [id], { cut: true }), 'ui:voiceSettings');
  const moved = project.ui.components.find(c => c.id === id)!;
  assert.equal(moved.preference, 'soundVolume'); assert.equal(moved.page, 'voiceSettings'); assert.equal(moved.slider?.showPercentage, true);
  const native = nativePreferencePreview(project, settings, project.ui.components.filter(c => c.page === 'preferences'))!.components;
  assert.ok(native.some(c => c.preference === 'musicVolume')); assert.ok(native.some(c => c.preference === 'soundVolume'));
});

test('replacing the last volume slot in a partly authored settings page keeps the other system sections', () => {
  const project = uiNativePreferencesFixture(), pageId = 'ui:preferences';
  const rect = { x: 0, y: 0, width: .2, height: .1, text: '', page: 'preferences' as const };
  project.ui.components = [
    ...(['textSpeed', 'autoForwardTime', 'musicVolume', 'soundVolume'] as const).map((preference): UiComponent => ({ ...rect, id: preference, kind: 'preference', preference })),
    ...(['window', 'fullscreen', 'skipSeen', 'skipAll', 'transitions', 'mute'] as const).map((action): UiComponent => ({ ...rect, id: action, kind: 'button', action })),
  ];
  const row = insertUiTemplate(project, pageId, 'volumeRow');
  setUiTemplateSlot(project, pageId, row.id, 'voiceVolume');
  const preview = nativePreferencePreview(project, pageId, project.ui.components)!;
  assert.ok(preview.components.some(c => c.preference === 'windowSize'));
  assert.ok(preview.components.some(c => c.preference === 'masterVolume'));
  assert.ok(!preview.components.some(c => c.preference === 'voiceVolume'));
});
