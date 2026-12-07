import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizePickerColor, pickerHsvToRgb, pickerRgbToHsv, pickerSnapshotMatches, readPickerColor, writePickerColor } from '../src/core/color-picker';
import { createProject } from '../src/core/model';
import { withUiDesignColorPreview } from '../src/renderer/UiDesignColorPreview';

test('RGB and HSV round trip on all sectors, greys and independent alpha', () => {
  for (const color of ['#ff0000', '#ff990033', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#80808000', '#000000', '#ffffffff', '#3469ab', '#fedcbaff']) {
    assert.equal(writePickerColor(pickerHsvToRgb(pickerRgbToHsv(readPickerColor(color))), color.length === 9), color);
  }
  assert.deepEqual(pickerHsvToRgb({ hue: 360, saturation: 1, brightness: 1, alpha: 128 }), { red: 255, green: 0, blue: 0, alpha: 128 });
  assert.equal(pickerRgbToHsv(readPickerColor('#555555'), 200).hue, 200);
});

test('picker rejects incomplete hex and protects the original field and target', () => {
  assert.equal(normalizePickerColor('#12a'), undefined);
  assert.equal(normalizePickerColor('#aabbccff', false), undefined);
  assert.equal(normalizePickerColor(' #AABBCC00 '), '#aabbcc00');
  const snapshot = { value: '#001122', revision: 'target/1' };
  assert.equal(pickerSnapshotMatches(snapshot, { ...snapshot }), true);
  assert.equal(pickerSnapshotMatches(snapshot, { ...snapshot, value: '#223344' }), false);
  assert.equal(pickerSnapshotMatches(snapshot, { ...snapshot, revision: 'target/2' }), false);
});

test('canvas preview only copies its affected style branch and keeps authored data intact', () => {
  const project = createProject('色板');
  const component = { id: 'preview', kind: 'image', page: 'main', text: '', x: 0, y: 0, width: 1, height: 1, style: { background: '#123456', opacity: .4 }, imageEffects: { tint: '#333333' } } as const;
  project.ui.components.push(component);
  const shown = withUiDesignColorPreview(project.ui.components[0], { property: 'background', value: '#2468ac80' });
  assert.equal(shown.style?.background, '#2468ac80');
  assert.equal(shown.style?.opacity, .4);
  assert.equal(shown.imageEffects, component.imageEffects);
  assert.equal(project.ui.components[0].style?.background, '#123456');
  assert.equal(withUiDesignColorPreview(component, { property: 'width', value: '#888888' }), component);
});
