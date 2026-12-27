import assert from 'node:assert/strict';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { godotExecutable, godotVersion } from '../../src/desktop/godot-session';

export const viewportProbe = process.argv.includes('--viewport-probe');

async function copyProbeRuntime(resources: string, runtime: string) {
  await fs.cp(path.join(resources, 'godot'), runtime, { recursive: true, force: false, errorOnExist: true });
  await fs.rename(path.join(runtime, 'player.gd'), path.join(runtime, 'game_main.gd'));
  const probe = fileURLToPath(new URL('../../tests/godot/release_probe.gd', import.meta.url));
  await fs.copyFile(probe, path.join(runtime, 'player.gd'), constants.COPYFILE_EXCL);
}

export async function editorFixtureWithProbe(root: string, scratch: string) {
  assert.equal(await fs.realpath(scratch), scratch);
  const editor = await fs.mkdtemp(path.join(scratch, 'editor-probe-'));
  for (const entry of ['package.json', 'dist', 'dist-desktop']) {
    await fs.cp(path.join(root, entry), path.join(editor, entry), { recursive: true, force: false, errorOnExist: true });
  }
  await copyProbeRuntime(path.join(root, 'resources'), path.join(editor, 'resources', 'godot'));
  return editor;
}

export async function releaseFixtureResources(resources: string, scratch: string) {
  if (!viewportProbe) return resources;
  assert.equal(await fs.realpath(scratch), scratch);
  const root = await fs.mkdtemp(path.join(scratch, 'probe-'));
  const runtime = path.join(root, 'godot');
  const binaries = path.join(root, 'godot-bin');
  const executable = await godotExecutable(resources, true);
  const template = 'windows_release_x86_64.exe';
  const binaryDir = path.dirname(executable);
  const release = await fs.realpath(path.join(binaryDir, template)).catch(() =>
    fs.realpath(path.join(binaryDir, 'editor_data', 'export_templates', godotVersion + '.stable', template)));
  await fs.mkdir(binaries);
  await fs.copyFile(executable, path.join(binaries, 'Godot_v' + godotVersion + '-stable_win64.exe'), constants.COPYFILE_EXCL);
  await fs.copyFile(release, path.join(binaries, template), constants.COPYFILE_EXCL);
  await copyProbeRuntime(resources, runtime);
  return root;
}

export async function viewportFrame(scratch: string, pid: number, running: () => void) {
  const file = path.join(scratch, 'viewport-' + pid);
  await fs.writeFile(file + '.request', '', { flag: 'wx' });
  const deadline = Date.now() + 6000;
  do {
    running();
    await delay(25);
    try {
      const bytes = await fs.readFile(file + '.png');
      await fs.unlink(file + '.png');
      return bytes;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  } while (Date.now() < deadline);
  throw new Error('Godot 测试副本没有返回视口画面。');
}
