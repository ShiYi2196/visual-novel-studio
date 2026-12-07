import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { gameRuntimeComponentsFixture } from '../scripts/lib/game-runtime-components-fixture';
import { createGameRuntimeComponents } from '../src/runtime/game-runtime-components';

function checkWindow(body: string) {
  const generated = createGameRuntimeComponents(gameRuntimeComponentsFixture());
  const functions = (first: string, next: string) => {
    const start = generated.indexOf('    def ' + first), end = generated.indexOf('    def ' + next, start);
    assert.ok(start > 0 && end > start);
    return generated.slice(start, end).split('\n').map(line => line.slice(4)).join('\n');
  };
  const source = `from types import SimpleNamespace
_preferences = SimpleNamespace(fullscreen=False, physical_size=(864, 486))
actual_size = (864, 485)
requests = []
variables = {'window': '864x486', 'full': False}
vn_game_host_running = True
vn_game_settings = {('windowSize', None): {'source': 'parameter', 'parameterId': 'window'}, ('fullscreen', None): {'source': 'parameter', 'parameterId': 'full'}}
vn_game_parameter_slots = {'window': ('windowSize', None), 'full': ('fullscreen', None)}
vn_game_setting_hosts = {}
vn_game_host_visual_roots = {}
def resize(target):
    requests.append(target)
    _preferences.physical_size = target
renpy = SimpleNamespace(display=SimpleNamespace(draw=object(), interface=SimpleNamespace(fullscreen=False, minimized=False)), get_physical_size=lambda: actual_size, set_physical_size=resize, log=lambda message: None)
def vn_window_dimensions(value):
    width, height = map(int, value.split('x'))
    width = min(width, round(height * 16 / 9))
    return width, round(width * 9 / 16)
def vn_game_setting_value(binding):
    return binding['value'] if binding['source'] == 'constant' else variables[binding['parameterId']]
def vn_parameter_get(identity):
    return variables[identity]
def vn_preference_equal(left, right):
    return type(left) is type(right) and left == right
def vn_preference_native_get(key, character=None):
    return _preferences.fullscreen
def vn_preference_validate(key, value, character=None):
    return key, value
def vn_preference_commit(prepared):
    _preferences.fullscreen = prepared[1]
def vn_parameter_set_many(values, refresh=False):
    variables.update(values)
    vn_game_apply_settings({vn_game_parameter_slots[identity]: value for identity, value in values.items()})
${functions('vn_game_host_object_active', 'vn_game_slot(')}
${functions('vn_game_observe_window', 'vn_game_host_task')}
${body}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
}

test('外部窗口的实际尺寸同步为普通参数，不把DPI取整尺寸再送回缩放', () => {
  checkWindow(`del renpy.display.interface.minimized
vn_game_window_changed()
assert variables['window'] == '864x485'
assert requests == []
assert _preferences.physical_size == (864, 486)
for count in range(20):
    vn_game_window_changed()
    vn_game_apply_settings({('windowSize', None): variables['window']})
assert requests == []
actual_size = (1001, 563)
vn_game_window_changed()
assert variables['window'] == '1001x563' and requests == []
`);
});

test('主动尺寸修改只发送一次，读档后接受稳定取整，固定尺寸不会缩小回授', () => {
  checkWindow(`vn_game_apply_settings({('windowSize', None): '960x540'})
assert requests == [(960, 540)]
actual_size = (960, 539)
vn_game_window_changed()
assert variables['window'] == '960x539' and len(requests) == 1
vn_game_restore_settings()
vn_game_window_changed()
assert len(requests) == 1
vn_game_settings[('windowSize', None)] = {'source': 'constant', 'value': '960x540'}
vn_game_window_changed.previous = None
vn_game_window_changed()
assert len(requests) == 1
actual_size = (800, 450)
vn_game_window_changed()
assert requests == [(960, 540), (960, 540)]
`);
});

test('全屏与最小化期间不把桌面尺寸写入窗口参数，恢复后读回实际大小', () => {
  checkWindow(`vn_game_window_changed()
renpy.display.interface.minimized = True
actual_size = (0, 0)
vn_game_window_changed()
assert variables['window'] == '864x485' and requests == []
renpy.display.interface.minimized = False
_preferences.fullscreen = True
renpy.display.interface.fullscreen = True
actual_size = (2560, 1440)
vn_game_window_changed()
assert variables['full'] is True and variables['window'] == '864x485'
_preferences.fullscreen = False
vn_game_window_changed()
assert variables['full'] is False and variables['window'] == '864x485'
renpy.display.interface.fullscreen = False
actual_size = (960, 540)
vn_game_window_changed()
assert variables['window'] == '960x540' and requests == []
`);
});

test('关联根停用时外部窗口尺寸既不回写参数也不被旧绑定改回', () => {
  checkWindow(`vn_game_setting_hosts[('windowSize', None)] = 'settings'
vn_game_host_visual_roots['settings'] = 'ui_root'
root_active = False
def vn_ui_component_active(identity):
    return identity == 'ui_root' and root_active
actual_size = (1001, 563)
vn_game_window_changed()
vn_game_restore_settings()
assert variables['window'] == '864x486' and requests == []
root_active = True
actual_size = (960, 540)
vn_game_window_changed()
assert variables['window'] == '960x540' and requests == []
`);
});
