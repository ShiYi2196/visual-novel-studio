import assert from 'node:assert/strict';
import test from 'node:test';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { initialPreviewStage, linePlaybackPlan } from '../src/core/line-preview';
import { expandPreviewActions, previewActionContext, previewLineCueExpansion } from '../src/core/preview-actions';
import { createProject, type LineCueAction } from '../src/core/model';
import { lineAuthoringProjectFormat } from '../src/core/project-format';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { compileProject } from '../src/runtime/compiler';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';

function sheet(id: string, waitForEnd: boolean, cues: Array<{ at: number; action: LineCueAction }>) {
  const result = createLinePerformance(id);
  result.waitForEnd = waitForEnd;
  for (const cue of cues) {
    const track = addLineTrack(result, cue.action.kind === 'lineText' ? 'dialogue' : cue.action.kind === 'lineVoice' ? 'voice' : 'command');
    putLineCue(result, track.id, cue.at, cue.action);
  }
  return result;
}

test('future nonblocking sheets do not delay the ordinary dialogue cursor', () => {
  const first = sheet('first', false, [{ at: 1.5, action: { kind: 'sound', assetId: 'paper' } }]);
  const second = sheet('second', false, [{ at: .4, action: { kind: 'lineVoice' } }]);
  const plan = linePlaybackPlan(initialPreviewStage(), [first, second, { kind: 'startDialogue' }]);
  assert.equal(plan.dialogueAt, 0);
  assert.equal(plan.actionsEnd, 0);
  assert.equal(plan.voiceAt, 400);
  assert.deepEqual(plan.performances?.map(range => [range.id, range.start, range.voiceAt]), [['first', 0, undefined], ['second', 0, 400]]);
  assert.deepEqual(plan.steps.filter(step => step.lineCue).map(step => [step.at, step.lineCue?.sheetId]), [[400, 'second'], [1500, 'first']]);
});

test('waitForEnd advances the authored cursor and preserves same-time cue order', () => {
  const performance = sheet('blocking', true, [
    { at: .5, action: { kind: 'sound', assetId: 'paper' } },
    { at: .5, action: { kind: 'lineText' } },
  ]);
  const plan = linePlaybackPlan(initialPreviewStage(), [performance, { kind: 'startDialogue' }]);
  assert.equal(plan.dialogueAt, 500);
  assert.equal(plan.actionsEnd, 500);
  assert.deepEqual(plan.steps.map(step => [step.at, step.action.kind, step.lineCue?.cueId]), [
    [500, 'sound', performance.cues[0].id],
    [500, 'lineText', performance.cues[1].id],
    [500, 'startDialogue', undefined],
  ]);
});

test('a blocking sheet moves the next sheet and ordinary action to its end', () => {
  const first = sheet('blocking', true, [{ at: .5, action: { kind: 'sound', assetId: 'paper' } }]);
  const second = sheet('after', false, [{ at: .2, action: { kind: 'sound', assetId: 'paper' } }]);
  const plan = linePlaybackPlan(initialPreviewStage(), [first, second, { kind: 'pause', seconds: .3 }, { kind: 'startDialogue' }]);
  assert.deepEqual(plan.performances?.map(range => range.start), [0, 500]);
  assert.equal(plan.actionsEnd, 800);
  assert.deepEqual(plan.steps.filter(step => step.lineCue).map(step => [step.at, step.lineCue?.sheetId]), [[500, 'blocking'], [700, 'after']]);
  assert.equal(plan.dialogueAt, 800);
});

test('preview applies an earlier parameter cue before a later blueprint branch without mutating the project', () => {
  const project = createProject('本句演出参数顺序');
  project.variables.push({ id: 'flag', name: 'Flag', type: 'boolean', initial: false, persistent: false });
  project.characters.push({ id: 'actor', name: '角色', color: '#ffffff', expressions: [
    { id: 'true', name: '真', assetId: 'portrait_true' }, { id: 'false', name: '假', assetId: 'portrait_false' },
  ] });
  const graph = createBlueprintGraph('effect', '读取本句参数');
  const branch = blueprintNodeDefaults('branch', 1); const read = blueprintNodeDefaults('getVariable', 2);
  Object.assign(read.properties, { variableId: 'flag', scope: 'project' });
  const yes = blueprintNodeDefaults('savedAction', 3); yes.properties.action = JSON.stringify({ kind: 'show', characterId: 'actor', expressionId: 'true', x: .5, y: 1, scale: 1, layer: 10, transition: 'none', lifetime: 'line', wait: false });
  const no = blueprintNodeDefaults('savedAction', 4); no.properties.action = JSON.stringify({ kind: 'show', characterId: 'actor', expressionId: 'false', x: .5, y: 1, scale: 1, layer: 10, transition: 'none', lifetime: 'line', wait: false });
  graph.nodes.push(branch, read, yes, no);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', branch.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', branch.id, 'condition'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'true', yes.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, branch.id, 'false', no.id, 'exec_in'), undefined);
  project.blueprints.push(graph);
  const performance = sheet('ordered_branch', false, [
    { at: .5, action: { kind: 'blueprint', blueprintId: graph.id } },
    { at: .2, action: { kind: 'storyCue', command: { operation: 'set', variableId: 'flag', mode: 'set', value: true } } },
  ]);
  const before = structuredClone(project);
  const context = previewActionContext(project);
  const actions = expandPreviewActions(project, [performance], context);
  const previewPerformance = actions.find(action => action.kind === 'linePerformance')!;
  const branchCue = previewPerformance.cues.find(cue => cue.action.kind === 'blueprint')!;
  const expanded = previewLineCueExpansion(branchCue);
  assert.equal(expanded?.unknown, false);
  assert.equal(expanded?.actions.some(action => action.kind === 'show' && action.expressionId === 'true'), true);
  const plan = linePlaybackPlan(initialPreviewStage(), actions, project);
  assert.deepEqual(plan.steps.map(step => [step.at, step.action.kind]), [[200, 'storyCue'], [500, 'show']]);
  assert.equal(context.variables.flag, false);
  assert.deepEqual(project, before);
});

test('cross-sheet parameter dependencies stay unknown while unrelated sheets remain parallel', () => {
  const project = createProject('本句演出跨表参数');
  project.variables.push(
    { id: 'flag', name: 'Flag', type: 'boolean', initial: false, persistent: false },
    { id: 'other_flag', name: 'Other flag', type: 'boolean', initial: false, persistent: false },
  );
  project.characters.push({ id: 'actor', name: '角色', color: '#ffffff', expressions: [{ id: 'true', name: '真', assetId: 'portrait' }, { id: 'false', name: '假', assetId: 'portrait' }] });
  const graph = createBlueprintGraph('effect', '跨表读取参数');
  const branch = blueprintNodeDefaults('branch', 1); const read = blueprintNodeDefaults('getVariable', 2);
  Object.assign(read.properties, { variableId: 'flag', scope: 'project' });
  const yes = blueprintNodeDefaults('savedAction', 3); yes.properties.action = JSON.stringify({ kind: 'show', characterId: 'actor', expressionId: 'true', x: .5, y: 1, scale: 1, layer: 10, transition: 'none', lifetime: 'line', wait: false });
  const no = blueprintNodeDefaults('savedAction', 4); no.properties.action = JSON.stringify({ kind: 'show', characterId: 'actor', expressionId: 'false', x: .5, y: 1, scale: 1, layer: 10, transition: 'none', lifetime: 'line', wait: false });
  graph.nodes.push(branch, read, yes, no);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', branch.id, 'exec_in');
  connectBlueprintPins(graph, read.id, 'value', branch.id, 'condition');
  connectBlueprintPins(graph, branch.id, 'true', yes.id, 'exec_in');
  connectBlueprintPins(graph, branch.id, 'false', no.id, 'exec_in');
  project.blueprints.push(graph);
  const writer = sheet('writer', false, [{ at: .2, action: { kind: 'storyCue', command: { operation: 'set', variableId: 'flag', mode: 'set', value: true } } }]);
  const reader = sheet('reader', false, [{ at: .5, action: { kind: 'blueprint', blueprintId: graph.id } }]);
  const independentWriter = sheet('independent_writer', false, [{ at: .2, action: { kind: 'storyCue', command: { operation: 'set', variableId: 'other_flag', mode: 'set', value: true } } }]);
  const context = previewActionContext(project);
  const dependentActions = expandPreviewActions(project, [writer, reader], context);
  const dependentPlan = linePlaybackPlan(initialPreviewStage(), dependentActions, project);
  assert.equal(dependentPlan.steps.some(step => step.action.kind === 'show'), false);
  assert.equal(dependentPlan.performances?.find(range => range.id === 'reader')?.end, undefined);
  const independentContext = previewActionContext(project);
  const independentActions = expandPreviewActions(project, [independentWriter, reader], independentContext);
  const independentPlan = linePlaybackPlan(initialPreviewStage(), independentActions, project);
  assert.equal(independentPlan.steps.some(step => step.action.kind === 'show' && step.action.expressionId === 'false'), true);
});

test('a route cue ends later ranges and does not synthesize a later voice time', () => {
  const performance = sheet('route', false, [
    { at: .2, action: { kind: 'storyCue', command: { operation: 'route', targetId: 'next' } } },
    { at: 1, action: { kind: 'lineVoice' } },
  ]);
  const plan = linePlaybackPlan(initialPreviewStage(), [performance]);
  assert.equal(plan.storyExitAt, 200);
  assert.equal(plan.voiceAt, undefined);
  assert.equal(plan.performances?.[0].end, 200);
});

test('compiler keeps cue origins and nested blueprint calls inside the sheet', () => {
  const project = createProject('本句演出编译');
  project.schemaVersion = lineAuthoringProjectFormat;
  project.assets.push({ id: 'paper', name: 'Paper', kind: 'audio', path: 'paper.wav' });
  const nested = blueprintFromPerformance(project, [{ kind: 'sound', assetId: 'paper' }], '嵌套音效');
  project.blueprints.push(nested);
  const performance = sheet('compile', false, [{ at: .25, action: { kind: 'blueprint', blueprintId: nested.id } }]);
  const node = project.nodes.find(item => item.kind === 'passage')!;
  node.lines = [{ id: 'line', text: '测试', actions: [performance] }];
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(diagnostic => diagnostic.severity === 'error'), []);
  const source = result.files['game/story.rpy'];
  assert.match(source, /vn_line_cue_register\(\[\[0\.25,/);
  assert.match(source, /call expression vn_line_cue_label/);
  assert.match(source, new RegExp(`call vn_blueprint_${nested.id}`));
  assert.ok(Object.values(result.sourceMap).some(origin => origin.lineId === 'line' && origin.sheetId === performance.id && origin.cueId === performance.cues[0].id));
});
