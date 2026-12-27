import assert from 'node:assert/strict';
import { projectSchema, type Project, type VariableValue } from '../../src/core/model';
import { bindStageHotspot } from '../../src/core/interaction-stage-edit';
import { insertInteractionBlueprint, interactionBlueprintCall } from '../../src/core/interaction-blueprint';
import { interactionObjectFor, interactionPreviewObjects } from '../../src/core/interaction-object-preview';
import { applyInteractionReply, readInteractionReply } from '../../src/core/interaction-reply';
import { linePlaybackPlan, linePreviewSnapshot, sampleLinePlaybackFrame } from '../../src/core/line-preview';
import { bindObjectEvent } from '../../src/core/object-event';
import { previewActionRunner } from '../../src/core/preview-actions';
import type { PreviewRouteChoices } from '../../src/core/preview-route';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { validateProject } from '../../src/core/validate';
import { createVisualObject } from '../../src/core/visual-object';
import { bindObjectEventCounters } from './aihong-interaction';

export function checkInteractionBlueprintParity(original: Project) {
  checkClick(original, '手绘区域');
  const project = structuredClone(original);
  const inspect = project.nodes.find(item => item.id === 'inspect');
  assert.ok(inspect?.kind === 'interaction');
  const [alley, talk, gone] = inspect.hotspots;
  const passage = project.nodes.find(item => item.kind === 'passage' && item.next === inspect.id);
  assert.ok(passage?.kind === 'passage');
  const rain = passage.lines.find(line => line.id === 'rain');
  const portrait = rain?.actions.find(action => action.kind === 'show');
  const beforeInspect = passage.lines.find(line => line.id === 'before_inspect');
  assert.ok(rain && portrait?.characterId === 'heroine' && beforeInspect?.silent);
  const retained = beforeInspect.actions.find(action => action.kind === 'show');
  assert.ok(retained?.characterId === 'heroine');
  retained.lifetime = 'persistent';
  portrait.transition = 'dissolve';
  portrait.duration = .2;
  portrait.wait = true;
  const sign = createVisualObject('text');
  Object.assign(sign, { text: '沿街走走', name: '路牌', persistent: true, width: .21, height: .12 });
  Object.assign(sign.keyframes[0], { x: .18, y: .5 });
  beforeInspect.actions.push(sign);
  bindObjectEventCounters(project, passage.id,
    { line: rain, action: portrait, variableId: 'heroine_shows', name: '阿宁入场次数' },
    { line: beforeInspect, action: sign, variableId: 'sign_shows', name: '显示路牌次数' });
  const water = project.nodes.find(item => item.id === 'water');
  assert.ok(water?.kind === 'passage');
  project.variables.push({ id: 'road_seen', name: '路牌已出现', type: 'boolean', initial: false, persistent: false },
    { id: 'road_score', name: '路牌线索', type: 'number', initial: 6, persistent: false });
  bindObjectEvent(project, { nodeId: passage.id, lineId: beforeInspect.id, index: 0, expected: beforeInspect.actions[0],
    starter: { kind: 'flag', variableId: 'road_seen', name: '路牌已出现', value: true } });
  const hide = { kind: 'hideVisual', instanceId: sign.instanceId } as const;
  const index = water.lines[0].actions.push(hide) - 1;
  bindObjectEvent(project, { nodeId: water.id, lineId: water.lines[0].id, index, expected: hide,
    starter: { kind: 'counter', variableId: 'road_score', name: '路牌线索', value: -2 } });
  bindStageHotspot(project, inspect, alley, { kind: 'visual', instanceId: sign.instanceId });
  alley.target = inspect.id;
  alley.condition = { kind: 'compare', variableId: 'favor', operator: 'gte', value: 3 };
  insertInteractionBlueprint(project, { nodeId: inspect.id, hotspotId: alley.id, expectedTarget: inspect.id,
    starter: { kind: 'flag', name: '已检查路牌', value: true }, once: { expectedCondition: alley.condition } });
  const reply = readInteractionReply(project, inspect.id, alley.id);
  assert.ok(typeof reply !== 'string');
  const replyId = applyInteractionReply(project, reply, { text: '路牌指向河岸。', speakerId: 'heroine', route: 'return' });
  const road = project.nodes.find(item => item.id === replyId);
  assert.ok(road?.kind === 'passage');
  road.lines[0].id = 'alley_response';
  bindStageHotspot(project, inspect, talk, { kind: 'actor', characterId: 'heroine' });
  bindStageHotspot(project, inspect, gone, { kind: 'actor', characterId: 'guest' });
  delete gone.characterId;
  Object.assign(talk, { x: .9, y: .1, width: .08, height: .1 });
  requireProjectFormat(project, pageAndBindingFormat(project));
  checkClick(project, '绑定对象');
}

function checkObjectEvents(values: Record<string, VariableValue>, heroine: number, sign: number, total: number, score = 6) {
  assert.equal(values.heroine_shows, heroine, '阿宁入场事件执行次数错误');
  assert.equal(values.sign_shows, sign, '路牌显示事件执行次数错误');
  assert.equal(values.object_event_total, total, '对象事件传入的增量或累计值错误');
  assert.equal(values.road_seen, sign === 1, '记录开关示例执行时机错误');
  assert.equal(values.road_score, score, '累计数值示例未按负数扣分');
}

function checkEntrance(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage' && node.next === 'inspect');
  assert.ok(passage?.kind === 'passage');
  const { before, context, line } = linePreviewSnapshot(project, { nodeId: passage.id, lineId: 'rain' }, 0);
  assert.ok(line && !context.incomplete);
  context.yieldStageActions = true;
  const runner = previewActionRunner(project, line.actions, context);
  let entrances = 0;
  for (const request of runner.iterator) {
    assert.ok(request.kind === 'stage');
    if (request.action.kind !== 'show') continue;
    entrances++;
    const plan = linePlaybackPlan(before, runner.actions, project);
    assert.equal(plan.dialogueAt, 200, '对白必须等待角色入场结束');
    const halfway = sampleLinePlaybackFrame(before, plan, 100);
    assert.ok(halfway.transition?.type === 'dissolve');
    assert.equal(halfway.transition.before.actors.has('heroine'), false);
    const portrait = halfway.state.actors.get('heroine');
    assert.ok(portrait);
    assert.equal(portrait.opacity * halfway.transition.progress, .5, '入场中点的立绘可见度错误');
    checkObjectEvents(context.variables, 0, 0, 0);
    const settled = sampleLinePlaybackFrame(before, plan, plan.dialogueAt);
    assert.equal(settled.transition, undefined);
    assert.equal(settled.state.actors.get('heroine')?.opacity, 1);
  }
  assert.equal(entrances, 1);
  assert.ok(!runner.failed() && !context.incomplete, runner.failureReason());
  assert.equal(line.id, 'rain');
  checkObjectEvents(context.variables, 1, 0, 2);
}

function checkInteractionRoute(project: Project, onceId?: string) {
  const inspect = project.nodes.find(node => node.id === 'inspect');
  assert.ok(inspect?.kind === 'interaction');
  const talk = inspect.hotspots.find(area => area.id === 'talk');
  const call = interactionBlueprintCall(project.nodes.find(node => node.id === talk?.target));
  assert.ok(call && call.node.next === 'add');
  const routeChoices: PreviewRouteChoices = {};
  function snapshot(nodeId: string, lineId?: string, actionCount?: number) {
    const state = linePreviewSnapshot(project, { nodeId, lineId, routeChoices }, actionCount);
    assert.equal(state.context.incomplete, false, `${nodeId} 预演未完成。${state.routeNote}`);
    assert.equal(state.line?.id, lineId);
    return state;
  }
  const first = snapshot(inspect.id);
  assert.equal(first.context.variables.favor, 3);
  if (onceId) {
    checkEntrance(project);
    const [alley, , gone] = inspect.hotspots;
    assert.ok(alley.objectTarget?.kind === 'visual' && talk?.objectTarget?.kind === 'actor' && gone.objectTarget?.kind === 'actor');
    const objects = interactionPreviewObjects(project, first.after);
    assert.ok(interactionObjectFor(objects, alley.objectTarget)?.rect);
    const portrait = interactionObjectFor(objects, talk.objectTarget)?.rect;
    assert.ok(portrait && portrait.x < .8, '角色热点错误地使用了手绘位置');
    assert.equal(interactionObjectFor(objects, gone.objectTarget)?.rect, undefined);
    assert.equal(first.context.variables[onceId], false);
    checkObjectEvents(first.context.variables, 1, 1, 7);
    routeChoices['inspect:0'] = 'hotspot:alley';
    const reply = project.nodes.find(node => node.kind === 'passage' && node.lines[0]?.id === 'alley_response');
    assert.ok(reply?.kind === 'passage' && reply.next === inspect.id);
    const response = snapshot(reply.id, 'alley_response').context.variables;
    assert.equal(response[onceId], true);
    assert.equal(response.favor, 3);
    checkObjectEvents(response, 1, 1, 7);
  }
  routeChoices[onceId ? 'inspect:1' : 'inspect:0'] = 'hotspot:talk';
  const beforeClick = snapshot(call.node.id, call.line.id, 0);
  assert.deepEqual(beforeClick.routeDecisions.map(({ key, selected }) => [key, selected]), Object.entries(routeChoices));
  const available = beforeClick.routeDecisions.map(({ options }) => options.map(option => option.id).filter(id => id.startsWith('hotspot:')));
  assert.deepEqual(available[0], ['hotspot:alley', 'hotspot:talk']);
  assert.equal(beforeClick.context.variables.favor, 3);
  if (onceId) {
    assert.deepEqual(available[1], ['hotspot:talk']);
    assert.equal(beforeClick.context.variables[onceId], true);
    checkObjectEvents(beforeClick.context.variables, 1, 1, 7);
  }
  const clicked = snapshot(call.node.id, call.line.id).context.variables;
  assert.equal(clicked.favor, 8);
  const bank = snapshot('water', 'bank').context.variables;
  assert.equal(bank.favor, 10);
  if (onceId) {
    checkObjectEvents(clicked, 1, 1, 7);
    checkObjectEvents(bank, 1, 1, 7, 4);
  }
}

function checkClick(source: Project, variant: '手绘区域' | '绑定对象') {
  const project = projectSchema.parse(source);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const follows = variant === '绑定对象';
  const onceId = project.variables.find(variable => variable.name === '已检查路牌')?.id;
  if (follows) assert.ok(onceId);
  const eventResult = follows ? '阿宁入场后累计值为 2，路牌显示后为 7，点击后仍为 7。显示路牌回应后返回调查，只剩阿宁可点击。' : '';
  checkInteractionRoute(project, onceId);
  console.log(`核心预演${variant}通过，点击前好感度为 3，执行点击蓝图和原后文后为 10。${eventResult}`);
}
