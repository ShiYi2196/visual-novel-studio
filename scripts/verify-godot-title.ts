import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { godotVersion } from '../src/desktop/godot-player';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { parseProject } from '../src/desktop/project-store';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { compileGodotStory } from '../src/runtime/godot-story';
import { verifyTitleWindow } from './lib/godot-title-window';

const root = await fs.realpath('.');
const resources = path.join(root, 'resources');
const template = path.join(resources, 'templates', 'aihong');
const source = await readPublishedProjectSource(path.join(template, 'project.vns.json'));
const executable = await godotExecutable(resources, true);
const parent = path.join(root, 'artifacts');
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const artifact = await fs.mkdtemp(path.join(parent, 'godot-title-'));
const profile = path.join(artifact, 'profile');
const output = path.join(artifact, 'screenshots');
const images = {
  chart: ['custom-flowchart', 'custom-flowchart-group'],
  launch: ['title', 'title-preferences', 'preferences-confirm', 'title-load-empty', 'title-gallery',
    'dialogue-preferences', 'dialogue-save', 'dialogue-load', 'dialogue-history', 'wine-choice', 'first-choice-slots', 'save-slots'],
  title: ['load-slots', 'automatic-choice', 'ending-dream', 'ending-boat', 'ending-shelter', 'returned-title',
    'title-music-page-2', 'title-music-locked', 'title-music-playing', 'title-voice-empty'],
};

async function checkCustomChart() {
  const { project } = parseProject(source.value);
  const pageId = 'alternate_map';
  project.ui.customPages.push({ id: pageId, name: '路线册', modal: true, components: [
    { id: 'atlas_host', name: '路线', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .05, y: .05, width: .9, height: .9 },
  ] });
  addUiSystemPresenter(project, pageId, 'atlas_host', 'flowchart', true);
  project.ui.systemPageDefaults = { ...project.ui.systemPageDefaults, flowchart: pageId };
  const components = project.ui.customPages.at(-1)!.components;
  const route = components.flatMap(item => item.controller?.routes ?? []).find(entry => entry.kind === 'view' && entry.view === 'flowchart');
  assert.ok(route);
  const host = components.find(item => item.id === route.targetId)!;
  host.style = { fontSize: 30, textColor: '#fcf4e3', background: '#3a635d', radius: 6, captionParts: [{ fontSize: 20, color: '#f9d382' }, { fontSize: 30 }],
    shadowX: 1, shadowY: 2, shadowBlur: 6, shadowSpread: 2, shadowOpacity: .85, shadowColor: '#001c21' };
  host.list = { layout: 'flow', flowDirection: 'vertical', itemWidth: 380, itemHeight: 84, gapY: 80,
    showProgress: true, lockUnread: false, flowContent: { mode: 'custom', custom: {
      entries: [{ nodeId: 'start', name: '上卷｜入梦' }, { nodeId: 'opening', name: '一｜夜宴', action: 'inspect' },
        { nodeId: 'ai_choice_wine', name: '二｜举杯', action: 'replay' }, { nodeId: 'ai_choice_route', name: '下卷｜归途' }],
      groups: [{ id: 'chapters', name: '夜宴与酒', nodeIds: ['opening', 'ai_choice_wine'], position: { x: 480, y: 194 } }],
      positions: { start: { x: 480, y: 44 }, ai_choice_route: { x: 480, y: 1200 } },
    } } };
  const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const chart = story.book.flowchart;
  assert.ok(chart && 'page' in chart && chart.page.pageId === pageId);
  assert.ok(chart.confirmJump && chart.confirmation, '自定义流程图应默认开启重玩确认');
  const map = chart.page.layers.find(item => 'graph' in item);
  assert.ok(map?.graph?.vertical && map.graph.views.length === 2);
  assert.ok(map.frame.width < project.width && map.frame.height < project.height);
  const session = await createGodotSession(path.join(profile, 'chart'));
  try {
    assert.deepEqual(await session.prepare(resources, project, template, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    return await verifyTitleWindow(executable, session, 'chart', images.chart, output);
  } finally {
    await session.dispose();
  }
}

async function run(flowStart: 'launch' | 'title', engine: string) {
  const { project } = parseProject(source.value);
  const story = compileGodotStory(project, { flowStart }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession(profile);
  try {
    assert.deepEqual(await session.prepare(resources, project, template, story, new AbortController().signal), []);
    assert.deepEqual(story.warnings, []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const animation = book.title.items.find((item: { kind: string }) => item.kind === 'spine');
    const frames = animation?.animationData?.frames;
    assert.ok(frames?.length > 1 && frames.every((frame: unknown[]) => frame.length), '标题 Spine 动画未采样');
    const file = path.resolve(book.quickSave.file);
    assert.equal(path.dirname(file), path.join(profile, 'godot-preview-saves'));
    assert.match(path.basename(file), /^[0-9a-f]{64}\.vnsq$/);
    try {
      assert.equal(await verifyTitleWindow(executable, session, flowStart, images[flowStart], output), engine, '验收期间 Godot 版本发生变化');
    } catch (error) {
      const captured = await fs.readdir(session.root);
      for (const name of [...images[flowStart], 'title-collection-blocked']) {
        const file = name + '.png';
        if (captured.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
      }
      throw error;
    }
    for (const name of [file, file + '.slot-01', file + '.auto']) {
      const data = await fs.readFile(name);
      assert.equal(data.subarray(0, 5).toString(), 'VNSQ1');
      assert.ok(data.length > 69);
    }
    return { sessionId: book.sessionId, signature: book.quickSave.signature, frames: frames.length };
  } finally {
    await session.dispose();
    await assert.rejects(fs.stat(session.root), { code: 'ENOENT' });
  }
}

try {
  await fs.mkdir(output);
  await fs.mkdir(profile);
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) process.env[key] = profile;
  const engine = await checkCustomChart();
  assert.equal(engine, 'Godot ' + godotVersion, '标题验收必须使用当前版本的播放器');
  const launch = await run('launch', engine);
  const title = await run('title', engine);
  assert.notEqual(launch.sessionId, title.sessionId);
  assert.equal(launch.signature, title.signature);
  assert.equal(launch.frames, title.frames);
  assert.ok(await source.unchanged());
  await fs.writeFile(path.join(artifact, 'result.json'), JSON.stringify({
    engine, launch, title, routes: { 212: '惊梦未醒', 1221: '远舟', 1112: '灯火暂安' },
    saves: { automatic: 'ai_choice_route', manual: 'ai_choice_wine', quick: 'ai_choice_route' }, images,
  }, null, 2));
  console.log('标题与对白的设置、存读档、画廊、音乐翻页与解锁试听、语音收藏空态、回顾和返回操作通过');
  console.log(`《哀鸿》标题实机通过，自定义分组仅查看与确认重玩，跨进程读取自动档、普通档与快存，3 个结局返回标题，Spine ${title.frames} 帧。截图 ${artifact}`);
} finally {
  assert.equal(path.dirname(await fs.realpath(artifact)), parent);
  assert.equal(await fs.realpath(profile), profile);
  await fs.rm(profile, { recursive: true, maxRetries: 6, retryDelay: 200 });
}
