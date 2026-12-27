import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, type VisualObject } from '../src/core/model';
import { textRevealPlan } from '../src/core/text-presentation';
import { createVisualObject } from '../src/core/visual-object';

type Renderer = typeof import('../src/renderer/VisualObjectPreview') & typeof import('../src/renderer/StyledText');
const bundle = await build({
  stdin: {
    contents: "export { VisualObjectPreview } from './VisualObjectPreview'; export { StyledText } from './StyledText';",
    resolveDir: fileURLToPath(new URL('../src/renderer/', import.meta.url)),
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', loader: { '.css': 'empty' },
});
const renderer = { exports: {} as Renderer };
new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(renderer, renderer.exports, createRequire(import.meta.url));
const { VisualObjectPreview, StyledText } = renderer.exports;
const project = createProject('舞台文字时钟');

function sample(object: VisualObject, elapsed: number, playing = false) {
  const markup = renderToStaticMarkup(createElement(VisualObjectPreview, { object, elapsed, playing, project, assetUrl: () => undefined }));
  const glyphs = Array.from(markup.matchAll(/class="styled-char-loop"[^>]* style="([^"]+)"><span class="styled-char" style="([^"]+)"/g),
    ([, loop, character]) => ({ loop, character }));
  assert.ok(glyphs.length > 0, markup);
  for (const glyph of glyphs) assert.match(glyph.loop, /(?:^|;)animation:none(?:;|$)/);
  return glyphs;
}

test('组合内波浪取片段相对时间，跨换行按码点计相位，暂停和回拖重现同一帧', () => {
  const clip = createVisualObject('text');
  clip.startAt = .75;
  clip.text = '灯\n\n𠀀火';
  clip.textMotion = { speed: 'instant', loop: 'wave' };
  const group = { ...createVisualObject('group'), children: [clip] };
  assert.match(sample(group, .75)[0].loop, /translateY\(5px\)/);
  const playing = sample(group, .85, true);
  const offsets = playing.map(glyph => Number(/translateY\(([^)]+)px\)/.exec(glyph.loop)?.[1]));
  assert.equal(offsets.length, 3);
  assert.ok(Math.abs(offsets[0] - 1.545084972) < 1e-8);
  assert.ok(Math.abs(offsets[1]) < 1e-8);
  assert.ok(Math.abs(offsets[2] + 1.545084972) < 1e-8);
  assert.deepEqual(sample(group, .85), playing);
  assert.match(sample(group, 1)[0].loop, /translateY\(-5px\)/);
  assert.deepEqual(sample(group, .85), playing);
});

test('呼吸按片段时钟采样，与逐字显示和退场各自的透明度叠加', () => {
  const clip = createVisualObject('text');
  clip.text = '星';
  clip.duration = 3;
  clip.textMotion = { speed: 'cps', cps: 2, loop: 'pulse', loopSpeed: .6, loopStrength: 75, exit: 'zoom', exitTotal: 1, exitTime: 1 };
  assert.equal(sample(clip, .25)[0].character, 'opacity:0');
  const holding = sample(clip, 1)[0];
  assert.equal(holding.character, 'opacity:1');
  const opacity = Number(/opacity:([^;]+)/.exec(holding.loop)?.[1]);
  assert.ok(Math.abs(opacity - .321618627) < 1e-8);
  const leaving = sample(clip, 2.5)[0];
  assert.match(leaving.loop, /opacity:0\.25(?:;|$)/);
  assert.equal(leaving.character, 'opacity:0.5;transform:scale(0.5)');
});

test('抖动按固定的 30 毫秒步长切换四个偏移，越过周期后可回拖', () => {
  const clip = createVisualObject('text');
  clip.text = '雨';
  clip.textMotion = { speed: 'instant', loop: 'shake', loopStrength: 10, loopSpeed: 8 };
  const offsets = [.029, .03, .06, .09, .12, .04].map(elapsed => /translate\(([^)]+)\)/.exec(sample(clip, elapsed)[0].loop)?.[1]);
  assert.deepEqual(offsets, ['4px, -3px', '-5px, 2px', '1px, 5px', '-3px, -4px', '4px, -3px', '-5px, 2px']);
});

test('普通对白传入逐字时间时仍使用原有 CSS 循环与逐字延迟', () => {
  const style = { loop: 'wave' } as const;
  const text = '对白';
  const markup = renderToStaticMarkup(createElement(StyledText, { style, text, reveal: .1, scale: 1, plan: textRevealPlan(style, text, 35) }));
  assert.match(markup, /animation-duration:0\.5s/);
  assert.match(markup, /animation-delay:-0\.025s/);
  assert.doesNotMatch(markup, /animation:none|translateY/);
});
