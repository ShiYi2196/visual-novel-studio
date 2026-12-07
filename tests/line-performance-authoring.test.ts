import assert from 'node:assert/strict';
import test from 'node:test';
import { addLineTrack, createLinePerformance, linePerformanceOwnerProblems, linePerformanceProblems, orderedLineCues, putLineCue, shiftLineCueOrder } from '../src/core/line-performance';
import { putLineActorKeys } from '../src/core/line-actor-keys';
import { createProject, linePerformanceSchema, projectSchema, type LinePerformance } from '../src/core/model';
import { actionShape, collectReferences, rewriteReferences } from '../src/core/project-references';
import { withAuthorWorkflowFormat, withStoredTextFormat } from '../src/core/project-format';
import { applyTextScript, projectToText } from '../src/core/text-script';

test('independent dialogue and voice points move in place; equal-time order is explicit', () => {
  const sheet = createLinePerformance(), text = addLineTrack(sheet,'dialogue'), voice = addLineTrack(sheet,'voice'), command = addLineTrack(sheet,'command');
  const first = putLineCue(sheet,text.id,.5,{kind:'lineText'}), second = putLineCue(sheet,voice.id,.2,{kind:'lineVoice'});
  const third = putLineCue(sheet,command.id,.3,{kind:'showInterface'});
  assert.equal(putLineCue(sheet,text.id,.3,{kind:'lineText'}).id,first.id);
  assert.equal(sheet.cues.length,3); assert.equal(addLineTrack(sheet,'voice').id,voice.id);
  assert.deepEqual(orderedLineCues(sheet).map(cue=>cue.id),[second.id,first.id,third.id]);
  assert.ok(shiftLineCueOrder(sheet,third.id,-1)); assert.deepEqual(orderedLineCues(sheet).map(cue=>cue.id),[second.id,third.id,first.id]);
  assert.equal(shiftLineCueOrder(sheet,second.id,1),false);
  assert.deepEqual(linePerformanceSchema.parse(sheet),sheet);
  assert.ok(!linePerformanceSchema.safeParse({...sheet,cues:[...sheet.cues,{...first,id:third.id}]}).success);
  assert.ok(!linePerformanceSchema.safeParse({...sheet,cues:[{...first,trackId:'deleted'}]}).success);
});

test('playhead keys extend an instance clip without moving prior keys or editing a shared preset', () => {
  const sheet = createLinePerformance(), who={characterId:'actor',instanceId:'2'}, base={x:.25,y:1,scale:1,rotation:0,opacity:1};
  const track=addLineTrack(sheet,'actor',{...who,name:'甲 · 第 2 个'});
  const preset=putLineCue(sheet,track.id,0,{kind:'playActorMotion',...who,wait:false,motion:{source:'preset',id:'nod'}});
  const start=putLineCue(sheet,track.id,1.5,{kind:'playActorMotion',...who,wait:false,motion:{source:'inline',duration:1,curves:{}}});
  for(const target of [.35,.45]) putLineActorKeys(sheet,who,track.name,1.9,base,{x:target},'add',start.id);
  putLineActorKeys(sheet,who,track.name,3.5,base,{rotation:10},'fixed',start.id);
  assert.equal(sheet.cues.length,2); assert.deepEqual(preset.action,{kind:'playActorMotion',...who,wait:false,motion:{source:'preset',id:'nod'}});
  assert.ok(start.action.kind==='playActorMotion'&&start.action.motion.source==='inline');
  const motion=start.action.motion; assert.equal(motion.duration,2); assert.equal(motion.curves.x?.length,2);
  assert.ok(Math.abs(motion.curves.x![1].at*motion.duration-.4)<1e-8);
  assert.ok(Math.abs(motion.curves.x![1].value-.2)<1e-8); assert.equal(motion.curves.y,undefined);
  assert.equal(motion.curves.rotation?.at(-1)?.mode,'fixed');
});

test('one authored marker per line, including across sheets; reused sheet IDs are scoped to the owning line', () => {
  const first = createLinePerformance('first'), second = createLinePerformance('second');
  putLineCue(first, addLineTrack(first, 'dialogue').id, 1, {kind:'lineText'});
  putLineCue(second, addLineTrack(second, 'voice').id, .25, {kind:'lineVoice'});
  assert.deepEqual(linePerformanceOwnerProblems([first, second]), []);
  putLineCue(second, addLineTrack(second, 'dialogue').id, 1.5, {kind:'lineText'});
  assert.match(linePerformanceOwnerProblems([first, second]).join(' '), /台词不能在不同演出中重复/);
  assert.match(linePerformanceOwnerProblems([first, first]).join(' '), /标识相同/);
  assert.deepEqual(linePerformanceOwnerProblems([first]), []);
});

test('text and flow projection preserve each sheet and its line owner even when copied IDs coincide', () => {
  const project=createProject(), node=project.nodes.find(item=>item.kind==='passage')!;
  function make(sound:string){const sheet=createLinePerformance('shared_sheet');putLineCue(sheet,addLineTrack(sheet,'sound').id,.25,{kind:'sound',assetId:sound});return sheet;}
  const one=make('paper'),two=make('bell'); project.assets.push(...['paper','bell'].map(id=>({id,name:id,kind:'audio' as const,path:id+'.wav'})));
  node.lines=[{id:'first_line',text:'第一句',actions:[{kind:'pause',seconds:.2},one]},{id:'second_line',text:'第二句',actions:[two]}];
  const text=projectToText(project); assert.match(text,/@本句演出：本句演出【shared_sheet】 来自【second_line】/); assert.doesNotMatch(text,/@演出实例/);
  const result=applyTextScript(project,text); assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.project.nodes.find(item=>item.kind==='passage')!.lines.map(line=>line.actions),node.lines.map(line=>line.actions));
  const broken=applyTextScript(project,text.replace('来自【second_line】','来自【missing_line】')); assert.ok(broken.issues.some(issue=>issue.message.includes('找不到唯一')));
  const source='# 段落：起步\n@本句演出\n旁白：一句'; const fresh=applyTextScript(project,source); assert.deepEqual(fresh.issues,[]);
  assert.deepEqual(fresh.project.nodes.find(item=>item.kind==='passage')!.lines[0].actions,applyTextScript(project,source).project.nodes.find(item=>item.kind==='passage')!.lines[0].actions);
});

test('nested resource references and local cue identities remain distinct when remapping',()=>{
  const sheet=createLinePerformance('stage_sheet'),track=addLineTrack(sheet,'sound');putLineCue(sheet,track.id,1,{kind:'sound',assetId:'sound_a'});
  assert.ok(collectReferences(sheet,actionShape).some(ref=>ref.kind==='asset'&&ref.id==='sound_a'));
  const updated=rewriteReferences(sheet,actionShape,ref=>ref.kind==='asset'?'sound_b':ref.kind==='lineTrack'?'track_b':undefined);
  assert.equal(updated.tracks[0].id,'track_b');assert.equal(updated.cues[0].trackId,'track_b');assert.deepEqual(updated.cues[0].action,{kind:'sound',assetId:'sound_b'});
});

test('format 29 is opt-in for sheets and independently serialized script data',()=>{
  const project=createProject();assert.ok(withAuthorWorkflowFormat(project).schemaVersion<29);
  const node=project.nodes.find(item=>item.kind==='passage')!;const sheet=createLinePerformance();
  node.lines[0].actions.push(sheet);const ready=withAuthorWorkflowFormat(project);assert.equal(ready.schemaVersion,29);assert.ok(projectSchema.safeParse(ready).success);
  assert.equal(withStoredTextFormat({schemaVersion:1,scriptText:{content:'旁白：本句演出'}}).schemaVersion,1);
  assert.equal(withStoredTextFormat({schemaVersion:1,scriptText:{content:'@本句演出\n旁白：本句演出'}}).schemaVersion,29);
});

test('overlapping writes report actor instance and property; touching ends and independent actors do not conflict',()=>{
  const project=createProject();project.characters.push({id:'actor',name:'甲',color:'#ffffff',expressions:[]});const sheet:LinePerformance=createLinePerformance();
  const track=addLineTrack(sheet,'actor',{characterId:'actor',name:'甲'});
  for(const at of [0,1])putLineCue(sheet,track.id,at,{kind:'playActorMotion',characterId:'actor',wait:false,motion:{source:'inline',duration:1,curves:{x:[{value:.1,at:1,easing:'linear'}]}}});
  assert.deepEqual(linePerformanceProblems(project,sheet),[]);sheet.cues[1].at=.5;assert.match(linePerformanceProblems(project,sheet).join(' '),/甲.*横向位置/);
});
