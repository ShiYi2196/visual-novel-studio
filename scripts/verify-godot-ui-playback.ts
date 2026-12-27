import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import type { Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { checkReleaseMedia } from '../src/desktop/godot-release-media';
import { packageResources, releaseManifest } from '../src/desktop/godot-release-pack';
import { createGodotSession, godotExecutable, godotVersion, type GodotSession } from '../src/desktop/godot-session';
import { loadProject, PROJECT_FILENAME, saveProject } from '../src/desktop/project-store';
import { compileGodotStory } from '../src/runtime/godot-story';
import { playbackTones, uiPlaybackProject } from '../tests/fixtures/godot-ui-playback-acceptance';
import { authorPlaybackProject } from './lib/author-playback-project';
import { writeTestTone } from './lib/test-tone';

type Plan = ReturnType<typeof uiPlaybackProject>['plan'];
type Story = ReturnType<typeof compileGodotStory>;
type Sound = { instance: string; asset: string; bus: string; volume: number; position: number; paused: boolean };
type Picture = { signal: [number, number]; echo: [number, number]; committed: [number, number]; waiting: boolean; paused: boolean };
type Report = { sounds: Record<string, Record<string, Sound>>; pictures: Record<string, Picture>; release: boolean };

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-ui-playback-'));
const keepShots = process.argv.includes('--keep-screenshots');
const scratch = path.join(output, 'scratch');
const profile = path.join(scratch, 'profile');
const directory = path.join(scratch, 'project');
const isolated = {
  TEMP: scratch, TMP: scratch, TMPDIR: scratch, APPDATA: profile, LOCALAPPDATA: profile, HOME: profile,
  USERPROFILE: profile, XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile,
  ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
};
const previous = Object.keys(isolated).map(key => [key, process.env[key]] as const);
const shots = ['show', 'right', 'reverse', 'paused', 'left', 'pending', 'cancelled', 'forward',
  'outbound', 'turn', 'inbound', 'stopped', 'tween', 'preset-mid', 'preset-end'];

function checkAudio({ sounds }: Report, { mainId, peerId, relayId }: Plan) {
  const { auto, started, paused, frozen, resumed, restarted, override, returned } = sounds;
  const all = [mainId, peerId, relayId];
  const expected = { auto: [mainId], started: all, paused: all, frozen: all, resumed: all, restarted: all,
    stopped: [peerId, relayId], override: all, returned: [relayId] };
  for (const [label, identities] of Object.entries(expected)) {
    assert.deepEqual(Object.keys(sounds[label] ?? {}).sort(), [...identities].sort(), label + ' 音源集合不符');
  }
  assert.equal(new Set(Object.values(started).map(sound => sound.instance)).size, 3, '三路音源需要独立播放器');
  assert.equal(started[mainId].instance, auto[mainId].instance, '自动音源在页面交互期间被重建');
  for (const [label, sample] of Object.entries(sounds)) {
    for (const [identity, sound] of Object.entries(sample)) {
      const hud = identity === relayId;
      const asset = label === 'override' && identity === mainId ? 'override_tone' : hud ? 'relay_tone' : 'signal_tone';
      const level = label === 'auto' || label === 'started' ? .5 : .25;
      const volume = .5 * (hud ? .75 * .6 : level * (identity === mainId ? .8 : .4));
      assert.equal(sound.asset, asset, label);
      assert.equal(sound.bus, hud ? 'ambient' : 'sound', label);
      assert.ok(Math.abs(sound.volume - volume) < .001, label + ' 混音增益错误：' + JSON.stringify(sound));
      assert.equal(sound.paused, (label === 'paused' || label === 'frozen') && identity !== peerId, label);
      if (identity !== mainId || ['paused', 'frozen', 'resumed'].includes(label)) {
        assert.equal(sound.instance, started[identity].instance, label + ' 意外重建了播放实例');
      }
    }
  }
  const peerAdvance = resumed[peerId].position - frozen[peerId].position;
  for (const identity of [mainId, relayId]) {
    assert.ok(Math.abs(frozen[identity].position - paused[identity].position) < .06, '暂停后播放位置仍在推进');
    const advance = resumed[identity].position - frozen[identity].position;
    assert.ok(advance > .04 && Math.abs(advance - peerAdvance) < .1, '继续播放没有从暂停位置接续：' + advance);
  }
  assert.ok(frozen[peerId].position > paused[peerId].position + .15, '暂停主音源影响了同素材对照');
  assert.notEqual(restarted[mainId].instance, resumed[mainId].instance);
  assert.ok(override[mainId].position > 0 && returned[relayId].position > override[relayId].position);
}

async function checkPictures(directory: string, { pictures }: Report) {
  const levels = new Map<string, number>();
  for (const shot of shots) {
    const sample = pictures[shot];
    assert.ok(sample, '缺少画面状态：' + shot);
    const image = PNG.sync.read(await fs.readFile(path.join(directory, shot + '.png')));
    assert.deepEqual([image.width, image.height], [1280, 720]);
    for (const [marker, row, channel] of [['signal', 270, 2], ['echo', 405, 0]] as const) {
      const [left, opacity] = sample[marker];
      const start = Math.round(left * image.width);
      const label = shot + ' / ' + marker;
      const pixels: number[] = [];
      for (let column = 0; column < image.width; column++) {
        const offset = (row * image.width + column) * 4;
        const intensity = image.data[offset + channel];
        if (intensity > 70 && intensity - image.data[offset + 2 - channel] > 40) pixels.push(column);
      }
      assert.ok(Math.abs(pixels[0] - start) <= 2 && Math.abs(pixels.length - 160) <= 2
        && Math.abs(pixels.at(-1)! - start - 159) <= 2, label + ' 色块未按实测位置绘制或原位置仍有残影');
      const level = image.data[(row * image.width + start + 80) * 4 + channel];
      assert.ok(level >= 255 * opacity - 10 && level <= 255 * Math.pow(opacity, 1 / 2.4) + 12,
        label + ' 颜色亮度与不透明度不符：' + level + ' / ' + opacity);
      levels.set(label, level);
    }
  }
  function dimmer(brighter: string, darker: string) {
    assert.ok(levels.get(brighter)! > levels.get(darker)! + 10, brighter + ' 到 ' + darker + ' 未实际变暗');
  }
  dimmer('left / signal', 'reverse / signal');
  dimmer('reverse / signal', 'right / signal');
  dimmer('left / echo', 'preset-mid / echo');
  dimmer('preset-mid / echo', 'preset-end / echo');
}

const probe = 'ui_playback_acceptance';
const probeFiles = [probe + '.gd', probe + '.tscn'];

async function releaseProbe(session: GodotSession, pack: Awaited<ReturnType<typeof releaseManifest>>) {
  const file = 'windows_release_x86_64.exe';
  const binary = path.dirname(executable);
  const template = await fs.realpath(path.join(binary, file)).catch(() =>
    fs.realpath(path.join(binary, 'editor_data', 'export_templates', godotVersion + '.stable', file)));
  const target = path.join(session.root, 'playback.exe');
  const files = JSON.parse(await fs.readFile(pack.manifest, 'utf8'));
  for (const name of probeFiles) files['res://' + name] = path.join(root, 'tests/godot', name);
  const config = files['res://project.godot'];
  const settings = await fs.readFile(config, 'utf8');
  assert.ok(settings.includes('run/main_scene="res://main.tscn"'));
  await fs.writeFile(config, settings.replace('run/main_scene="res://main.tscn"', 'run/main_scene="res://' + probe + '.tscn"'));
  await fs.writeFile(pack.manifest, JSON.stringify(files));
  await packageResources(session, { executable, pack: path.join(resources, 'godot/tools/pack.gd') },
    { ...pack, count: Object.keys(files).length }, path.join(session.root, 'playback.pck'));
  await fs.copyFile(template, target, constants.COPYFILE_EXCL);
  return target;
}

async function runWindow(session: GodotSession, plan: Plan, release?: string) {
  await fs.writeFile(path.join(session.root, 'playback-plan.json'), JSON.stringify(plan), { flag: 'wx' });
  if (!release) for (const name of probeFiles) await fs.copyFile(path.join(root, 'tests/godot', name), path.join(session.player, name), constants.COPYFILE_EXCL);
  const log = path.join(session.root, 'godot.log');
  const args = ['--fixed-fps', '30', '--log-file', log, ...(release ? [] : ['--path', session.player, 'res://' + probe + '.tscn']), '--', session.book];
  const { stdout, stderr } = await promisify(execFile)(release ?? executable, args, { cwd: session.root, timeout: 60000, maxBuffer: 4000000 }).catch(async error => {
    console.error((await fs.readFile(log, 'utf8').catch(() => '')).slice(-2000));
    throw error;
  });
  assert.doesNotMatch([stdout, stderr, await fs.readFile(log, 'utf8')].join('\n'), /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"|Program crashed/i);
  const report: Report = JSON.parse(await fs.readFile(path.join(session.root, 'playback-report.json'), 'utf8'));
  assert.equal(report.release, !!release);
  if (keepShots) await fs.writeFile(path.join(output, release ? 'release.json' : 'playback.json'), JSON.stringify({ plan, ...report }, null, 2), { flag: 'wx' });
  checkAudio(report, plan);
  await checkPictures(session.root, report);
  if (release && keepShots) await fs.copyFile(path.join(session.root, 'preset-end.png'), path.join(output, 'release.png'), constants.COPYFILE_EXCL);
}

async function prepare(session: GodotSession, project: Project, story: Story, plan: Plan) {
  assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
  assert.deepEqual([...story.diagnostics, ...story.warnings], []);
  const call = story.book.nodes[plan.callId];
  assert.ok(call?.kind === 'gamePage' && call.page.pageId === plan.pageId);
  const page = call.page;
  const hud = story.book.hud;
  assert.ok(hud && hud.pageId === plan.hudPageId);
  assert.deepEqual(Object.keys(page.audioSources ?? {}).sort(), [plan.mainId, plan.peerId].sort());
  assert.deepEqual(Object.keys(hud.audioSources ?? {}), [plan.relayId]);
  assert.ok(hud.onShow?.length && hud.animationControls && !hud.audioControls);
  assert.ok(story.book.ui.dialogueEvents?.audioSources?.[plan.dialogueId].autoplay);
  assert.ok(page.onShow?.length && page.animationControls, '普通游戏页缺少显示事件或动画控制表');
  const commands = Object.values(page.animationControls);
  assert.deepEqual(commands.filter(command => command.animationId === plan.animationId && command.operation === 'playUiAnimation')
    .map(command => command.mode).sort(), ['forward', 'pingpong', 'reverse']);
  assert.deepEqual(new Set(commands.map(command => command.operation)), new Set([
    'playUiAnimation', 'stopUiAnimationPlayback', 'playUiAnimationPreset', 'animateUiProperty', 'stopUiAnimation',
  ]));
  for (const { id } of playbackTones) assert.equal(story.media.get(id)?.asset.kind, 'audio', id);
  assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
  assert.deepEqual(story.warnings, []);
  return JSON.parse(await fs.readFile(session.book, 'utf8'));
}

async function verify() {
  const { project: authored, plan } = uiPlaybackProject();
  const original = new Map<string, Buffer>();
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  for (const { id, frequency } of playbackTones) {
    const file = path.join(directory, 'assets', id + '.wav');
    await writeTestTone(file, 30, frequency);
    original.set(id, await fs.readFile(file));
  }
  const file = path.join(directory, PROJECT_FILENAME);
  await saveProject(file, authored);
  const project = authorPlaybackProject((await loadProject(file, authored.id, null)).project);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const preview = await createGodotSession(profile);
  try {
    const book = await prepare(preview, project, compileGodotStory(project, {}, randomUUID()), plan);
    await runWindow(preview, plan);
    const story = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: false }, 'release');
    const media = await checkReleaseMedia(project, directory, story);
    assert.deepEqual(media?.diagnostics, []);
    const release = await createGodotSession(undefined, project.id);
    try {
      const staged = await prepare(release, project, story, plan);
      const pack = await releaseManifest(release, project);
      const files = JSON.parse(await fs.readFile(pack.manifest, 'utf8'));
      const packed = JSON.parse(await fs.readFile(files['res://story.json'], 'utf8'));
      assert.equal(packed.release, true);
      assert.deepEqual(packed.nodes[plan.callId].page, book.nodes[plan.callId].page);
      assert.deepEqual(packed.hud, book.hud);
      assert.deepEqual(packed.uiEvents, staged.uiEvents);
      assert.ok(files['res://stage_ui_audio.gd'] && files['res://ui_page_motion.gd']);
      for (const [id, bytes] of original) {
        const entry = packed.assets[id];
        assert.equal(entry?.kind, 'audio', id);
        assert.match(entry.path, /^res:\/\/media\/media-\d+\.wav$/);
        assert.equal(files[entry.path], staged.assets[id].path);
        assert.ok(bytes.equals(await fs.readFile(files[entry.path])), id + ' 发布音频与原始 WAV 不一致');
      }
      if (process.platform === 'win32') await runWindow(release, plan, await releaseProbe(release, pack));
    } finally {
      await release.dispose();
    }
  } finally {
    try {
      if (keepShots) {
        const files = await fs.readdir(preview.root);
        for (const shot of shots) {
          const name = shot + '.png';
          if (files.includes(name)) await fs.copyFile(path.join(preview.root, name), path.join(output, name), constants.COPYFILE_EXCL);
        }
      }
    } finally {
      await preview.dispose();
    }
  }
}

try {
  await fs.mkdir(profile, { recursive: true });
  Object.assign(process.env, isolated);
  if (keepShots) console.log('验收截图与状态记录：' + output);
  await verify();
  console.log('Godot 默认对白、游戏页和常驻音源、页面动画、补间、相对预设、等待取消、实机画面及发布清单验收通过。');
  if (process.platform === 'win32') console.log('Windows 发行模板与隔离 PCK 声画实机验收通过。');
} finally {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const cleanup = keepShots ? scratch : output;
  assert.equal(await fs.realpath(cleanup), cleanup);
  await fs.rm(cleanup, { recursive: true, maxRetries: 6, retryDelay: 100 });
}
