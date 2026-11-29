import assert from 'node:assert/strict';
import test from 'node:test';
import { compileBehaviorScript, evaluateBehaviorScriptTransaction } from '../src/core/behavior-script';
import { componentFieldTypeDefault, componentInputDefault, uiComponentArguments } from '../src/core/component-v2-contract';
import { componentInputReferencesProblem, componentInputsProblem, componentObjectCapability, componentScriptCapabilities } from '../src/core/component-v2-execution';
import { effectiveUiComponents } from '../src/core/model';
import { inspectUiBehaviorBindings, uiScriptArguments } from '../src/core/ui-script-behaviors';
import { validateProject } from '../src/core/validate';
import { reviewAutoClose, reviewAutoOnly, reviewComponentsFixture, reviewDefaults, reviewInterval, reviewPage, reviewWaitDuration, reviewWaitInterval, reviewWaitPage, reviewWaitingHosts } from './fixtures/review-component-semantics';

test('cleared defaults supply typed arguments to a real show script, without mutating its definition', () => {
  const { project, defaults, preview } = reviewComponentsFixture();
  const peers = effectiveUiComponents(project.ui).filter(component => component.page === 'say');
  const owner = peers.find(component => component.id === 'review_defaults')!, mount = owner.scriptBehaviors![0];
  const snapshot = structuredClone(defaults);
  assert.deepEqual(inspectUiBehaviorBindings(project, peers).problems, []);
  assert.deepEqual(validateProject(project).filter(problem => problem.severity === 'error'), []);
  const args = uiComponentArguments(defaults, mount, owner.id, {}, { parameter: () => undefined });
  assert.deepEqual(args, reviewDefaults);
  assert.equal(componentInputsProblem(defaults, args), undefined);
  assert.equal(componentInputReferencesProblem(project, defaults, args, peers, owner), undefined);
  assert.equal(componentFieldTypeDefault({ type: 'number', max: -3 }), -3);
  const result = preview([]);
  assert.equal(result.incomplete, false);
  assert.deepEqual(Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === owner.id)?.state, reviewDefaults);
  assert.deepEqual(defaults, snapshot);
});

test('missing required values and invalid nonempty references are rejected by field name before execution', () => {
  const { project, defaults } = reviewComponentsFixture();
  const peers = effectiveUiComponents(project.ui).filter(component => component.page === 'say');
  const host = peers.find(component => component.id === 'review_defaults')!, mount = host.scriptBehaviors![0];
  const resolve = () => uiComponentArguments(defaults, mount, host.id, {}, { parameter: () => undefined });
  const problems = () => inspectUiBehaviorBindings(project, peers, [host]).problems.map(problem => problem.message).join('\n');
  for (const id of ['amount', 'icon', 'object', 'target', 'variable']) {
    const pin = defaults.exposedInputs.find(pin => pin.id === id)!;
    pin.required = true;
    assert.equal(componentInputDefault(defaults, pin), undefined);
    assert.match(problems(), new RegExp(`${id}.*必填`));
    assert.match(componentInputsProblem(defaults, resolve())!, new RegExp(`${id}.*必填`));
    if (id !== 'amount') assert.match(componentInputsProblem(defaults, { ...resolve(), [id]: '' })!, new RegExp(`${id}.*必填`));
    pin.required = false;
  }
  mount.inputs.icon = { source: 'asset', assetId: 'missing_asset' };
  assert.match(problems(), /icon.*素材不存在/);
  assert.match(componentInputReferencesProblem(project, defaults, resolve(), peers, host)!, /icon.*素材不存在/);
  delete mount.inputs.icon;
  const definition = defaults.componentDefinition; assert.ok(definition?.version === 2);
  definition.capabilities = { objects: [{ fieldId: 'target', access: 'write' }], variables: [{ fieldId: 'variable', access: 'read' }] };
  const args = resolve();
  const capabilities = componentScriptCapabilities(project, defaults, args);
  assert.deepEqual(capabilities.components, {}); assert.deepEqual(capabilities.variables, {});
  assert.equal(componentObjectCapability(defaults, args, '', 'write'), false);
  assert.throws(() => evaluateBehaviorScriptTransaction(compileBehaviorScript('function change(target: component): void { setText(target, "x"); }', { version: 2 }), { target: '' }, { capabilities }), /未声明目标/);
  const legacy = { ...defaults, componentDefinition: undefined, script: { ...defaults.script!, version: 1 as const } };
  assert.deepEqual(uiScriptArguments(legacy, mount, host.id, {}, () => undefined), {});
});

test('two same-template hosts receive and return only the outputs of their own page instance', () => {
  const { button, yes, preview } = reviewComponentsFixture();
  const start = { kind: 'click' as const, componentId: button }, tick = { kind: 'advance' as const, seconds: reviewInterval };
  const opened = preview([start, tick]);
  assert.equal(opened.incomplete, false);
  const pair = opened.layers.filter(layer => layer.pageId === reviewPage);
  assert.deepEqual(pair.map(layer => [layer.mode, layer.inputs.marker, layer.outputs.owner]), [['shown', 'lower', 'lower'], ['confirm', 'upper', 'upper']]);
  assert.notEqual(pair[0].instance, pair[1].instance);
  assert.deepEqual(Object.values(opened.componentRuntime.instances).filter(instance => instance.identity.hostId === 'review_owner').map(instance => [instance.identity.pageToken, instance.state.sent]), pair.map(layer => [layer.instance, true]));
  const accepted = preview([start, tick, { kind: 'click', componentId: yes, pageInstance: pair[1].instance }]);
  assert.equal(accepted.incomplete, false);
  assert.equal(accepted.variables.review_return, 'upper');
  assert.deepEqual(accepted.layers.filter(layer => layer.pageId === reviewPage).map(layer => [layer.instance, layer.outputs.owner]), [[pair[0].instance, 'lower']]);
});

test('the timed lower overlay expires without waiting for a callback or dismissing its same-template confirmation', () => {
  const { autoButton, no, preview } = reviewComponentsFixture();
  const open = { kind: 'click' as const, componentId: autoButton }, tick = { kind: 'advance' as const, seconds: reviewAutoOnly + .1 };
  const before = preview([open]), pair = before.layers.filter(layer => layer.pageId === reviewPage);
  assert.deepEqual(pair.map(layer => [layer.mode, layer.inputs.marker]), [['shown', 'lower'], ['confirm', 'upper']]);
  const expired = preview([open, tick]);
  assert.deepEqual(expired.layers.filter(layer => layer.pageId === reviewPage).map(layer => layer.instance), [pair[1].instance]);
  assert.deepEqual(expired.pageResults.filter(result => result.pageId === reviewPage).map(result => [result.instance, result.reason]), [[pair[0].instance, 'completed']]);
  assert.equal(expired.variables.review_return, '');
  const cancelled = preview([open, tick, { kind: 'click', componentId: no, pageInstance: pair[1].instance }]);
  assert.deepEqual(cancelled.pageResults.filter(result => result.pageId === reviewPage).map(result => [result.instance, result.reason]), [[pair[0].instance, 'completed'], [pair[1].instance, 'cancelled']]);
  assert.equal(cancelled.variables.review_return, '');
  assert.ok([before, expired, cancelled].every(result => !result.incomplete));
});

test('each timer finishes its entire synchronous FIFO message chain before the next due timer', () => {
  const { preview } = reviewComponentsFixture();
  for (const count of [1, 2]) {
    const result = preview([{ kind: 'advance', seconds: count * reviewInterval }]);
    assert.equal(result.incomplete, false);
    assert.equal(result.variables.review_trace, 'AMNB'.repeat(count));
    assert.equal(Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === 'review_observer')?.state.seen, true);
    assert.equal(Object.values(result.componentRuntime.instances).find(instance => instance.identity.hostId === 'review_sender')?.state.ticks, count);
  }
});

test('same-template waiting component callbacks overlap, then only the lower overlay auto-closes', () => {
  const { waitButton, waitYes, preview } = reviewComponentsFixture();
  const click = { kind: 'click' as const, componentId: waitButton }, tick = (seconds: number) => ({ kind: 'advance' as const, seconds });
  const pending = preview([click, tick(reviewWaitInterval + .05)]);
  assert.equal(pending.incomplete, false); assert.equal(pending.stageWaiting, 2);
  assert.deepEqual(reviewWaitingHosts(pending), ['lower', 'upper'].map((input, index) => ({ kind: index ? 'native' : 'page', input, output: '--', started: true, finished: '--' })));
  const answered = preview([click, tick(reviewWaitInterval + reviewWaitDuration + .1)]);
  assert.equal(answered.incomplete, false);
  assert.deepEqual(reviewWaitingHosts(answered), ['lower', 'upper'].map((input, index) => ({ kind: index ? 'native' : 'page', input, output: input, started: true, finished: input })));
  const hosts = answered.layers.filter(layer => layer.pageId === reviewWaitPage);
  const expired = preview([click, tick(reviewAutoClose + .1)]);
  assert.deepEqual(reviewWaitingHosts(expired), reviewWaitingHosts(answered).slice(1));
  assert.deepEqual(expired.pageResults.filter(value => value.pageId === reviewWaitPage).map(result => [result.instance, result.reason, result.outputs?.owner]), [[hosts[0].instance, 'completed', 'lower']]);
  assert.equal(expired.variables.review_return, '');
  const accepted = preview([click, tick(reviewAutoClose + .1), { kind: 'click', componentId: waitYes, pageInstance: hosts[1].instance }]);
  assert.equal(accepted.incomplete, false); assert.equal(accepted.variables.review_return, 'upper');
  assert.deepEqual(accepted.pageResults.filter(value => value.pageId === reviewWaitPage).map(result => [result.instance, result.reason, result.outputs?.owner]), [[hosts[0].instance, 'completed', 'lower'], [hosts[1].instance, 'completed', 'upper']]);
});

test('a single 256-message budget spans all same-batch timers, releasing skipped timer leases', () => {
  for (const [burst, stopped] of [[128, false], [129, true]] as const) {
    const { project, preview } = reviewComponentsFixture();
    const sender = project.ui.components.find(host => host.id === 'review_sender')!;
    const graph = project.blueprints.find(graph => graph.id === 'qa_review_sender')!;
    graph.script!.source = `function tick(flag: string, log: string, count: number): void { for (let index = 0; index < ${burst}; index = index + 1) { emitMessage("review.first"); } }`;
    project.ui.components.splice(project.ui.components.findIndex(host => host.id === 'review_relay'), 1, { ...structuredClone(sender), id: 'review_second_sender' });
    const result = preview([{ kind: 'advance', seconds: reviewInterval }]);
    assert.equal(result.incomplete, stopped);
    assert.equal(result.variables.review_trace, stopped ? '' : '!');
    assert.equal(result.componentRuntime.messageSerial, burst * 2);
    assert.deepEqual(result.componentRuntime.messages, []);
    assert.ok(Object.values(result.componentRuntime.instances).every(instance => Object.values(instance.timers).every(timer => !timer.running)));
  }
});
