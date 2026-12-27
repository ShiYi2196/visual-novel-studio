import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect } from '@playwright/test';
import { PNG } from 'pngjs';
import type { RuntimeEvent } from '../src/core/bridge';
import { exportSettings } from '../src/core/export-settings';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createCustomUiPage, createPageCall } from '../src/core/game-flow';
import type { Project } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { checkGodotRelease, exportGodotRelease } from '../src/desktop/godot-release';
import { parseProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { TemplateLibrary } from '../src/desktop/template-library';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import { checkStandaloneWindow, checkWindowFallback, createEmbeddedGameCapture } from './lib/godot-embedded-acceptance';
import { verifyFlowCaptions } from './lib/godot-flow-captions';
import { checkGodotRestart } from './lib/godot-restart-acceptance';
import { verifyTitleWindow } from './lib/godot-title-window';
import { runReleaseWindow } from './lib/godot-release-window';
import { editorFixtureWithProbe, releaseFixtureResources, viewportProbe } from './lib/godot-release-probe';
import { openStoryMode } from './lib/story-workspace';

const root = await fs.realpath('.');
const resources = path.join(root, 'resources');
assert.ok(process.env.APPDATA);
const original = path.join(process.env.APPDATA, 'visual-novel-studio', 'templates', 'aihong@current');
const source = await readPublishedProjectSource(path.join(original, 'project.vns.json'));
const digest = createHash('sha256').update(source.bytes).digest('hex');
const executable = await godotExecutable(resources, true);
const parent = path.join(root, 'artifacts');
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const output = await fs.mkdtemp(path.join(parent, 'godot-current-'));
const scratch = path.join(output, 'scratch');
const releaseDesktop = process.argv.includes('--release-desktop');
const releaseOnly = releaseDesktop || process.argv.includes('--release-only');
const blockedDesktop = process.argv.includes('--blocked-desktop');
const startupFallback = process.argv.includes('--startup-fallback');
const windowFallback = blockedDesktop || startupFallback || process.argv.includes('--window-fallback');
const releaseRenderOnly = process.argv.includes('--release-only') || windowFallback;
const internalFrames = viewportProbe && windowFallback;
const flowOnly = process.argv.includes('--flow-only');
const restartOnly = process.argv.includes('--restart-only');
const windowOnly = process.argv.includes('--window-only');
assert.ok([releaseDesktop, process.argv.includes('--release-only'), blockedDesktop, startupFallback, process.argv.includes('--window-fallback'), flowOnly, restartOnly, windowOnly].filter(Boolean).length <= 1);
assert.ok(!releaseDesktop || !viewportProbe, '成品桌面验收需要使用未修改的玩家程序。');
const openingShots = ['01-opening-narration', '02-opening-sulianyan', '03-opening-fangzhiyou', '04-opening-styled'];
const expressionShots = Array.from({ length: 11 }, (_value, step) => `03-04-expression-${String(step * 10).padStart(3, '0')}`);
const openingImages = [...openingShots, ...expressionShots, '04-opening-empty', '04-opening-hidden'];
const flowImages = ['local-flowchart-explored', 'flow-shadow-none', 'flow-shadow-hard', 'flow-shadow-thin', 'flow-shadow-tint', 'flow-shadow-half'];
const menuImages = ['local-preferences', 'preferences-confirm', 'title-load-empty', 'title-gallery',
  'title-music-page-2', 'title-music-locked', 'title-music-playing', 'title-voice-empty',
  'dialogue-preferences', 'dialogue-save', 'dialogue-load', 'dialogue-history', 'first-choice-slots'];
const images = ['local-title', ...menuImages, ...openingImages, 'local-flowchart', 'local-flowchart-end', ...flowImages,
  'local-flowchart-confirm', 'local-choice', 'ending-good_perf', 'ending-normal_perf', 'gallery-detail', 'gallery'];

function checkPresentation(project: Project, story: ReturnType<typeof compileGodotStory>) {
  const opening = project.nodes.find(node => node.id === 'opening');
  const branch = project.nodes.find(node => node.id === 'ai_choice_demo');
  assert.ok(opening?.kind === 'passage' && opening.name === '夜宴初遇');
  assert.ok(branch?.kind === 'choice' && opening.next === branch.id && branch.choices.length === 2);
  const lines = opening.lines.slice(0, openingShots.length);
  assert.deepEqual(lines.map(line => line.speakerId), [undefined, 'ai_voice_sulianyan_2', 'ai_voice_fangzhiyou', 'ai_voice_sulianyan_2']);
  const compiled = story.book.nodes.opening?.lines;
  assert.ok(compiled && compiled.length >= lines.length);
  for (const [index, line] of lines.entries()) {
    const actual: typeof compiled[number] = compiled[index];
    assert.ok(!line.silent && line.text && actual.id === line.id, openingShots[index]);
    assert.equal(actual.text, line.text);
    assert.equal(actual.speaker, project.characters.find(character => character.id === line.speakerId)?.name ?? '');
  }
  const emphasis = lines[3].textSpans?.find(span => span.style.color && span.style.bold);
  assert.ok(emphasis && compiled[3].textRuns?.some(run => run.start === emphasis.start && run.end === emphasis.end
    && run.color === emphasis.style.color && run.bold), '第四句缺少局部变色加粗样式');

  const { dialogue, choice } = story.book.ui;
  assert.ok(dialogue && choice, '本机模板缺少自定义对话页或选项列表');
  const media = (assetId: string | undefined, kind: 'image' | 'audio' | 'font') => {
    assert.ok(assetId, `页面缺少 ${kind} 素材`);
    assert.equal(story.media.get(assetId)?.asset.kind, kind, `页面素材未登记 ${assetId}`);
  };
  const chart = story.book.flowchart;
  assert.ok(chart && 'page' in chart && chart.page.pageId === 'ui:flowchart');
  assert.ok(chart.confirmJump && chart.confirmation, '本机流程图缺少重玩确认');
  const layers = chart.page.layers;
  assert.deepEqual(layers.map(layer => layer.id), ['ai_flowchart_background', 'ai_flowchart_title', 'ai_flowchart_items', 'ai_flowchart_back', 'ai_flowchart_back_image']);
  const back = layers.find(layer => 'button' in layer && layer.button?.action === 'return');
  const backImage = layers.find(layer => layer.id === 'ai_flowchart_back_image');
  assert.ok(back && backImage && 'actionOwner' in backImage && backImage.actionOwner === back.id);
  media(backImage.assetId, 'image');
  const host = layers.find(layer => 'graph' in layer);
  assert.ok(host?.graph);
  const graph = host.graph;
  assert.deepEqual([host.frame.width, host.frame.height, graph.viewport.y, graph.viewport.height], [1920, 1080, 200, 736]);
  assert.equal(graph.views[0].nodes.length, 6);
  assert.ok(graph.lockUnread && !graph.controls && !graph.verticalBar);
  assert.ok(graph.views[0].edges.some(edge => edge.points.length > 2));
  for (const id of [graph.line.assetId, graph.line.verticalAssetId, graph.marker?.assetId, graph.scrollStyle?.thumb?.idle, graph.scrollStyle?.trackId]) media(id, 'image');
  for (const face of graph.appearances) {
    assert.deepEqual([face.style.shadowSpread, face.style.shadowBlur, face.style.shadowOpacity, face.style.shadowColor], [4, 14, .9, '#000000']);
    media(face.style.fontAssetId, 'font');
    media(face.skin.idle, 'image');
    media(face.skin.disabled, 'image');
  }
  const background = dialogue.layers.find(layer => layer.id === 'ai_dialogue_background');
  const body = dialogue.layers.find(layer => layer.binding === 'dialogue');
  const speaker = dialogue.layers.find(layer => layer.binding === 'speaker');
  assert.ok(background?.kind === 'image' && body?.kind === 'text' && speaker?.kind === 'text');
  assert.equal(background.style.imageFit, 'stretch');
  assert.equal(background.frame.height, 425);
  media(background.assetId, 'image');
  assert.equal(body.style.fontSize, 32);
  assert.equal(body.style.textColor, '#ffffff');
  assert.equal(speaker.style.fontSize, 45);
  media(body.style.fontAssetId, 'font');
  media(speaker.style.fontAssetId, 'font');
  assert.equal(compiled[0].fontAssetId, body.style.fontAssetId);
  assert.equal(compiled[0].textColor, body.style.textColor);
  assert.ok(dialogue.indicator);
  assert.equal(dialogue.indicator.width, 42);
  assert.equal(dialogue.indicator.parameterId, 'ai_dialogue_continue_image');
  assert.equal(dialogue.indicator.assetId, story.book.variables.ai_dialogue_continue_image);
  media(dialogue.indicator.assetId, 'image');
  for (const action of ['auto', 'save', 'load', 'history', 'hideInterface', 'flowchart', 'preferences']) {
    const control = dialogue.layers.find(layer => layer.button?.action === action);
    assert.ok(control?.button && !control.button.disabled, `对话页缺少可用按钮 ${action}`);
    const icon = dialogue.layers.find(layer => layer.kind === 'image' && layer.owner === control.id);
    media(icon?.assetId, 'image');
    if (control.button.hoverSoundId) media(control.button.hoverSoundId, 'audio');
    if (control.button.clickSoundId) media(control.button.clickSoundId, 'audio');
  }
  const { list } = choice;
  assert.deepEqual([list.frame.width, list.frame.height], [957, 500]);
  assert.equal(list.style.fontSize, 36);
  assert.equal(list.style.align, 'center');
  assert.equal(list.style.fontAssetId, body.style.fontAssetId);
  media(list.style.fontAssetId, 'font');
  for (const id of [list.skin.idle, list.skin.hover, list.skin.pressed]) media(id, 'image');
  assert.notEqual(list.skin.idle, list.skin.hover);
  const layout = list.layouts.find(item => item.overflow || item.capacity >= branch.choices.length);
  assert.ok(layout && !layout.overflow && layout.itemHeight === 109 && layout.gap === 10);
  assert.deepEqual(layout.caption, { x: 226, y: 21, width: 631, height: 61 });
}

function pixelDifference(first: PNG, second: PNG, offset: number) {
  return Math.max(Math.abs(first.data[offset] - second.data[offset]),
    Math.abs(first.data[offset + 1] - second.data[offset + 1]), Math.abs(first.data[offset + 2] - second.data[offset + 2]));
}

function meanDifference(first: PNG, second: PNG, offsets: number[]) {
  return offsets.reduce((total, offset) => total + pixelDifference(first, second, offset), 0) / offsets.length;
}

async function verifyOpeningExpression(story: ReturnType<typeof compileGodotStory>, template: string) {
  const read = async (name: string) => {
    const frame = PNG.sync.read(await fs.readFile(path.join(output, name + '.png')));
    assert.deepEqual([frame.width, frame.height], [1600, 900], name);
    return frame;
  };
  const [backdrop, before, after, empty, hidden] = await Promise.all(
    [openingShots[0], openingShots[2], openingShots[3], '04-opening-empty', '04-opening-hidden'].map(read));
  const opaque = await Promise.all([1, 3].map(async index => {
    const show = story.book.nodes.opening?.lines?.[index].actions[0];
    assert.ok(show?.kind === 'show' && 'actor' in show && show.actor.characterId === 'ai_voice_sulianyan_2');
    const actor = show.actor;
    const media = story.media.get(actor.assetId);
    assert.ok(media?.extension === 'png');
    const portrait = PNG.sync.read(await fs.readFile(path.join(template, media.asset.path)));
    const scale = actor.scale * before.width / story.book.width;
    return (column: number, row: number) => {
      const sourceColumn = Math.floor((column + .5 - actor.x * before.width) / scale + portrait.width / 2);
      const sourceRow = Math.floor((row + .5 - actor.y * before.height) / scale + portrait.height);
      return sourceColumn >= 0 && sourceColumn < portrait.width && sourceRow >= 0 && sourceRow < portrait.height
        && portrait.data[4 * (sourceRow * portrait.width + sourceColumn) + 3] >= 250;
    };
  }));
  function pixels(label: string, left: number, top: number, right: number, bottom: number, minimum: number,
    select: (offset: number, column: number, row: number) => boolean) {
    const offsets: number[] = [];
    for (let row = top; row < bottom; row++) for (let column = left; column < right; column++) {
      const offset = (row * before.width + column) * 4;
      if (select(offset, column, row)) offsets.push(offset);
    }
    assert.ok(offsets.length >= minimum, `换表情对照图中${label}的有效像素不足 ${offsets.length}`);
    return offsets;
  }
  const common = (offset: number, column: number, row: number) => opaque.every(sample => sample(column, row))
    && pixelDifference(before, after, offset) <= 4 && pixelDifference(before, backdrop, offset) > 28;
  const hair = pixels('头发', 300, 152, 442, 214, 500, common);
  const robe = pixels('衣料', 330, 350, 536, 630, 15000, common);
  const eyes = pixels('眼部变化', 318, 231, 407, 274, 80, offset => pixelDifference(before, after, offset) > 40);
  const panel = pixels('对话底板', 620, 820, 960, 895, 10000, offset => pixelDifference(empty, hidden, offset) > 32);
  const buttons = Array.from({ length: 8 }, (_value, index) => {
    const left = 976 + 80 * index;
    return pixels(`底栏按钮 ${index + 1}`, left, 846, left + 64, 898, 100, offset =>
      empty.data[offset + 2] - empty.data[offset] > 18 && pixelDifference(empty, hidden, offset) > 18);
  });
  const lettering = [before, after].map((frame, index) => {
    const line = `第 ${index + 3} 句`;
    const markerLeft = index === 0 ? 1200 : 1040;
    return {
      speaker: pixels(line + '姓名', 160, 660, 310, 718, 300, offset => pixelDifference(frame, empty, offset) > 60),
      body: pixels(line + '正文', 160, 720, markerLeft, 775, 2000, offset => pixelDifference(frame, empty, offset) > 60),
      indicator: pixels(line + '继续标识', markerLeft, 720, markerLeft + 50, 770, 20, offset => pixelDifference(frame, empty, offset) > 20),
    };
  });
  const controls = (frame: PNG) => ({
    panel: meanDifference(frame, empty, panel),
    buttons: buttons.map(offsets => meanDifference(frame, empty, offsets)),
  });
  const samples = [];
  for (const [step, name] of expressionShots.entries()) {
    const frame = await read(name);
    const from = meanDifference(frame, before, eyes);
    const to = meanDifference(frame, after, eyes);
    const residual = step === expressionShots.length - 1 ? [] : lettering.map(({ speaker, body, indicator }) => ({
      speaker: meanDifference(frame, empty, speaker),
      body: body.filter(offset => pixelDifference(frame, empty, offset) > 30).length,
      indicator: meanDifference(frame, empty, indicator),
    }));
    samples.push({ name, progress: from / (from + to), hair: meanDifference(frame, before, hair),
      robe: meanDifference(frame, before, robe), ...controls(frame), residual });
  }
  const endpoints = [before, after].map(controls);
  await fs.writeFile(path.join(output, 'opening-expression.json'), JSON.stringify({ endpoints, samples }, null, 2));
  for (const sample of [...endpoints, ...samples]) {
    assert.ok(sample.panel < 4 && sample.buttons.every(error => error < 5), `换表情时对话底板或按钮变化 ${JSON.stringify(sample)}`);
  }
  for (const [step, sample] of samples.entries()) {
    const detail = JSON.stringify(sample);
    assert.ok(sample.hair < 5 && sample.robe < 5, `换表情时头发或衣料透底 ${detail}`);
    assert.ok(sample.residual.every(line => line.speaker < 5 && line.body < 15 && line.indicator < 5), `换表情时对白未清空或提前出现 ${detail}`);
    const endpoint = step === 0 || step === samples.length - 1;
    assert.ok(Math.abs(sample.progress - step / (samples.length - 1)) < (endpoint ? .05 : .22)
      && (step === 0 || sample.progress > samples[step - 1].progress + .01), `眼部表情未连续渐变 ${detail}`);
  }
}

async function referenceFrame(name: string, dialogue: boolean) {
  const reference = PNG.sync.read(await fs.readFile(path.join(output, name + '.png')));
  return (frame: PNG) => {
    let difference = 0, bright = 0, ending = 0;
    for (let row = 0; row < 90; row++) for (let column = 0; column < 160; column++) {
      const offset = (image: PNG) => 4 * (Math.floor((row + .5) * image.height / 90) * image.width + Math.floor((column + .5) * image.width / 160));
      const actual = offset(frame), expected = offset(reference);
      for (let channel = 0; channel < 3; channel++) difference += Math.abs(frame.data[actual + channel] - reference.data[expected + channel]);
    }
    for (let row = Math.floor(frame.height * .79); row < frame.height * .86; row++) {
      for (let column = Math.floor(frame.width * .1); column < frame.width * .82; column++) {
        const offset = (row * frame.width + column) * 4;
        if (frame.data[offset] > 190 && frame.data[offset + 1] > 190 && frame.data[offset + 2] > 190) {
          bright++;
          if (column > frame.width * .79) ending++;
        }
      }
    }
    const error = difference / (160 * 90 * 3);
    return { error, bright, ending, matches: error < (dialogue ? 9 : 24) && (!dialogue || bright > frame.width * 1.4 && ending > frame.width * .04) };
  };
}

async function checkRelease(project: Project, projectDir: string) {
  const outputDir = path.join(scratch, 'export');
  const settings = exportSettings(project);
  assert.equal(settings.windows.engine, 'godot');
  const game = { ...project, exportSettings: { ...settings, platform: 'windows' as const, directory: outputDir, fileName: '哀鸿试玩' } };
  const check = await checkGodotRelease(game, { resources, projectDir });
  await fs.writeFile(path.join(output, 'release-check.json'), JSON.stringify(check, null, 2));
  assert.ok(check.ready, JSON.stringify(check.diagnostics));
  assert.deepEqual(check.diagnostics, []);
  assert.equal(check.checks.find(item => item.id === 'godotMedia')?.status, 'ready');
  await assert.rejects(fs.stat(outputDir), { code: 'ENOENT' });
  const result = await exportGodotRelease({ project: game, resources: await releaseFixtureResources(resources, scratch), projectDir, outputDir });
  assert.ok(result.ok && result.outputPath, result.log);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual((await fs.readdir(result.outputPath)).sort(), ['哀鸿试玩.exe', '哀鸿试玩.pck']);
  assert.equal(await fs.realpath(projectDir), projectDir);
  assert.equal(path.dirname(projectDir), path.join(scratch, 'works'));
  await fs.rename(projectDir, path.join(scratch, '已移走的作品'));
  const directory = path.join(scratch, '玩家目录');
  await fs.rename(result.outputPath, directory);
  const title = await referenceFrame('local-title', false);
  const opening = await referenceFrame(openingShots[0], true);
  const events: unknown[] = [];
  const env = { ...process.env, PATH: `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` };
  try {
    await runReleaseWindow({ executable: path.join(directory, '哀鸿试玩.exe'), title: project.name, env, scratch, screenshots: output, events, renderOnly: releaseRenderOnly }, async ({ capture, press }) => {
      await capture('release-title', title);
      await press('Enter');
      await capture('release-opening', opening, 30000, true);
    });
  } finally {
    await fs.writeFile(path.join(output, 'release.json'), JSON.stringify(events, null, 2));
  }
}

async function checkEditor(editorRoot: string, fixture: AuthorUiFixture, mode: 'embedded' | 'window', failureLine?: string) {
  const display = { width: windowOnly ? 1200 : 1300, height: windowOnly ? 700 : 790,
    theme: failureLine ? 'codexLight' : 'codexDark', scale: 1 } as const;
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(editorRoot, fixture, display, record);
  const events: RuntimeEvent[] = [], errors: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  try {
    const page = await app.firstWindow();
    const native = await readyAuthorUiWindow(app, page, editorRoot, fixture, display, record);
    const temp = path.join(fixture.profile, 'temp');
    const internalViewport = internalFrames ? { width: fixture.project.width, height: fixture.project.height } : undefined;
    if (internalFrames) await app.evaluate((_, options) => {
      process.env.VNS_GODOT_EXE = options.executable;
      process.env.VNS_TEST_VIEWPORT = options.temp;
    }, { executable, temp });
    assert.ok(record.mainWindowId);
    if (mode === 'window') {
      await page.evaluate(id => localStorage.setItem(`vns:preview-settings:${id}`, JSON.stringify({ mode: 'window' })), fixture.project.id);
      await page.reload();
    }
    await openStoryMode(page, 'script');
    await page.exposeFunction('observeGodot', (event: RuntimeEvent) => { events.push(event); });
    await page.evaluate(() => {
      const bridge = window as unknown as { observeGodot(event: RuntimeEvent): void };
      window.studio!.onRuntimeEvent(event => bridge.observeGodot(event));
    });
    if (mode === 'window') assert.equal(await page.evaluate(async () => (await window.studio!.getInitial()).template?.id), 'aihong');
    await page.getByRole('button', { name: '试玩', exact: true }).click();
    const workspace = page.locator('.play-workspace');
    const capture = async () => (await captureAuthorUiPage(app, page, page, editorRoot, fixture)).png;
    if (failureLine) {
      const failure = workspace.locator('.play-failure');
      await expect(failure).toBeVisible({ timeout: 25000 });
      await expect(page.locator('#workbench-problems')).toHaveCount(0);
      await fs.writeFile(path.join(output, 'editor-failure.png'), await capture());
      await expect(failure.getByRole('alert')).toContainText(/0[.]25 秒.*打开页面/);
      const location = failure.getByRole('group', { name: '问题位置' }).getByRole('button');
      await expect(location).toContainText('第 1 行');
      await location.click();
      await expect(workspace).toHaveCount(0);
      await expect(page.locator(`#line-${failureLine}.selected`)).toBeVisible();
      await page.getByRole('button', { name: '试玩', exact: true }).click();
      await failure.getByRole('button', { name: '返回编辑并查看问题' }).click();
      await expect(workspace).toHaveCount(0);
      await expect(page.locator('#workbench-problems')).toContainText(/0[.]25 秒.*打开页面/);
    } else {
      const frame = () => events.find(event => event.kind === 'preview' && (event.phase === 'failed' || !!event.windowId));
      await expect.poll(frame, { timeout: 40000 }).toBeDefined();
      const event = frame()!;
      assert.equal(event.engine, 'godot');
      assert.equal(event.mode, mode);
      assert.notEqual(event.phase, 'failed', event.message);
      await expect(workspace).toHaveAttribute('data-preview-state', 'running', { timeout: 20000 });
      await expect(workspace.locator('#play-watch')).toContainText('从启动预览');
      await expect(workspace.locator('#play-watch')).not.toContainText('试玩提示');
      await expect(page.locator('#workbench-problems')).toHaveCount(0);
      let closed: (() => Promise<void>) | undefined;
      if (mode === 'window') {
        await fs.writeFile(path.join(output, 'editor-window.png'), await capture());
        if (windowFallback) {
          await checkWindowFallback(root, temp, output, app, page, record.mainWindowId, native.pid, event, events, capture,
            startupFallback ? 'startup' : blockedDesktop ? 'blocked' : 'cover', internalViewport);
          const saved = await page.evaluate(id => localStorage.getItem(`vns:preview-settings:${id}`), fixture.project.id);
          assert.equal(JSON.parse(saved!).mode, 'window');
        } else closed = await checkStandaloneWindow(root, temp, output, app, page, record.mainWindowId, native.pid, event);
      } else {
        const tools = workspace.getByRole('group', { name: '阅读控制' });
        await expect(tools).toHaveAttribute('data-menu', 'title');
        await expect(tools.getByRole('button')).toHaveCount(1);
        await expect(tools.getByRole('button', { name: '存读档' })).toBeEnabled();
        const embedded = await createEmbeddedGameCapture(root, temp, app, record.mainWindowId, native.pid, internalViewport);
        await fs.writeFile(path.join(output, 'editor-title.png'), await embedded(await capture(), event));
      }
      await workspace.getByRole('button', { name: '停止试玩（Shift+F5）' }).click();
      await expect(workspace).toHaveCount(0);
      await closed?.();
      await expect.poll(async () => (await fs.readdir(temp)).filter(name => name.startsWith('vns-godot-')), { timeout: 15000 }).toEqual([]);
      assert.deepEqual(events.filter(item => item.phase === 'failed'), []);
      assert.deepEqual(events.flatMap(item => item.diagnostics ?? []), []);
    }
    assert.deepEqual(errors, []);
  } finally {
    await closeAuthorUiElectron(app, record);
  }
}

async function run() {
  console.log('本机模板隔离验收', output);
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) process.env[key] = scratch;
  const profile = path.join(scratch, 'profile');
  const templates = path.join(profile, 'templates');
  const template = path.join(templates, 'aihong@current');
  await fs.cp(original, template, { recursive: true, filter: async file => {
    const stat = await fs.lstat(file);
    assert.ok(!stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()));
    return true;
  } });
  const library = new TemplateLibrary(templates, path.join(resources, 'templates'));
  const opened = await library.open('aihong');
  assert.equal(opened.path, path.join(template, 'project.vns.json'));
  const { project } = parseProject(source.value);
  assert.equal(opened.project.id, project.id);
  const playback = authorPlaybackProject(project);
  const story = compileGodotStory(playback, { flowStart: 'launch' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.equal(story.book.title?.gallery?.length, 8);
  checkPresentation(playback, story);
  if (restartOnly) {
    await checkGodotRestart(playback, { template, profile, resources, output, executable });
    assert.ok(await source.unchanged());
    console.log('连续重启、换图、缺图定位与原模板校验通过');
    return;
  }
  const unlocks = { ai_ending_good_perf: 'ai_story_boat', ai_ending_normal_perf: 'ai_story_shelter' };
  for (const [nodeId, assetId] of Object.entries(unlocks)) {
    assert.deepEqual(story.book.nodes[nodeId]?.lines?.[0].actions[0], { kind: 'unlock', assetId });
  }
  const content = path.join(profile, 'content');
  for (const folder of [content, path.join(profile, 'documents'), path.join(profile, 'temp')]) await fs.mkdir(folder, { recursive: true });
  if (windowOnly) {
    await checkEditor(root, { project: opened.project, fixtureDirectory: template, projectFile: opened.path!, profile, content }, 'window');
    assert.ok(await source.unchanged());
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ digest, windowOnly, standalone: true, unchanged: true }, null, 2));
    console.log('独立窗口遮挡、最小化、隐藏、移出屏幕、暂停恢复和内嵌入口检查通过');
    return;
  }
  const session = await createGodotSession(profile);
  try {
    assert.deepEqual(await session.prepare(resources, playback, template, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    try {
      await verifyTitleWindow(executable, session, flowOnly ? 'flow' : 'local', flowOnly ? flowImages : images, output);
    } catch (error) {
      const captured = await fs.readdir(session.root);
      for (const name of [...openingImages, ...menuImages, 'title-collection-blocked']) {
        const file = name + '.png';
        if (captured.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
      }
      throw error;
    }
    if (!flowOnly) await verifyOpeningExpression(story, template);
    await verifyFlowCaptions(output);
  } finally {
    await session.dispose();
  }
  if (flowOnly) {
    assert.ok(await source.unchanged());
    await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ digest, flowOnly, images: flowImages, unchanged: true }, null, 2));
    console.log('本机分支图文字居中、柔化、扩展、阴影颜色与缩放验收通过');
    return;
  }
  console.log('标题与对白的设置、存读档、画廊、音乐翻页与解锁试听、语音收藏空态、回顾和返回操作通过');
  console.log('夜宴初遇四句对白、立绘与两条雨夜蓝图路线的预读复用、表情与对话页连续帧、对话页按钮、分支图文字位置、拖动与重玩确认、标题重玩、折扇选项、两个结局、快存读取与图片收藏通过');
  const created = await library.createProject('哀鸿试玩', 'aihong', path.join(scratch, 'works'));
  assert.ok(created.path);
  assert.equal(created.project.nodes.length, project.nodes.length);
  const editorImages: string[] = [];
  if (!releaseOnly) {
    const editorRoot = internalFrames ? await editorFixtureWithProbe(root, scratch) : root;
    if (internalFrames) console.log('隔离开发版核对原生窗口位置和游戏内部画面，未采集桌面像素');
    await checkEditor(editorRoot, { project: opened.project, fixtureDirectory: template, projectFile: opened.path!, profile, content }, 'window');
    console.log(windowFallback ? (startupFallback ? '窗口启动时被遮挡' : '窗口持续被遮挡') + '，临时改用内嵌、关闭旧进程、F5 和保存偏好检查通过' : '模板编辑独立窗口启动、被遮挡、最小化、隐藏、移出屏幕及暂停状态恢复通过');
    await checkEditor(editorRoot, { project: created.project, fixtureDirectory: path.dirname(created.path), projectFile: created.path, profile, content }, 'embedded');
    console.log('开发版新建作品内嵌试玩通过');
    const invalid = await saveAuthorUiFixture(path.join(scratch, 'diagnostics'), '问题定位', ({ project }) => {
      const first = project.nodes.find(node => node.kind === 'passage')!;
      const sheet = createLinePerformance();
      const graph = createPageCall(project, createCustomUiPage(project, '航线选择').id, true, true);
      putLineCue(sheet, addLineTrack(sheet, 'command').id, .25, { kind: 'blueprint', blueprintId: graph.id });
      first.lines[0].actions.push(sheet);
      project.scriptText = currentScriptText(projectToText(project));
    });
    await checkEditor(editorRoot, invalid, 'embedded', invalid.project.nodes.find(node => node.kind === 'passage')!.lines[0].id);
    editorImages.push('editor-title', 'editor-window', 'editor-failure', ...(windowFallback ? ['fallback-error', 'fallback-embedded', 'fallback-restart', 'fallback-restored'] : ['standalone-game']));
    console.log('试玩异常定位通过');
  }
  await checkRelease(authorPlaybackProject(created.project), path.dirname(created.path));
  console.log(viewportProbe ? '测试包脱离工程后启动，标题与首句对白的游戏内部画面对照通过' : '正式游戏包脱离工程后启动、标题与首句对白的画面对照通过');
  assert.ok(await source.unchanged());
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ digest, nodes: project.nodes.length, playbackNodes: playback.nodes.length, unlocks,
    images: [...images, ...editorImages, 'release-title', 'release-opening'], releaseOnly, windowFallback, blockedDesktop, standalone: !releaseOnly && !windowFallback,
    startupFallback, internalFrames, releaseRenderOnly, embedded: !releaseOnly, located: !releaseOnly, unchanged: true }, null, 2));
  console.log('原模板校验通过');
}

await fs.mkdir(scratch);
try {
  await run();
} finally {
  assert.equal(path.dirname(await fs.realpath(output)), parent);
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 200 });
}
