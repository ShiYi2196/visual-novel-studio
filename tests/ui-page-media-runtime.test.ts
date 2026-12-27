import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, declaredUiComponents, type UiComponent } from '../src/core/model';
import { uiPropertyDefaults } from '../src/core/ui-properties';

test('系统页、普通页及派生方案的非视觉音源不进入布局，附属画面不被挤占', () => {
  const project = createProject();
  const part = (id: string, page: UiComponent['page'], patch: Partial<UiComponent> = {}): UiComponent => ({ id, page, kind: 'panel', text: '', x: 0, y: 0, width: 1, height: 1, ...patch });
  const source = { version: 1 as const, mixer: 'music' as const, loop: true, autoplay: false, volume: .4, fadeIn: 0, fadeOut: 0 };
  project.ui.components = [part('main_root', 'main', { objectRoot: true, width: .5 }), part('main_image', 'main', { kind: 'image', objectId: 'main_root' }), part('main_audio', 'main', { objectId: 'main_root', audioSource: source })];
  project.ui.customPages = [{ id: 'custom_audio', name: '普通页', modal: false, components: [part('custom_root', 'custom', { objectRoot: true }), part('custom_image', 'custom', { kind: 'image', objectId: 'custom_root' }), part('custom_source', 'custom', { objectId: 'custom_root', audioSource: source })] }];
  project.ui.instances = [{ id: 'derived', name: '派生', components: [{ ...project.ui.components[0], width: .75 }] }];
  for (const active of [undefined, 'derived']) {
    project.ui.activeInstanceId = active;
    const baseline = structuredClone(project);
    baseline.ui.components = baseline.ui.components.filter(component => !component.audioSource);
    for (const page of baseline.ui.customPages) page.components = page.components.filter(component => !component.audioSource);
    const defaults = uiPropertyDefaults(project, declaredUiComponents(project));
    assert.equal(defaults.main_audio.active, true); assert.equal(defaults.main_audio.visible, undefined);
  }
});
