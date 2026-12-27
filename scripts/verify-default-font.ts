import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createProject, projectSchema } from '../src/core/model';
import { createVisualObject } from '../src/core/visual-object';
import { launchDesktopFixture } from './lib/desktop-fixture';
import { openStoryMode } from './lib/story-workspace';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve('.');
const artifacts = path.join(root, 'artifacts/default-font');
await fs.mkdir(artifacts, { recursive: true });
const output = await fs.mkdtemp(path.join(artifacts, 'run-'));
const directory = path.join(output, 'project');
const projectFile = path.join(directory, 'project.vns.json');
const font = { id: 'project_font', kind: 'font' as const, name: '工程等宽字体', path: 'assets/字体/工程字体.ttf' };
const project = createProject('默认字体验收');
project.assets.push(font);
const systemText = createVisualObject('text');
const projectText = createVisualObject('text');
systemText.text = '第一章春日';
projectText.text = 'Chapter 123';
projectText.fontAssetId = font.id;
systemText.keyframes[0].y = .24;
projectText.keyframes[0].y = .52;
const passage = project.nodes.find(node => node.kind === 'passage')!;
passage.lines = [{ id: 'font_sample', text: '系统字体与工程字体', actions: [
  { ...systemText, persistent: true, duration: 0 }, { ...projectText, persistent: true, duration: 0 },
] }];
const selector = (id: string) => `.story-preview-content [data-visual-instance="${id}"] [data-visual-text] > span`;

try {
  const source = path.join(process.env.SystemRoot ?? 'C:/Windows', 'Fonts', 'consola.ttf');
  const bytes = await fs.readFile(source);
  await fs.mkdir(path.dirname(path.join(directory, font.path)), { recursive: true });
  await fs.writeFile(path.join(directory, font.path), bytes);
  await fs.writeFile(projectFile, JSON.stringify(projectSchema.parse(project)));
  await fs.writeFile(path.join(directory, 'probe.txt'), 'project asset');
  const app = await launchDesktopFixture({ root, projectFile, profile: path.join(output, 'profile') });
  try {
    const page = await app.firstWindow();
    await expect(page.locator('.project-title strong')).toHaveText(project.name, { timeout: 45000 });
    await openStoryMode(page, 'script');
    await page.locator('#line-font_sample .dialogue-input').click();
    const systemSelector = selector(systemText.instanceId), projectSelector = selector(projectText.instanceId);
    const systemSample = page.locator(systemSelector), projectSample = page.locator(projectSelector);
    await expect(systemSample).toBeVisible();
    await expect(systemSample).toHaveText(systemText.text);
    await expect(systemSample).toHaveCSS('font-family', /^"?Microsoft YaHei UI"?,/);
    await expect(projectSample).toBeVisible();
    await expect(projectSample).toHaveText(projectText.text);
    await expect(projectSample).toHaveCSS('font-family', /^"?vns_project_font"?,/);
    const result = await page.evaluate(async ({ asset, sample }) => {
      const studio = window.studio!;
      const response = await fetch(studio.assetUrl(asset.path));
      const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
      const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
      const faces = await document.fonts.load(`32px "vns_${asset.id}"`, sample);
      await document.fonts.ready;
      const denied = [];
      for (const target of ['studio-asset://unknown/probe.txt', 'studio-asset://project/%2e%2e%2f%2e%2e%2f%2e%2e%2fpackage.json']) {
        denied.push((await fetch(target)).status);
      }
      const projectAsset = await (await fetch(studio.assetUrl('probe.txt'))).text();
      return { status: response.status, type: response.headers.get('content-type'), hash, fontStatus: faces.map(face => face.status), denied, projectAsset };
    }, { asset: font, sample: projectText.text });
    assert.equal(result.status, 200);
    assert.equal(result.type, 'font/ttf');
    assert.equal(result.hash, createHash('sha256').update(bytes).digest('hex'));
    assert.ok(result.fontStatus.length > 0 && result.fontStatus.every(status => status === 'loaded'));
    assert.deepEqual(result.denied, [404, 404]);
    assert.equal(result.projectAsset, 'project asset');

    const session = await page.context().newCDPSession(page);
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const documentNode = await session.send('DOM.getDocument');
    const renderedFonts = async (sample: string) => {
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: documentNode.root.nodeId, selector: sample });
      assert.ok(nodeId, sample);
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
      return fonts.filter(entry => entry.glyphCount > 0);
    };
    const systemFonts = await renderedFonts(systemSelector);
    const projectFonts = await renderedFonts(projectSelector);
    assert.ok(systemFonts.length && systemFonts.every(entry => !entry.isCustomFont), '默认中文文字应使用系统字体绘制');
    assert.ok(projectFonts.some(entry => entry.isCustomFont && entry.familyName === 'Consolas'), '工程文字没有使用加载的字体绘制');
    await page.screenshot({ path: path.join(output, 'text.png') });
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ status: 'passed', result, systemFonts, projectFonts }, null, 2));
  } catch (error) {
    await app.windows()[0]?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => undefined);
    throw error;
  } finally {
    await app.close();
  }
} finally {
  const cleanup = await cleanVerificationDirectories(output, ['profile', 'project']);
  console.log(output);
  assert.deepEqual(cleanup.errors, []);
}
