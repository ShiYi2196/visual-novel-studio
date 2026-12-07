import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createProject, type BlueprintNode, type UiComponent } from '../src/core/model';
import { createUiEventGraph, ensureUiPageEvent } from '../src/core/ui-logic';
import { createUiActionModule } from '../src/core/ui-action-module';
import { creatorWorkflowProjectFormat } from '../src/core/project-format';
import { createBlueprintUiObjectRuntime } from '../src/runtime/blueprint-ui-object-runtime';
import { compileProject } from '../src/runtime/compiler';

const pageId = 'object_reference_page';
const root = (id: string): UiComponent => ({ id, page: 'custom', kind: 'panel', objectRoot: true, name: id, text: '', x: .2, y: .2, width: .25, height: .25 });
const text = (id: string, objectId: string): UiComponent => ({ id, objectId, page: 'custom', kind: 'text', name: '说明', text: id, x: 0, y: 0, width: 1, height: 1 });

function fixture() {
  const project = createProject('动态界面目标'); project.schemaVersion = creatorWorkflowProjectFormat;
  project.ui.customPages.push({ id: pageId, name: '动态目标', modal: true, components: [root('obj_live'), root('obj_decoy'), text('cap_live', 'obj_live'), text('cap_other', 'obj_decoy')] });
  createUiActionModule(project, 'script');
  const graph = createUiEventGraph(project, pageId, '对象读写');
  const { node: close } = ensureUiPageEvent(project, pageId, '对象读写', 'closeRequested');
  const add = (type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const node = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(node.properties, properties); graph.nodes.push(node); return node;
  };
  const owner = add('getUiObject', { pageId, objectId: 'obj_live' });
  const member = add('getUiObjectComponent', { pageId, memberId: 'cap_live', memberKind: 'text' });
  const read = add('getUiProperty', { componentId: 'cap_other', property: 'text' });
  const write = add('setUiProperty', { componentId: 'cap_other', property: 'text', value: '旧值' });
  const reset = add('resetUiComponent', { componentId: 'cap_other' });
  const preset = add('playUiAnimationPreset', { componentId: 'obj_decoy', presetId: 'builtin_fade_in', duration: .15, wait: true });
  synchronizeBlueprintSignatures(project);
  const link = (from: BlueprintNode, output: string, to: BlueprintNode, input: string) => assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  link(owner, 'object', member, 'object'); link(member, 'component', read, 'componentId'); link(member, 'component', write, 'componentId');
  link(read, 'value', write, 'value'); link(member, 'component', reset, 'componentId'); link(owner, 'object', preset, 'componentId');
  link(close, 'exec', write, 'exec_in'); link(write, 'exec_out', reset, 'exec_in'); link(reset, 'exec_out', preset, 'exec_in');
  return { project, graph, owner, member, write, reset, preset };
}

function declarations(source: string) {
  assert.ok(source.startsWith('init python:\n'));
  return source.slice('init python:\n'.length).split('\n').map(line => line.slice(4)).join('\n');
}

function python(source: string) {
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.error, undefined); assert.equal(result.status, 0, result.stderr + result.stdout);
}

const environment = `
import pickle
page = '${pageId}'
vn_ui_lifecycle_context, vn_ui_interface_recovery, vn_ui_component_epochs = None, {}, {}
vn_ui_component_lineages = {'obj_live':['obj_live'], 'cap_live':['cap_live','obj_live']}
def task(token): return {'page':page,'pageToken':token}
def vn_ui_interface_key(task): return ('page', task['page'], task['pageToken'])
def opened(token):
    owner = task(token)
    vn_ui_interface_records[vn_ui_interface_key(owner)] = {'page':page,'version':1,'task':owner}
    return owner
def vn_bp_task_alive(task): return bool(task and vn_ui_interface_key(task) in vn_ui_interface_records)
vn_ui_interface_records = {}
vn_bp_task = opened(7)
def vn_ui_lifecycle_require_operation(*args): pass
def rejects(fragment, action):
    try: action()
    except ValueError as error: assert fragment in str(error), str(error)
    else: raise AssertionError(fragment)
`;

test('生成的对象引用只定位当前页的真正成员，保存后仍保留原实例、种类及祖先代次', () => {
  const { project, graph } = fixture();
  const generated = createBlueprintUiObjectRuntime(project, [graph]);
  python(`${declarations(generated)}\n${environment}
graph = '${graph.id}'
owner = vn_bp_ui_object(graph, page, 'obj_live')
member = vn_bp_ui_object_component(graph, page, owner, 'cap_live', 'text')
saved = pickle.loads(pickle.dumps(member))
assert vn_bp_ui_object_target(owner) == 'obj_live' and vn_bp_ui_object_target(saved, True) == 'cap_live'
rejects('需要连接', lambda: vn_bp_ui_object_component(graph, page, str(owner), 'cap_live','text'))
rejects('脱挂', lambda: vn_bp_ui_object_component(graph, page, owner, 'cap_other','text'))
rejects('种类', lambda: vn_bp_ui_object_component(graph, page, owner, 'cap_live','image'))
rejects('方案不一致', lambda: vn_bp_ui_object('other_graph', page, 'obj_live'))
vn_ui_component_epochs['obj_live'] = 1
rejects('原实例已失效', lambda: vn_bp_ui_object_target(saved))
vn_ui_component_epochs.clear()
new = opened(9)
rejects('共享', lambda: vn_bp_ui_object_target(saved, True))
assert vn_bp_ui_object_target(owner) == 'obj_live'
vn_bp_task = new
rejects('另一个页面实例', lambda: vn_bp_ui_object_target(saved))
vn_bp_task = task(7); del vn_ui_interface_records[vn_ui_interface_key(vn_bp_task)]
rejects('原页面实例已经关闭', lambda: vn_bp_ui_object_target(saved))
assert vn_bp_ui_object_target('cap_other', True) == 'cap_other'
`);
});

test('前台与关闭后台均传递真实连线目标给属性读写、重置和等待的动画预设', () => {
  const { project, graph, write, reset, preset } = fixture();
  const result = compileProject(project);
  assert.deepEqual(result.diagnostics.filter(diagnostic => diagnostic.severity === 'error'), []);
  const source = result.files['game/story.rpy'], lines = source.split('\n');
  const operations = ['vn_ui_set(', 'vn_ui_reset(', 'vn_ui_play_animation_preset('];
  const foreground = operations.map(op => {
    const line = lines.find(line => line.trimStart().startsWith('$ ') && line.includes(op) && line.includes('vn_bp_ui_object_target('));
    assert.ok(line, op); return line.slice(line.indexOf('$ ') + 2).trim();
  });
  const async = [write, reset, preset].map((node, index) => {
    const start = lines.indexOf(`    def vn_bp_async_node_${graph.id}_${node.id}(entry):`); assert.notEqual(start, -1, node.type);
    const body = lines.slice(start + 1, lines.findIndex((line, offset) => offset > start && !!line.trim() && !line.startsWith('        ')));
    const operation = body.find(line => line.includes(operations[index])); assert.ok(operation, node.type); return operation.trim();
  });
  python(`${declarations(result.files['game/01-vn-blueprint-ui-object.rpy'])}\n${environment}
events = []
def vn_ui_get(identity, prop): events.append(('read',identity,prop)); return '成员正文'
def vn_ui_set(identity, prop, value, mode): events.append(('set',identity,prop,value,mode))
def vn_ui_reset(identity): events.append(('reset',identity))
def vn_ui_play_animation_preset(identity, preset, duration, speed): events.append(('play',identity,preset,duration,speed)); return 11
def vn_bp_boolean(value, name): assert type(value) is bool; return value
rights = {'cap_live':{'read','write'},'obj_live':{'write'}}
def vn_component_guard_object(identity, access):
    if access not in rights.get(identity, ()): raise ValueError('未声明的对象能力')
    return identity
expected = [('read','cap_live','text'),('set','cap_live','text','成员正文','override'),('reset','cap_live'),('play','obj_live','builtin_fade_in',.15,1)]
${foreground.join('\n')}
assert events == expected, events
events.clear()
${async.join('\n')}
assert events == expected and token == 11, events
rights['cap_live'].remove('write'); events.clear()
def denied_write():
    ${foreground[0]}
rejects('未声明', denied_write)
assert events == []
`);
});

test('只认所属方案中可见的真实成员；移除新节点后，原等待任务的引用可恢复但不再可用', () => {
  const { project, graph, owner, member } = fixture();
  const builtin = 'ui:say'; graph.uiPageId = builtin; graph.uiInstanceId = 'base';
  owner.properties.pageId = member.properties.pageId = builtin;
  project.ui.components = [root('obj_live'), text('cap_live', 'obj_live')].map(component => ({ ...component, page: 'say' }));
  project.ui.instances = [{ id: 'hidden_skin', name: '隐藏字幕的方案', hiddenComponentIds: ['cap_live'], components: [] }];
  delete project.ui.activeInstanceId;
  const before = declarations(createBlueprintUiObjectRuntime(project, [graph]));
  project.ui.activeInstanceId = 'hidden_skin';
  const inactive = declarations(createBlueprintUiObjectRuntime(project, [graph]));
  graph.uiInstanceId = 'hidden_skin';
  const hidden = declarations(createBlueprintUiObjectRuntime(project, [graph]));
  const removed = declarations(createBlueprintUiObjectRuntime(project, []));
  const legacy = createProject('旧版'); legacy.schemaVersion = 25;
  assert.equal(createBlueprintUiObjectRuntime(legacy, []), '');
  python(`${before}\n${environment}
page = '${builtin}'; graph = '${graph.id}'; vn_bp_task = opened(8)
make = lambda: vn_bp_ui_object(graph, page, 'obj_live')
lookup = lambda: vn_bp_ui_object_component(graph, page, make(), 'cap_live','text')
saved = pickle.dumps(lookup()); assert vn_bp_ui_object_target(lookup()) == 'cap_live'
${inactive}
rejects('方案不一致', make)
${hidden}
rejects('脱挂', lookup)
${removed}
restored = pickle.loads(saved)
assert isinstance(restored, VnBlueprintUiTarget)
rejects('已经改变', lambda: vn_bp_ui_object_target(restored, True))
`);
});
