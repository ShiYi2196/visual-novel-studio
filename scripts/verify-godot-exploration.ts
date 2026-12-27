import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { loadProject, saveProject } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { addExplorationHud, colors, explorationProject } from './lib/godot-exploration-fixture';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-exploration-'));
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const shots = {
  free: ['free-start', 'free-hud-pause', 'free-hud-resumed', 'free-receipt-off', 'free-touch', 'pause', 'title', 'free-reopened'],
  save: ['manual-save', 'island-spawn', 'quick-save'],
  load: ['quick-load', 'leave-arch', 'dialogue', 'dialogue-hud-pause', 'dialogue-hud-resumed',
    'resumed', 'back-island', 'back-bay', 'confirm-load', 'manual-load', 'shortcut'],
};
type Mode = keyof typeof shots;
type Capture = {
  name: string;
  waiting: string;
  menu: string;
  hudClicks: number;
  showReceipt: boolean;
  world: { sceneId?: string; x?: number; y?: number };
};
type Run = { mode: Mode; pid: number; captures: Capture[] };
const report = { passed: false, runs: [] as Run[], screenshots: [] as string[], error: '' };

async function fixture(route: 'free' | 'linked') {
  const directory = path.join(scratch, route);
  await fs.mkdir(directory);
  const file = path.join(directory, 'project.vns.json');
  const source = explorationProject(route);
  const hud = addExplorationHud(source);
  await saveProject(file, source);
  const project = authorPlaybackProject((await loadProject(file, source.id)).project);
  assert.equal(project.schemaVersion, 59);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(project.nodes, source.nodes, '重开工程后剧情节点或出口发生变化');
  assert.equal(project.gameRuntime?.pageId, hud.pageId, '重开工程后常驻画布发生变化');
  const components = project.ui.customPages.find(page => page.id === hud.pageId)?.components;
  const receipt = components?.find(component => component.id === hud.receiptId);
  assert.ok(receipt?.objectRoot && receipt.parentId, '重开工程后回执对象缺少父级');
  assert.equal(components?.find(component => component.id === receipt.parentId)?.layout?.flow, 'horizontal');
  assert.deepEqual(receipt.visibleWhen, { kind: 'compare', variableId: 'hud_clicks', operator: 'eq', value: 2 });
  assert.deepEqual(receipt.propertyControls?.visible, { mode: 'follow', parameterId: 'hud_show_receipt' });
  assert.equal(project.extensions?.installed.length ?? 0, 0);
  if (route === 'free') assert.deepEqual(project.nodes.map(node => node.kind), ['start', 'exploration']);
  return { project, directory, hud };
}

function checkImage(capture: Capture, image: PNG) {
  assert.ok(image.width >= 640 && image.height >= 360, '窗口画面过小 ' + capture.name);
  if (capture.menu || !['line', 'exploration'].includes(capture.waiting)) return;
  const ratio = Math.min(image.width / 1280, image.height / 720);
  function pixel(horizontal: number, vertical: number, color: string) {
    const column = Math.floor((image.width - 1280 * ratio) / 2 + horizontal * ratio);
    const row = Math.floor((image.height - 720 * ratio) / 2 + vertical * ratio);
    const offset = (row * image.width + column) * 4;
    const actual = image.data.subarray(offset, offset + 3);
    const expected = Buffer.from(color.slice(1), 'hex');
    assert.ok(actual.length === 3 && actual.every((channel, index) => Math.abs(channel - expected[index]) <= 6),
      capture.name + ' (' + horizontal + ', ' + vertical + ') 应为 ' + color + '，实际为 #' + actual.toString('hex'));
  }
  const { sceneId, x: horizontal, y: vertical } = capture.world;
  assert.ok(sceneId && typeof horizontal === 'number' && typeof vertical === 'number', '缺少移动对象位置 ' + capture.name);
  const bay = sceneId === 'bay';
  pixel(horizontal, vertical, sceneId === 'island' ? colors.scout : colors.boat);
  pixel(76, 148, colors.signal);
  pixel(306, 148, colors.pause);
  const receiptVisible = capture.hudClicks === 2 && capture.showReceipt;
  pixel(76, 230, receiptVisible ? colors.receipt : colors.toggle);
  if (receiptVisible) pixel(306, 230, colors.toggle);
  else if (bay || sceneId === 'island') pixel(306, 230, bay ? colors.water : colors.grass);
  if (capture.waiting === 'line') return;
  pixel(640, 620, bay ? colors.water : colors.grass);
  pixel(1024, 660, bay ? colors.water : colors.grass);
  if (bay) pixel(560, 260, colors.buoy);
  else pixel(640, 260, colors.arch);
}

async function run(executable: string, mode: Mode, { project, directory, hud }: Awaited<ReturnType<typeof fixture>>) {
  const story = compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.warnings.filter(issue => issue.ui?.customPageId === hud.pageId), []);
  assert.equal(story.book.variables.hud_clicks, 0);
  assert.equal(story.book.variables.hud_show_receipt, true);
  assert.ok(story.book.uiEvents?.entries.some(entry => entry.graphId === hud.graphId && entry.entries[0]?.id === 'entry:' + hud.clickId),
    '常驻画布的发送信号按钮缺少点击蓝图入口');
  const toggle = story.book.hud?.layers.find(layer => layer.id === hud.buttons.toggle)?.button;
  const toggleEntry = toggle?.events?.[0];
  assert.ok(toggleEntry !== undefined && story.book.uiEvents?.entries[toggleEntry]?.entries[0]?.id === 'entry:' + hud.toggleClickId,
    '常驻画布的切换回执按钮未绑定到点击蓝图');
  assert.equal(story.book.menuShortcut, 'pause');
  assert.ok(story.book.title && story.book.pausePage?.confirmation, '缺少标题或暂停菜单返回确认');
  for (const node of project.nodes) {
    if (node.kind !== 'exploration') continue;
    const compiled = story.book.nodes[node.id];
    assert.ok(compiled?.kind === 'exploration' && 'exits' in compiled);
    assert.equal(compiled.sceneId, node.sceneId);
    assert.deepEqual(compiled.exits, node.exits);
  }
  if (mode === 'free') assert.equal(Object.keys(story.book.nodes).length, 2, '零台词工程应只包含开始和自由探索');
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    const script = 'exploration_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    await fs.writeFile(path.join(session.root, 'exploration.json'), JSON.stringify({ mode, buttons: hud.buttons }), { flag: 'wx' });
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const verbose = process.argv.includes('--verbose');
    const args = [...(verbose ? ['--verbose'] : []), '--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 45000, maxBuffer: 4_000_000, windowsHide: false,
    }).finally(async () => {
      const files = await fs.readdir(session.root);
      for (const label of [...shots[mode], 'failure-' + mode]) {
        const file = label + '.png';
        if (!files.includes(file)) continue;
        await fs.copyFile(path.join(session.root, file), path.join(output, file), constants.COPYFILE_EXCL);
        report.screenshots.push(file);
      }
    });
    const log = stdout + '\n' + stderr;
    if (verbose) await fs.writeFile(path.join(output, mode + '.log'), log, { flag: 'wx' });
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    const result = stdout.match(/^VNS_EXPLORATION_ACCEPTED (.+)$/m);
    assert.ok(result, '自由探索验收未完成 ' + mode + '\n' + log);
    const phase: Run = JSON.parse(result[1]);
    report.runs.push(phase);
    assert.equal(phase.mode, mode);
    assert.ok(Number.isInteger(phase.pid) && phase.pid > 0, '缺少 Godot 进程编号');
    assert.deepEqual(phase.captures.map(capture => capture.name), shots[mode]);
    for (const capture of phase.captures) {
      if (capture.name.endsWith('-hud-pause')) assert.equal(capture.hudClicks, 1, '暂停菜单内点击穿透常驻画布');
      if (capture.name.endsWith('-hud-resumed')) assert.equal(capture.hudClicks, 2, '关闭暂停菜单后常驻按钮没有恢复');
      if (capture.name === 'free-receipt-off') assert.deepEqual([capture.hudClicks, capture.showReceipt], [2, false]);
      if (capture.name === 'free-touch') assert.deepEqual([capture.hudClicks, capture.showReceipt], [3, true]);
      if (capture.name === 'free-reopened') assert.deepEqual([capture.hudClicks, capture.showReceipt], [0, true]);
      checkImage(capture, PNG.sync.read(await fs.readFile(path.join(output, capture.name + '.png'))));
    }
    assert.ok((await fs.stat(saveFile)).size > 0, '快存未落盘');
    if (mode !== 'free') assert.ok((await fs.stat(saveFile + '.slot-01')).size > 0, '普通存档未落盘');
    return { saveFile, signature: quickSave.signature };
  } finally {
    await session.dispose();
  }
}

async function verify() {
  const temporary = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  await fs.mkdir(scratch);
  try {
    Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
    await fs.mkdir(profile);
    const executable = await godotExecutable(resources, true);
    const free = await run(executable, 'free', await fixture('free'));
    const linked = await fixture('linked');
    const saved = await run(executable, 'save', linked);
    assert.notEqual(free.saveFile, saved.saveFile);
    const loaded = await run(executable, 'load', linked);
    assert.deepEqual(loaded, saved, '跨进程存档路径或签名发生变化');
  } finally {
    for (const [key, value] of Object.entries(temporary)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    assert.equal(await fs.realpath(scratch), scratch);
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  }
}

console.log(output);
try {
  await verify();
  report.passed = true;
  console.log('Godot 自由探索通过零台词开局、移动与暂停、跨进程存读档、触发切图、对白与回退、常驻画布点击、条件补位与菜单遮挡验收。');
} catch (error) {
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  if (error instanceof Error && 'stdout' in error && typeof error.stdout === 'string') {
    report.error += '\n' + error.stdout.slice(-4000);
  }
  throw error;
} finally {
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
}
