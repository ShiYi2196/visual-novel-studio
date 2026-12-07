import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { Project, UiAnimationClip } from '../../src/core/model';
import { uiAnimationInitial } from '../../src/core/ui-animation-clips';
import { prepareUiPageMotion } from '../../src/core/ui-animation-page-sampler';
import { applyUiPresetSample } from '../../src/core/ui-animation-preset-geometry';
import { applyUiAnimationPresetValue, sampleUiAnimationPreset, type UiAnimationPreset } from '../../src/core/ui-animation-presets';
import { resolveUiHierarchy } from '../../src/core/ui-hierarchy';
import { readPlain, serialized } from './game-template-files';
import { beforeKey, motionPage, motionParts, motionScreenshots, motionSubjects } from './ui-motion-designer-native-cases';

type Rect = [number, number, number, number];
type Point = readonly [number, number];
type Rgb = [number, number, number];
type NativePose = {
  owner: [string, string, number]; bounds: Record<string, Rect>; paintable: boolean;
  base: Record<string, Record<string, number>>; display: Record<string, Record<string, number>>;
  token?: number; times?: { x: number; y: number }; clip?: string; preset?: string; target?: string; elapsed?: number; relative?: Record<string, number>;
};

const near = (observed: number, expected: number, label: string, tolerance = 1e-8) => {
  const delta = Math.abs(observed - expected);
  assert.ok(delta <= tolerance, `${label}: ${observed} != ${expected} (Δ ${delta})`);
  return delta;
};
const bandPoints: Point[] = [[.075, .27], [.70, .12], [.68, .92]];
const pixel = (image: PNG, column: number, row: number): Rgb => {
  assert.ok(column >= 0 && row >= 0 && column < image.width && row < image.height, '取样点不在截图内。');
  const offset = 4 * (Math.floor(row) * image.width + Math.floor(column));
  return [image.data[offset], image.data[offset + 1], image.data[offset + 2]];
};
const colorDelta = (first: Rgb, second: Rgb) => Math.max(...first.map((channel, index) => Math.abs(channel - second[index])));

export async function compareMotionEvidence(output: string, game: string, project: Project, clip: UiAnimationClip, preset: UiAnimationPreset, skins: ReadonlyMap<string, PNG>) {
  const page = project.ui.customPages.find(entry => entry.id === motionPage)!;
  const components = page.components, viewport = { width: project.width, height: project.height };
  const plan = prepareUiPageMotion(components, clip.tracks, { viewport });
  const [beacon, vessel] = motionSubjects;
  const root = components.find(component => component.id === beacon)!;
  const axis = (property: 'x' | 'y') => {
    const track = clip.tracks.find(track => track.componentId === beacon && track.property === property);
    const key = track?.keys.find(key => key.time === .8);
    assert.ok(track && key && track.keys.every(frame => frame.time === 0 || frame.time >= .8));
    assert.equal(key.easing, property === 'x' ? 'step' : 'linear');
    const start = track.keys.find(key => key.time === 0)?.value ?? root[property];
    assert.ok(Math.abs(key.value - start) > .05, `已保存的 ${property} 没有足够的位移验证瞬切或插值。`);
    return { start, end: key.value };
  };
  const horizontal = axis('x'), vertical = axis('y');
  const comparisons = [], pixels = [], snapshots = new Map<string, NativePose>();
  for (const name of ['design', 'clip-natural', 'clip-linear', 'clip-before', 'clip-at', 'preset-beacon', 'preset-vessel']) {
    const trace = JSON.parse((await readPlain(output, `traces/${name}.json`)).toString('utf8')) as { name: string; values: NativePose };
    const native = trace.values; snapshots.set(name, native);
    assert.equal(trace.name, name); assert.deepEqual(native.owner.slice(0, 2), ['page', motionPage]); assert.ok(native.owner[2] > 0);
    assert.equal(native.paintable, true); assert.deepEqual(Object.keys(native.bounds).sort(), [...motionParts].sort());
    const target = name === 'preset-beacon' ? beacon : name === 'preset-vessel' ? vessel : undefined;
    let time = 0, rows = plan.sample(0), maxValueError = 0, maxBoundsError = 0;
    if (name.startsWith('clip-')) {
      assert.equal(native.clip, clip.id); assert.ok(native.times && Number(native.token) > 0);
      const at = name === 'clip-before' ? beforeKey : name === 'clip-at' ? .8 : name === 'clip-linear' ? .62 : undefined;
      if (at !== undefined) { assert.equal(native.times.x, at); assert.equal(native.times.y, at); }
      else assert.ok(native.times.x > 0 && native.times.x < .8 && native.times.y > 0 && native.times.y < .8, '必须有一个未拨时的真实时钟采样。');
      time = native.times.y;
      near(native.display[beacon].x, native.times.x < .8 ? horizontal.start : horizontal.end, `${name}: X 瞬切`);
      near(native.display[beacon].y, vertical.start + (vertical.end - vertical.start) * time / .8, `${name}: Y 线性插值`);
      rows = plan.sample(time);
    }
    const relative = target ? sampleUiAnimationPreset(preset, .17) : undefined;
    if (target && relative) {
      assert.equal(native.target, target); assert.equal(native.preset, preset.id); assert.equal(native.elapsed, .17); assert.ok(native.relative && Number(native.token) > 0);
      assert.deepEqual(Object.keys(native.relative).sort(), Object.keys(relative).sort());
      for (const { property } of preset.tracks) maxValueError = Math.max(maxValueError, near(native.relative[property], relative[property]!, `${name} 相对 ${property}`));
      rows = resolveUiHierarchy(components.map(component => component.id === target ? applyUiPresetSample(component, relative) : component), { viewport });
    }
    for (const subject of motionSubjects) {
      const authored = components.find(component => component.id === subject)!;
      for (const property of ['x', 'y', 'scaleX', 'scaleY', 'opacity'] as const) {
        const base = name.startsWith('clip-') ? plan.localPose(subject, time)[property]! : uiAnimationInitial(authored, property);
        const value = target === subject && relative?.[property] !== undefined ? applyUiAnimationPresetValue(property, base, relative[property]!) : base;
        maxValueError = Math.max(maxValueError, near(native.base[subject][property], base, `${name} ${subject}.${property} 基底`), near(native.display[subject][property], value, `${name} ${subject}.${property} 显示值`));
      }
    }
    const editorBounds: Record<string, Rect> = {};
    for (const id of motionParts) {
      const row = rows.find(row => row.component.id === id);
      assert.ok(row?.visible && row.geometry);
      const { x, y, width, height } = row.geometry.bounds;
      editorBounds[id] = [x, y, width, height];
      assert.equal(native.bounds[id].length, 4);
      editorBounds[id].forEach((value, index) => { maxBoundsError = Math.max(maxBoundsError, near(native.bounds[id][index], value, `${name} ${id} bounds[${index}]`, 1e-5)); });
    }
    comparisons.push({ name, native, editor: { bounds: editorBounds, relative }, maxValueError, maxBoundsError });
  }
  await fs.writeFile(path.join(output, 'trajectory-comparison.json'), serialized(comparisons));
  for (const name of motionScreenshots) {
    const image = PNG.sync.read(await readPlain(game, `tests/screenshots/${name}.png`));
    const scaleX = image.width / project.width, scaleY = image.height / project.height;
    near(scaleX, scaleY, `${name} 截图画幅`, .003);
    const atPoint = ([left, top, width, height]: Rect, [horizontal, vertical]: Point) => pixel(image, (left + horizontal * width) * scaleX, (top + vertical * height) * scaleY);
    for (const subject of motionSubjects) {
      const bounds = snapshots.get(name)!.bounds, skin = skins.get(subject)!;
      const bands = bandPoints.map(point => {
        const observed = atPoint(bounds[subject + '_image'], point), expected = pixel(skin, point[0] * skin.width, point[1] * skin.height);
        assert.ok(colorDelta(observed, expected) <= 14, `${name} ${subject}: 底图色带 ${observed} != ${expected}`);
        return { point, observed, expected };
      });
      const [left, top, width, height] = bounds[subject + '_text'];
      let glyphPixels = 0;
      for (let row = Math.max(0, Math.ceil(top * scaleY)); row < Math.min(image.height, (top + height) * scaleY); row++) {
        for (let column = Math.max(0, Math.ceil(left * scaleX)); column < Math.min(image.width, (left + width) * scaleX); column++) {
          if (colorDelta(pixel(image, column, row), [255, 242, 179]) <= 48) glyphPixels++;
        }
      }
      assert.ok(glyphPixels >= 8, `${name} ${subject}: 子文字区域只有 ${glyphPixels} 个文字色像素。`);
      let vacatedStrip: Rgb | undefined;
      if (name === 'clip-at' && subject === beacon) {
        vacatedStrip = atPoint(snapshots.get('clip-before')!.bounds[beacon + '_image'], bandPoints[0]);
        assert.ok(colorDelta(vacatedStrip, bands[0].expected) > 55, '瞬切后旧位置仍绘有灯塔底图。');
      }
      pixels.push({ name, subject, size: [image.width, image.height], bands, glyphPixels, vacatedStrip });
    }
  }
  await fs.writeFile(path.join(output, 'artwork-pixels.json'), serialized(pixels));
  return { comparedSnapshots: comparisons.length, artworkChecks: pixels.length, screenshots: motionScreenshots.length };
}
