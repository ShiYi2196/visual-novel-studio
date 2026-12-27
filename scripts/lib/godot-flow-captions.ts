import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { assertBacking, backingPixels, cropPng } from './flow-text-backdrop-fixture';

const captions = [
  { title: '雨夜方院', centerX: 786, centerY: 291 },
  { title: '远舟同行', centerX: 1322, centerY: 291 },
  { title: '留步叙旧', centerX: 250, centerY: 459 },
];

async function verifyShadows(output: string, on: PNG) {
  const [none, hard, thin, tint] = await Promise.all(['none', 'hard', 'thin', 'tint'].map(async key =>
    PNG.sync.read(await readFile(path.join(output, `flow-shadow-${key}.png`)))));
  const measurements = captions.map(({ title, centerX, centerY }) => {
    const rect = { x: centerX - 140, y: centerY - 56, width: 280, height: 112 };
    const [shadow, plain, crisp, narrow, red] = [on, none, hard, thin, tint].map(image => cropPng(image, rect));
    const full = assertBacking(shadow, plain, title);
    const unexpanded = backingPixels(narrow, plain);
    let feather = 0, weight = 0, horizontal = 0, vertical = 0;
    for (let offset = 0; offset < plain.data.length; offset += 4) {
      const darkening = plain.data[offset + 1] - shadow.data[offset + 1];
      if (darkening > 10 && plain.data[offset + 1] === crisp.data[offset + 1]) feather++;
      const increase = red.data[offset] - plain.data[offset];
      const decrease = plain.data[offset + 1] - red.data[offset + 1];
      if (increase < 4 || decrease < 4) continue;
      weight += increase + decrease;
      horizontal += (offset / 4 % rect.width - rect.width / 2) * (increase + decrease);
      vertical += (Math.floor(offset / 4 / rect.width) - rect.height / 2) * (increase + decrease);
    }
    return { title, full, unexpanded, feather, tintX: horizontal / weight, tintY: vertical / weight };
  });
  await writeFile(path.join(output, 'flow-shadow.json'), JSON.stringify(measurements, null, 2));
  for (const row of measurements) {
    const detail = JSON.stringify(row);
    assert.ok(row.full.strong > row.unexpanded.strong * 1.2, `扩展没有加深文字衬底：${detail}`);
    assert.ok(row.feather > 500, `描边外缺少柔化效果：${detail}`);
    assert.ok(row.tintX > 8 && row.tintY < -3, `彩色阴影没有向右上方偏移：${detail}`);
  }
}

export async function verifyFlowCaptions(output: string) {
  const image = PNG.sync.read(await readFile(path.join(output, 'local-flowchart-explored.png')));
  assert.deepEqual([image.width, image.height], [1600, 900]);
  const measurements = captions.map(({ title, centerX, centerY }) => {
    let left = image.width, right = 0, top = image.height, bottom = 0, pixels = 0;
    for (let row = centerY - 44; row <= centerY + 44; row++) {
      for (let column = centerX - 130; column <= centerX + 130; column++) {
        const offset = (row * image.width + column) * 4;
        if (Math.min(image.data[offset], image.data[offset + 1], image.data[offset + 2]) < 216) continue;
        left = Math.min(left, column);
        right = Math.max(right, column);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
        pixels++;
      }
    }
    return { title, pixels, width: right - left + 1, height: bottom - top + 1,
      offsetX: (left + right) / 2 - centerX, offsetY: (top + bottom) / 2 - centerY };
  });
  await writeFile(path.join(output, 'flow-caption-bounds.json'), JSON.stringify(measurements, null, 2));
  for (const sample of measurements) {
    const detail = `${sample.title} ${JSON.stringify(sample)}`;
    assert.ok(sample.pixels > 380 && sample.width >= 165 && sample.width <= 215 && sample.height >= 33 && sample.height <= 48, `节点文字缺失、缩小或越界：${detail}`);
    assert.ok(Math.abs(sample.offsetY) <= 3 && Math.abs(sample.offsetX) <= 4, `节点文字没有居中：${detail}`);
  }
  await verifyShadows(output, image);
}
