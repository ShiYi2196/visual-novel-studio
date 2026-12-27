import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GodotSession } from '../../src/desktop/godot-session';

export async function verifyTitleWindow(executable: string, session: GodotSession,
  mode: 'launch' | 'title' | 'local' | 'flow' | 'events' | 'chart', images: string[], output: string) {
  await fs.writeFile(path.join(session.root, 'title-mode.txt'), mode, { flag: 'wx' });
  const env = { ...process.env };
  for (const name of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) env[name] = session.root;
  const args = ['--path', session.player, '--max-fps', '60', '--script', path.resolve('tests/godot/title_acceptance.gd'), '--', session.book];
  const { stdout, stderr } = await promisify(execFile)(executable, args, {
    cwd: session.root, env, timeout: 65000, windowsHide: true, maxBuffer: 16000000, encoding: 'utf8',
  }).catch((error: Error & { stderr?: string }) => { throw new Error(error.stderr?.slice(0, 2400) || error.message); });
  const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
  assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
  assert.match(log, new RegExp(`VNS_GODOT_TITLE_ACCEPTED ${mode}\\b`));
  for (const name of images) {
    const image = path.join(session.root, name + '.png');
    assert.ok((await fs.stat(image)).size > 10000, `缺少实机场景截图 ${name}`);
    await fs.copyFile(image, path.join(output, path.basename(image)));
  }
  const version = /^Godot Engine v(\d+\.\d+(?:\.\d+)?)\b/m.exec(stdout)?.[1];
  assert.ok(version, '标题实机验收未收到 Godot 版本信息');
  return 'Godot ' + version;
}
