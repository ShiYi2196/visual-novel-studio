import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Project } from '../../src/core/model';
import { createGodotSession, type GodotSession } from '../../src/desktop/godot-session';
import { GodotSpineCache } from '../../src/desktop/godot-title-spine';
import { localRestartAsset } from '../../src/desktop/godot-restart-media';
import { compileGodotStory } from '../../src/runtime/godot-story';

type Options = { template: string; profile: string; resources: string; output: string; executable: string };
type Mode = 'cold' | 'dialogue' | 'background';
type Timing = { mode: Mode; compileMs: number; prepareMs: number; readyMs: number; totalMs: number;
  mediaCount: number; reused: number; reusedBytes: number; spineHits: number; shaderCache: boolean };

async function firstFrame(executable: string, session: GodotSession, sessionId: string) {
  const start = performance.now();
  const child = spawn(executable, ['--path', session.player, '--quit-after', '5', '--', session.book], {
    cwd: session.root, windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, APPDATA: session.root, LOCALAPPDATA: session.root, TEMP: session.root, TMP: session.root },
  });
  let elapsed = 0, errors = '';
  child.stderr.setEncoding('utf8').on('data', data => { errors += data; });
  const prefix = 'VNS_GODOT:';
  createInterface({ input: child.stdout }).on('line', line => {
    if (!line.startsWith(prefix)) return;
    const event = JSON.parse(line.slice(prefix.length));
    if (event.sessionId !== sessionId) return;
    if (event.kind === 'ready') elapsed = performance.now() - start;
    if (event.kind === 'error') errors += line;
  });
  const [code] = await once(child, 'close');
  assert.equal(code, 0, errors);
  assert.doesNotMatch(errors, /SCRIPT ERROR|ERROR:|VNS_GODOT:/);
  assert.ok(elapsed > 0, '未收到首帧事件');
  return elapsed;
}

async function fixtureImage(project: Project, template: string, id: string) {
  const asset = project.assets.find(entry => entry.id === id);
  assert.ok(asset && asset.kind === 'image' && localRestartAsset(asset));
  const file = await fs.realpath(path.resolve(template, asset.path));
  const relative = path.relative(template, file);
  assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  const info = await fs.lstat(file);
  assert.ok(info.isFile() && info.nlink === 1);
  return file;
}

export async function checkGodotRestart(playback: Project, { template, profile, resources, output, executable }: Options) {
  const scratch = await fs.realpath(path.join(output, 'scratch'));
  assert.equal(await fs.realpath(template), path.join(scratch, 'profile', 'templates', 'aihong@current'));
  const opening = playback.nodes.find(node => node.id === 'opening');
  assert.ok(opening?.kind === 'passage');
  const line = opening.lines[0], original = line.text;
  const background = 'ai_story_banquet';
  const file = await fixtureImage(playback, template, background);
  const source = await fs.readFile(file);
  const replacement = await fs.readFile(await fixtureImage(playback, template, 'ai_story_home'));
  assert.ok(!source.equals(replacement));
  const timings: Timing[] = [];
  const signal = new AbortController().signal;
  const spine = new GodotSpineCache();
  let previous: GodotSession | undefined;
  let signature = '', saveFile = '';
  async function measure(mode: Mode, prior?: GodotSession) {
    const start = performance.now();
    const sessionId = randomUUID();
    const story = compileGodotStory(playback, { flowStart: 'launch' }, sessionId);
    const compiled = performance.now();
    assert.deepEqual(story.diagnostics, []);
    const session = await createGodotSession(profile);
    const hits = spine.hits;
    try {
      const diagnostics = await session.prepare(resources, playback, template, story, signal, undefined, { spine, previous: prior?.media });
      const prepared = performance.now();
      assert.deepEqual(diagnostics, []);
      assert.deepEqual(story.warnings, []);
      const media = session.media;
      assert.ok(media);
      const eligible = Array.from(story.media.values()).filter(entry => localRestartAsset(entry.asset));
      assert.ok(eligible.length > 0);
      assert.equal(media.reused, mode === 'cold' ? 0 : eligible.length - Number(mode === 'background'));
      assert.equal(spine.hits - hits, Number(mode !== 'cold'));
      const book = JSON.parse(await fs.readFile(session.book, 'utf8'));
      assert.equal(book.nodes.opening.lines[0].text, line.text);
      assert.ok((await fs.readFile(book.assets[background].path)).equals(mode === 'background' ? replacement : source));
      if (saveFile) assert.equal(book.quickSave.file, saveFile);
      assert.notEqual(book.quickSave.signature, signature);
      signature = book.quickSave.signature;
      saveFile = book.quickSave.file;
      await prior?.dispose();
      const ready = await firstFrame(executable, session, sessionId);
      const row = { mode, compileMs: Math.round(compiled - start), prepareMs: Math.round(prepared - compiled), readyMs: Math.round(ready),
        totalMs: Math.round(prepared - start + ready), mediaCount: eligible.length, reused: media.reused,
        reusedBytes: media.reusedBytes, spineHits: spine.hits - hits, shaderCache: media.shaderCache };
      timings.push(row);
      console.log(mode, row.prepareMs + ' ms 准备，' + row.readyMs + ' ms 首帧，复用 ' + row.reused + '/' + row.mediaCount);
      return session;
    } catch (error) {
      await session.dispose();
      throw error;
    }
  }
  try {
    for (const round of [1, 2, 3]) {
      if (previous) await previous.dispose();
      spine.clear();
      line.text = original;
      previous = await measure('cold');
      line.text = original + '（第' + round + '次修改）';
      previous = await measure('dialogue', previous);
      await fs.writeFile(file, replacement);
      previous = await measure('background', previous);
      await fs.writeFile(file, source);
    }
    await fs.unlink(file);
    const missing = await createGodotSession(profile);
    try {
      const story = compileGodotStory(playback, { flowStart: 'launch' }, randomUUID());
      const diagnostics = await missing.prepare(resources, playback, template, story, signal, undefined, { previous: previous?.media, spine });
      assert.equal(diagnostics.length, 1);
      assert.equal(diagnostics[0].code, 'preview.godot.media');
      assert.equal(diagnostics[0].assetId, background);
      assert.equal(diagnostics[0].nodeId, opening.id);
      assert.ok(!missing.media);
      await assert.rejects(fs.stat(missing.book), { code: 'ENOENT' });
      const medians = ['cold', 'dialogue', 'background'].map(mode => {
        const rows = timings.filter(row => row.mode === mode);
        const median = (field: 'compileMs' | 'prepareMs' | 'readyMs' | 'totalMs') => rows.map(row => row[field]).sort((left, right) => left - right)[1];
        return { mode, compileMs: median('compileMs'), prepareMs: median('prepareMs'), readyMs: median('readyMs'), totalMs: median('totalMs') };
      });
      await fs.writeFile(path.join(output, 'restart.json'), JSON.stringify({ timings, medians, missing: diagnostics[0] }, null, 2));
      console.log(JSON.stringify(medians));
    } finally {
      await missing.dispose();
    }
  } finally {
    line.text = original;
    await previous?.dispose();
    await fs.writeFile(file, source);
  }
}
