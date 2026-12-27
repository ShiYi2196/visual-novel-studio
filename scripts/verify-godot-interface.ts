import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createParameterHud } from '../src/core/parameter-hud';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { pngMetadata } from '../src/desktop/png-metadata';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture } from './lib/author-ui-desktop-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-interface-'));
const scratch = path.join(output, 'scratch');
const shots = { save: ['interface-hidden.png', 'interface-restored.png'], load: ['interface-choice.png'] };
console.log(output);

async function createFixture() {
  return saveAuthorUiFixture(scratch, 'Godot 剧情界面显隐', async ({ project, fixtureDirectory }) => {
    project.name = '灯塔与潮汐';
    project.playerDefaults = { textSpeed: 0 };
    project.variables.push({ id: 'tide', name: '潮位', type: 'string', initial: '低潮', persistent: false });
    createParameterHud(project, 'tide');
    await fs.mkdir(path.join(fixtureDirectory, 'assets'));
    await fs.writeFile(path.join(fixtureDirectory, 'assets/sea.png'), uiFixturePng(), { flag: 'wx' });
    project.assets.push({ id: 'sea', name: '海面', category: 'scene', kind: 'image', path: 'assets/sea.png' });

    const passage = project.nodes.find(node => node.kind === 'passage')!;
    const { sceneId, next } = passage;
    passage.lines = [
      { id: 'light', text: '灯塔的光扫过海面。', actions: [{ kind: 'background', assetId: 'sea', transition: 'none' }] },
      { id: 'wave', text: '浪花散去，礁石露出了水面。', actions: [
        { kind: 'startDialogue' }, { kind: 'pause', seconds: .25 },
        { kind: 'hideInterface' }, { kind: 'pause', seconds: .5 }, { kind: 'showInterface' },
      ] },
      { id: 'fog', text: '薄雾没过船头。', actions: [{ kind: 'hideInterface' }] },
      { id: 'channel', text: '前方有两条航道。', actions: [] },
    ];
    passage.next = 'route';
    project.nodes.push(
      { id: 'route', kind: 'choice', sceneId, name: '航道', x: 580, y: 300, prompt: '从哪里靠岸？', choices: [
        { id: 'west', text: '驶向西码头', target: 'pier' }, { id: 'east', text: '绕过东灯塔', target: 'tower' },
      ] },
      { id: 'pier', kind: 'passage', sceneId, name: '西码头', x: 860, y: 170, next,
        lines: [{ id: 'pier_light', text: '码头亮起了灯。', actions: [{ kind: 'showInterface' }] }] },
      { id: 'tower', kind: 'passage', sceneId, name: '东灯塔', x: 860, y: 430, next, lines: [
        { id: 'tower_fog', text: '船绕过最后一片雾。', actions: [] },
        { id: 'tower_light', text: '东灯塔就在眼前。', actions: [{ kind: 'showInterface' }] },
      ] },
    );
    requireProjectFormat(project, pageAndBindingFormat(project));
  });
}

async function run(mode: keyof typeof shots, fixture: Awaited<ReturnType<typeof createFixture>>) {
  const { project, fixtureDirectory, profile } = fixture;
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.book.hud?.layers[0]?.bindings?.text?.parameters, ['tide'], '剧情缺少潮位 HUD');
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch, '试玩会话应位于本轮临时目录');
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    assert.match(path.basename(saveFile), /^[0-9a-f]{64}\.vnsq$/);
    const script = 'interface_visibility.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, VNS_INTERFACE_MODE: mode };
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      for (const name of await fs.readdir(session.root)) {
        if (shots[mode].includes(name)) await fs.copyFile(path.join(session.root, name), path.join(output, name), constants.COPYFILE_EXCL);
      }
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_INTERFACE_ACCEPTED ' + mode), 'Godot 显隐验收未完成 ' + mode + '\n' + log);
    for (const name of shots[mode]) {
      const { width, height } = pngMetadata(await fs.readFile(path.join(output, name)));
      assert.ok(width > 0 && height > 0, '窗口截图为空 ' + name);
    }
    assert.ok((await fs.stat(saveFile)).size > 0, '快存未写入隔离目录');
    return saveFile;
  } finally {
    await session.dispose();
  }
}

const temporaryPaths = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
await fs.mkdir(scratch);
try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const fixture = await createFixture();
  fixture.project = authorPlaybackProject(fixture.project);
  assert.deepEqual(validateProject(fixture.project).filter(issue => issue.severity === 'error'), []);
  const saved = await run('save', fixture);
  assert.equal(await run('load', fixture), saved);
  console.log('Godot 剧情界面显隐通过，覆盖对白与 HUD、等待、跨句、跨进程快存读取、回退、选项点击和手动隐藏恢复。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
