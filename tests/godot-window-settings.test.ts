import assert from 'node:assert/strict';
import test from 'node:test';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../src/core/game-runtime';
import { ensureGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { createProject, type Diagnostic } from '../src/core/model';
import { prepareGodotSettings } from '../src/runtime/godot-settings';
import { prepareGodotWindowSettings } from '../src/runtime/godot-window-settings';

function fixture() {
  const project = createProject('窗口切换');
  project.variables.push(
    { id: 'display', name: '全屏', type: 'boolean', initial: false, persistent: true },
    { id: 'resolution', name: '尺寸', type: 'string', initial: '960x540', persistent: true },
    { id: 'enabled', name: '启用', type: 'boolean', initial: false, persistent: false },
  );
  const object = addGameRuntimeObject(project, '显示设置');
  const component = addGameRuntimeBuiltin(project, object.id, 'windowSettings');
  const fields = component.builtin!.fields;
  fields.fullscreen = { source: 'parameter', parameterId: 'display' };
  fields.windowSize = { source: 'parameter', parameterId: 'resolution' };
  const warnings: Diagnostic[] = [];
  return { project, object, component, fields, warnings };
}

test('窗口绑定独立导出，沿用普通参数的本机持久化，保留原玩家选项协议', () => {
  const { project, warnings } = fixture();
  const before = structuredClone(project);
  const values = { display: true, resolution: '1536x864' };
  assert.deepEqual(prepareGodotWindowSettings(project, values, warnings), {
    fullscreen: { parameterId: 'display' }, windowSize: { parameterId: 'resolution' },
  });
  const settings = prepareGodotSettings(project, values, message => assert.fail(message));
  assert.deepEqual(settings.playerVariableIds, ['display', 'resolution']);
  assert.deepEqual(settings.sessionPreferences, {});
  assert.deepEqual(settings.settingBindings, []);
  for (const key of ['fullscreen', 'windowSize']) assert.equal(Object.hasOwn(settings.preferences, key), false);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, before);
});

test('窗口设置尊重对象、组件和根对象启停，动态启用保留固定值与开关参数', () => {
  const { project, object, component, fields, warnings } = fixture();
  fields.fullscreen = { source: 'constant', value: false };
  fields.windowSize = { source: 'constant', value: '32768x32768' };
  const prepare = () => prepareGodotWindowSettings(project, { enabled: false }, warnings);
  object.enabled = false;
  assert.equal(prepare(), undefined);
  object.enabled = true;
  component.enabled = false;
  assert.equal(prepare(), undefined);
  component.enabled = true;
  const root = ensureGameRuntimeUiObject(project, object.id);
  root.active = false;
  assert.equal(prepare(), undefined);
  root.propertyControls = { active: { mode: 'follow', parameterId: 'enabled' } };
  assert.deepEqual(prepare(), {
    fullscreen: { constant: false, activeId: 'enabled' }, windowSize: { constant: '32768x32768', activeId: 'enabled' },
  });
  assert.deepEqual(warnings, []);
});

test('无效尺寸或错误参数只跳过对应窗口项并指明对象', () => {
  const { project, fields, warnings } = fixture();
  for (const resolution of ['0x720', '32769x720', '1280×720', '1280x720px']) {
    assert.deepEqual(prepareGodotWindowSettings(project, { resolution }, warnings), { fullscreen: { parameterId: 'display' } });
  }
  assert.equal(warnings.length, 4);
  assert.ok(warnings.every(issue => issue.severity === 'warning' && /显示设置.*窗口分辨率/.test(issue.message)));
  fields.fullscreen = { source: 'parameter', parameterId: 'resolution' };
  fields.windowSize = { source: 'parameter', parameterId: 'missing' };
  assert.equal(prepareGodotWindowSettings(project, {}, warnings), undefined);
  assert.equal(warnings.length, 6);
});
