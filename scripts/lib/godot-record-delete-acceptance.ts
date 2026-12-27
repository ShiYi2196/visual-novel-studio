import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { promisify } from 'node:util';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { pngMetadata } from '../../src/desktop/png-metadata';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { recordPageDeleteProject } from './godot-record-page-fixture';

type RecordContext = { root: string; resources: string; scratch: string; output: string };

async function run({ root, resources, scratch, output }: RecordContext, showDelete: boolean) {
  const executable = await godotExecutable(resources, true);
  const temporary = await fs.realpath(os.tmpdir());
  assert.equal(path.dirname(temporary), await fs.realpath(scratch));
  const mode = showDelete ? 'enabled' : 'hidden';
  const profile = path.join(temporary, mode);
  await fs.mkdir(profile);
  assert.equal(await fs.realpath(profile), profile);
  const project = recordPageDeleteProject(showDelete);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.warnings, []);
  for (const page of [story.book.recordPages?.save, story.book.recordPages?.load]) {
    const grid = page?.row.collection;
    assert.ok(grid && 'cells' in grid && grid.fixedAutoSlot && grid.showDelete === showDelete);
  }
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), temporary);
    assert.deepEqual(await session.prepare(resources, project, profile, story, new AbortController().signal), []);
    const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const save = path.resolve(book.quickSave.file);
    assert.equal(path.dirname(save), path.join(profile, 'godot-preview-saves'));
    assert.match(path.basename(save), /^[0-9a-f]{64}\.vnsq$/);
    await fs.mkdir(path.dirname(save));
    assert.equal(await fs.realpath(path.dirname(save)), path.dirname(save));
    const script = 'record_pages_delete.gd';
    for (const name of ['record_pages_acceptance.gd', script]) {
      await fs.copyFile(path.join(root, 'tests/godot', name), path.join(session.player, name), constants.COPYFILE_EXCL);
    }
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, VNS_RECORD_PAGE_PROFILE: profile };
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 40000, maxBuffer: 4000000, windowsHide: false,
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_RECORD_DELETE_ACCEPTED ' + mode), log);
    const shots = showDelete ? ['delete', 'cancel', 'changed', 'empty', 'title', 'startup', 'load-empty'] : ['hidden'];
    for (const shot of shots) {
      const name = 'record-pages-' + shot + '.png';
      const image = await fs.readFile(path.join(session.root, name));
      const { width, height } = pngMetadata(image);
      assert.ok(width > 0 && height > 0, '截图为空 ' + name);
      await fs.writeFile(path.join(output, name), image, { flag: 'wx' });
    }
    for (const suffix of ['', '.auto', '.auto.thumb', '.slot-01', '.slot-01.thumb']) {
      assert.ok((await fs.stat(save + suffix)).size > 0, '缺少受保护的进度或缩略图 ' + suffix);
    }
    const files = await fs.readdir(path.dirname(save));
    const target = path.basename(save) + '.slot-03';
    assert.deepEqual(files.filter(file => file.startsWith(target)).sort(), showDelete ? [] : [target, target + '.thumb']);
  } finally {
    await session.dispose();
  }
}

export async function checkGodotRecordDelete(context: RecordContext) {
  await run(context, true);
  await run(context, false);
  console.log('存档删除通过，覆盖确认取消、存档变化、恢复副本、只读入口、自动档和快存保护。');
}
