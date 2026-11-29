import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlueprintGraph } from '../src/core/blueprint';
import { blueprintUsages } from '../src/core/blueprint-usages';
import { buildExtension } from '../src/core/extension-authoring';
import { planExtension } from '../src/core/extensions';
import { createProject } from '../src/core/model';
import { createUiActionModule } from '../src/core/ui-action-module';
import { control, expectCandidate, install, sha256 } from './helpers/extension-packages';
import { actionShape, collectReferences, projectIdentities, projectRecoverySnapshotShape, projectReferences, projectShape, referenceContext, rewriteReferences, rewriteScopedProjectIdentity, scopedReferenceUses, uiClickPlanShape, uiDraftReferencesShape, uiValueStackShape, undescribedIdentities, type ReferenceOwner } from '../src/core/project-references';
import { blueprintNodeShape } from '../src/core/blueprint-node-references';

const stack = <Base>(base: Base, type = 'string') => ({ version: 1, type, base });
const input = (id: string) => ({ id, name: id, dataType: 'string' });
const action = (id: string) => ({ id, label: id, role: 'other' });
const interfaceFor = (id: string) => ({ version: 1, inputs: [input(id)], outputs: [input(id)], dialogActions: [action(id)] });
const mount = (plan: string) => ({ id: 'button', page: 'custom', scriptBehaviors: [{ id: 'mount', graphId: '', event: 'click', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan } } }] });
const pageOwner = (id: string): ReferenceOwner => ({ kind: 'page', id });
const planOwner = (id: string): ReferenceOwner => ({ kind: 'uiClickPlan', id });
const fromOutput = (stepId: string, outputId: string) => stack({ kind: 'stepOutput', stepId, outputId });

test('structured atoms visit typed resources, both conditional arms and template atoms; plain text, row fields and modifiers are never guessed', () => {
  const source = { ...stack({ kind: 'template', parts: ['same', { kind: 'literal', value: 'same' }, { kind: 'resource', resource: 'object', id: 'same' },
    { kind: 'pageState', pageId: 'same', variableId: 'same' }, { kind: 'preference', key: 'characterVolume', characterId: 'same' },
    { kind: 'row', field: 'choiceText' }, { kind: 'system', field: 'slotPage' }] }),
    modifiers: [{ id: 'same', kind: 'affix', prefix: 'same', suffix: 'same' }, { id: 'format', kind: 'format', format: { prefix: 'same', emptyText: 'same' } }] };
  const hits = collectReferences(source, uiValueStackShape);
  assert.deepEqual(hits.map(hit => [hit.kind, hit.id, hit.owner]), [['component', 'same', undefined], ['customPage', 'same', undefined], ['pageVariable', 'same', pageOwner('same')], ['character', 'same', undefined]]);
  assert.deepEqual(undescribedIdentities(source, uiValueStackShape, new Set(['same', 'choiceText', 'slotPage'])), []);
  const choice = stack({ kind: 'select', condition: { kind: 'variable', variableId: 'flag' }, whenTrue: { kind: 'pageInput', pageId: 'left', parameterId: 'asset' }, whenFalse: { kind: 'resource', resource: 'asset', id: 'art' } }, 'asset');
  assert.deepEqual(collectReferences(choice, uiValueStackShape).map(hit => hit.kind), ['variable', 'customPage', 'pageInput', 'asset']);
  const items = { ...stack({ kind: 'literal', value: ['same', 'also'] }, 'list'), itemType: 'asset' };
  assert.deepEqual(rewriteReferences(items, uiValueStackShape, hit => hit.kind === 'asset' ? hit.id + '_new' : undefined).base.value, ['same_new', 'also_new']);
  assert.deepEqual(collectReferences({ ...items, itemType: 'string' }, uiValueStackShape), []);
});

test('host, branch target and producer have distinct owners even when every port and action has the same ID', () => {
  const shared = 'same';
  const branch = { value: shared, steps: [{ id: 'finish', kind: 'finishDialog', actionId: shared, outputs: { same: fromOutput('popup', shared) } }] };
  const plan = { id: 'purchase', inputs: [{ id: shared, type: 'string' }], outputs: [{ id: shared, type: 'string', value: fromOutput('popup', shared) }], steps: [
    { id: 'popup', kind: 'dialog', pageId: 'guest', inputs: { same: stack({ kind: 'planInput', inputId: shared }) }, branches: [branch] },
  ] };
  const project = { variables: [], ui: { clickPlans: [plan], pageInterfaces: { host: interfaceFor(shared), guest: interfaceFor(shared) }, customPages: [{ id: 'host', components: [mount(plan.id)] }] } };
  const hits = projectReferences(project).filter(hit => hit.role === 'use');
  const last = (suffix: string, kind: string) => hits.find(hit => hit.kind === kind && hit.path.join('.').endsWith(suffix));
  assert.deepEqual(last('branches.0.value', 'uiDialogAction')?.owner, pageOwner('guest'));
  assert.deepEqual(last('actionId', 'uiDialogAction')?.owner, pageOwner('host'));
  assert.deepEqual(last('outputs.same', 'pageOutput')?.owner, pageOwner('host'));
  assert.deepEqual(last('outputs.same.base.outputId', 'pageOutput')?.owner, pageOwner('guest'));
  assert.deepEqual(last('inputs.same', 'pageInput')?.owner, pageOwner('guest'));
  assert.deepEqual(last('inputId', 'uiClickPlanInput')?.owner, planOwner(plan.id));
  assert.deepEqual(last('stepId', 'uiClickStep')?.owner, planOwner(plan.id));
  assert.ok(last('builtin.fields.plan', 'uiClickPlan'));
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'pageOutput', id: shared, owner: pageOwner('host') }, 'host_result');
  assert.deepEqual(Object.keys(renamed.ui.clickPlans[0].steps[0].branches[0].steps[0].outputs), ['host_result']);
  assert.equal(renamed.ui.clickPlans[0].outputs[0].value.base.outputId, shared);
  assert.equal(renamed.ui.pageInterfaces.guest.outputs[0].id, shared);
  const twoHosts = structuredClone(project);
  twoHosts.ui.customPages.push({ id: 'guest', components: [mount(plan.id)] });
  assert.deepEqual(scopedReferenceUses(twoHosts, { kind: 'uiDialogAction', id: shared, owner: pageOwner('host') })[0].possibleOwners, [pageOwner('host'), pageOwner('guest')]);
  assert.throws(() => rewriteScopedProjectIdentity(twoHosts, { kind: 'uiDialogAction', id: shared, owner: pageOwner('host') }, 'renamed'), /共享/);
  assert.deepEqual(twoHosts.ui.pageInterfaces.host.dialogActions, [action(shared)]);
});

test('forward, disabled and sibling-branch producers never acquire the output identity of another page', () => {
  const output = (id: string, producer: string) => ({ id, kind: 'setVariable', variableId: 'destination', value: fromOutput(producer, 'answer') });
  const plan = { id: 'check', steps: [output('early', 'later'), { id: 'choice', kind: 'dialog', pageId: 'middle', branches: [
    { value: 'one', steps: [{ id: 'inner', kind: 'dialog', pageId: 'inner_page' }, output('own', 'inner'), output('parent', 'choice')] },
    { value: 'two', steps: [output('other', 'inner')] },
  ] }, { id: 'later', kind: 'dialog', pageId: 'later_page' }, { id: 'disabled', kind: 'dialog', pageId: 'disabled_page', enabled: false }, output('outside', 'inner'), output('disabled_read', 'disabled')],
  outputs: [{ id: 'final', value: fromOutput('later', 'answer') }] };
  const refs = collectReferences(plan, uiClickPlanShape).filter(hit => hit.kind === 'pageOutput');
  assert.deepEqual(refs.map(hit => hit.owner?.id).sort(), ['inner_page', 'later_page', 'middle']);
});

test('local steps, plan ports and graph module contracts remap without changing unrelated resources sharing their names', () => {
  const make = (id: string) => ({ id, reusable: true, inputs: [{ id: 'match', type: 'list', itemType: 'asset', defaultValue: ['match'] }], steps: [
    { id: 'match', kind: 'module', graphId: 'worker', inputs: { match: stack({ kind: 'planInput', inputId: 'match' }) } },
    { id: 'write', kind: 'setVariable', variableId: 'match', value: fromOutput('match', 'match') },
  ] });
  const project = { variables: [{ id: 'match', type: 'string' }], assets: [{ id: 'match' }], ui: { clickPlans: [make('first'), make('second')] }, blueprints: [{ id: 'worker', exposedInputs: [input('match')], exposedOutputs: [input('match')],
    actionModule: { eventId: 'match', passOutputId: 'match' }, componentDefinition: { version: 2, events: [{ id: 'match', event: 'click' }] } }] };
  const refs = projectReferences(project);
  assert.deepEqual(refs.filter(hit => hit.kind === 'graphOutput' && hit.role === 'use').map(hit => hit.owner), Array(3).fill({ kind: 'graph', id: 'worker' }));
  assert.ok(refs.some(hit => hit.kind === 'variable' && hit.writes));
  assert.ok(refs.some(hit => hit.kind === 'asset' && hit.path.includes('defaultValue')));
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'uiClickStep', id: 'match', owner: planOwner('first') }, 'different');
  assert.equal(renamed.ui.clickPlans[0].steps[0].id, 'different');
  assert.equal(renamed.ui.clickPlans[0].steps[1].value?.base.stepId, 'different');
  assert.deepEqual(renamed.ui.clickPlans[1], project.ui.clickPlans[1]);
  assert.equal(renamed.ui.clickPlans[0].steps[1].variableId, 'match');
  assert.equal(renamed.ui.clickPlans[0].steps[1].value?.base.outputId, 'match');
  assert.equal(renamed.ui.clickPlans[0].inputs[0].id, 'match');
  assert.deepEqual(renamed.blueprints, project.blueprints);
  assert.throws(() => rewriteScopedProjectIdentity(project, { kind: 'uiClickStep', id: 'match' }, 'different'), /所属/);
});

test('dynamic pin defaults, properties and external links all follow the selected plan, never an unrelated graph or a plain string', () => {
  const plan = (id: string) => ({ id, inputs: [{ id: 'source', type: 'variable' }, { id: 'label', type: 'string' }], outputs: [{ id: 'result', type: 'asset' }], steps: [] });
  const call = (id: string, planId: string) => ({ id, type: 'runClickPlan', pins: [{ id: 'arg_source', dataType: 'string', defaultValue: 'score' }, { id: 'arg_label', dataType: 'string', defaultValue: 'score' }, { id: 'out_result', dataType: 'asset' }], properties: { planId, arg_source: 'score', arg_label: 'score' } });
  const project = { variables: [{ id: 'score', type: 'number' }], ui: { clickPlans: [plan('one'), plan('two')] }, blueprints: [{ id: 'caller', nodes: [call('first', 'one'), call('second', 'two')], links: [
    { id: 'wire', fromNodeId: 'first', fromPinId: 'out_result', toNodeId: 'second', toPinId: 'arg_source' },
    { id: 'other', fromNodeId: 'second', fromPinId: 'out_result', toNodeId: 'first', toPinId: 'arg_source' },
  ] }] };
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'uiClickPlanInput', id: 'source', owner: planOwner('one') }, 'origin');
  assert.deepEqual(renamed.blueprints[0].nodes[0].pins.map(pin => pin.id), ['arg_origin', 'arg_label', 'out_result']);
  assert.deepEqual(Object.keys(renamed.blueprints[0].nodes[0].properties), ['planId', 'arg_origin', 'arg_label']);
  assert.equal(renamed.blueprints[0].nodes[1].pins[0].id, 'arg_source');
  assert.deepEqual(renamed.blueprints[0].links.map(link => link.toPinId), ['arg_source', 'arg_origin']);
  const value = rewriteScopedProjectIdentity(project, { kind: 'variable', id: 'score' }, 'points');
  for (const node of value.blueprints[0].nodes) { assert.equal(node.pins[0].defaultValue, 'points'); assert.equal(node.properties.arg_source, 'points'); assert.equal(node.properties.arg_label, 'score'); }
});

test('scheme overrides, prefab definitions, managed baselines, recovery and in-memory draft snapshots keep the same typed dependencies', () => {
  const control = { ...mount('change'), propertyControls: { text: { mode: 'follow', stack: stack({ kind: 'pageInput', pageId: 'survey', parameterId: 'title' }) } } };
  const plan = { id: 'change', name: 'change', steps: [{ id: 'show', kind: 'animation', targetId: 'target', presetId: 'motion' }, { id: 'shake', kind: 'animation', presetId: 'builtin_shake' }], inputs: [{ id: 'title', type: 'string', defaultValue: 'target' }] };
  const prefab = { id: 'form', components: [control] };
  const project = { variables: [], ui: { clickPlans: [plan], prefabs: [prefab], instances: [{ id: 'night', components: [control] }], prefabInstances: [{ id: 'placed', prefabId: 'form', baseline: structuredClone(prefab) }],
    confirmation: { routes: { quit: { pageId: 'survey', inputs: { title: stack({ kind: 'system', field: 'slotTitle' }) }, acceptActionId: 'go', when: stack({ kind: 'variable', variableId: 'enabled' }, 'boolean') } } },
    pageInterfaces: { survey: { ...interfaceFor('title'), dialogActions: [action('go')] } } },
    extensions: { installed: [{ idMap: { package_plan: 'change' }, resources: [{ kind: 'clickPlan', id: 'package_plan', projectId: 'change', baseline: structuredClone(plan) }] }], credits: [{ resourceIds: ['change'] }] } };
  const distinct = JSON.parse(JSON.stringify(project)) as typeof project;
  const context = referenceContext(projectIdentities(distinct), distinct.variables, distinct);
  const next = rewriteReferences(distinct, projectShape, found => found.kind === 'uiClickPlan' ? 'renamed' : found.kind === 'uiAnimationPreset' ? 'renamed_motion' : undefined, context);
  assert.equal(next.extensions.installed[0].idMap.package_plan, 'renamed'); assert.deepEqual(next.extensions.credits[0].resourceIds, ['renamed']);
  for (const copy of [next.ui.prefabs[0], next.ui.instances[0], next.ui.prefabInstances[0].baseline]) assert.equal(copy.components[0].scriptBehaviors[0].builtin.fields.plan, 'renamed');
  assert.deepEqual(next.extensions.installed[0].resources[0].baseline, next.ui.clickPlans[0]); assert.equal(next.extensions.installed[0].resources[0].id, 'package_plan');
  assert.deepEqual(next.ui.clickPlans[0].steps.map(step => step.presetId), ['renamed_motion', 'builtin_shake']);
  const draft = structuredClone(distinct); draft.ui.confirmation.routes.quit.when.base.variableId = 'draft_flag';
  for (const [shape, value, expected] of [[projectRecoverySnapshotShape, { project: distinct, uiDraft: draft }, 'uiDraft'], [uiDraftReferencesShape, { base: distinct, value: draft }, 'value']] as const) {
    const found = collectReferences(value, shape).find(hit => hit.id === 'draft_flag');
    assert.equal(found?.path[0], expected); assert.equal(found?.kind, 'variable');
  }
});

test('a whole recovery rewrite uses original identities; a conflicting argument key never overwrites draft data', () => {
  const page = { id: 'survey', components: [mount('end')] }, plan = { id: 'end', steps: [{ id: 'done', kind: 'finishDialog', actionId: 'submit', outputs: { title: stack({ kind: 'literal', value: 'title' }) } }] };
  const project = { variables: [], ui: { pageInterfaces: { survey: { ...interfaceFor('title'), dialogActions: [action('submit')] } }, clickPlans: [plan], customPages: [page] } };
  const recovery = { project, uiDraft: { ...project } };
  const next = rewriteReferences(recovery, projectRecoverySnapshotShape, found => {
    if (found.kind === 'customPage' || found.kind === 'uiClickPlan') return 'new_' + found.id;
    if (found.owner?.id === 'survey' && (found.kind === 'pageOutput' || found.kind === 'uiDialogAction')) return 'new_' + found.id;
  });
  for (const snapshot of [next.project, next.uiDraft]) {
    assert.deepEqual(Object.keys(snapshot.ui.pageInterfaces), ['new_survey']);
    assert.equal(snapshot.ui.clickPlans[0].steps[0].actionId, 'new_submit');
    assert.deepEqual(Object.keys(snapshot.ui.clickPlans[0].steps[0].outputs), ['new_title']);
    assert.equal(snapshot.ui.customPages[0].components[0].scriptBehaviors[0].builtin.fields.plan, 'new_end');
  }
  Object.assign(project.ui.clickPlans[0].steps[0].outputs, { collision: stack({ kind: 'literal', value: '不能丢失' }) });
  const before = structuredClone(project);
  assert.throws(() => rewriteScopedProjectIdentity(project, { kind: 'pageOutput', id: 'title', owner: pageOwner('survey') }, 'collision'), /覆盖/);
  assert.deepEqual(project, before);
});

test('shared draft subtrees are copied per location so equal IDs can resolve differently on different pages', () => {
  const definition = interfaceFor('common');
  const project = { variables: [], ui: { pageInterfaces: { first: definition, second: definition } } };
  const next = rewriteScopedProjectIdentity(project, { kind: 'pageInput', id: 'common', owner: pageOwner('first') }, 'changed');
  assert.equal(next.ui.pageInterfaces.first.inputs[0].id, 'changed'); assert.equal(next.ui.pageInterfaces.second.inputs[0].id, 'common');
  assert.equal(project.ui.pageInterfaces.first.inputs[0].id, 'common'); assert.equal(project.ui.pageInterfaces.second, definition);
});

test('write grants follow typed variable arguments through plan inputs, returned references and blueprint defaults, not a condition read or a string', () => {
  const identity = (id: string) => ({ kind: 'resource', resource: 'variable', id });
  const project = { variables: [], ui: { clickPlans: [
    { id: 'writer_plan', inputs: [{ id: 'target', type: 'variable', defaultValue: 'fallback_target' }], steps: [
      { id: 'dispatch', kind: 'module', graphId: 'writer', inputs: { target: stack({ kind: 'planInput', inputId: 'target' }, 'variable'), label: stack({ kind: 'literal', value: 'looks_like_id' }) } },
      { id: 'many', kind: 'module', graphId: 'writer', inputs: { targets: { ...stack({ kind: 'literal', value: ['first_target', 'second_target'] }, 'list'), itemType: 'variable' }, readonly: stack(identity('read_only'), 'variable') } },
    ] },
    { id: 'provider', steps: [], outputs: [{ id: 'selected', type: 'variable', value: stack({ kind: 'select', condition: { kind: 'variable', variableId: 'switch' }, whenTrue: identity('left'), whenFalse: identity('right') }, 'variable') }] },
    { id: 'consumer', steps: [{ id: 'pick', kind: 'plan', planId: 'provider' }, { id: 'send', kind: 'plan', planId: 'writer_plan', inputs: { target: fromOutput('pick', 'selected') } }] },
  ] }, blueprints: [{ id: 'writer', actionModule: { version: 1 }, componentDefinition: { version: 2, capabilities: { variables: [{ fieldId: 'target', access: 'readWrite' }, { fieldId: 'targets', access: 'readWrite' }, { fieldId: 'readonly', access: 'read' }] } } },
    { id: 'caller', nodes: [{ id: 'run', type: 'runClickPlan', pins: [{ id: 'arg_target', dataType: 'string', defaultValue: 'graph_default' }], properties: { planId: 'writer_plan', arg_target: 'graph_argument' } }] }] };
  const refs = projectReferences(project).filter(hit => hit.kind === 'variable' && hit.role === 'use');
  assert.deepEqual(refs.filter(hit => hit.writes).map(hit => hit.id).sort(), ['fallback_target', 'first_target', 'graph_argument', 'graph_default', 'left', 'right', 'second_target']);
  assert.deepEqual(refs.filter(hit => !hit.writes).map(hit => hit.id).sort(), ['read_only', 'switch']);
});

test('the blueprint caller inventory locates mounted and unattached plan steps and distinguishes action modules from ordinary calls', () => {
  const project = createProject(), graph = createBlueprintGraph('function', '示例动作'), button = control('choose', 'main', 'button', { name: '选择' });
  project.blueprints.push(graph);
  button.scriptBehaviors = [{ id: 'actions', event: 'click', graphId: '', inputs: {}, builtin: { type: 'clickSteps', version: 1, fields: { plan: 'mounted' } } }];
  project.ui.components = [button];
  project.ui.clickPlans = [{ id: 'mounted', version: 1, name: '选择流程', steps: [{ id: 'branch', kind: 'condition', enabled: false,
    condition: { type: 'boolean', version: 1, base: { kind: 'literal', value: true } }, branches: [{ value: true, steps: [{ id: 'work', kind: 'blueprint', graphId: graph.id,
      inputs: { zero: { type: 'number', version: 1, base: { kind: 'literal', value: 0 } }, source: { type: 'string', version: 1, base: { kind: 'variable', variableId: 'label' } } } }] }] }] },
    { id: 'spare', reusable: true, version: 1, name: '未挂载的预设', steps: [{ id: 'work', kind: 'module', graphId: graph.id }] }];
  const before = structuredClone(project), calls = blueprintUsages(project, graph.id);
  assert.equal(calls.length, 2); assert.notEqual(calls[0].key, calls[1].key);
  assert.deepEqual(calls[0].clickStep, { planId: 'mounted', stepId: 'work', branch: { parentId: 'branch', value: true } });
  assert.equal(calls[0].location.kind === 'ui' && calls[0].location.target.componentId, 'choose');
  assert.match(calls[0].label, /选择流程.*第 1 步.*满足.*第 1 步.*已停用/);
  assert.deepEqual(calls[0].inputs, { zero: 0 }); assert.deepEqual(calls[0].linkedInputs, ['source']);
  assert.deepEqual(calls[1].location, { kind: 'clickPlan', planId: 'spare', stepId: 'work' });
  assert.deepEqual(blueprintUsages(project, graph.id, { includeMounts: false }), [calls[0]]);
  assert.deepEqual(project, before);
});

test('removing a package may remove its plan and called graphs together but an external authored plan still protects the module or regular graph', () => {
  const source = createProject(), moduleId = createUiActionModule(source, 'script'), regular = createBlueprintGraph('function', '执行操作');
  source.blueprints.push(regular);
  source.ui.clickPlans = [{ id: 'published', version: 1, reusable: true, name: '发布的步骤', steps: [{ kind: 'module', id: 'module_call', graphId: moduleId }, { kind: 'blueprint', id: 'direct_call', graphId: regular.id }] }];
  const built = buildExtension(source, { pages: [], blueprints: [], clickPlans: ['published'] }, { id: 'tests.click-usage', name: '步骤使用位置', version: '1.0.0', author: '测试', license: 'CC0' }, {});
  assert.deepEqual(built.problems, []); assert.ok(built.manifest && built.project);
  const installed = expectCandidate(install(createProject(), { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } }));
  const record = installed.extensions!.installed[0];
  const remove = { kind: 'remove' as const, packageId: record.id };
  const removed = expectCandidate(planExtension(installed, remove));
  assert.ok(!removed.ui.clickPlans?.some(plan => plan.id === record.idMap.published));
  assert.ok(!removed.blueprints.some(graph => graph.id === record.idMap[moduleId] || graph.id === record.idMap[regular.id]));
  for (const [kind, id] of [['module', moduleId], ['blueprint', regular.id]] as const) {
    const project = structuredClone(installed);
    project.ui.clickPlans!.push({ id: 'retained', version: 1, name: '作者保留', steps: [{ id: 'invoke', kind, graphId: record.idMap[id] }] });
    const before = structuredClone(project), denied = planExtension(project, remove);
    assert.equal(denied.canApply, false); assert.equal(denied.candidate, undefined);
    assert.match(denied.problems.join('；'), /作者保留.*第 1 步/); assert.deepEqual(project, before);
  }
});

test('finishDataDialog without a page inherits its graph or snapshot page for the action, stored values, pin IDs and links', () => {
  const node = { id: 'close', type: 'finishDataDialog', properties: { actionId: 'done', out_ticket: 'icon' }, pins: [{ id: 'out_ticket', dataType: 'string', defaultValue: 'icon' }] };
  const link = { id: 'wire', fromNodeId: 'source', fromPinId: 'value', toNodeId: 'close', toPinId: 'out_ticket' };
  const graph = { id: 'page_graph', uiPageId: 'offer', nodes: [node], links: [link] };
  const iface = { inputs: [], outputs: [{ id: 'ticket', dataType: 'asset' }], dialogActions: [action('done')] };
  const project = { variables: [], blueprints: [graph], ui: { pageInterfaces: { offer: iface, 'ui:messageBox': { ...iface, outputs: [{ id: 'ticket', dataType: 'string' }] } } },
    extensions: { installed: [{ resources: [{ kind: 'gamePage', baseline: { page: { id: 'offer' }, pageInterface: iface, logic: { graphs: [{ ...graph, uiPageId: undefined }] } } }] }] } };
  const hits = projectReferences(project);
  for (const group of ['blueprints', 'extensions']) {
    const inGroup = hits.filter(hit => hit.role === 'use' && hit.path[0] === group);
    assert.deepEqual(inGroup.filter(hit => hit.kind === 'uiDialogAction').map(hit => hit.owner), [pageOwner('offer')]);
    assert.deepEqual(inGroup.filter(hit => hit.kind === 'pageOutput').map(hit => hit.owner), Array(3).fill(pageOwner('offer')));
    assert.equal(inGroup.filter(hit => hit.kind === 'asset' && hit.id === 'icon').length, 2);
  }
  const changed = rewriteScopedProjectIdentity(project, { kind: 'pageOutput', owner: pageOwner('offer'), id: 'ticket' }, 'receipt');
  for (const copy of [changed.blueprints[0], changed.extensions.installed[0].resources[0].baseline.logic.graphs[0]]) {
    assert.equal(copy.nodes[0].pins[0].id, 'out_receipt'); assert.deepEqual(copy.nodes[0].properties, { actionId: 'done', out_receipt: 'icon' }); assert.equal(copy.links[0].toPinId, 'out_receipt');
  }
  assert.equal(changed.ui.pageInterfaces['ui:messageBox'].outputs[0].id, 'ticket');
  const shape = blueprintNodeShape({ action: actionShape });
  const standalone = collectReferences(node, shape, { interactionScope: { pages: ['offer'] } });
  assert.ok(standalone.some(hit => hit.kind === 'uiDialogAction' && hit.owner?.id === 'offer'));
  assert.ok(!collectReferences(node, shape).some(hit => hit.owner?.id === 'ui:messageBox'));
  const explicit = collectReferences({ ...node, properties: { ...node.properties, pageId: 'other' } }, shape, { interactionScope: { pages: ['offer'] } });
  assert.ok(explicit.some(hit => hit.kind === 'uiDialogAction' && hit.owner?.id === 'other'));
});

test('a managed baseline uses its own saved port type even when the live plan now accepts text with the same spelling', () => {
  const plan = { id: 'work', inputs: [{ id: 'source', type: 'string' }], steps: [] };
  const baseline = { ...plan, inputs: [{ id: 'source', type: 'variable' }] };
  const graph = { id: 'graph', nodes: [{ id: 'run', type: 'runClickPlan', pins: [{ id: 'arg_source', dataType: 'string', defaultValue: 'same' }], properties: { planId: 'work', arg_source: 'same' } }] };
  const project = { variables: [{ id: 'same', type: 'number' }], ui: { clickPlans: [plan] }, blueprints: [graph], extensions: { installed: [{ resources: [{ kind: 'clickPlan', baseline }, { kind: 'blueprint', baseline: graph }] }] } };
  const original = structuredClone(project), refs = projectReferences(project).filter(hit => hit.role === 'use' && hit.kind === 'variable');
  assert.equal(refs.length, 2); assert.ok(refs.every(hit => hit.path[0] === 'extensions'));
  const next = rewriteReferences(project, projectShape, ref => ref.kind === 'variable' && ref.id === 'same' ? 'renamed' : ref.kind === 'uiClickPlanInput' && ref.id === 'source' ? 'argument' : undefined, referenceContext(projectIdentities(project), project.variables, project));
  assert.deepEqual(next.blueprints[0].nodes[0].properties, { planId: 'work', arg_argument: 'same' });
  const stored = next.extensions.installed[0].resources[1].baseline;
  assert.ok('nodes' in stored); assert.deepEqual(stored.nodes[0].properties, { planId: 'work', arg_argument: 'renamed' });
  assert.deepEqual(project, original);
});
