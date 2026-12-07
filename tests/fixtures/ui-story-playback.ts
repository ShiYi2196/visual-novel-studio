import { blueprintNodeDefaults, blueprintPin, createBlueprintGraph, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createPageCall } from '../../src/core/game-flow';
import { createProject, type Project, type UiComponent } from '../../src/core/model';
import { updateUiButtonClickPlan } from '../../src/core/ui-click-steps-authoring';
import { storyFlowVoicePath } from './story-flow-editor';

export function uiStoryPlaybackFixture(): Project {
  const project = createProject('调查手册');
  project.id = 'system_page_story_fixture'; project.schemaVersion = 28;
  const sceneId = project.scenes[0].id, place = { x: 0, y: 0, sceneId };
  const button = (id: string, text: string, y: number): UiComponent => ({ id, name: text || id, page: 'custom', kind: 'button', text, x: .25, y, width: .5, height: .12, style: { background: '#264b50', textColor: '#ffffff' } });
  project.ui.customPages = [{ id:'investigation', name:'调查桌', modal:true, background:'#16232a', components:[button('recall', '翻看口供', .18), button('graph_recall', '复述口供', .37), button('depart', '进入主线', .56), { ...button('leave', '收起调查桌', .75), action:'return' }] }];
  const presenter: UiComponent = { ...button('speaker_host', '对白呈现', .6), kind:'panel', objectRoot:true, width:.9, x:.05, height:.34, scriptBehaviors:[{ id:'present_say', graphId:'', event:'show', inputs:{}, builtin:{ type:'systemPresenter', version:1, fields:{ role:'say' } } }] };
  project.ui.customPages.push({ id:'testimony_skin', name:'口供对白', background:'#26313b', modal:true, components:[presenter,
    { ...button('witness', '', .08), kind:'text', binding:'speaker', parentId:presenter.id, x:.05 }, { ...button('spoken', '', .32), kind:'text', binding:'dialogue', parentId:presenter.id, x:.05, width:.88, height:.55 }, { ...button('testimony_caption', '证词记录', .1), kind:'text' }] });
  project.variables = ['resumed', 'visited'].map(id => ({ id, name: id, type:'number', initial:0, persistent:false }));
  project.assets = [{ id:'court_voice', name:'口供配音', kind:'audio', category:'voice', path:storyFlowVoicePath }];
  project.entryId = 'desk';
  const open = createPageCall(project, 'investigation', true);
  project.nodes = [
    { ...place, id:'desk', name:'调查', kind:'passage', lines:[{id:'outer_line', text:'调查结束。', actions:[{kind:'blueprint', blueprintId:open.id}]}], next:'over' },
    { ...place, id:'testimony', name:'证词', kind:'passage', lines:[{id:'first_line', text:'锁芯有一道刮痕。', voiceId:'court_voice', actions:[]}, {id:'second_line', text:'窗边还有水渍。', actions:[]}], next:'route' },
    { ...place, id:'route', name:'核实证词', kind:'choice', prompt:'核实哪项线索？', choices:[{id:'door', text:'查看门锁', target:'clue'}, {id:'later', text:'回到调查桌', target:'back'}] },
    { ...place, id:'clue', name:'线索', kind:'set', variableId:'visited', operation:'add', value:1, next:'back' },
    { ...place, id:'back', name:'返回调查', kind:'return' },
    { ...place, id:'mainline', name:'正式出发', kind:'passage', lines:[{id:'journey', text:'前往下一处现场。', actions:[]}], next:'over' },
    { ...place, id:'over', name:'结束', kind:'end' },
  ];
  const eventGraph = createBlueprintGraph('ui', '调查按钮事件');
  eventGraph.id = 'testimony_graph'; eventGraph.uiPageId = 'investigation';
  const click = blueprintNodeDefaults('eventClick'), play = blueprintNodeDefaults('playStory'), write = blueprintNodeDefaults('setVariable');
  play.pins = play.pins.filter(pin => pin.id !== 'nodeId');
  delete play.properties.targetKind; play.pins.push(blueprintPin('exec_out', '剧情返回后', 'output', 'exec'));
  Object.assign(click.properties, { componentId:'graph_recall' }); Object.assign(play.properties, { nodeId:'testimony', dialoguePageId:'testimony_skin', mode:'call' }); Object.assign(write.properties, { variableId:'resumed', value:2 });
  eventGraph.nodes.push(click, play, write); project.blueprints.push(eventGraph); synchronizeBlueprintSignatures(project);
  connectBlueprintPins(eventGraph, click.id, 'exec', play.id, 'exec_in'); connectBlueprintPins(eventGraph, play.id, 'exec_out', write.id, 'exec_in');
  const titleGraph = createBlueprintGraph('ui', '标题无进度时拒绝剧情调用');
  titleGraph.id = 'title_play_attempt';
  const attempt = blueprintNodeDefaults('playStory'), after = blueprintNodeDefaults('setVariable');
  attempt.pins = attempt.pins.filter(pin => pin.id !== 'nodeId');
  delete attempt.properties.targetKind; attempt.pins.push(blueprintPin('exec_out', '剧情返回后', 'output', 'exec'));
  Object.assign(attempt.properties, { nodeId:'testimony', mode:'call' }); Object.assign(after.properties, { variableId:'resumed', value:88 });
  titleGraph.nodes.push(attempt, after); project.blueprints.push(titleGraph); synchronizeBlueprintSignatures(project);
  connectBlueprintPins(titleGraph, titleGraph.nodes[0].id, 'exec', attempt.id, 'exec_in'); connectBlueprintPins(titleGraph, attempt.id, 'exec_out', after.id, 'exec_in');
  project.ui.components.push({ ...button('title_attempt', '标题播放测试', .14), page:'main', x:.6, width:.34, action:'blueprint', blueprintId:titleGraph.id });
  project.ui.components.push({ ...button('menu_attempt', '菜单播放测试', .14), page:'preferences', x:.62, width:.32, action:'blueprint', blueprintId:titleGraph.id });
  for (const [id, mode] of [['recall','call'], ['depart','jump']] as const) updateUiButtonClickPlan(project, 'investigation', id, plan => { plan.steps = [
    { id:'read', kind:'playStory', mode, nodeId:mode === 'call' ? 'testimony' : 'mainline', ...(mode === 'call' ? { dialoguePageId:'testimony_skin' } : {}) },
    { id:'mark', kind:'setVariable', variableId:'resumed', value:{ version:1, type:'number', base:{kind:'literal', value:mode === 'call' ? 1 : 99} } },
  ]; });
  return project;
}
