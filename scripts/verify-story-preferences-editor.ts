import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { projectSchema, type Project, type StoryLine } from '../src/core/model';
import { latestProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { loadProject } from '../src/desktop/project-store';
import {
  captureAuthorUiPage, closeAuthorUiElectron, createAuthorUiRun, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture,
  type AuthorUiFixture, type AuthorUiProcess, type AuthorUiTheme,
} from './lib/author-ui-desktop-fixture';
import { storySidePreview } from './lib/line-sheet-workspace';
import { openStoryMode } from './lib/story-workspace';
import { writeTestTone } from './lib/test-tone';
import { expectWorkbenchSaved, saveWorkbenchProject } from './lib/ui-design-controls';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const music = { id: 'night_music', name: '夜曲', path: 'assets/night.wav' };
const voice = { id: 'guide_voice', name: '引航员对白', path: 'assets/guide.wav' };
const speakerId = 'guide';

async function prepare({ project, fixtureDirectory }: AuthorUiFixture) {
  assert.equal(project.gameRuntime, undefined);
  project.schemaVersion = latestProjectFormat;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  await fs.mkdir(path.join(fixtureDirectory, 'assets'));
  await writeTestTone(path.join(fixtureDirectory, music.path), 6, 220);
  await writeTestTone(path.join(fixtureDirectory, voice.path), 3, 440);
  project.assets.push({ ...music, kind: 'audio', category: 'bgm' }, { ...voice, kind: 'audio', category: 'voice' });
  project.characters.push({ id: speakerId, name: '引航员', color: '#8bd9ce', expressions: [] });

  const graph = createBlueprintGraph('function', '夜间听读');
  let previous = graph.nodes[0];
  for (const [preference, value] of [
    ['musicVolume', .25],
    ['voiceVolume', .8],
    ['characterVolume', .5],
    ['dialogueOpacity', .4],
  ] as const) {
    const node = blueprintNodeDefaults('setPlayerPreference', graph.nodes.length);
    node.properties = { preference, value };
    if (preference === 'characterVolume') node.properties.characterId = speakerId;
    graph.nodes.push(node);
    const outputPin = previous.type === 'event' ? 'exec' : 'exec_out';
    assert.equal(connectBlueprintPins(graph, previous.id, outputPin, node.id, 'exec_in'), undefined);
    previous = node;
  }
  project.blueprints.push(graph);
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  const spoken = { speakerId, voiceId: voice.id };
  passage.lines = [
    { ...spoken, id: 'departure', text: '港口的灯亮起来了。', actions: [{ kind: 'music', assetId: music.id, loop: true, fade: 0 }] },
    { ...spoken, id: 'quiet', text: '轻一点，听听远处的潮声。', actions: [{ kind: 'blueprint', blueprintId: graph.id }] },
    { ...spoken, id: 'arrival', text: '我们就快靠岸了。', actions: [] },
  ];
  synchronizeBlueprintSignatures(project);
  ensureAssetAssignments(project);
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}

async function readSavedProject(fixture: AuthorUiFixture) {
  const session = await loadProject(fixture.projectFile, fixture.project.id, null);
  assert.equal(session.recovered, false, '验收需直接读取隔离工程主文件。');
  assert.equal(session.project.gameRuntime, undefined, '样本应使用未绑定的玩家选项。');
  return session.project;
}

async function expectVolume(player: Locator, volume: number) {
  await expect(player).toBeVisible();
  const label = await player.getAttribute('aria-label');
  await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => {
    if (audio.error) throw new Error(`${audio.getAttribute('aria-label')} 加载失败 ${audio.error.message}`);
    return !!audio.currentSrc && audio.readyState >= HTMLMediaElement.HAVE_METADATA;
  }), { message: `等待${label}加载 WAV 元数据` }).toBe(true);
  await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => audio.volume), {
    message: `${label}的实际音量应为 ${volume}`,
  }).toBeCloseTo(volume, 5);
}

async function audition(player: Locator, volume: number) {
  await player.scrollIntoViewIfNeeded();
  await player.evaluate((audio: HTMLAudioElement) => audio.play());
  try {
    await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => !audio.paused && audio.currentTime > 0)).toBe(true);
    expect(await player.evaluate((audio: HTMLAudioElement) => audio.volume)).toBeCloseTo(volume, 5);
  } finally {
    await player.evaluate((audio: HTMLAudioElement) => audio.pause());
  }
}

async function exercise(page: Page, original: Project, capture: () => Promise<void>) {
  const passage = original.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  const [first, second, third] = passage.lines;
  const preview = storySidePreview(page);
  const dialogue = preview.locator('.ui-dialogue-native-window');
  const musicPlayer = preview.locator(`audio[aria-label="试听音乐：${music.name}"]`);
  const voicePlayer = preview.locator(`audio[aria-label="试听配音：${voice.name}"]`);
  const defaults = { music: 1, voice: 1, dialogueOpacity: 1 };
  const quiet = { music: .25, voice: .4, dialogueOpacity: .4 };
  const status = page.locator('.status-message');
  const notices = await status.evaluateHandle(element => {
    const messages = [element.textContent];
    const observer = new MutationObserver(() => messages.push(element.textContent));
    observer.observe(element, { childList: true, characterData: true, subtree: true });
    return { messages, observer };
  });

  const selectLine = async (line: StoryLine, expected: typeof defaults) => {
    const input = page.locator(`#line-${line.id} .dialogue-input`);
    await expect(input).toHaveValue(line.text);
    await input.click();
    await expect(preview).toHaveAttribute('data-preview-key', `${passage.id}/${line.id}`);
    await expect(dialogue).toContainText(line.text);
    await expectVolume(musicPlayer, expected.music);
    await expectVolume(voicePlayer, expected.voice);
    const opacity = await dialogue.evaluate(element => {
      const context = new OffscreenCanvas(1, 1).getContext('2d');
      if (!context) throw new Error('无法读取对白框背景颜色。');
      context.fillStyle = getComputedStyle(element).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3] / 255;
    });
    expect(opacity).toBeCloseTo(original.ui.dialogueOpacity * expected.dialogueOpacity, 2);
    assert.doesNotMatch(await notices.evaluate(({ messages }) => messages.join('\n')), /此演出包含交互逻辑/);
    await expectWorkbenchSaved(page);
  };

  try {
    await openStoryMode(page, 'script');
    await selectLine(first, defaults);
    await selectLine(second, quiet);
    await audition(musicPlayer, quiet.music);
    await audition(voicePlayer, quiet.voice);
    await expect(musicPlayer).toBeInViewport({ ratio: .95 });
    await expect(voicePlayer).toBeInViewport({ ratio: .95 });
    await expect(dialogue).toBeInViewport();
    await capture();
    await selectLine(third, quiet);
    await selectLine(first, defaults);
    await saveWorkbenchProject(page, 30_000);
    await expect(status).toContainText('工程已保存');
  } finally {
    await notices.evaluate(({ observer }) => observer.disconnect());
    await notices.dispose();
  }
}

assert.deepEqual(process.argv.slice(2), []);
assert.ok(!process.env.VNS_INSTALLED_EXE && !process.env.VNS_DEV_URL, '只验收本仓库开发构建。');
const output = await createAuthorUiRun(root);
const scratch = path.join(output, 'scratch');
const environment = new Map<string, string | undefined>();
const records: AuthorUiProcess[] = [];

async function run(theme: AuthorUiTheme) {
  const label = theme === 'codexDark' ? '深色' : '浅色';
  const fixture = await saveAuthorUiFixture(path.join(scratch, theme), `${label}剧本试听`, prepare);
  const original = await readSavedProject(fixture);
  const display = { width: 1440, height: 900, scale: 1, theme };
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const errors: string[] = [];
  records.push(record);
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  try {
    app.context().on('weberror', event => errors.push(event.error().message));
    const page = await app.firstWindow({ timeout: 30_000 });
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    await exercise(page, original, async () => {
      const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
      await fs.writeFile(path.join(output, `${label}-第二句试听.png`), png, { flag: 'wx' });
    });
  } finally {
    await closeAuthorUiElectron(app, record);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await readSavedProject(fixture), original, '预览玩家选项后无改动保存应保留原工程内容。');
  console.log(`${label}主题通过剧本试听、选项继承、切回首句和保存读盘检查。`);
}

try {
  for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
    environment.set(key, process.env[key]);
    const directory = path.join(scratch, key);
    await fs.mkdir(directory, { recursive: true });
    process.env[key] = directory;
  }
  await run('codexDark');
  await run('codexLight');
} finally {
  for (const [key, value] of environment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  assert.ok(records.every(record => record.pid === undefined || record.closeObserved), '隔离进程尚未确认退出，保留临时目录 ' + scratch);
  assert.equal(path.relative(output, await fs.realpath(output)), '', '验收目录发生变化，拒绝清理。');
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  assert.deepEqual(cleanup.errors, []);
  console.log('剧本试听截图目录 ' + output);
}
