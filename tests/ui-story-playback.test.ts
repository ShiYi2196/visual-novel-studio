import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema } from '../src/core/model';
import { sceneInteractionProjectFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectReferences, rewriteScopedProjectIdentity } from '../src/core/project-references';
import { removeUiPageParameter, uiPageInputValues } from '../src/core/ui-page-interface';
import { uiStoryPlaybackUses } from '../src/core/ui-story-playback-target';
import { uiClickPlanSchema } from '../src/core/ui-interaction-stack-schema';
import { uiStoryPlaybackFixture } from './fixtures/ui-story-playback';
import { createOptionalUiPanel } from '../src/core/ui-optional-panels';

test('剧情调用中暂停保护原台词和选项，取消返回标题后可接着走完原分支', () => {
  const project = uiStoryPlaybackFixture(), desk = project.ui.customPages[0];
  createOptionalUiPanel(project, 'pause');
  project.ui.menuShortcutPage = 'pause';
  const leave = project.ui.components.find(item => item.page === 'pause' && item.action === 'mainMenu')!;
  const escape: UiPreviewEvent = { kind: 'key', key: 'K_ESCAPE' };
  const events: UiPreviewEvent[] = [{ kind: 'click', componentId: 'graph_recall' }];
  const sample = (...extra: UiPreviewEvent[]) => previewUiLogic(project, desk.components, desk.id, {}, [...events, ...extra], { host: 'story' });
  const initial = sample();
  assert.equal(initial.storyData.dialogue, '锁芯有一道刮痕。');
  const advance: UiPreviewEvent = { kind: 'storyAdvance', pageInstance: initial.storyPlayback!.pageInstance };
  events.push(escape, advance, { kind: 'click', componentId: leave.id });
  const prompt = sample();
  assert.equal(prompt.pageId, 'ui:messageBox');
  const requestId = prompt.layers.at(-1)!.instance;
  const title = sample({ kind: 'confirm', requestId, value: true });
  assert.equal(title.pageId, 'ui:main');
  assert.equal(title.storyPlayback, undefined);
  assert.deepEqual(title.layers.map(layer => layer.pageId), ['ui:main']);
  assert.equal(title.variables.resumed, 0);
  assert.equal(sample({ kind: 'confirm', requestId, value: true }, advance, escape).pageId, 'ui:main');
  events.push({ kind: 'confirm', requestId, value: false });
  assert.equal(sample().pageId, 'ui:pause');
  events.push({ kind: 'cancelPage', pageId: 'ui:pause' });
  assert.deepEqual(sample().storyPlayback, initial.storyPlayback);
  events.push(advance);
  assert.equal(sample().storyData.dialogue, '窗边还有水渍。');
  events.push(advance);
  const choices = sample(), page = choices.layers.at(-1)!;
  const pick: UiPreviewEvent = { kind: 'record', pageInstance: page.instance, componentId: page.components.find(row => row.component.kind === 'choiceList')!.component.id,
    generation: choices.repeatPreview.choiceGeneration, recordKey: 'route:door' };
  events.push(escape, pick);
  assert.equal(sample().pageId, 'ui:pause');
  assert.equal(sample().variables.resumed, 0);
  events.push(escape);
  assert.equal(sample().layers.at(-1)?.instance, page.instance);
  const done = sample(pick);
  assert.equal(done.pageId, desk.id);
  assert.equal(done.variables.resumed, 2);
  assert.equal(done.variables.visited, 1);
});

for (const [button, resumed] of [['recall',1], ['graph_recall',2]] as const) test(`${button} 的真实对白与分支完成后才恢复原调查页`, () => {
  const project = uiStoryPlaybackFixture(), desk = project.ui.customPages[0];
  const events: UiPreviewEvent[] = [], state = () => previewUiLogic(project, desk.components, desk.id, {}, events, {host:'story'});
  const owner = state().layers[0].instance;
  events.push({kind:'click', componentId:button});
  let view = state();
  assert.equal(view.storyData.dialogue, '锁芯有一道刮痕。'); assert.equal(view.pageId, 'testimony_skin'); assert.equal(view.variables.resumed, 0);
  events.push({kind:'storyAdvance', pageInstance:view.storyPlayback!.pageInstance}); view = state();
  assert.equal(view.storyData.dialogue, '窗边还有水渍。');
  events.push({kind:'storyAdvance', pageInstance:view.storyPlayback!.pageInstance}); view = state();
  const choices = view.layers.at(-1)!;
  events.push({kind:'record', pageInstance:choices.instance, componentId:choices.components.find(row => row.component.kind === 'choiceList')!.component.id, generation:view.repeatPreview.choiceGeneration, recordKey:'route:door'}); view = state();
  assert.equal(view.pageId, desk.id); assert.equal(view.layers[0].instance, owner); assert.equal(view.variables.resumed, resumed); assert.equal(view.variables.visited, 1); assert.equal(view.storyPlayback, undefined);
});

test('正式跳转不保留点击余步，编译器复用剧本标签和原生对白标识', () => {
  const project = uiStoryPlaybackFixture(), desk = project.ui.customPages[0];
  const view = previewUiLogic(project, desk.components, desk.id, {}, [{kind:'click', componentId:'depart'}]);
  assert.equal(view.storyData.dialogue, '前往下一处现场。'); assert.equal(view.variables.resumed, 0); assert.ok(!view.layers.some(page => page.pageId === desk.id));
 assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
});

test('标题宿主拒绝播放且不等待、不执行次要动作', () => {
  const project = uiStoryPlaybackFixture();
  const view = previewUiLogic(project, project.ui.components.filter(row => row.page === 'main'), 'ui:main', {}, [{kind:'click', componentId:'title_attempt'}]);
  assert.equal(view.pageId, 'ui:main'); assert.equal(view.storyPlayback, undefined); assert.equal(view.variables.resumed, 0); assert.match(view.stopReason ?? '', /标题或独立系统菜单/);
});

test('剧情位置页面输入随调用指定段落，蓝图与按钮步骤读取同一快照', () => {
  const legacy = uiStoryPlaybackFixture(), desk = legacy.ui.customPages[0];
  assert.equal(projectSchema.safeParse(legacy).success, true);
  assert.equal(withAuthorWorkflowFormat(legacy).schemaVersion, 28);
  legacy.ui.pageInterfaces = { [desk.id]: { version: 1, outputs: [], inputs: [
    { id: 'passage', name: '要读的段落', direction: 'input', dataType: 'story', required: false, defaultValue: 'testimony' },
  ] } };
  const project = withAuthorWorkflowFormat(legacy);
  assert.equal(project.schemaVersion, sceneInteractionProjectFormat);
  assert.equal(projectSchema.safeParse(legacy).success, false);
  assert.deepEqual(uiPageInputValues(project, desk.id), { passage: 'testimony' });
  for (const passage of ['missing', 'route', 7]) assert.throws(() => uiPageInputValues(project, desk.id, { passage }), /类型不匹配|剧情段落不存在/);
  const step = project.ui.clickPlans?.flatMap(plan => plan.steps).find(step => step.id === 'read' && step.kind === 'playStory' && step.mode === 'call');
  assert.ok(step?.kind === 'playStory');
  step.target = { version: 1, type: 'story', base: { kind: 'pageInput', pageId: desk.id, parameterId: 'passage' } };
  const plan = project.ui.clickPlans!.find(plan => plan.steps.includes(step))!;
  assert.equal(uiClickPlanSchema.safeParse(plan).success, false);
  delete step.nodeId;
  assert.equal(uiClickPlanSchema.safeParse(plan).success, true);
  const graph = project.blueprints.find(graph => graph.id === 'testimony_graph')!, play = graph.nodes.find(node => node.type === 'playStory')!;
  const get = blueprintNodeDefaults('getPageInput'); get.properties = { pageId: desk.id, parameterId: 'passage' }; graph.nodes.push(get);
  delete play.properties.nodeId;
  synchronizeBlueprintSignatures(project);
  const wrong = blueprintNodeDefaults('literal'); wrong.properties.value = 'mainline'; graph.nodes.push(wrong);
  assert.match(connectBlueprintPins(graph, wrong.id, 'value', play.id, 'nodeId') ?? '', /文字不能传给剧情位置/);
  assert.equal(connectBlueprintPins(graph, get.id, 'value', play.id, 'nodeId'), undefined);
  for (const componentId of ['recall', 'graph_recall']) {
    const opened = previewUiLogic(project, desk.components, desk.id, {}, [{ kind: 'click', componentId }], { host: 'story', pageInputs: { passage: 'mainline' } });
    assert.equal(opened.storyData.dialogue, '前往下一处现场。');
    assert.equal(opened.variables.resumed, 0);
  }
  assert.throws(() => removeUiPageParameter(project, desk.id, 'inputs', 'passage'), /引用此页面接口/);
  assert.ok(uiStoryPlaybackUses(project, 'testimony').some(owner => owner.includes('的接口')));
  const reference = projectReferences(project).find(ref => ref.storyTarget && ref.id === 'testimony' && ref.path.at(-1) === 'defaultValue');
  assert.ok(reference);
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'node', id: 'testimony' }, 'new_testimony');
  assert.equal(uiPageInputValues(renamed, desk.id).passage, 'new_testimony');
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
});
