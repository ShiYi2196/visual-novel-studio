import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createGodotPlayer, godotExecutable } from '../src/desktop/godot-player';
import { compileGodotStory } from '../src/runtime/godot-story';
import { godotComponentsFixture } from './lib/godot-components-fixture';

const resources = path.resolve('resources');
const executable = await godotExecutable(resources, true);
const session = await createGodotPlayer();
try {
  const profile = path.join(session.root, 'profile');
  const projectName = `vns-state-${randomUUID()}`;
  await fs.mkdir(profile);
  await session.preparePlayer(resources);
  for (const script of ['story_routes.gd', 'story_state_acceptance.gd']) {
    await fs.copyFile(path.resolve('tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
  }
  const config = ['config_version=5', '[application]', `config/name="${projectName}"`, 'config/use_custom_user_dir=true',
    `config/custom_user_dir_name="${projectName}"`, '[debug]', 'file_logging/enable_file_logging=false', ''];
  await fs.writeFile(path.join(session.player, 'project.godot'), config.join('\n'));
  const { book, diagnostics } = compileGodotStory(godotComponentsFixture(), {}, randomUUID());
  assert.deepEqual(diagnostics, []);
  assert.ok(book.componentHost);
  await fs.writeFile(path.join(session.player, 'components.json'), JSON.stringify({
    variables: book.variables, componentHost: book.componentHost,
  }), { flag: 'wx' });
  const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
    ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
    XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, TEMP: profile, TMP: profile, TMPDIR: profile };
  for (const mode of ['save', 'load', 'damaged', 'isolation', 'replay']) {
    const { stdout, stderr } = await promisify(execFile)(executable, [
      '--headless', '--path', session.player, '--log-file', path.join(session.root, `${mode}.log`),
      '--script', 'res://story_state_acceptance.gd', '--', mode, profile, projectName,
    ], { cwd: session.root, env, timeout: 30000, windowsHide: true, encoding: 'utf8' });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.ok(stdout.includes(`VNS_STATE_ACCEPTED ${mode}`), `Godot 状态验收未完成 ${mode}\n${stdout}\n${stderr}`);
  }
  console.log('Godot 进度与玩家数据通过跨进程恢复、坏档拒绝、试玩隔离和子剧情重玩验收。');
} finally {
  await session.dispose();
}
