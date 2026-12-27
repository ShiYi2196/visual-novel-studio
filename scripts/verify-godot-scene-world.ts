import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { makeId, type Project } from '../src/core/model';
import { requireProjectFormat, sceneWorldProjectFormat } from '../src/core/project-format';
import { defaultSceneTraits, resolveSceneObjects } from '../src/core/scene-world';
import { createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture, type AuthorUiFixture } from './lib/author-ui-desktop-fixture';
import { buildMoverScene, checkMoverImage, moverIds } from './lib/godot-scene-movers-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const ids = {
  flags: [] as string[],
  player: makeId('object'), mast: makeId('object'), post: makeId('object'), boat: makeId('prefab'), flag: makeId('asset'),
  gate: makeId('variable'), beam: makeId('variable'), harbor: makeId('scene'), condition: makeId(),
  first: makeId('line'), second: makeId('line'), success: makeId(), failure: makeId(), returnToDock: makeId(),
};
const colors = { water: '#152839', boat: '#39D1BC', light: '#FFD75A', fin: '#ED9453', shadow: '#8058BF',
  gate: '#22654E', wall: '#DB675C', beam: '#95C5EE' };

function buildScene(project: Project) {
  const dock = project.scenes[0];
  dock.name = '船闸前';
  project.name = '移动场景 · 渡船入港';
  project.playerDefaults = { textSpeed: 0, skipAll: true };
  project.assets.push({ id: ids.flag, name: '蓝旗', kind: 'image', category: 'scene', path: 'assets/flag.png', width: 8, height: 8 });
  project.variables.push(
    { id: ids.gate, name: '已到闸门', type: 'boolean', initial: false, persistent: false },
    { id: ids.beam, name: '经过光束', type: 'boolean', initial: false, persistent: false },
  );
  project.scenePrefabs = [{ id: ids.boat, name: '渡船', traits: {
    ...defaultSceneTraits(), width: 48, height: 48, color: colors.boat, layer: 2, speed: 320,
  } }];
  dock.objects = [
    { id: makeId('object'), name: '旗帜', parentId: ids.mast, x: 0, y: -28,
      overrides: { assetId: ids.flag, color: '#FF0000', width: 64, height: 24, layer: 4 } },
    { id: ids.mast, name: '桅杆', parentId: ids.player, x: 0, y: -44,
      overrides: { color: colors.fin, width: 12, height: 40, layer: 3 } },
    { id: makeId('object'), name: '闸门', parentId: ids.post, x: 0, y: 150,
      overrides: { color: colors.wall, width: 8, height: 280, collision: 'solid' } },
    { id: ids.player, name: '渡船', prefabId: ids.boat, x: 180, y: 240, overrides: {} },
    { id: makeId('object'), name: '船灯', parentId: ids.player, x: 0, y: 0,
      overrides: { color: colors.light, width: 16, height: 16, layer: 2 } },
    { id: makeId('object'), name: '船桨', parentId: ids.player, x: 0, y: 0,
      overrides: { color: colors.shadow, width: 96, height: 16, layer: 1 } },
    { id: ids.post, name: '闸柱', x: 704, y: 90, overrides: { color: colors.wall, width: 64, height: 20 } },
    { id: makeId('object'), name: '靠岸区', x: 616, y: 240, overrides: {
      color: colors.gate, width: 144, height: 136, layer: -1, collision: 'trigger', triggerVariableId: ids.gate,
    } },
    { id: makeId('object'), name: '光束', x: 380, y: 240, overrides: {
      color: colors.beam, width: 2, height: 108, collision: 'trigger', triggerVariableId: ids.beam,
    } },
    { id: makeId('object'), name: '水面', x: 640, y: 360,
      overrides: { color: colors.water, width: 1280, height: 720, layer: -10 } },
  ];
  project.scenes.push({ id: ids.harbor, name: '内港', chapterId: dock.chapterId });
  for (const entityId of [ids.player, ids.mast]) {
    const presence = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: dock.id, entityId }, 'presence');
    ids.flags.push(presence.variableId!);
  }
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const end = passage.next;
  passage.lines = [
    { id: ids.first, text: '用方向键或 WASD 操纵渡船，穿过光束，驶向右侧的绿色靠岸区。', actions: [
      { kind: 'camera', x: .05, y: 0, zoom: 1, rotation: 0, duration: 0, easing: 'linear', wait: false },
      { kind: 'startDialogue' }, { kind: 'pause', seconds: .25 },
    ] },
    { id: ids.second, text: '船闸只在渡船靠岸时开启。按空格检查当前位置。', actions: [] },
  ];
  passage.next = ids.condition;
  project.nodes.push(
    { id: ids.condition, kind: 'condition', name: '靠岸判断', sceneId: dock.id, x: 540, y: 120,
      condition: { kind: 'compare', variableId: ids.gate, operator: 'eq', value: true }, yes: ids.success, no: ids.failure,
      transitions: { yes: { mode: 'dissolve', duration: .5 } } },
    { id: ids.success, kind: 'passage', name: '驶入内港', sceneId: ids.harbor, x: 800, y: 100, next: ids.returnToDock,
      lines: [{ id: makeId('line'), text: '船闸打开了。渡船已经驶入内港。', actions: [] }] },
    { id: ids.failure, kind: 'passage', name: '还未靠岸', sceneId: dock.id, x: 800, y: 350, next: end,
      lines: [{ id: makeId('line'), text: '渡船还没有靠岸，船闸依然关闭。', actions: [] }] },
    { id: ids.returnToDock, kind: 'passage', name: '返回出发点', sceneId: dock.id, x: 1060, y: 100, next: end,
      lines: [{ id: makeId('line'), text: '返航时，渡船又从原来的码头出发。', actions: [] }] },
  );
  requireProjectFormat(project, sceneWorldProjectFormat);
}

const controls = { keyboard: 'wasd', gamepad: true, pointer: 'always' } as const;
const shots = {
  save: ['start', 'wall'],
  load: ['loaded', 'leaving', 'empty', 'reset', 'outside'],
  controls: ['joystick', 'steering'],
  moversSave: ['movers-spawn', 'movers-rock', 'movers-saved'],
  moversLoad: ['movers-loaded', 'movers-back'],
};

function checkImage(name: string, image: PNG) {
  assert.ok(image.width >= 640 && image.height >= 360, '试玩窗口过小 ' + name);
  const ratio = Math.min(image.width / 1280, image.height / 720);
  function expectPixel(horizontal: number, vertical: number, color: string, tolerance = 6) {
    const column = Math.floor((image.width - ratio * 1280) / 2 + ratio * horizontal);
    const row = Math.floor((image.height - ratio * 720) / 2 + ratio * vertical);
    const offset = (row * image.width + column) * 4;
    const actual = image.data.subarray(offset, offset + 3);
    const expected = Buffer.from(color.slice(1), 'hex');
    const point = name + ' (' + horizontal + ', ' + vertical + ')';
    assert.ok(actual.every((channel, index) => Math.abs(channel - expected[index]) <= tolerance),
      point + ' 应为 ' + color + '，实际为 #' + actual.toString('hex'));
  }
  if (name.startsWith('movers-')) return checkMoverImage(name, expectPixel);
  if (name === 'empty') {
    for (const horizontal of [244, 650, 740, 768]) expectPixel(horizontal, 240, '#000000');
    return;
  }
  const position = name === 'start' || name === 'reset' || shots.controls.includes(name) ? 180 : name === 'outside' ? 436 : 676;
  const center = position + 64;
  expectPixel(32, 240, '#000000');
  expectPixel(100, 240, colors.water);
  expectPixel(650, 240, colors.gate);
  expectPixel(768, 290, colors.wall);
  expectPixel(center, 240, colors.light);
  expectPixel(center - 16, 240, colors.boat);
  expectPixel(center - 36, 240, colors.shadow);
  expectPixel(center, 196, colors.fin);
  expectPixel(center - 23, 168, '#2D62AA', 12);
  expectPixel(center + 23, 168, '#5B62AA', 12);
  if (position !== 180) expectPixel(244, 240, colors.water);
}

async function sceneFixture(scratch: string, label: string, build: (project: Project) => void) {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const fixture = await saveAuthorUiFixture(scratch, label, async ({ project, fixtureDirectory }) => {
    await fs.mkdir(path.join(fixtureDirectory, 'assets'));
    await fs.writeFile(path.join(fixtureDirectory, 'assets/flag.png'), uiFixturePng(), { flag: 'wx' });
    build(project);
  });
  fixture.project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  return fixture;
}

async function runGeometry(player: string, directory: string, env: NodeJS.ProcessEnv) {
  const script = 'scene_geometry_test.gd';
  await fs.copyFile(path.join(root, 'tests/godot', script), path.join(player, script), constants.COPYFILE_EXCL);
  const { stdout, stderr } = await promisify(execFile)(executable, [
    '--headless', '--path', player, '--log-file', path.join(directory, 'geometry.log'), '--script', 'res://' + script,
  ], { cwd: directory, env, timeout: 30000, windowsHide: true });
  assert.doesNotMatch(stdout + '\n' + stderr, /SCRIPT ERROR|ERROR:/i);
  assert.match(stdout, /场景几何失败数 0/);
}

async function run(mode: keyof typeof shots, fixture: AuthorUiFixture, output: string, scratch: string) {
  const { project, fixtureDirectory, profile } = fixture;
  const multiple = mode === 'moversSave' || mode === 'moversLoad';
  const fixtureIds = multiple ? moverIds : ids;
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const objects = resolveSceneObjects(project, project.scenes[0]);
  const payload = multiple ? objects : objects.map(({ worldRotation, worldScale, ...legacy }) => legacy);
  assert.deepEqual(story.book.sceneObjects, { [project.scenes[0].id]: payload });
  if (multiple) {
    const sail = objects.find(object => object.id === moverIds.sail);
    assert.ok(sail && Math.abs(sail.worldX - 600) < .001 && Math.abs(sail.worldY - 220) < .001, '斜帆中心未继承父级变换');
    assert.deepEqual([sail.width, sail.height, sail.worldRotation, sail.worldScale], [64, 16, 45, 1.5]);
  }
  if (mode === 'controls') assert.deepEqual(story.book.sceneInput, { [project.scenes[0].id]: controls });
  assert.ok(story.media.has(fixtureIds.flag), '物体图片没有加入试玩资源');
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    await fs.writeFile(path.join(session.root, 'scene-world-ids.json'), JSON.stringify(fixtureIds), { flag: 'wx' });
    for (const script of ['scene_world_acceptance.gd', 'scene_world_motion_test.gd']) {
      await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    }
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://scene_world_acceptance.gd', '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, VNS_SCENE_WORLD_MODE: mode };
    if (mode === 'save') await runGeometry(session.player, session.root, env);
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 45000, maxBuffer: 4_000_000, windowsHide: false,
    }).finally(async () => {
      const files = await fs.readdir(session.root);
      for (const label of shots[mode]) {
        const file = label + '.png';
        if (files.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file), constants.COPYFILE_EXCL);
      }
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_SCENE_WORLD_ACCEPTED ' + mode), '场景物体验收未完成 ' + mode + '\n' + log);
    if (mode !== 'controls') assert.ok((await fs.stat(saveFile)).size > 0, '快存没有写入隔离目录');
    for (const name of shots[mode]) checkImage(name, PNG.sync.read(await fs.readFile(path.join(output, name + '.png'))));
    return saveFile;
  } finally {
    await session.dispose();
  }
}

const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-scene-world-'));
const scratch = path.join(output, 'scratch');
const temporaryPaths = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
console.log(output);
try {
  const fixture = await sceneFixture(scratch, '场景物体', buildScene);
  const saved = await run('save', fixture, output, scratch);
  assert.equal(await run('load', fixture, output, scratch), saved);
  const configured = structuredClone(fixture.project);
  configured.scenes[0].movement = controls;
  configured.ui.menuShortcutPage = 'preferences';
  const project = authorPlaybackProject(configured);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await run('controls', { ...fixture, project }, output, scratch);
  const moverScratch = path.join(scratch, 'movers');
  await fs.mkdir(moverScratch);
  const movers = await sceneFixture(moverScratch, '双船会合', buildMoverScene);
  const moverSave = await run('moversSave', movers, output, moverScratch);
  assert.notEqual(moverSave, saved);
  assert.equal(await run('moversLoad', movers, output, moverScratch), moverSave);
  console.log('Godot 场景物体通过几何、分组键盘、手柄、鼠标与触控摇杆、碰撞、触发分支与蓝图、跨进程存读、回退与画面像素验收。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
