import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { bindStageHotspot } from '../src/core/interaction-stage-edit';
import { sceneInteractionObjectProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture } from './lib/author-ui-desktop-fixture';
import { sceneInteractionFixture } from './lib/scene-interaction-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-scene-interaction-'));
const scratch = path.join(output, 'scratch');
await fs.mkdir(scratch);
console.log(output);

const runs: { mode: string; exitCode: number | string | null; area?: unknown; screenshots: string[]; error?: string }[] = [];
const temporaryPaths = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };

try {
  Object.assign(process.env, { TEMP: scratch, TMP: scratch, TMPDIR: scratch });
  const ids = { first: '', interaction: '', hotspot: '', reply: '', mark: '' };
  const { project: saved, fixtureDirectory, profile } = await saveAuthorUiFixture(scratch, '船帆互动', async ({ project, fixtureDirectory }) => {
    const fixture = sceneInteractionFixture(project);
    const first = project.nodes.find(node => node.kind === 'passage');
    const [region] = fixture.interaction.hotspots;
    assert.ok(first?.lines[0]);
    Object.assign(ids, { first: first.lines[0].id, interaction: fixture.interaction.id, hotspot: region.id,
      reply: fixture.reply.id, mark: fixture.reply.lines[0].id });
    bindStageHotspot(project, fixture.interaction, { ...region }, fixture.target);
    assert.deepEqual(region.objectTarget, fixture.target);
    const assets = path.join(fixtureDirectory, 'assets');
    await fs.mkdir(assets, { recursive: true });
    await fs.writeFile(path.join(assets, 'flag.png'), uiFixturePng(), { flag: 'wx' });
  });
  assert.equal(saved.schemaVersion, sceneInteractionObjectProjectFormat);
  const project = authorPlaybackProject(saved);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch);
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    await fs.writeFile(path.join(session.root, 'interaction-ids.json'), JSON.stringify(ids), { flag: 'wx' });
    const script = 'scene_interaction_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile };
    const execute = promisify(execFile);
    for (const [mode, shots] of [['save', ['01-spawn.png', '02-moved.png']], ['load', ['03-loaded.png', '04-clicked.png']]] as const) {
      const run: typeof runs[number] = { mode, exitCode: null, screenshots: [] };
      runs.push(run);
      try {
        const { stdout, stderr } = await execute(executable, ['--path', session.player, '--max-fps', '60',
          '--log-file', path.join(session.root, mode + '.log'), '--script', 'res://' + script, '--', session.book], {
          cwd: session.root, env: { ...env, VNS_SCENE_INTERACTION_MODE: mode }, timeout: 45_000, maxBuffer: 4_000_000,
        }).catch(error => { run.exitCode = error.code ?? null; throw error; });
        run.exitCode = 0;
        const log = stdout + '\n' + stderr;
        assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
        assert.ok(stdout.includes('VNS_SCENE_INTERACTION_ACCEPTED ' + mode), log);
        const area = stdout.match(/^VNS_SCENE_INTERACTION_AREA (.+)$/m);
        assert.ok(area, log);
        run.area = JSON.parse(area[1]);
        assert.ok((await fs.stat(saveFile)).size > 0, '快存没有写入隔离目录');
      } catch (error) {
        run.error = String(error);
        throw error;
      } finally {
        const files = await fs.readdir(session.root);
        for (const shot of shots) {
          if (!files.includes(shot)) continue;
          await fs.copyFile(path.join(session.root, shot), path.join(output, shot), constants.COPYFILE_EXCL);
          run.screenshots.push(shot);
        }
      }
      assert.deepEqual(run.screenshots, shots);
    }
  } finally {
    await session.dispose();
  }
  console.log('Godot 场景互动通过父级移动、旋转和缩放、旧位置无效、新位置点击及跨进程快读。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const resolvedScratch = await fs.realpath(scratch);
  assert.equal(resolvedScratch, scratch);
  await fs.rm(resolvedScratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(runs, null, 2) + '\n', { flag: 'wx' });
}
