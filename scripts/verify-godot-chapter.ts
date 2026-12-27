import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { insertUiObject } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { createGodotSession, godotExecutable } from '../src/desktop/godot-session';
import { pngMetadata } from '../src/desktop/png-metadata';
import { compileGodotStory } from '../src/runtime/godot-story';
import { authorPlaybackProject } from './lib/author-playback-project';
import { saveAuthorUiFixture, type AuthorUiFixture } from './lib/author-ui-desktop-fixture';
import { uiFixturePng } from './lib/ui-fixture-image';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
const resources = path.join(root, 'resources');
const executable = await godotExecutable(resources, true);
const artifacts = path.join(root, 'artifacts');
await fs.mkdir(artifacts, { recursive: true });
assert.equal(await fs.realpath(artifacts), artifacts);
const output = await fs.mkdtemp(path.join(artifacts, 'godot-chapter-'));
const scratch = path.join(output, 'scratch');
const shots = { save: 'chapter-dialogue.png', load: 'chapter-choice.png' };
console.log(output);

async function createFixture() {
  return saveAuthorUiFixture(scratch, 'Godot 并行章节标题', async ({ project, fixtureDirectory }) => {
    project.name = '雾港来信';
    project.playerDefaults = { textSpeed: 0 };
    project.ui.pages = { choice: { layout: 'custom' } };
    insertUiObject(project, 'ui:choice', 'choiceList', { x: .27, y: .7, width: .46, height: .26 });
    await fs.mkdir(path.join(fixtureDirectory, 'assets'));
    await fs.writeFile(path.join(fixtureDirectory, 'assets/sea.png'), uiFixturePng(), { flag: 'wx' });
    project.assets.push({ id: 'sea', name: '海面', category: 'scene', kind: 'image', path: 'assets/sea.png' });

    const passage = project.nodes.find(node => node.kind === 'passage')!;
    const { sceneId, next } = passage;
    passage.lines = [
      { id: 'mist', text: '晨雾还没散。', actions: [] },
      { id: 'whistle', text: '海上传来第一声汽笛。', actions: [
        { kind: 'chapter', title: '第一章　雾港', subtitle: '', effect: 'none', duration: 4, wait: false },
        { kind: 'background', assetId: 'sea', transition: 'none' },
      ] },
      { id: 'lights', text: '远处亮起了两盏航灯。', actions: [] },
    ];
    passage.next = 'route';
    project.nodes.push(
      { id: 'route', kind: 'choice', sceneId, name: '航道', x: 540, y: 320, prompt: '', choices: [
        { id: 'dock', text: '驶向码头', target: 'pier' },
        { id: 'sail', text: '绕过灯塔', target: 'tower' },
      ] },
      { id: 'tower', kind: 'passage', sceneId, name: '灯塔', x: 800, y: 480, next: 'pier', lines: [
        { id: 'beam', text: '一道白光扫过船头。', actions: [
          { kind: 'chapter', title: '第二章　灯塔', subtitle: '', effect: 'none', duration: 2.5, wait: false },
        ] },
      ] },
      { id: 'pier', kind: 'passage', sceneId, name: '码头', x: 800, y: 200, next: 'epilogue', lines: [
        { id: 'rope', text: '船夫把缆绳系在木桩上。', actions: [
          { kind: 'chapter', title: '第三章　靠岸', subtitle: '', effect: 'none', duration: 1, wait: true },
        ] },
      ] },
      { id: 'epilogue', kind: 'chapterTitle', sceneId, name: '尾声', x: 1060, y: 200, next: 'home',
        title: '尾声　归家', subtitle: '', effect: 'none', duration: 1.5 },
      { id: 'home', kind: 'passage', sceneId, name: '归家', x: 1320, y: 200, next,
        lines: [{ id: 'letter', text: '门口放着一封信。', actions: [] }] },
    );
    requireProjectFormat(project, pageAndBindingFormat(project));
  });
}

async function run(mode: keyof typeof shots, { project, fixtureDirectory, profile }: AuthorUiFixture) {
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.ok(story.book.ui.choice, '选项列表未编入剧情，默认菜单会遮住标题');
  const session = await createGodotSession(profile);
  try {
    assert.equal(path.dirname(await fs.realpath(session.root)), scratch, '试玩会话应位于本轮临时目录');
    assert.deepEqual(await session.prepare(resources, project, fixtureDirectory, story, new AbortController().signal), []);
    const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8'));
    const saveFile = path.resolve(quickSave.file);
    assert.equal(path.dirname(saveFile), path.join(profile, 'godot-preview-saves'));
    assert.match(path.basename(saveFile), /^[0-9a-f]{64}\.vnsq$/);
    const script = 'parallel_chapter.gd';
    await fs.copyFile(path.join(root, 'tests/godot', script), path.join(session.player, script), constants.COPYFILE_EXCL);
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'),
      '--script', 'res://' + script, '--', session.book];
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile,
      ...(process.platform === 'win32' ? { HOMEDRIVE: profile.slice(0, 2), HOMEPATH: profile.slice(2) } : {}),
      XDG_CONFIG_HOME: profile, XDG_DATA_HOME: profile, XDG_CACHE_HOME: profile, VNS_CHAPTER_MODE: mode };
    const shot = shots[mode];
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd: session.root, env, timeout: 30000, maxBuffer: 4000000, windowsHide: false,
    }).finally(async () => {
      if ((await fs.readdir(session.root)).includes(shot)) {
        await fs.copyFile(path.join(session.root, shot), path.join(output, shot), constants.COPYFILE_EXCL);
      }
    });
    const log = stdout + '\n' + stderr;
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)|VNS_GODOT:.*"kind":"error"/i);
    assert.ok(stdout.includes('VNS_CHAPTER_ACCEPTED ' + mode), 'Godot 章节标题验收未完成 ' + mode + '\n' + log);
    const { width, height } = pngMetadata(await fs.readFile(path.join(output, shot)));
    assert.ok(width > 0 && height > 0, '窗口截图为空 ' + shot);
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
  console.log('Godot 章节标题通过，覆盖背景、对白、选项、暂停、跨句到期、跨进程读档、回退、替换和阻塞等待。');
} finally {
  for (const [key, value] of Object.entries(temporaryPaths)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.equal(await fs.realpath(scratch), scratch);
  await fs.rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 });
}
