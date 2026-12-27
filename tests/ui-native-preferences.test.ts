import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, effectiveUiComponents, projectSchema, type Project } from '../src/core/model';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { reparentUiComponent } from '../src/core/ui-hierarchy';
import { extraPreferenceSlot, replacesPreferenceSlider } from '../src/core/preferences';
import { mainButtonSlot, nativeMainButtons } from '../src/core/ui-native-main';
import { setUiObjectSliderSlot } from '../src/core/ui-object-authoring';
import { changeUiControlBinding } from '../src/core/ui-control-authoring';
import { insertUiObjectRecipe } from '../src/core/ui-object-recipes';
import { insertUiObject, uiObjectMembers } from '../src/core/ui-objects';
import { nativePreferencePreview } from '../src/core/ui-native-preview';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiNativePreferencesFixture } from '../scripts/lib/ui-native-preferences-fixture';

const settings = 'ui:preferences';

function addVolumeSlider(project: Project) {
  const row = insertUiObjectRecipe(project, settings, 'volumeRow');
  const components = project.ui.components;
  const children = components.filter(item => item.parentId === row.id);
  const slider = children.flatMap(child => uiObjectMembers(components, child.id)).find(item => item.kind === 'preference');
  const owner = children.find(child => child.id === slider?.objectId);
  assert.ok(owner && slider);
  return { owner, slider };
}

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
 const project = uiNativePreferencesFixture();
 insertUiObject(project, settings, 'preference', { preference: 'musicVolume' });
 const native=nativePreferencePreview(project,'ui:preferences',effectiveUiComponents(project.ui).filter(c=>c.page==='preferences'))!;assert.equal(native.components.filter(c=>c.preference==='musicVolume').length,0);assert.equal(native.components.some(c=>c.parameterId),false);assert.ok(native.contentHeight>native.height);
 project.ui.instances=[{id:'custom-scheme',name:'自定义方案',components:[],pages:{preferences:{layout:'custom'}}}];project.ui.activeInstanceId='custom-scheme';assert.equal(nativePreferencePreview(project,'ui:preferences',[]),undefined);assert.ok(nativePreferencePreview(project,'ui:voiceSettings',[]));
 const result=previewUiLogic(project,[],'ui:preferences');assert.equal(result.layers[0].nativeLayout,undefined);assert.equal(result.components.length,0);
});

test('a volume row only replaces its chosen system slot, independently of its audio channel', () => {
  const project = createProject();
  project.playerDefaults = { musicVolume: .7 };
  const { slider } = addVolumeSlider(project);
  const controls = () => nativePreferencePreview(project, settings, project.ui.components)!.components;
  const nativeCount = (channel: 'musicVolume' | 'soundVolume') => controls().filter(c => c.preference === channel).length;
  assert.equal(nativeCount('musicVolume'), 1);
  setUiObjectSliderSlot(project, slider.id, 'musicVolume');
  changeUiControlBinding(project, slider, 'soundVolume');
  assert.equal(nativeCount('musicVolume'), 0);
  assert.equal(nativeCount('soundVolume'), 1);

  const preview = previewUiLogic(project, project.ui.components, settings, {}, [{ kind: 'control', componentId: slider.id, value: .21 }]);
  const sound = controls().find(c => c.preference === 'soundVolume')!;
  assert.equal(preview.preferences.soundVolume, .21);
  assert.equal(preview.controlValues[sound.id], .21);
  assert.equal(preview.preferences.musicVolume, project.playerDefaults?.musicVolume);
  setUiObjectSliderSlot(project, slider.id);
  assert.equal(nativeCount('musicVolume'), 1);
});

test('图文按钮由点击成员的动作替换系统按钮，主菜单显式槽位优先', () => {
  const project = createProject();
  const main = insertUiObjectRecipe(project, 'ui:main', 'imageButton');
  const click = uiObjectMembers(project.ui.components, main.id).find(item => item.kind === 'button')!;
  const hasSettings = () => nativeMainButtons(project).some(item => item.action === 'preferences');
  assert.ok(hasSettings());
  click.action = 'preferences';
  assert.ok(!hasSettings());
  click.nativeSlot = mainButtonSlot('start');
  assert.ok(hasSettings());
  assert.ok(!nativeMainButtons(project).some(item => item.action === 'start'));
  const reset = insertUiObjectRecipe(project, settings, 'imageButton');
  const authored = project.ui.components.filter(item => item.page === 'preferences');
  const resetClick = uiObjectMembers(authored, reset.id).find(item => item.kind === 'button')!;
  const hasReset = () => nativePreferencePreview(project, settings, authored)!.components.some(item => item.action === 'resetPreferences');
  assert.ok(hasReset());
  resetClick.action = 'resetPreferences';
  assert.ok(!hasReset());
});

test('an additional volume slider detached by reparenting keeps the native row, percentage and live channel after reopening', () => {
  const project = createProject();
  const { owner, slider } = addVolumeSlider(project);
  assert.throws(() => reparentUiComponent(project.ui.components, slider.id, undefined, project), /所属对象/);
  Object.assign(owner, reparentUiComponent(project.ui.components, owner.id, undefined, project));
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const [detached] = uiObjectMembers(saved.ui.components, owner.id);
  assert.equal(saved.ui.components.find(item => item.id === owner.id)!.parentId, undefined);
  assert.equal(detached.id, slider.id);
  assert.equal(detached.slider?.showPercentage, true);
  const authored = saved.ui.components.filter(c => c.page === 'preferences');
  const native = nativePreferencePreview(saved, settings, authored)!.components.find(c => c.preference === 'musicVolume');
  assert.ok(native, 'the native music slider remains present');
  const result = previewUiLogic(saved, authored, settings, {}, [{ kind: 'control', componentId: detached.id, value: .26 }]);
  assert.equal(result.preferences.musicVolume, .26); assert.equal(result.controlValues[native.id], .26);
});

test('a detached replacement keeps its chosen slot on cut, but a copy or cross-page move releases that slot without changing its channel', () => {
  const project = createProject();
  const { owner, slider } = addVolumeSlider(project);
  changeUiControlBinding(project, slider, 'soundVolume');
  setUiObjectSliderSlot(project, slider.id, 'musicVolume');
  const cut = captureUiSelection(project, settings, [slider.id], { cut: true });
  assert.deepEqual(pasteUiSelection(project, cut, settings), [owner.id]);
  const [original] = uiObjectMembers(project.ui.components, owner.id);
  assert.equal(project.ui.components.find(item => item.id === owner.id)!.parentId, undefined);
  assert.equal(original.id, slider.id);
  assert.equal(original.preference, 'soundVolume'); assert.equal(original.slider?.showPercentage, true);
  assert.equal(replacesPreferenceSlider(original, 'musicVolume'), true); assert.equal(replacesPreferenceSlider(original, 'soundVolume'), false);
  const [copyId] = pasteUiSelection(project, captureUiSelection(project, settings, [owner.id]), settings);
  const [copy] = uiObjectMembers(project.ui.components, copyId);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.nativeSlot, extraPreferenceSlot);
  assert.equal(copy.preference, 'soundVolume'); assert.equal(copy.slider?.showPercentage, true);
  assert.equal(replacesPreferenceSlider(copy, 'musicVolume'), false); assert.equal(replacesPreferenceSlider(copy, 'soundVolume'), false);
  pasteUiSelection(project, captureUiSelection(project, settings, [owner.id], { cut: true }), 'ui:voiceSettings');
  const [moved] = uiObjectMembers(project.ui.components, owner.id);
  assert.equal(moved.id, slider.id);
  assert.equal(moved.nativeSlot, extraPreferenceSlot);
  assert.equal(moved.preference, 'soundVolume'); assert.equal(moved.page, 'voiceSettings'); assert.equal(moved.slider?.showPercentage, true);
  const native = nativePreferencePreview(project, settings, project.ui.components.filter(c => c.page === 'preferences'))!.components;
  assert.ok(native.some(c => c.preference === 'musicVolume')); assert.ok(native.some(c => c.preference === 'soundVolume'));
});

test('replacing the last volume slot in a partly authored settings page keeps the other system sections', () => {
  const project = createProject();
  for (const preference of ['textSpeed', 'autoForwardTime', 'musicVolume', 'soundVolume'] as const) {
    insertUiObject(project, settings, 'preference', { preference });
  }
  for (const action of ['window', 'fullscreen', 'skipSeen', 'skipAll', 'transitions', 'mute'] as const) {
    insertUiObject(project, settings, 'button', { action });
  }
  const { slider } = addVolumeSlider(project);
  setUiObjectSliderSlot(project, slider.id, 'voiceVolume');
  const preview = nativePreferencePreview(project, settings, project.ui.components)!;
  assert.ok(preview.components.some(c => c.preference === 'windowSize'));
  assert.ok(preview.components.some(c => c.preference === 'masterVolume'));
  assert.ok(!preview.components.some(c => c.preference === 'voiceVolume'));
});
