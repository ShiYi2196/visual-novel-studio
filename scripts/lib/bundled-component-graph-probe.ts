import assert from 'node:assert/strict';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { UiScriptBehavior } from '../../src/core/behavior-script-schema';
import { effectiveUiComponents, makeId, type Project } from '../../src/core/model';
import { uiBehaviorPageDispatch } from '../../src/core/ui-behavior-dispatch';
import { insertUiObject } from '../../src/core/ui-objects';
import { pythonLiteral as py } from '../../src/runtime/literals';

const visibleParameter = 'qa_bundle_blueprint_visible', captionParameter = 'qa_bundle_blueprint_caption', seed = '通报尚未抵达';
const initial = ['北线待命', '南线待命'], captions = ['北线已出发', '南线已到站'];
export const blueprintShots = ['04-blueprint-before.png', '05-blueprint-first.png', '06-blueprint-second.png'];
type DesktopBlueprint = { host: string; other: string; blueprintId: string; blueprintInstance: string; source: string };
type Mount = { owner: string; instance: string; source: string; target: string; object: string };
type Probe = { graph: string; name: string; mounts: Mount[]; nodes: Record<string, string>; links: string[][] };

export function deriveBlueprintProbe(project: Project, saved: DesktopBlueprint): Probe {
  const graph = project.blueprints.find(item => item.id === saved.blueprintId);
  assert.ok(graph?.componentDefinition && graph.kind === 'function' && !graph.script);
  const [entry] = graph.nodes; assert.ok(graph.nodes.length === 1 && entry.type === 'event' && !graph.links.length);
  const page = () => effectiveUiComponents(project.ui).filter(part => part.page === 'main');
  const owners = [saved.host, saved.other].map(id => { const host = page().find(part => part.id === id); assert.ok(host?.objectRoot); return host; });
  const desktopMount = owners[0].scriptBehaviors?.find(item => item.id === saved.blueprintInstance);
  assert.ok(desktopMount?.definition && desktopMount.graphId === graph.id && desktopMount.event === 'click' && desktopMount.sourceId === saved.source);
  assert.ok(!project.variables.some(variable => [visibleParameter, captionParameter].includes(variable.id)));
  project.variables.push({ id: visibleParameter, name: '显示蓝图验收对象', type: 'boolean', initial: false, persistent: false }, { id: captionParameter, name: '南线通报', type: 'string', initial: seed, persistent: false });

  graph.componentDefinition.targets = { target: 'text' };
  graph.exposedInputs = [blueprintPin('target', '目标文字', 'input', 'component'), blueprintPin('caption', '通报', 'input', 'string', '')];
  const readTarget = blueprintNodeDefaults('getInput'), readCaption = blueprintNodeDefaults('getInput'), write = blueprintNodeDefaults('setUiProperty');
  Object.assign(readTarget, { x: 80, y: 200, properties: { inputId: 'target' } });
  Object.assign(readCaption, { x: 80, y: 340, properties: { inputId: 'caption' } });
  Object.assign(write, { x: 380, y: 80, properties: { property: 'text', value: '', writeMode: 'override' } });
  graph.nodes.push(readTarget, readCaption, write); synchronizeBlueprintSignatures(project);
  const links = [[entry.id, 'exec', write.id, 'exec_in'], [readTarget.id, 'value', write.id, 'componentId'], [readCaption.id, 'value', write.id, 'value']];
  for (const [from, output, to, input] of links) assert.equal(connectBlueprintPins(graph, from, output, to, input), undefined);

  const visibleWhen = { kind: 'compare', variableId: visibleParameter, operator: 'eq', value: true } as const;
  const mounts = owners.map((owner, index) => {
    const sourceRoot = insertUiObject(project, 'ui:main', 'button', { name: '调度按钮' + index, text: index ? '调度南线' : '调度北线', action: undefined, x: index ? .04 : .70, y: .56, width: .25, height: .09, layer: 200, visibleWhen });
    const targetRoot = insertUiObject(project, 'ui:main', 'text', { name: '线路告示' + index, text: initial[index], x: index ? .70 : .04, y: .70, width: .25, height: .08, layer: 200, visibleWhen, style: { fontSize: 30, textColor: '#ffffff', align: 'left' } });
    const peers = page(), source = peers.find(part => part.objectId === sourceRoot.id && part.kind === 'button'), target = peers.find(part => part.objectId === targetRoot.id && part.kind === 'text');
    assert.ok(source && !source.action && target && !target.binding && !target.propertyControls?.text);
    assert.ok(!sourceRoot.parentId && !targetRoot.parentId && new Set([owner.id, sourceRoot.id, targetRoot.id]).size === 3);
    const behavior: UiScriptBehavior = index ? { version: 2 as const, id: makeId('behavior'), graphId: graph.id, event: 'click', definition: true, inputs: {} } : desktopMount;
    behavior.name = index ? '南线调度' : '北线调度'; behavior.sourceId = source.id;
    behavior.inputs = { target: { source: 'component', componentId: target.id }, caption: index ? { source: 'parameter', parameterId: captionParameter } : { source: 'constant', value: captions[index] } };
    if (index) (owner.scriptBehaviors ??= []).push(behavior);
    return { owner: owner.id, instance: behavior.id, source: source.id, target: target.id, object: targetRoot.id };
  });
  assert.equal(new Set(mounts.flatMap(mount => [mount.owner, mount.instance, mount.source, mount.target, mount.object])).size, 10);
  const dispatch = uiBehaviorPageDispatch(project, page()); assert.deepEqual(dispatch.problems, []);
  for (const mount of mounts) assert.deepEqual(dispatch.entries.get('click:' + mount.source)?.map(item => [item.host.id, item.behavior.id, item.graph.id]), [[mount.owner, mount.instance, graph.id]]);
  return { graph: graph.id, name: graph.name, mounts, nodes: { entry: entry.id, readTarget: readTarget.id, readCaption: readCaption.id, write: write.id }, links };
}

export function blueprintNativeCase(probe: Probe) {
  const targets = probe.mounts.map(mount => mount.target), sources = probe.mounts.map(mount => mount.source), scopes = probe.mounts.map(mount => [mount.owner, mount.instance]);
  const widgets = sources.map(source => py('vn_component_' + source));
  return `
init 999 python:
    qa_graph_sources, qa_graph_stack, qa_graph_emits, qa_graph_writes = ${py(sources)}, [], [], []
    qa_graph_targets, qa_graph_scopes = ${py(targets)}, ${py(scopes)}
    qa_graph_emit_impl, qa_graph_set_impl = vn_script_emit, vn_ui_set

    def qa_graph_emit(component_id, event, payload=None, page_id=None):
        if event != 'click' or component_id not in qa_graph_sources: return qa_graph_emit_impl(component_id, event, payload, page_id)
        qa_graph_emits.append(component_id)
        qa_graph_stack.append(component_id)
        try:
            return qa_graph_emit_impl(component_id, event, payload, page_id)
        finally:
            qa_graph_stack.pop()
            qa_trace('graph-events', sources=qa_graph_emits, writes=qa_graph_writes)

    def qa_graph_set(component_id, property, value, write_mode='override'):
        task = vn_bp_task or {}
        if task.get('componentGraph') != ${py(probe.graph)}: return qa_graph_set_impl(component_id, property, value, write_mode)
        inputs = {pin: vn_ui_component_inputs.get('vn_bp_in_' + task['componentGraph'] + '_' + pin) for pin in ('target', 'caption')}
        record = dict(source=qa_graph_stack[-1] if qa_graph_stack else None, page=task.get('page'), token=task.get('pageToken'), alive=vn_bp_task_alive(task),
            graph=task['componentGraph'], instance=list(task.get('componentInstance', ())), inputs=inputs, target=component_id, property=property, value=value, mode=write_mode)
        result = qa_graph_set_impl(component_id, property, value, write_mode)
        qa_graph_writes.append(record)
        return result

    vn_script_emit, vn_ui_set = qa_graph_emit, qa_graph_set

    def qa_graph_state():
        return dict(values=[vn_ui_get(identity, 'text') for identity in qa_graph_targets], words=[qa_tx_words(identity) for identity in qa_graph_targets],
            overrides=[vn_ui_overrides.get(identity, {}).get('text') for identity in qa_graph_targets], parameter=vn_parameter_get(${py(captionParameter)}),
            rects=[[vn_ui_layout_observe(identity, prop) for prop in ('screenX', 'screenY', 'screenWidth', 'screenHeight')] for identity in qa_graph_targets])

    def qa_graph_shows(wanted):
        state = qa_graph_state()
        screen_words = vns_test_rendered_texts('main_menu')
        return state['values'] == wanted and all(words.count(text) == 1 and screen_words.count(text) == 1 for words, text in zip(state['words'], wanted))

testcase neutral_named_blueprint_two_mounted_buttons:
    pause until screen "main_menu"
    move pos (4, 4)
    $ vn_parameter_set(${py(visibleParameter)}, True)
    pause until eval (qa_graph_shows(${py(initial)}))
    assert eval (renpy.has_label(${py('vn_blueprint_' + probe.graph)}) and ${py(probe.graph)} not in vn_script_programs and not qa_graph_emits and not qa_graph_writes)
    assert eval (all(renpy.get_widget('main_menu', 'vn_component_' + source) is not None for source in qa_graph_sources))
    assert eval (all([(row['host'], row['id'], row['graphId']) for row in vn_script_bindings['ui:main']['click:' + source]] == [(scope[0], scope[1], ${py(probe.graph)})] for source, scope in zip(qa_graph_sources, qa_graph_scopes)))
    assert eval (qa_graph_state()['overrides'] == [None, None] and qa_graph_state()['parameter'] == ${py(seed)})
    $ qa_trace('graph-before', **qa_graph_state())
    screenshot ${py(blueprintShots[0])}
    click id ${widgets[0]} pos (.5, .5)
    move pos (4, 4)
    pause until eval (qa_graph_shows(${py([captions[0], initial[1]])}))
    assert eval (qa_graph_emits == qa_graph_sources[:1] and len(qa_graph_writes) == 1 and qa_graph_writes[0]['instance'] == qa_graph_scopes[0])
    assert eval (qa_graph_state()['overrides'] == ${py([captions[0], null])} and qa_graph_state()['parameter'] == ${py(seed)})
    $ qa_trace('graph-first', **qa_graph_state())
    screenshot ${py(blueprintShots[1])}
    $ vn_parameter_set(${py(captionParameter)}, ${py(captions[1])})
    assert eval (qa_graph_shows(${py([captions[0], initial[1]])}) and len(qa_graph_writes) == 1)
    click id ${widgets[1]} pos (.5, .5)
    move pos (4, 4)
    pause until eval (qa_graph_shows(${py(captions)}))
    assert eval (qa_graph_emits == qa_graph_sources and len(qa_graph_writes) == 2 and qa_graph_writes[1]['instance'] == qa_graph_scopes[1])
    assert eval (qa_graph_state()['overrides'] == ${py(captions)} and qa_graph_state()['parameter'] == ${py(captions[1])})
    assert eval (all(write['alive'] and write['page'] == 'ui:main' and write['token'] is not None and write['token'] == qa_graph_writes[0]['token'] for write in qa_graph_writes))
    $ qa_trace('graph-second', **qa_graph_state())
    screenshot ${py(blueprintShots[2])}
    $ vn_parameter_set(${py(visibleParameter)}, False)
`;
}

type State = { values: string[]; words: string[][]; overrides: (string | null)[]; parameter: string; rects: number[][] };
type Write = { source: string; graph: string; instance: string[]; page: string; token: number; alive: boolean; inputs: Record<string, string>; target: string; property: string; value: string; mode: string };

export function checkBlueprintEvidence(probe: Probe, events: { sources: string[]; writes: Write[] }, [before, first, second]: State[]) {
  assert.deepEqual(events.sources, probe.mounts.map(mount => mount.source)); assert.equal(events.writes.length, 2);
  probe.mounts.forEach((mount, index) => {
    const write = events.writes[index], caption = captions[index]; assert.notEqual(write.token, null); assert.notEqual(write.token, undefined);
    assert.deepEqual(write, { source: mount.source, graph: probe.graph, instance: [mount.owner, mount.instance], page: 'ui:main', token: events.writes[0].token, alive: true, inputs: { target: mount.target, caption }, target: mount.target, property: 'text', value: caption, mode: 'override' });
  });
  assert.deepEqual(before.values, initial); assert.deepEqual(first.values, [captions[0], initial[1]]); assert.deepEqual(second.values, captions);
  assert.deepEqual(before.overrides, [null, null]); assert.deepEqual(first.overrides, [captions[0], null]); assert.deepEqual(second.overrides, captions);
  assert.deepEqual([before.parameter, first.parameter, second.parameter], [seed, seed, captions[1]]);
  for (const state of [before, first, second]) {
    assert.deepEqual(state.rects, before.rects); assert.equal(state.rects.length, 2); assert.equal(state.words.length, 2);
    state.words.forEach((words, index) => assert.equal(words.filter(text => text === state.values[index]).length, 1));
  }
  return { probe, events, states: { before, first, second } };
}
