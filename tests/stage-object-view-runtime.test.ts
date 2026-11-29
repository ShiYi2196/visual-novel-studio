import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { componentEngineFixture } from '../scripts/lib/component-engine-fixture';
import { createProject } from '../src/core/model';
import { compileProject } from '../src/runtime/compiler';
import { blueprintTaskRuntime } from '../src/runtime/blueprint-task-runtime';
import { createStageObjectRuntime } from '../src/runtime/minigame-runtime';

test('stage game callbacks carry camera changes with and without a stage outlet while ordinary games keep their call contract', () => {
  for (const outlet of [true, false]) {
    const { project, stageOutlet } = componentEngineFixture();
    if (!outlet) {
      for (const page of project.ui.customPages) {
        page.components = page.components.filter(component => component.id !== stageOutlet.id);
        for (const component of page.components) if (component.controller) component.controller.routes = component.controller.routes.filter(route => route.kind !== 'stageDisplay');
      }
    }
    const compiled = compileProject(project);
    assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
    const story = compiled.files['game/story.rpy'];
    assert.match(story, /vn_stage_object_view_changes=stage_view_changes/);
    assert.match(story, /except BaseException:\n\s+vn_stage_object_view_discard\(stage_view_changes\)\n\s+raise/);
    assert.match(story, /vn_stage_object_view_begin\(\)\n\s+camera master at vn_blueprint_camera[^\n]+\n\s+\$ vn_stage_object_view_update\(\)/);
    assert.match(story, /vn_stage_object_view_return\(stage_view_changes, task\)/);
  }
  assert.match(blueprintTaskRuntime, /vn_component_poll\(\)\n\s+if "vn_stage_object_view_update" in globals\(\): vn_stage_object_view_update\(\)/);
  assert.doesNotMatch(compileProject(createProject()).files['game/story.rpy'], /def vn_stage_object_view_|stage_view_changes|vn_stage_object_view_begin\(\)/);
});

test('generated stage view runtime isolates snapshots, saves live child animation state and restores only the owned game view', () => {
  const source = createStageObjectRuntime(createProject()).split('init python:\n')[1];
  const body = `
import copy, textwrap
from types import SimpleNamespace
class Transform:
    def __init__(self, offset=0):
        self.state = SimpleNamespace(xoffset=offset)
        self.atl_state = {'elapsed': 0.0}
        self.child = object()
    def copy(self):
        result = Transform(self.state.xoffset)
        result.atl_state = self.atl_state
        return result
    def set_child(self, child): self.child = child
def scene(offset=0):
    return SimpleNamespace(layer_at_list={'master': (1, [])}, camera_list={'master': (1, [Transform(offset)])}, layer_transform={'master': None}, camera_transform={'master': Transform(offset)}, layers={'master': ['original actor']})
parent, child = scene(7), scene(7)
current, info, depth, clock = parent, SimpleNamespace(), 0, 12.4
renpy = SimpleNamespace(display=SimpleNamespace(transform=SimpleNamespace(Transform=Transform), core=SimpleNamespace(get_time=lambda: clock)), game=SimpleNamespace(context=lambda: SimpleNamespace(scene_lists=current)), context=lambda: info, context_nesting_level=lambda: depth, retain_after_load=lambda: None)
config = SimpleNamespace(after_load_callbacks=[], interact_callbacks=[])
Null = object
vn_minigames = {'pilot': {'uiPageId': 'page'}}
vn_minigame_context = dict(minigameId='pilot', runKey='run', token=3, stageObjectsPrepared=True)
vn_minigame_finished = None
vn_bp_task = dict(page='page', minigame=('pilot', 'run', 3))
vn_bp_task_alive = lambda task: task is None or task['minigame'] == (vn_minigame_context.get('minigameId'), vn_minigame_context.get('runKey'), vn_minigame_context.get('token')) and vn_minigame_finished is None
vn_stage_object_view_changes = {}
exec(textwrap.dedent(${JSON.stringify(source)}))
vn_minigame_stage_object_mounts = {'pilot': []}
current, depth = child, 1
vn_stage_object_view_begin()
base = vn_minigame_context['stageViewBase']
child.camera_transform['master'].state.xoffset = 42
child.camera_transform['master'].atl_state['elapsed'] = .4
child.camera_list['master'] = (12, [Transform(64)])
vn_stage_object_view_update()
captured = vn_minigame_context['stageViewCurrent']
assert base['camera_transform'].state.xoffset == 7
assert captured['camera_transform'].state.xoffset == 42
child.camera_transform['master'].atl_state['elapsed'] = .8
assert captured['camera_transform'].atl_state['elapsed'] == .4
saved = copy.deepcopy(vn_minigame_context)
current, depth = parent, 0
vn_stage_object_view_return(vn_stage_object_view_changes, vn_bp_task)
assert parent.camera_transform['master'].state.xoffset == 42
assert parent.layers['master'] == ['original actor']
parent.camera_transform['master'].state.xoffset = 64
vn_minigame_context = saved
clock = 112.4
vn_stage_object_after_load()
assert parent.camera_transform['master'].state.xoffset == 42
assert parent.camera_transform['master'].atl_state['elapsed'] == .4
assert parent.camera_list['master'][0] == 112
vn_minigame_context = copy.deepcopy(saved)
vn_minigame_context.pop('stageObjectsPrepared')
parent.camera_transform['master'].state.xoffset = 64
clock = 212.4
vn_stage_object_after_load()
assert parent.camera_transform['master'].state.xoffset == 42
assert parent.camera_transform['master'].atl_state['elapsed'] == .4
assert parent.camera_list['master'][0] == 212
current, depth, vn_stage_object_view_changes = child, 1, {}
vn_stage_object_view_begin()
child.camera_transform['master'].state.xoffset = 91
vn_stage_object_view_update()
vn_stage_object_view_discard(vn_stage_object_view_changes)
assert vn_minigame_context['stageViewCurrent']['camera_transform'].state.xoffset == 42
vn_stage_object_restore()
assert child.camera_transform['master'].state.xoffset == 7
current, depth = parent, 0
vn_stage_object_restore()
assert parent.camera_transform['master'].state.xoffset == 7
vn_minigame_finished = 'success'
vn_stage_object_view_return(vn_stage_object_view_changes, vn_bp_task)
assert parent.camera_transform['master'].state.xoffset == 7
vn_minigame_finished, vn_minigame_context['token'] = None, 4
vn_stage_object_view_return(vn_stage_object_view_changes, vn_bp_task)
assert parent.camera_transform['master'].state.xoffset == 7
vn_minigame_context = {}
vn_stage_object_view_begin()
vn_stage_object_view_update()
assert vn_minigame_context == {}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: body, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
