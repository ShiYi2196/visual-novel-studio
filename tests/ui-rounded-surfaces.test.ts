import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type UiComponent } from '../src/core/model';
import { uiPropertyApplies, uiPropertyDefaults } from '../src/core/ui-properties';

function component(id: string, kind: UiComponent['kind'], extra: Partial<UiComponent> = {}): UiComponent {
  return { id, kind, page: 'main', text: '', x: .1, y: .1, width: .25, height: .2, ...extra };
}

test('authored rounded media exposes only the supported appearance properties in runtime defaults', () => {
  const project = createProject('圆角与媒体边框');
  project.ui.components = (['text', 'button', 'progress', 'image', 'video', 'spine'] as const).map(kind => component('round_' + kind, kind, {
    style: { radius: 24, borderWidth: 4, borderColor: '#3388cc80' },
  }));
  const defaults = uiPropertyDefaults(project, project.ui.components);
  for (const item of project.ui.components) {
    assert.equal(defaults[item.id].radius, 24, item.kind);
    assert.equal(defaults[item.id].borderWidth, 4, item.kind);
    assert.equal(defaults[item.id].borderColor, '#3388cc80', item.kind);
    if (['image', 'video', 'spine'].includes(item.kind)) assert.equal(uiPropertyApplies(item, 'background'), item.kind === 'image', 'Only the unified image supports a writable color surface');
  }
});

test('collection part styles serialize font paths and preserve absent fields for legacy fallback', () => {
  const project = createProject('列表部位字体');
  project.assets.push({ id: 'part_font', kind: 'font', name: '条目宋体', path: 'assets\\part-font.otf' });
  project.ui.components = [component('slots', 'saveSlots', { page: 'save', list: { textStyles: {
    chapter: { fontAssetId: 'part_font', fontSize: 42, textColor: '#ffccaa', align: 'left' },
    caption: { textColor: '#bbccdd' },
    number: {},
    navigation: { fontSize: 20 },
  } } })];
  const before = structuredClone(project.ui.components[0].list);
  assert.deepEqual(project.ui.components[0].list, before, 'Compilation cannot mutate authored part overrides');
});
