import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../../src/core/blueprint';
import { createProject, makeId, type Project, type UiComponent } from '../../src/core/model';
import { buildManagedUiList } from '../../src/core/ui-managed-list-build';
import { previewInteractionStart } from '../../src/core/preview-origin';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { storyVoiceLogEntries, voiceVisitKey } from '../../src/core/story-menu';
import { buildSystemUiPrefab } from '../../src/core/ui-system-prefabs';
import { validateProject } from '../../src/core/validate';
import { createGodotSession, godotExecutable } from '../../src/desktop/godot-session';
import { compileGodotStory } from '../../src/runtime/godot-story';
import { saveAuthorUiFixture } from './author-ui-desktop-fixture';
import { writeTestTone } from './test-tone';

const pictures = ['empty', 'dialogue', 'favorite', 'shore', 'loaded', 'long', 'small', 'page-up'];
const filename = (label: string, custom: boolean) => (custom ? 'history-list-' : 'history-') + label + '.png';

function buildHistory(project: Project, custom: boolean) {
  project.name = '渡口来信';
  project.playerDefaults = { autoForwardTime: 1, textSpeed: 0, musicVolume: .1, skipAll: true };
  project.characters.push({ id: 'guide', name: '阿澄', color: '#8cdfce', expressions: [] });
  project.assets.push({ id: 'whistle', name: '汽笛', kind: 'audio', category: 'bgm', path: 'assets/whistle.wav' });
  project.assets.push({ id: 'reading', name: '读信', kind: 'audio', category: 'voice', path: 'assets/reading.wav' });
  if (custom) {
    project.ui.pages = { history: { layout: 'custom' } };
    const components = buildSystemUiPrefab(project, 'history', 'ui:history', makeId);
    const list = components.find(component => component.kind === 'historyList')!;
    list.list = { ...list.list, voiceFavoriteSkin: { selected: 'starred' } };
    project.ui.components.push(...components);
    project.assets.push({ id: 'starred', name: '已收藏', kind: 'image', category: 'ui', path: 'assets/starred.png' });
  }
  project.variables.push({ id: 'stamp', type: 'number', initial: 0, name: '船票验讫', persistent: false });
  const graph = createBlueprintGraph('function', '查验船票');
  const mark = blueprintNodeDefaults('setVariable', 1);
  mark.properties = { variableId: 'stamp', value: 1 };
  mark.pins.find(pin => pin.id === 'value')!.dataType = 'number';
  graph.nodes.push(mark);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
  project.blueprints.push(graph);

  const opening = project.nodes.find(node => node.kind === 'passage')!;
  const { sceneId, next } = opening;
  opening.lines = [{ id: 'missed', text: '清晨的渡船已经离岸。', actions: [] }];
  opening.next = 'landing';
  const stops = ['柳堤', '石桥', '稻田', '茶棚', '苇荡', '浅滩', '古塔', '鱼市', '芦洲', '旧驿', '竹林', '沙湾', '山寺', '灯塔', '长堤', '南岸'];
  project.nodes.push(
    { id: 'landing', kind: 'interaction', sceneId, name: '候船', x: 580, y: 300, prompt: '请点亮码头的灯。', showHints: true,
      timeoutSeconds: 8, timeout: next, cancel: next, hotspots: [
        { id: 'lamp', name: '点亮引航灯', x: .3, y: .3, width: .4, height: .4, target: 'pier' },
      ] },
    { id: 'pier', kind: 'passage', sceneId, name: '傍晚的渡口', x: 860, y: 300, next: 'route', lines: [
      { id: 'ticket', speakerId: 'guide', text: '票上印着 [b]渡[/b]、<东岸> & 西岸。', actions: [
        { kind: 'music', assetId: 'whistle', fade: 0, loop: true },
        { kind: 'camera', x: .1, y: 0, zoom: 1.1, rotation: 0, duration: 4, easing: 'linear', wait: false },
      ] },
      { id: 'quiet', text: '演出标记：汽笛停下', silent: true, actions: [{ kind: 'stopMusic', fade: 0 }] },
      { id: 'wind', voiceId: 'reading', text: '一阵风吹翻了船头的信纸。', actions: [] },
      { id: 'caption', text: '暮色渐浓 · 最后一班渡船', actions: [], textPresentation: { placement: 'screen', speed: 'instant' } },
    ] },
    { id: 'route', kind: 'choice', sceneId, name: '岔路', x: 1140, y: 300, prompt: '你想走哪条路？', choices: [
      { id: 'sail', text: '乘船过江', target: 'river' }, { id: 'walk', text: '沿岸步行', target: 'bank' },
      { id: 'return_pier', text: '返回渡口', target: 'pier' },
    ] },
    { id: 'river', kind: 'passage', sceneId, name: '水路', x: 1420, y: 180, next: 'letters',
      lines: [{ id: 'boat', speakerId: 'guide', voiceId: 'reading', text: '上船吧，我替你收好这封信。', actions: [] }] },
    { id: 'bank', kind: 'passage', sceneId, name: '陆路', x: 1420, y: 420, next,
      lines: [{ id: 'shore', text: '沿岸的石阶一直通向老街。', actions: [] }] },
    { id: 'letters', kind: 'passage', sceneId, name: '船上的信', x: 1700, y: 180, next, lines: [
      { id: 'seal', speakerId: 'guide', text: '信封里藏着一枚青色邮票。', textPresentation: { speed: 'cps', cps: 4 },
        actions: [{ kind: 'blueprint', blueprintId: graph.id }] },
      ...stops.map((stop, index) => ({ id: `stop_${index}`, speakerId: index % 2 ? 'guide' : undefined,
        text: `第 ${index + 1} 封 · ${stop}\n` + (index % 2 ? `还记得在${stop}等船的那个下午吗？` : `明信片上画着雨后的${stop}。`), actions: [] })),
      { id: 'home', speakerId: 'guide', actions: [], text: '回信写在最后一页。江面折起一层又一层细浪，远处的灯火也跟着晃动。'
        + '你说，如果有一天我搭上傍晚的渡船，就把这些信按邮戳的日期排好，沿着江岸一封一封地读。'
        + '原来你在每张明信片的右下角都画了一小段河流。把它们依次拼起来，河流的尽头正是我们小时候放纸船的石阶。'
        + '船长拉响了汽笛，我抬头望见岸边的老槐树，还有树下那把熟悉的蓝伞。我们到家了。' },
    ] });
  requireProjectFormat(project, pageAndBindingFormat(project));
}

async function checkPictures(output: string, custom: boolean) {
  let small: PNG | undefined;
  for (const label of pictures) {
    const image = PNG.sync.read(await fs.readFile(path.join(output, filename(label, custom))));
    const compact = label === 'small' || label === 'page-up';
    assert.deepEqual([image.width, image.height], compact ? [896, 504] : [1280, 720], `回顾截图尺寸不符 ${label}`);
    if (label === 'small') small = image;
    if (label === 'page-up') {
      assert.ok(small);
      let changed = 0;
      for (let row = 80; row < image.height - 80; row++) for (let column = 120; column < image.width - 120; column++) {
        const offset = (row * image.width + column) * 4;
        if (Math.abs(image.data[offset + 1] - small.data[offset + 1]) > 32) changed++;
      }
      assert.ok(changed > 500, '向上翻页后回顾正文画面未发生明显变化');
    }
  }
}

type HistoryContext = { root: string; resources: string; scratch: string; output: string };

async function runHistory({ root, resources, scratch, output }: HistoryContext, custom: boolean) {
  const executable = await godotExecutable(resources, true);
  const isolated = await fs.realpath(scratch);
  const temporary = path.relative(isolated, await fs.realpath(os.tmpdir()));
  assert.ok(!path.isAbsolute(temporary) && !temporary.startsWith('..'), '对白回顾验收临时目录不在本次隔离目录内');
  const session = await createGodotSession();
  try {
    const relative = path.relative(isolated, await fs.realpath(session.root));
    assert.ok(relative && !path.isAbsolute(relative) && !relative.startsWith('..'), '对白回顾验收会话不在本次隔离目录内');
    const fixture = await saveAuthorUiFixture(session.root, 'Godot 对白回顾', async ({ project, fixtureDirectory }) => {
      buildHistory(project, custom);
      await fs.mkdir(path.join(fixtureDirectory, 'assets'));
      await writeTestTone(path.join(fixtureDirectory, 'assets/whistle.wav'), 12, 330);
      await writeTestTone(path.join(fixtureDirectory, 'assets/reading.wav'), 1.5, 550);
      if (custom) {
        const skin = new PNG({ width: 16, height: 16 });
        for (let offset = 0; offset < skin.data.length; offset += 4) skin.data.writeUInt32BE(0x136965ff, offset);
        await fs.writeFile(path.join(fixtureDirectory, 'assets/starred.png'), PNG.sync.write(skin));
      }
    });
    const { project, profile } = fixture;
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    const origin = previewInteractionStart(project, 'landing')!;
    const graph = project.blueprints[0];
    const point = { graphId: graph.id, nodeId: graph.nodes.find(node => node.type === 'setVariable')!.id };
    const story = compileGodotStory(project, { ...origin.start, blueprintDebug: true, blueprintBreakpoints: [point] }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(storyVoiceLogEntries(project).map(entry => entry.id), [voiceVisitKey('pier', 'wind'), voiceVisitKey('river', 'boat')]);
    assert.equal(!!story.book.recordPages?.history, custom);
    if (custom) {
      const collection = story.book.recordPages!.history!.row.collection;
      assert.ok(collection && 'favoriteSkin' in collection && collection.favoriteSkin?.selected === 'starred');
      assert.ok(story.media.has('starred'));
      assert.ok(!story.warnings.some(issue => issue.message.includes('语音收藏暂不可用')));
    }
    assert.deepEqual(await session.prepare(resources, project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const script = 'story_history_acceptance.gd';
    for (const file of [script, 'story_voice_progress.gd']) {
      await fs.copyFile(path.join(root, 'tests', 'godot', file), path.join(session.player, file));
    }
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'), '--script', `res://${script}`, '--', session.book];
    const temp = path.join(profile, 'temp');
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile, TEMP: temp, TMP: temp, TMPDIR: temp };
    const shots = pictures.map(label => filename(label, custom));
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 40000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (shots.includes(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
    assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(log, /VNS_HISTORY_ACCEPTED/);
    await checkPictures(output, custom);
  } finally { await session.dispose(); }
}

async function checkAudioCollection({ resources, scratch, root, output }: HistoryContext, managed = false) {
  const executable = await godotExecutable(resources, true);
  const temp = path.relative(await fs.realpath(scratch), await fs.realpath(os.tmpdir()));
  assert.ok(!path.isAbsolute(temp) && !temp.startsWith('..'));
  const session = await createGodotSession();
  try {
    const project = createProject('听见渡口', { confirmationLayout: true });
    project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, voiceCollection: { layout: 'custom' } };
    project.ui.components.push(
      { id: 'story_begin', kind: 'button', page: 'main', text: '开始', action: 'start', x: .3, y: .3, width: .4, height: .1 },
      { id: 'voices', kind: 'button', page: 'main', text: '语音收藏', action: 'voiceCollection', x: .3, y: .45, width: .4, height: .1 },
      { id: 'songs', kind: 'button', page: 'main', text: '音乐', action: 'music', x: .3, y: .6, width: .4, height: .1 },
      { id: 'voice_title', kind: 'text', page: 'voiceCollection', text: '渡口来信  /  语音收藏', x: .1, y: .06, width: .6, height: .1 },
      { id: 'voice_back', kind: 'button', page: 'voiceCollection', text: '返回', action: 'return', x: .76, y: .06, width: .14, height: .09 },
      { id: 'voice_list', kind: 'voiceCollection', page: 'voiceCollection', text: '', x: .1, y: .22, width: .8, height: .7,
        list: { favoritesOnly: true, voiceOrder: 'favorites', voiceRemoveConfirm: true, voiceRemoveMessage: '移除本句收藏吗？', itemHeight: 90, voiceButtonSize: 74 } },
    );
    project.assets.push({ id: 'reading', name: '渡船', kind: 'audio', path: 'reading.wav' }, { id: 'theme', name: '傍晚', kind: 'audio', path: 'theme.wav' });
    if (managed) {
      project.ui.pages.musicRoom = { layout: 'custom' };
      const host: UiComponent = { id: 'tracks', kind: 'panel', objectRoot: true, text: '', page: 'musicRoom', x: .1, y: .2, width: .8, height: .72 };
      const parts = buildManagedUiList(project, host, 'music', [
        { id: 'dusk', label: '傍晚的渡口', assetId: 'theme' }, { id: 'rain', label: '雨夜', assetId: 'reading', unlocked: true },
        { id: 'boat', label: '船笛', assetId: 'theme' }, { id: 'night', label: '入夜', assetId: 'reading' },
      ], { rows: 3 });
      project.ui.components.push(host, ...parts,
        { id: 'albums', kind: 'text', page: 'musicRoom', text: '渡口来信  /  音乐鉴赏', x: .1, y: .06, width: .6, height: .1 },
        { id: 'tracks_back', kind: 'button', page: 'musicRoom', text: '返回', action: 'return', x: .76, y: .06, width: .14, height: .09 });
    }
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines = [
      { id: 'first', text: '天快黑了，渡船还来吗？', voiceId: 'reading', actions: [{ kind: 'music', assetId: 'theme', loop: true, fade: 0 }] },
      { id: 'second', text: '你听，船笛响了。', voiceId: 'reading', actions: [] },
    ];
    requireProjectFormat(project, pageAndBindingFormat(project));
    const work = path.join(session.root, 'voice-source');
    await fs.mkdir(work);
    await writeTestTone(path.join(work, 'reading.wav'), 1.5, 550);
    await writeTestTone(path.join(work, 'theme.wav'), 6, 330);
    const story = compileGodotStory(project, { flowStart: 'title' }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(story.warnings, []);
    assert.ok(story.book.recordPages?.voiceConfirmation);
    assert.deepEqual(await session.prepare(resources, project, work, story, new AbortController().signal), []);
    const script = 'audio_collection_acceptance.gd';
    await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
    const args = ['--path', session.player, '--max-fps', '60', '--log-file', path.join(session.root, 'godot.log'), '--script', 'res://' + script, '--', session.book];
    const profile = path.join(session.root, 'profile');
    await fs.mkdir(profile);
    const env = { ...process.env, APPDATA: profile, LOCALAPPDATA: profile, USERPROFILE: profile, HOME: profile };
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, env, windowsHide: true, timeout: 30000, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) if (file.startsWith('audio-collection-') && file.endsWith('.png')) {
          await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    assert.doesNotMatch(stdout + stderr, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
    assert.match(stdout, /VNS_AUDIO_COLLECTION_ACCEPTED/);
    console.log(managed ? '托管音乐列表按曲名和顺序显示，翻页保持当前播放，停止后返回标题通过。'
      : '音乐试听、暂停、停止、同音源分句收藏、筛选、确认移除和返回标题通过。');
  } finally { await session.dispose(); }
}

export async function checkGodotHistory(context: HistoryContext) {
  await checkAudioCollection(context);
  await checkAudioCollection(context, true);
  await runHistory(context, false);
  await runHistory(context, true);
  console.log(`Godot 默认与自定义对白回顾通过，保留 ${pictures.length * 2} 张截图，覆盖语音重播、收藏与玩家档、暂停恢复、互动、分支回退与读取、断点和缩放翻页。`);
}
