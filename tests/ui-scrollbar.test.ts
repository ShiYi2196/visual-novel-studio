import test from 'node:test';
import assert from 'node:assert/strict';
import { projectSchema } from '../src/core/model';
import { uiBuiltinFieldProblem } from '../src/core/ui-builtin-components';
import { uiScrollbarAppearance, uiScrollbarGeometry, uiScrollbarMount, uiScrollbarTargetSupports } from '../src/core/ui-scrollbar';
import { scrollbarFixture, scrollbarIds } from '../scripts/lib/scrollbar-authoring-fixture';

test('scrollbar thumb measures the visible fraction and advances across the remaining track', () => {
  assert.deepEqual(uiScrollbarGeometry(480, 200, 600, 300), { thumbSize: 120, travel: 360, position: 180 });
  assert.deepEqual(uiScrollbarGeometry(480, 200, 0, 0), { thumbSize: 480, travel: 0, position: 0 });
  assert.deepEqual(uiScrollbarGeometry(480, 1, 9999, 9999, 25), { thumbSize: 25, travel: 455, position: 455 });
});

test('scrollbar builtin validates same-page supported targets and renders without project variables', () => {
  const project = projectSchema.parse(scrollbarFixture('滚动条测试', true));
  const components = project.ui.components;
  const host = components.find(component => component.id === scrollbarIds.horizontal)!;
  const flow = components.find(component => component.id === scrollbarIds.flow)!;
  const mount = uiScrollbarMount(host)!;
  assert.equal(uiBuiltinFieldProblem(project, host, mount.builtin!, components), undefined);
  assert.equal(uiScrollbarTargetSupports(host, true), false);
  assert.equal(uiScrollbarTargetSupports(flow, false), true);
  mount.builtin!.fields.target = host.id;
  assert.match(uiBuiltinFieldProblem(project, host, mount.builtin!, components) ?? '', /支持该方向/);
  mount.enabled = false;
});

test('scrollbar appearance fields round-trip through the project schema', () => {
  const project = scrollbarFixture('滚动条外观', true);
  project.assets.push({ id: 'scrollbar_art', kind: 'image', name: '轨道与滑块', path: 'assets/scrollbar.png' });
  const host = project.ui.components.find(component => component.id === scrollbarIds.horizontal)!;
  Object.assign(uiScrollbarMount(host)!.builtin!.fields, { track_color: '#123456', track_image: 'scrollbar_art', track_thickness: 11, pressed_color: '#abcdef', idle_image: 'scrollbar_art' });
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const reopenedHost = reopened.ui.components.find(component => component.id === host.id)!;
  const builtin = uiScrollbarMount(reopenedHost)!.builtin!;
  assert.equal(uiBuiltinFieldProblem(reopened, reopenedHost, builtin, reopened.ui.components), undefined);
  const appearance = uiScrollbarAppearance(builtin.fields);
  assert.equal(appearance.colors.track, '#123456');
  assert.equal(appearance.colors.pressed, '#abcdef');
  assert.equal(appearance.skin.idle, 'scrollbar_art');
});
