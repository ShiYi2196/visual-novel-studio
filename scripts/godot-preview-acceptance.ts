import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect } from '@playwright/test';
import type { RuntimeEvent } from '../src/core/bridge';
import { blueprintNodeDefaults, createBlueprintGraph, connectBlueprintPins } from '../src/core/blueprint';
import { godotStageInputTypes } from '../src/core/blueprints/godot-stage-contracts';
import { defaultShowCharacter } from '../src/core/character-presets';
import { insertInteractionBlueprint } from '../src/core/interaction-blueprint';
import { projectSchema, type Project } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { currentScriptText } from '../src/core/script-text';
import { projectToText } from '../src/core/text-script';
import { compileGodotStory } from '../src/runtime/godot-story';
import { createGodotSession, godotExecutable, type GodotSession } from '../src/desktop/godot-session';
import { pngMetadata } from '../src/desktop/png-metadata';
import { PNG } from 'pngjs';
import { prepareDialogueFixture } from './lib/module-dialogue-workflow';
import { checkInteractionBlueprintParity } from './lib/interaction-blueprint-parity';
import { aihongInteraction, withNoteEventStarters } from './lib/aihong-interaction';
import { checkGodotEmbedded, checkStandaloneWindow } from './lib/godot-embedded-acceptance';
import { uiActionSlotProject } from '../tests/fixtures/godot-ui-events';
import { uiWaitsProject } from '../tests/fixtures/godot-ui-waits';
import { uiTriggersProject } from '../tests/fixtures/godot-ui-triggers';
import { uiButtonEventsProject } from '../tests/fixtures/godot-ui-button-events';
import { failureGamePage, tideArchiveGamePage } from '../tests/fixtures/godot-game-pages';
import { pageStoryFixture } from '../tests/fixtures/godot-page-story';
import { storyPageFixture } from '../tests/fixtures/godot-story-page';
import { writeTestTone } from './lib/test-tone';
import { uiPropertiesProject } from '../tests/fixtures/godot-ui-properties';
import { localInputsProject } from '../tests/fixtures/godot-ui-local-inputs';
import { createDialogBranchesProject } from '../tests/fixtures/godot-dialog-branches';
import { recordPagesProject } from '../tests/fixtures/godot-record-pages';
import { godotLayoutFixture } from '../tests/fixtures/godot-ui-layout';
import { godotReflowFixture } from '../tests/fixtures/godot-ui-reflow';
import { verifyTitleWindow } from './lib/godot-title-window';
import { createGodotMotionFixture } from './lib/godot-motion-acceptance';
import { checkGodotComposition } from './lib/godot-composition-acceptance';
import { checkGodotDialogue } from './lib/godot-dialogue-acceptance';
import { checkGodotFlowTransition } from './lib/godot-flow-transition-acceptance';
import { checkGodotScreenText } from './lib/godot-screen-text-acceptance';
import { checkGodotTextMotion } from './lib/godot-text-motion-acceptance';
import { checkGodotTextExit } from './lib/godot-text-exit-acceptance';
import { checkGodotHistory } from './lib/godot-history-acceptance';
import { checkGodotRecordDelete } from './lib/godot-record-delete-acceptance';
import { checkGodotVisualTransitions } from './lib/godot-visual-transition-acceptance';
import { checkGodotStageBlueprints } from './lib/godot-stage-blueprint-acceptance';
import { checkGodotStoryAudio } from './lib/godot-audio-acceptance';
import { checkGodotStoryMenus } from './lib/godot-story-menus-acceptance';
import { checkGodotSystemPanels } from './lib/godot-system-panels-acceptance';
import { checkGodotSettings } from './lib/godot-settings-acceptance';
import { checkGodotComponents, checkGodotStoryObjects } from './lib/godot-components-acceptance';
import { checkGodotLinePerformance } from './lib/godot-line-performance-acceptance';
import { openStageEditing, openStoryMode } from './lib/story-workspace';
import { captureAuthorUiPage, closeAuthorUiElectron, launchAuthorUiElectron, readyAuthorUiWindow, saveAuthorUiFixture, type AuthorUiProcess } from './lib/author-ui-desktop-fixture';
import type { GodotPreviewSuite } from './lib/godot-preview-suites';

let fixturePromise: Promise<Fixture> | undefined;
const sharedFixture = () => fixturePromise ??= createFixture();
const context = () => ({ root, resources, scratch, output });
const suites = {
  headless: async () => checkPlayer(await sharedFixture(), true),
  player: async () => checkPlayer(await sharedFixture()),
  'ui-events': checkUiEvents,
  'quick-save': async () => checkQuickSave(await sharedFixture()),
  motion: checkMotion,
  composition: () => checkGodotComposition(context()),
  transitions: () => checkGodotVisualTransitions(context()),
  'flow-transitions': () => checkGodotFlowTransition(context()),
  'stage-blueprints': () => checkGodotStageBlueprints(context()),
  audio: () => checkGodotStoryAudio(context()),
  settings: async () => {
    await checkGodotSettings(context());
    await checkGodotSystemPanels(context());
    await checkGodotStoryMenus(context());
  },
  components: () => checkGodotComponents(context()),
  'story-objects': () => checkGodotStoryObjects(context()),
  'line-performance': () => checkGodotLinePerformance(context()),
  dialogue: () => checkGodotDialogue(context()),
  'text-effects': () => checkUiRendering('text-effects'),
  'ui-layout': () => checkUiRendering('ui-layout'),
  'ui-reflow': () => checkUiRendering('ui-reflow'),
  'ui-local-inputs': () => checkUiRendering('ui-local-inputs'),
  'ui-waits': () => checkUiRendering('ui-waits'),
  'ui-triggers': () => checkUiRendering('ui-triggers'),
  'ui-button-events': () => checkUiRendering('ui-button-events'),
  'game-pages': checkGamePages,
  'page-story': checkPageStory,
  'story-page': checkStoryPage,
  'ui-properties': () => checkUiRendering('ui-properties'),
  'dialog-branches': () => checkUiRendering('dialog-branches'),
  'record-pages': async () => {
    await checkUiRendering('record-pages');
    await checkGodotRecordDelete(context());
  },
  'screen-text': () => checkGodotScreenText(context()),
  'text-motion': () => checkGodotTextMotion(context()),
  'text-exit': () => checkGodotTextExit(context()),
  history: () => checkGodotHistory(context()),
  interaction: async () => checkInteractions(await sharedFixture()),
  aihong: checkVisuals,
  editor: async () => checkEditor(await sharedFixture()),
  embedded: checkEmbedded,
} satisfies Record<GodotPreviewSuite, () => Promise<unknown>>;

const root = await fs.realpath('.'), parent = path.join(root, 'artifacts'), resources = path.join(root, 'resources');
assert.ok((await fs.readFile('package.json', 'utf8')).includes('visual-novel-studio'));
await fs.mkdir(parent, { recursive: true });
assert.equal(await fs.realpath(parent), parent);
const output = await fs.mkdtemp(path.join(parent, 'godot-preview-'));
console.log(output);
const scratch = path.join(output, 'scratch');

function checkPlayerLog(stdout: string, stderr: string, expected: RegExp) {
  const log = (stdout + '\n' + stderr).split(/\r?\n/).filter(line => !line.startsWith('VNS_GODOT:')).join('\n');
  assert.doesNotMatch(log, /SCRIPT ERROR|ERROR:|WARNING:.*(?:leak|orphan)/i);
  assert.match(log, expected);
}

async function createFixture() {
  return saveAuthorUiFixture(scratch, 'Godot 剧情', async context => {
    const project = await prepareDialogueFixture(context);
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    const sceneId = passage.sceneId, next = passage.next;
    const graph = createBlueprintGraph('function', '河边的约定');
    const mark = blueprintNodeDefaults('setVariable'), sound = blueprintNodeDefaults('playSound');
    mark.properties = { variableId: 'favor', value: 3 };
    mark.pins.find(pin => pin.id === 'value')!.dataType = 'number';
    sound.properties = { assetId: 'chime', loop: false, channel: 'sound' };
    graph.nodes.push(mark, sound);
    assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', mark.id, 'exec_in'), undefined);
    assert.equal(connectBlueprintPins(graph, mark.id, 'exec_out', sound.id, 'exec_in'), undefined);
    project.blueprints.push(graph);
    for (const asset of project.assets.filter(asset => asset.category === 'portrait')) {
      Object.assign(asset, pngMetadata(await fs.readFile(path.join(context.fixtureDirectory, asset.path))));
    }
    project.variables.push({ id: 'favor', type: 'number', initial: 0, name: '好感度', persistent: false });
    passage.name = '雨后的街角';
    passage.lines = [
      { id: 'rain', text: '雨停了，我们去哪儿？', speakerId: 'heroine', actions: [
        { kind: 'background', assetId: 'road', transition: 'none' },
        { kind: 'music', assetId: 'music', fade: .1, loop: true },
        defaultShowCharacter({ characterId: 'heroine', expressionId: 'everyday', lifetime: 'persistent', transition: 'none' }),
      ] },
      { id: 'river', text: '沿着这条街走，就能听到河水的声音。', voiceId: 'voice', speakerId: 'heroine', actions: [{ kind: 'blueprint', blueprintId: graph.id }] },
    ];
    passage.next = 'where';
    project.nodes.push({ id: 'where', kind: 'choice', sceneId, name: '下一站', x: 600, y: 150, prompt: '要去哪里？', choices: [
      { id: 'first', text: '去河边走走', target: 'add', condition: { kind: 'compare', variableId: 'favor', operator: 'gte', value: 3 } },
      { id: 'second', text: '去街角的书店', target: 'library' },
    ] }, { id: 'add', kind: 'set', sceneId, name: '好感度增加', x: 840, y: 50, variableId: 'favor', operation: 'add', value: 2, next: 'water' },
    { id: 'water', kind: 'passage', sceneId, name: '河边', x: 1100, y: 50, next, lines: [{ id: 'bank', text: '河灯亮起来了。', actions: [] }] },
    { id: 'library', kind: 'passage', sceneId, name: '书店', x: 1100, y: 270, next, lines: [{ id: 'books', text: '书页间有淡淡的墨香。', actions: [] }] });
    return project;
  });
}

type Fixture = Awaited<ReturnType<typeof createFixture>>;

async function checkQuickSave(fixture: Fixture) {
  const executable = await godotExecutable(resources, true);
  const userData = path.join(scratch, 'quick-save-profile');
  const original = await fs.readFile(fixture.projectFile);
  const runs: { mode: string; session: string; signature: string }[] = [];
  async function run(mode: 'save' | 'load' | 'invalid', edited = false) {
    const session = await createGodotSession(userData);
    const project = structuredClone(fixture.project);
    if (edited) {
      const saved = project.nodes.find(node => node.id === 'water');
      assert.ok(saved?.kind === 'passage');
      saved.lines[0].text = '河灯已经熄灭了。';
    }
    const story = compileGodotStory(project, { blueprintDebug: mode !== 'load' }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    try {
      assert.deepEqual(await session.prepare(resources, project, fixture.fixtureDirectory, story, new AbortController().signal), []);
      const { quickSave } = JSON.parse(await fs.readFile(session.book, 'utf8')) as { quickSave: { file: string; signature: string } };
      const file = path.resolve(quickSave.file);
      assert.equal(path.dirname(file), path.join(userData, 'godot-preview-saves'));
      assert.match(path.basename(file), /^[0-9a-f]{64}\.vnsq$/);
      await fs.writeFile(path.join(session.root, 'quick-mode.txt'), mode, { flag: 'wx' });
      const args = ['--path', session.player, '--max-fps', '60', '--script', path.join(root, 'tests', 'godot', 'quick_save_acceptance.gd'), '--', session.book];
      const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 20000, windowsHide: true, maxBuffer: 4000000 });
      checkPlayerLog(stdout, stderr, new RegExp(`VNS_QUICK_ACCEPTED\\s+${mode}`));
      runs.push({ mode, session: story.book.sessionId, signature: quickSave.signature });
      if (mode === 'load') await fs.copyFile(path.join(session.root, 'quick-loaded.png'), path.join(output, 'quick-loaded.png'));
      return file;
    } finally {
      await session.dispose();
      await assert.rejects(fs.stat(session.root), { code: 'ENOENT' });
    }
  }
  const file = await run('save');
  const data = await fs.readFile(file);
  assert.equal(data.subarray(0, 5).toString(), 'VNSQ1');
  assert.ok(data.length > 69);
  assert.equal(await run('load'), file);
  assert.equal(runs[1].signature, runs[0].signature);
  assert.equal(await run('invalid', true), file);
  assert.notEqual(runs[2].signature, runs[0].signature);
  assert.deepEqual(await fs.readFile(file), data);
  const damaged = Buffer.from(data);
  damaged[damaged.length - 1] ^= 1;
  await fs.writeFile(file, damaged);
  assert.equal(await run('invalid'), file);
  assert.deepEqual(await fs.readFile(file), damaged);
  assert.deepEqual(await fs.readdir(path.dirname(file)), [path.basename(file)]);
  assert.deepEqual(await fs.readFile(fixture.projectFile), original);
  assert.equal(new Set(runs.map(item => item.session)).size, runs.length);
  await fs.writeFile(path.join(output, 'quick-save.json'), JSON.stringify({ runs, bytes: data.length, cleanedSessions: true }, null, 2));
  console.log('Godot 独立窗口快存通过，跨进程读取河边分支、回退改走书店、已读回顾、音画恢复、剧情改动与坏档隔离。');
}

async function checkReversedExpression() {
  const read = async (name: string) => PNG.sync.read(await fs.readFile(path.join(output, 'motion-' + name + '.png')));
  const [before, after, settled] = await Promise.all(['interrupted', 'reversed', 'reused'].map(read));
  const { width, height } = before;
  for (const frame of [after, settled]) assert.ok(frame.width === width && frame.height === height);
  const difference = (frame: PNG, index: number) => Math.max(
    Math.abs(frame.data[index] - before.data[index]), Math.abs(frame.data[index + 1] - before.data[index + 1]),
    Math.abs(frame.data[index + 2] - before.data[index + 2]));
  let changed = 0, distinct = 0;
  for (let row = 0; row < Math.floor(height * .6); row++) {
    const start = row * width * 4;
    for (let index = start; index < start + Math.floor(width / 2) * 4; index += 4) {
      if (difference(after, index) > 5) changed++;
      if (difference(settled, index) > 5) distinct++;
    }
  }
  assert.ok(distinct > 50, '没有采到与最终表情不同的过渡画面');
  assert.ok(changed < distinct * .05, '反向换句前后立绘出现跳变，变化像素 ' + changed + '，过渡有效像素 ' + distinct);
  console.log('反向换句立绘逐像素对照，过渡有效像素 ' + distinct + '，切换瞬间跳变 ' + changed + '。');
}

async function checkMotion() {
  const fixture = await createGodotMotionFixture(scratch);
  const executable = await godotExecutable(resources, true);
  const story = compileGodotStory(fixture.project, { blueprintDebug: true }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession();
  try {
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    await fs.writeFile(path.join(session.root, 'motion-plan.json'), JSON.stringify(fixture.plan), { flag: 'wx' });
    const script = path.join(root, 'tests', 'godot', 'motion_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 40000, windowsHide: true, maxBuffer: 4000000 })
      .finally(async () => {
        for (const file of await fs.readdir(session.root)) {
          if (/^motion-(?:report\.json|[a-z]+\.png)$/.test(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
        }
      });
    checkPlayerLog(stdout, stderr, /VNS_MOTION_ACCEPTED/);
    const report = JSON.parse(await fs.readFile(path.join(output, 'motion-report.json'), 'utf8'));
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.events, fixture.plan.events);
    assert.equal(report.samples.length, fixture.plan.steps.length);
    for (const step of fixture.plan.steps) {
      if ('shot' in step) assert.ok((await fs.stat(path.join(output, `motion-${step.shot}.png`))).size > 0);
    }
    await checkReversedExpression();
    console.log(`Godot 演出 ${report.samples.length} 个采样点通过：角色动作与离场、镜头与震动、暂停、暂存读档、回退、对象事件和移动点击。`);
  } finally { await session.dispose(); }
}

async function checkInteractions(fixture: Fixture) {
  const project = structuredClone(fixture.project);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const graph = project.blueprints.find(item => item.name === '河边的约定')!;
  passage.lines[1].actions = [];
  passage.lines.push({ id: 'before_inspect', text: '', silent: true, actions: [
    defaultShowCharacter({ characterId: 'heroine', expressionId: 'everyday', lifetime: 'line', transition: 'none' }),
  ] });
  passage.next = 'inspect';
  passage.transitions = { next: { mode: 'color', outDuration: .08, hold: .1, inDuration: .4, color: '#233146' } };
  project.characters.push({ id: 'guest', name: '过路人', color: '#557788', expressions: [{ id: 'guest_pose', name: '日常', assetId: 'normal' }] });
  project.scenes.push({ id: 'second_scene', chapterId: project.scenes[0].chapterId, name: '街口', blueprintId: graph.id, entryActions: [
    { kind: 'pause', seconds: .15 }, defaultShowCharacter({ characterId: 'guest', expressionId: 'guest_pose', lifetime: 'line', transition: 'none' }),
  ] });
  const scene = { sceneId: 'second_scene', x: 900, y: 320 };
  const area = { x: .36, y: .2, width: .28, height: .55 };
  const color = { mode: 'color', color: '#25354e', outDuration: .12, hold: .1, inDuration: .45 } as const;
  project.nodes.push({ ...scene, id: 'inspect', name: '查看街口', kind: 'interaction', prompt: '街上安静下来了。你想先去哪里？',
    showHints: true, timeoutSeconds: 40, timeout: 'late', cancel: 'where', transitions: { talk: color, timeout: color }, hotspots: [
      { id: 'alley', name: '沿街走走', x: .06, y: .36, width: .34, height: .36, target: 'explore' },
      { id: 'talk', name: '问问阿宁', ...area, target: 'add', characterId: 'heroine', condition: { kind: 'compare', variableId: 'favor', operator: 'gte', value: 3 } },
      { id: 'gone', name: '问问过路人', ...area, target: 'library', characterId: 'guest' },
      { id: 'locked', name: '隐秘的线索', ...area, target: 'library', condition: { kind: 'compare', variableId: 'favor', operator: 'lt', value: 3 } },
    ] }, { ...scene, id: 'explore', kind: 'interaction', name: '街边探索', prompt: '找找藏在街边的线索。', showHints: false,
    hotspots: [{ ...area, id: 'clue', name: '秘密', target: 'explore' }], timeoutSeconds: 0, cancel: 'empty' },
  { ...scene, id: 'empty', kind: 'interaction', name: '无人应答', prompt: '还有人吗？', showHints: true,
    hotspots: [{ ...area, id: 'absent', name: '过路人', target: 'library', characterId: 'guest' }], timeoutSeconds: 0 },
  { ...scene, id: 'late', kind: 'passage', name: '错过', next: project.nodes.find(node => node.kind === 'end')!.id,
    lines: [{ id: 'late_line', text: '街角的店已经关门了。', actions: [] }] });
  const { createClickAssignmentGraph } = await import('./lib/aihong-interaction');
  const { graph: onTalk, mark } = createClickAssignmentGraph(project, '收到答复', 'favor');
  insertInteractionBlueprint(project, { nodeId: 'inspect', hotspotId: 'talk', expectedTarget: 'add', graphId: onTalk.id, inputs: { click_value: 8 } });
  requireProjectFormat(project, pageAndBindingFormat(project));
  checkInteractionBlueprintParity(project);
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession();
  try {
    const story = compileGodotStory(project, { blueprintBreakpoints: [{ graphId: onTalk.id, nodeId: mark.id }] }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await session.prepare(resources, project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const script = path.join(root, 'tests', 'godot', 'interaction_acceptance.gd');
    const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 35000, windowsHide: true, maxBuffer: 4000000 });
    checkPlayerLog(stdout, stderr, /VNS_INTERACTION_ACCEPTED/);
    for (const name of ['interaction', 'interaction-hidden', 'interaction-empty']) await fs.copyFile(path.join(session.root, name + '.png'), path.join(output, name + '.png'));
    console.log('Godot 互动场景、条件与角色、重叠命中、点击蓝图断点与赋值、缩放、暂停、存取、回退、超时、重入和取消通过。');
  } finally { await session.dispose(); }
}

const template = path.join(resources, 'templates', 'aihong');

async function readAihong() {
  return projectSchema.parse(JSON.parse(await fs.readFile(path.join(template, 'project.vns.json'), 'utf8')));
}

async function saveAihong(sample: ReturnType<typeof aihongInteraction>, directory: string) {
  return saveAuthorUiFixture(path.join(scratch, directory), '哀鸿', async context => {
    const project = structuredClone(sample.project);
    project.scriptText = currentScriptText(projectToText(project));
    await fs.cp(path.join(template, 'assets'), path.join(context.fixtureDirectory, 'assets'), { recursive: true });
    return project;
  });
}

async function checkEmbedded() {
  assert.equal(process.platform, 'win32', 'Godot 内嵌试玩实机验收需要 Windows。');
  const sample = aihongInteraction(await readAihong());
  const interaction = sample.project.nodes.find(node => node.id === sample.options.interactionId);
  assert.ok(interaction?.kind === 'interaction');
  interaction.hotspots.push({ id: 'check_clue', name: '检查线索', x: .03, y: .03, width: .1, height: .1,
    target: interaction.hotspots[1].target, condition: { kind: 'compare', variableId: 'object_event_total', operator: 'gte', value: 9 } });
  sample.project.playerDefaults = { ...sample.project.playerDefaults, autoForwardTime: 30, skipAll: false };
  const archive = sample.project.ui.components.find(item => item.id === 'ai_title_archive')!;
  const beforeLoad = createBlueprintGraph('function', '读取前的等待');
  const delay = blueprintNodeDefaults('delay', 1);
  delay.properties.seconds = 15;
  beforeLoad.nodes.push(delay);
  assert.equal(connectBlueprintPins(beforeLoad, beforeLoad.nodes[0].id, 'exec', delay.id, 'exec_in'), undefined);
  sample.project.blueprints.push(beforeLoad);
  archive.shortcut = 'K_2';
  archive.events = { ...archive.events, beforeClick: beforeLoad.id };
  const fixture = await saveAihong(sample, 'aihong-embedded');
  await checkGodotEmbedded(root, output, fixture, sample.options);
}

async function checkAihongEditor(sample: ReturnType<typeof aihongInteraction>) {
  const fixture = await saveAihong(sample, 'aihong');
  const display = { width: 1440, height: 920, theme: 'codexDark', scale: 1 } as const;
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const page = await app.firstWindow();
  const errors: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  const shot = async (name: string) => {
    const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
    await fs.writeFile(path.join(output, `aihong-${name}.png`), png);
  };
  try {
    await readyAuthorUiWindow(app, page, root, fixture, display, record);
    await openStoryMode(page, 'script');
    await page.locator(`#node-${sample.options.interactionId} .passage-header`).click();
    await openStageEditing(page);
    const stage = page.locator('.preview-interaction-stage');
    const object = stage.getByLabel('点击对象', { exact: true });
    const blueprint = stage.locator('.interaction-blueprint');
    await expect(object).toHaveValue('stage:actor:actor-number:ai_voice_wangsheng:2');
    await expect(blueprint.locator('summary')).toContainText('听取王生的劝告');
    await expect(stage.locator('.interaction-hotspot[data-bound="true"]')).toHaveCount(2);
    await stage.getByLabel('选择互动区域', { exact: true }).selectOption({ label: '查看字条' });
    await object.selectOption('');
    await stage.getByRole('button', { name: '点选对象' }).click();
    await shot('picking');
    await stage.getByRole('button', { name: '跟随 席间字条' }).click();
    await expect(object).toHaveValue(/^stage:visual:/);
    const destination = stage.getByLabel('点击后前往', { exact: true });
    const reply = await destination.inputValue();
    await blueprint.locator('summary').click();
    await blueprint.getByLabel('选择互动蓝图').selectOption(sample.options.blueprintBreakpoints[0].graphId);
    const clickValue = blueprint.getByLabel('本次分数', { exact: true });
    await expect(clickValue).toHaveValue('11');
    await blueprint.getByLabel('单独设置本次分数').check();
    await clickValue.fill('5');
    await blueprint.getByRole('button', { name: '插入蓝图' }).click();
    await expect(blueprint.locator('summary')).toContainText('听取王生的劝告');
    await expect(clickValue).toHaveValue('5');
    await expect(destination).not.toHaveValue(reply);
    await blueprint.scrollIntoViewIfNeeded();
    await shot('binding');
    await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
    await expect(destination).toHaveValue(reply);
    await stage.getByLabel('选择互动区域', { exact: true }).selectOption({ label: '问问王生' });
    await blueprint.locator('summary').click();
    await expect(clickValue).toHaveValue('8');
    await clickValue.fill('0');
    await blueprint.getByRole('button', { name: '应用参数' }).click();
    await expect(clickValue).toHaveValue('0');
    await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
    await expect(clickValue).toHaveValue('8');
    await stage.getByLabel('选择互动区域', { exact: true }).selectOption('gone');
    await expect(object).toHaveValue(':absent');
    await expect(stage.getByRole('status')).toContainText('不可见');
    const counter = fixture.project.blueprints.find(graph => graph.name === '累计对象事件')!;
    const write = counter.nodes.find(node => node.type === 'setVariable' && node.properties.variableId === 'object_event_total')!;
    await page.evaluate(({ id, point }) => localStorage.setItem('vns:preview-settings:' + id, JSON.stringify({ mode: 'window', blueprintDebug: true, blueprintBreakpoints: [point] })),
      { id: fixture.project.id, point: { graphId: counter.id, nodeId: write.id } });
    await page.reload();
    await openStoryMode(page, 'script');
    const workspace = page.locator('.play-workspace');
    for (const [number, name, amount, actor] of [[7, '王生', '2', '是'], [8, '席间字条', '5', '否']] as const) {
      const row = page.locator(`#line-opening_line_${number}`);
      await row.locator('.dialogue-input').click();
      await page.getByRole('button', { name: '从本句', exact: true }).click();
      await expect(workspace).toHaveAttribute('data-preview-state', /^(paused|failed)$/, { timeout: 35000 });
      assert.equal(await workspace.getAttribute('data-preview-state'), 'paused', await workspace.innerText());
      const source = workspace.locator('.blueprint-debug-controls').getByRole('region', { name: '对象事件来源' });
      await expect(workspace.locator('.blueprint-debug-status')).toContainText('在断点执行前暂停');
      await expect(source).toContainText(name);
      await expect(source).toContainText(`第 ${number} 句`);
      await expect(source.getByRole('listitem').filter({ hasText: '本次增量' }).locator('strong')).toHaveText(amount);
      await expect(source.getByRole('listitem').filter({ hasText: '是否为角色' }).locator('strong')).toHaveText(actor);
      await shot(`origin-${number}`);
      if (number === 7) {
        await workspace.getByRole('button', { name: '步入', exact: true }).click();
        await expect(workspace.locator('.blueprint-debug-status')).toContainText('步入');
        await expect(workspace.locator('.blueprint-debug-site')).toContainText(counter.nodes.find(node => node.type === 'branch')!.name);
        await expect(source).toContainText(name);
        await source.getByRole('button', { name: '定位对象事件' }).click();
      } else {
        await workspace.getByLabel('搜索执行轨迹').fill(name);
        await workspace.locator('.blueprint-trace-entries button').first().click();
        const history = workspace.locator('.blueprint-trace-details').getByRole('region', { name: '对象事件来源' });
        await expect(history).toContainText(name);
        await history.getByRole('button', { name: '定位对象事件' }).click();
      }
      await expect(workspace).toHaveCount(0);
      await expect(row).toHaveClass(/selected/);
      const event = row.getByRole('group', { name: '对象事件设置' });
      await expect(event.getByRole('combobox', { name: '执行蓝图' })).toHaveValue(counter.id);
      await expect(event.getByLabel('本次增量', { exact: true })).toHaveValue(amount);
      await expect(event.getByLabel('是否为角色', { exact: true })).toHaveValue(actor === '是' ? 'true' : 'false');
      await expect(event).toBeInViewport();
      await shot(`locate-${number}`);
    }
    assert.deepEqual(errors, []);
    console.log('《哀鸿》编辑器副本通过，确认角色实例、点选字条、舞台插入蓝图、撤销、离场、同图两次传参、断点与轨迹定位。');
  } catch (error) {
    await shot('failure').catch(() => undefined);
    throw error;
  } finally { await closeAuthorUiElectron(app, record); }
}

async function checkVisuals() {
  const project = await readAihong();
  const executable = await godotExecutable(resources, true);
  const sample = aihongInteraction(project);
  const withStarters = withNoteEventStarters(sample.project, sample.options.interactionId);
  const objects = await createGodotSession();
  try {
    const story = compileGodotStory(withStarters, sample.options, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(await objects.prepare(resources, withStarters, template, story, new AbortController().signal), []);
    const script = path.join(root, 'tests', 'godot', 'object_interaction_acceptance.gd');
    const args = ['--path', objects.player, '--max-fps', '60', '--script', script, '--', objects.book];
    const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: objects.root, timeout: 40000, windowsHide: true, maxBuffer: 4000000 });
    checkPlayerLog(stdout, stderr, /VNS_OBJECT_INTERACTION_ACCEPTED/);
    await fs.copyFile(path.join(objects.root, 'aihong-objects.png'), path.join(output, 'aihong-objects.png'));
    console.log('《哀鸿》副本通过：点选王生、蓝图断点、字条开关和加分示例、离场、回退、读档与接回酒席选择。');
  } finally { await objects.dispose(); }
  await checkAihongEditor(sample);
  for (const entryId of [project.entryId, 'ai_ending_shelter']) {
    const story = compileGodotStory(project, { entryId, blueprintDebug: false }, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    const session = await createGodotSession();
    try {
      assert.deepEqual(await session.prepare(resources, project, template, story, new AbortController().signal), []);
      const script = path.join(root, 'tests', 'godot', 'visual_acceptance.gd');
      const args = ['--path', session.player, '--max-fps', '60', '--script', script, '--', session.book];
      const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 40000, windowsHide: true, maxBuffer: 4000000 });
      checkPlayerLog(stdout, stderr, /VNS_VISUAL_ACCEPTED/);
      const shots = entryId === project.entryId ? ['chapter', 'opening'] : ['ending'];
      for (const name of shots) await fs.copyFile(path.join(session.root, name + '.png'), path.join(output, name + '.png'));
      console.log('《哀鸿》实机画面通过', shots);
    } finally { await session.dispose(); }
  }
}

async function checkUiEvents() {
  const project = projectSchema.parse(uiActionSlotProject().project);
  const story = compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.warnings, []);
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession(scratch);
  try {
    assert.deepEqual(await session.prepare(resources, project, scratch, story, new AbortController().signal), []);
    await verifyTitleWindow(executable, session, 'events', [
      'ui-confirm-title', 'ui-chain', 'ui-cancel', 'ui-confirm-sequence', 'ui-confirm-dialogue', 'ui-restore',
    ], output);
    console.log('标题、对白、结束页事件和按钮顺序、快捷键、二次确认与取消、对白点击拦截、失败回滚、存读档通过');
  } finally { await session.dispose(); }
}

async function runUiWindow(executable: string, session: GodotSession, mode: string, shots: string[], variant = '') {
  const name = mode.replaceAll('-', '_');
  const script = `${name}_acceptance.gd`;
  await fs.copyFile(path.join(root, 'tests', 'godot', script), path.join(session.player, script));
  const args = ['--path', session.player, '--max-fps', '60', '--script', `res://${script}`, '--', session.book];
  const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 25000, windowsHide: true, maxBuffer: 4000000 })
    .finally(async () => {
      for (const file of await fs.readdir(session.root)) {
        if (/^(text-effects-[a-z]+|ui-layout-\d+|ui-reflow-\d+-[a-z0-9-]+|(?:ui-local-inputs|ui-waits|ui-triggers|ui-button-events|game-pages|page-story|story-page|ui-properties|dialog-branches|record-pages)-[a-z0-9-]+)\.png$/.test(file)) await fs.copyFile(path.join(session.root, file), path.join(output, file));
      }
    });
  const marker = new RegExp(`VNS_${name.toUpperCase()}_ACCEPTED${variant ? ` ${variant}` : ''}.*`);
  checkPlayerLog(stdout, stderr, marker);
  for (const state of shots) {
    const { width, height } = pngMetadata(await fs.readFile(path.join(output, `${mode}-${state}.png`)));
    assert.ok(width >= 640 && height >= 360, `未取得有效的游戏画面 ${state}`);
  }
  return stdout.match(marker)?.[0];
}

async function checkGamePages() {
  const executable = await godotExecutable(resources, true);
  const directory = await fs.mkdtemp(path.join(scratch, 'game-pages-'));
  for (const { project, plan, shots } of [await tideArchiveGamePage(resources, directory), failureGamePage()]) {
    const story = compileGodotStory(project, {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(story.warnings, []);
    const call = story.book.nodes[plan.callId];
    assert.ok(call?.kind === 'gamePage' && call.page && call.outputs, '缺少游戏页面或剧情接收绑定');
    assert.equal(call.page.pageId, plan.pageId);
    assert.deepEqual(call.page.inputs, plan.inputs);
    assert.deepEqual(call.page.outputs, plan.defaults);
    assert.deepEqual(Object.fromEntries(call.outputs.map(binding => [binding.id, binding.variableId])), plan.bindings);
    if (plan.kind === 'scene') assert.ok(story.media.has(plan.assetId), '游戏页面未收集信号室底图');
    const session = await createGodotSession(scratch);
    try {
      assert.deepEqual(await session.prepare(resources, project, directory, story, new AbortController().signal), []);
      await fs.writeFile(path.join(session.root, 'game-pages.json'), JSON.stringify(plan), { flag: 'wx' });
      await runUiWindow(executable, session, 'game-pages', shots, plan.kind);
    } finally { await session.dispose(); }
  }
  console.log('Godot 游戏页面通过，潮痕档案调查、确认与取消、暂存与写回、快存快读、回退和口令失败分流。');
}

async function checkStoryPage() {
  const executable = await godotExecutable(resources, true);
  const icon = new PNG({ width: 32, height: 32 });
  for (let row = 0; row < icon.height; row++) {
    for (let column = 0; column < icon.width; column++) {
      if (Math.hypot(column - 15.5, row - 15.5) <= 13) icon.data.writeUInt32BE(0xffdf68ff, 4 * (row * icon.width + column));
    }
  }
  await fs.mkdir(path.join(scratch, 'assets'), { recursive: true });
  await fs.writeFile(path.join(scratch, 'assets/lamp.png'), PNG.sync.write(icon));
  for (const route of ['normal', 'seek', 'loop', 'reentry', 'timing', 'detached', 'detached-none', 'detached-owner', 'detached-lifecycle'] as const) {
    const { project, plan, shots } = storyPageFixture(route);
    const story = compileGodotStory(project, plan.seek ? { entryId: plan.callId, lineId: 'line_nested' } : {}, randomUUID());
    assert.deepEqual(story.diagnostics, []);
    assert.deepEqual(story.warnings, []);
    assert.equal(Object.keys(story.book.pageCalls ?? {}).length, route === 'loop' ? 2 : 1);
    assert.ok(story.media.has('lamp'));
    const session = await createGodotSession(scratch);
    try {
      assert.deepEqual(await session.prepare(resources, project, scratch, story, new AbortController().signal), []);
      await fs.writeFile(path.join(session.root, 'story-page.json'), JSON.stringify(plan), { flag: 'wx' });
      await runUiWindow(executable, session, 'story-page', shots, route);
      console.log(`Godot 剧情页面路线 ${route} 通过，实机截图 ${shots.length} 张。`);
    } finally { await session.dispose(); }
  }
  console.log('Godot 剧情打开自定义页面通过，等待与非等待打开、覆盖层、生命周期、页面状态、结果输出、存读档、事件和输入遮挡均已检查。');
}

async function checkPageStory() {
  const { project, plan, shots } = pageStoryFixture();
  const story = compileGodotStory(project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.warnings, []);
  assert.ok(story.media.has('bell'));
  await fs.mkdir(path.join(scratch, 'assets'), { recursive: true });
  await writeTestTone(path.join(scratch, 'assets/bell.wav'), 4, 520);
  for (const id of Object.keys(plan.lines)) assert.equal(story.book.nodes[id]?.kind, 'passage', `缺少剧情段落 ${id}`);
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession(scratch);
  try {
    assert.deepEqual(await session.prepare(resources, project, scratch, story, new AbortController().signal), []);
    await fs.writeFile(path.join(session.root, 'page-story.json'), JSON.stringify(plan), { flag: 'wx' });
    await runUiWindow(executable, session, 'page-story', shots);
  } finally { await session.dispose(); }
  console.log('Godot 游戏页调用剧情通过，按钮写入、音效、步骤结果恢复、蓝图连续调用、选择返回、存读档、回退、对白页切换与直接跳转。');
}

async function checkUiRendering(mode: 'text-effects' | 'ui-layout' | 'ui-reflow' | 'ui-local-inputs' | 'ui-waits' | 'ui-triggers' | 'ui-button-events' | 'ui-properties' | 'dialog-branches' | 'record-pages') {
  const reflow = mode === 'ui-reflow' ? godotReflowFixture() : undefined;
  const local = mode === 'ui-local-inputs';
  const pageEventFixtures: Partial<Record<typeof mode, () => Project>> = {
    'ui-waits': uiWaitsProject,
    'ui-triggers': uiTriggersProject,
    'ui-button-events': uiButtonEventsProject,
    'ui-properties': uiPropertiesProject,
  };
  const pageEvents = pageEventFixtures[mode]?.();
  const interactive = mode === 'dialog-branches' ? createDialogBranchesProject(true) : mode === 'record-pages' ? recordPagesProject() : undefined;
  const project = interactive ?? pageEvents ?? reflow?.project ?? (local ? localInputsProject() : projectSchema.parse(uiActionSlotProject().project));
  const story = compileGodotStory(project, reflow || local || interactive || pageEvents ? { flowStart: 'title' } : {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  if (interactive || pageEvents) assert.deepEqual(story.warnings, []);
  if (interactive) {
    const files = ['asset_f1198e9a72940a65bfded78c.png', 'asset_724f120436c899c75101b627.png'];
    if (mode === 'record-pages') files.unshift('ai_presentation_chapter_two.png');
    await fs.mkdir(path.join(scratch, 'assets'), { recursive: true });
    for (const [index, asset] of project.assets.filter(item => story.media.has(item.id)).entries()) {
      await fs.copyFile(path.join(resources, 'templates', 'aihong', 'assets', files[index % files.length]), path.join(scratch, asset.path));
    }
  }
  if (local) {
    assert.deepEqual(story.warnings, []);
    assert.ok(story.book.ui.choice?.list.repeat, '缺少自定义选项行');
    assert.ok(story.book.ui.confirmations?.some(page => page.pageId === 'harbor_confirm' && page.layout), '缺少带输入布局的确认页');
  }
  if (reflow) {
    assert.deepEqual(story.warnings, []);
    assert.ok(story.book.title?.layout, '动态标题页面缺少布局数据');
  }
  const executable = await godotExecutable(resources, true);
  const session = await createGodotSession(scratch);
  try {
    assert.deepEqual(await session.prepare(resources, project, scratch, story, new AbortController().signal), []);
    if (reflow) await fs.writeFile(path.join(session.root, 'reflow.json'), JSON.stringify(reflow.plan), { flag: 'wx' });
    else if (mode === 'ui-layout') await fs.writeFile(path.join(session.root, 'layout.json'), JSON.stringify(godotLayoutFixture()));
    else if (mode === 'text-effects') await fs.copyFile(path.join(resources, 'templates', 'aihong', 'assets', 'ai_ui_19cf6f5f583a75ec.otf'), path.join(session.root, 'song.otf'));
    const screenshots: Partial<Record<typeof mode, string[]>> = {
      'text-effects': ['off', 'on', 'held', 'reused', 'partial', 'full'],
      'ui-local-inputs': ['title', 'load', 'start', 'choices', 'east', 'scroll', 'west'],
      'ui-waits': ['paused', 'confirm', 'dialogue', 'cancel', 'restart'],
      'ui-triggers': ['title', 'confirm', 'second', 'loaded', 'back', 'choice', 'ending'],
      'ui-button-events': ['held', 'result', 'moved'],
      'ui-properties': ['initial', 'batch', 'reset', 'second', 'loaded', 'linked', 'rollback', 'waiting', 'cancel', 'committed', 'reset-loaded'],
    };
    const result = await runUiWindow(executable, session, mode, screenshots[mode] ?? []);
    if (reflow) {
      const shots: string[] = reflow.plan.frames.flatMap(entry => entry.shot ? [entry.shot] : []);
      for (const area of reflow.plan.windows) {
        for (const shot of shots) {
          const file: string = `ui-reflow-${area.width}-${shot}.png`;
          const { width, height } = pngMetadata(await fs.readFile(path.join(output, file)));
          assert.deepEqual({ width, height }, area, `截图尺寸不符 ${file}`);
        }
      }
    }
    console.log(mode === 'text-effects' ? '页面、选项、常驻文字、演出、对白的阴影与描边对照、跨句复用、动态样式、逐字和换行通过。' : result);
  } finally { await session.dispose(); }
}

async function checkPlayer(fixture: Fixture, headlessOnly = false) {
  const executable = await godotExecutable(resources, true);
  const story = compileGodotStory(fixture.project, {}, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const session = await createGodotSession();
  try {
    assert.deepEqual(await session.prepare(resources, fixture.project, fixture.fixtureDirectory, story, new AbortController().signal), []);
    const sample = path.join(session.root, 'stage-image.png');
    const waiting = path.join(session.root, 'run-' + story.book.sessionId);
    await fs.mkdir(waiting);
    await fs.writeFile(sample, PNG.sync.write(new PNG({ width: 2, height: 2, fill: true })), { flag: 'wx' });
    const checks = { blueprint_vm_test: /蓝图 IR v1 场景数 [1-9]\d*，失败数 0/, audio_test: /音频运行时失败数 0/,
      stage_cues_test: /舞台队列失败数 0/, flow_transition_test: /剧情转场失败数 0/, preview_commands_test: /试玩指令失败数 0/,
      pending_stop_test: /VNS_PENDING_STOP_ACCEPTED/, pending_book_test: /VNS_BOOK_ACCEPTED/,
      stage_ui_page_test: /通用页面运行失败数 0/, choice_resize_test: /选项重排失败数 0/,
      stage_record_pages_test: /回顾与收藏适配失败数 0/,
      stage_host_resize_test: /宿主尺寸联动失败数 0/, stage_refresh_test: /舞台刷新失败数 0/, preview_acceptance: /VNS_PLAY_ACCEPTED/ };
    for (const [test, marker] of Object.entries(checks)) {
      const visible = test === 'preview_acceptance';
      if (headlessOnly && visible) continue;
      const script = path.join(root, 'tests', 'godot', test + '.gd');
      const inputs = test === 'pending_book_test' || test === 'pending_stop_test' ? [path.join(waiting, 'story.json'), '--wait-for-book']
        : visible ? [session.book] : test === 'stage_refresh_test' ? [sample]
        : test === 'audio_test' ? [JSON.parse(await fs.readFile(session.book, 'utf8')).assets.music.path as string] : [];
      const args = [...(visible ? [] : ['--headless']), '--path', session.player, '--max-fps', '60', '--script', script, '--', ...inputs];
      const { stdout, stderr } = await promisify(execFile)(executable, args, { cwd: session.root, timeout: 30000, windowsHide: true, maxBuffer: 4000000 });
      checkPlayerLog(stdout, stderr, marker);
      if (test === 'pending_stop_test') assert.doesNotMatch(stdout, /VNS_GODOT:/, '取消等待时不应产生剧情会话事件');
      if (test === 'blueprint_vm_test') {
        const prefix = 'VNS_STAGE_INPUTS:';
        const contract = stdout.split(/\r?\n/).find(line => line.startsWith(prefix));
        assert.ok(contract, '未收到 Godot 舞台输入声明');
        assert.deepEqual(JSON.parse(contract.slice(prefix.length)), godotStageInputTypes(), '蓝图编译器与 Godot 的舞台输入类型不一致');
      }
      if (test === 'pending_book_test') {
        const events = stdout.split(/\r?\n/).filter(line => line.startsWith('VNS_GODOT:'));
        assert.ok(stdout.indexOf('VNS_BOOK_PENDING') >= 0 && stdout.indexOf('VNS_BOOK_PENDING') < stdout.indexOf('VNS_GODOT:'));
        assert.equal(events.filter(line => JSON.parse(line.slice('VNS_GODOT:'.length)).kind === 'ready').length, 1);
      }
      if (test === 'stage_refresh_test') console.log(stdout.split(/\r?\n/).find(line => line.startsWith('12 人舞台')));
      if (visible) {
        for (const file of ['dialogue.png', 'paused.png', 'choice.png']) await fs.copyFile(path.join(session.root, file), path.join(output, file));
      }
      console.log(test, '通过');
    }
  } finally { await session.dispose(); }
}

async function checkEditor(fixture: Fixture) {
  const display = { width: 1370, height: 840, theme: 'codexDark', scale: 1 } as const;
  const record: AuthorUiProcess = { normalCloseRequested: false, closeObserved: false, fallback: false };
  const app = await launchAuthorUiElectron(root, fixture, display, record);
  const events: RuntimeEvent[] = [], errors: string[] = [];
  app.context().on('weberror', event => errors.push(event.error().message));
  const page = await app.firstWindow();
  const workspace = page.locator('.play-workspace');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const status = async (phase: string) => {
    await expect(workspace).toHaveAttribute('data-preview-state', new RegExp(`^(${phase}|failed)$`), { timeout: 35000 });
    assert.equal(await workspace.getAttribute('data-preview-state'), phase, await workspace.innerText());
  };
  const shot = async (name: string) => {
    const { png } = await captureAuthorUiPage(app, page, page, root, fixture);
    await fs.writeFile(path.join(output, name + '.png'), png);
  };
  try {
    const native = await readyAuthorUiWindow(app, page, root, fixture, display, record);
    const graph = fixture.project.blueprints.find(graph => graph.name === '河边的约定')!;
    await page.evaluate(({ id, point }) => localStorage.setItem('vns:preview-settings:' + id, JSON.stringify({ mode: 'window', blueprintDebug: true, blueprintBreakpoints: [point] })),
      { id: fixture.project.id, point: { graphId: graph.id, nodeId: graph.nodes[1].id } });
    await page.reload();
    await page.exposeFunction('observeGodot', (event: RuntimeEvent) => events.push(event));
    await page.evaluate(() => window.studio!.onRuntimeEvent(event => (window as unknown as { observeGodot(event: RuntimeEvent): void }).observeGodot(event)));
    await button('模块编辑').click();
    const line = page.locator('#line-river .dialogue-input');
    await line.click();
    const revised = '沿着小街往前走，河边的灯已经亮了。';
    await line.fill(revised);
    await button('从本句').click();
    await status('paused');
    await expect.poll(() => events.find(event => event.phase === 'compiling')).toMatchObject({ engine: 'godot', mode: 'window' });
    const position = workspace.locator('.play-current-line');
    await expect(position).toContainText(revised);
    await expect(button('蓝图调试')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('步入')).toBeEnabled();
    const controls = workspace.getByRole('group', { name: '阅读控制' });
    const save = controls.getByRole('button', { name: '快存', exact: true });
    const clean = controls.getByRole('button', { name: '纯净模式' });
    await expect(save).toBeDisabled();
    await expect(clean).toHaveAttribute('aria-pressed', 'false');
    await shot('debug');
    await button('步入').click();
    await expect.poll(() => events.filter(event => event.blueprintDebug?.phase === 'paused').at(-1)?.blueprintDebug?.site?.nodeId).toBe(graph.nodes[2].id);
    await button('断点继续').click();
    await status('running');
    await expect.poll(() => events.filter(event => event.kind === 'position').at(-1)?.variables?.favor).toBe(3);
    await button('蓝图调试').click();
    await expect(save).toBeEnabled();
    for (const enabled of [true, false]) {
      await clean.click();
      await expect(clean).toHaveAttribute('aria-pressed', String(enabled));
      await expect.poll(() => events.filter(event => event.reading && event.mode === 'window').at(-1)?.reading?.clean).toBe(enabled);
    }
    const pauseEvents = events.length;
    await button('暂停').click();
    await status('paused');
    await expect(save).toBeDisabled();
    await button('显示游戏窗口').click();
    await expect(button('显示游戏窗口')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 });
    await status('paused');
    assert.equal(events.slice(pauseEvents).some(event => event.phase === 'running'), false, '暂停后蓝图回执或显示窗口不应继续游戏');
    const resumeWindow = async () => {
      const start = events.length;
      await button('继续').click();
      await status('running');
      const shown = () => events.slice(start).find(event => event.phase === 'running' && event.windowId && event.windowObscured === false);
      await expect.poll(shown, { message: '继续试玩后应收到独立窗口显示确认', timeout: 12000 }).toBeDefined();
      await expect(button('显示游戏窗口')).toHaveAttribute('aria-busy', 'false');
      await expect(workspace.locator('.play-window-problem')).toHaveCount(0);
      return shown();
    };
    const running = await resumeWindow();
    await expect(save).toBeEnabled();
    assert.ok(record.mainWindowId && running);
    const closed = await checkStandaloneWindow(root, path.join(fixture.profile, 'temp'), output, app, page, record.mainWindowId, native.pid, running);
    await status('paused');
    await resumeWindow();
    await expect(workspace.locator('.play-storage-hint')).toHaveText('本机试玩存档按起点保留，独立于玩家存档。');
    await shot('editor');
    await button('定位到剧本').first().click();
    await expect(workspace).toHaveCount(0);
    await expect(page.locator('#line-river')).toHaveClass(/selected/);
    await line.fill('我们去看河灯吧。');
    await page.keyboard.press('F5');
    await status('paused');
    await closed();
    await expect(position).toContainText('我们去看河灯吧。');
    await button('停止试玩（Shift+F5）').click();
    await expect(workspace).toHaveCount(0);
    await expect.poll(async () => (await fs.readdir(path.join(fixture.profile, 'temp'))).filter(name => name.startsWith('vns-godot-'))).toEqual([]);
    assert.equal(new Set(events.filter(event => event.phase === 'compiling' && event.engine === 'godot').map(event => event.sessionId)).size, 2);
    assert.ok(events.filter(event => event.kind === 'position').every(event => event.lineId === 'river'));
    assert.equal(await page.evaluate(id => JSON.parse(localStorage.getItem('vns:preview-settings:' + id) ?? '{}').lineId, fixture.project.id), undefined);
    await line.click();
    const chooseHotspot = async (name: '添加剧情热区' | '编辑剧情热区') => {
      await page.locator('.passage-section').filter({ has: line }).getByRole('button', { name: '模块操作', exact: true }).click();
      await page.getByRole('menu', { name: '模块菜单' }).getByRole('menuitem', { name, exact: true }).click();
    };
    await chooseHotspot('添加剧情热区');
    const interaction = page.locator('.passage-section[data-node-kind="interaction"]');
    await expect(interaction).toHaveCount(1);
    await expect(interaction).toHaveClass(/active/);
    await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
    await expect(interaction).toHaveCount(0);
    await page.locator('.header-actions').getByRole('button', { name: '重做', exact: true }).click();
    await line.click();
    await chooseHotspot('编辑剧情热区');
    await expect(interaction).toHaveCount(1);
    await expect(button('试玩互动')).toBeEnabled();
    const prompt = '雨停了，你想往哪边走？';
    await interaction.locator('.script-module-inline-content textarea').first().fill(prompt);
    const music = page.locator('.text-preview-music [data-preview-bgm]');
    const background = page.getByAltText('互动场景背景');
    await expect(music).toHaveAttribute('aria-label', '试听音乐：雨后');
    await expect(background).toBeVisible();
    await button('编辑舞台').click();
    const reference = page.getByLabel('参考演出', { exact: true });
    await reference.selectOption('');
    await expect(music).toHaveCount(0);
    await expect(background).toHaveCount(0);
    await reference.selectOption(':automatic');
    await expect(music).toHaveCount(1);
    await expect(background).toBeVisible();
    const stage = page.locator('.preview-interaction-stage');
    const object = stage.getByLabel('点击对象', { exact: true });
    const pick = stage.getByRole('button', { name: '点选对象', exact: true });
    const portrait = stage.locator('button.interaction-object');
    await pick.click();
    await expect(portrait).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(object).toHaveValue('');
    await pick.click();
    await portrait.click();
    await expect(object).toHaveValue('stage:actor:heroine');
    const bound = stage.locator('.interaction-hotspot[data-bound="true"]');
    await expect(bound).toHaveCount(1);
    await expect(bound.locator('[data-resize]')).toHaveCount(0);
    await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
    await expect(object).toHaveValue('');
    await page.locator('.header-actions').getByRole('button', { name: '重做', exact: true }).click();
    await expect(object).toHaveValue('stage:actor:heroine');
    await reference.selectOption('');
    await expect(object).toHaveValue(':absent');
    await expect(bound).toHaveCount(0);
    await expect(stage.getByRole('status')).toContainText('不可见');
    await reference.selectOption(':automatic');
    await expect(bound).toHaveCount(1);
    await expect(stage.locator('.interaction-blueprint summary')).toHaveText('点击后执行蓝图');
    await object.scrollIntoViewIfNeeded();
    await shot('interaction-object');
    await button('编辑舞台').click();
    await shot('interaction-author');
    await button('试玩互动').click();
    await status('running');
    await expect(position).toContainText(prompt);
    const report = workspace.getByRole('region', { name: '互动区域状态' });
    await expect(report).toContainText('可点击 2 / 2');
    await expect(report).toContainText('左侧回应');
    await expect(report).toContainText('右侧回应');
    await expect.poll(() => events.filter(event => event.kind === 'position').at(-1)?.variables?.favor).toBe(3);
    await expect(workspace.locator('.play-origin')).toContainText('雨后的街角');
    await shot('interaction-report');
    await button('定位到剧本').first().click();
    await expect(workspace).toHaveCount(0);
    await expect(button('试玩互动')).toBeEnabled();
    await page.keyboard.press('Shift+F5');
    await expect(button('试玩')).toBeVisible();
    await expect.poll(async () => (await fs.readdir(path.join(fixture.profile, 'temp'))).filter(name => name.startsWith('vns-godot-'))).toEqual([]);
    console.log('快捷添加互动、撤销重做、编辑、跳过前文和断点、恢复前段蓝图、主编辑器区域状态与定位通过。');
    await line.click();
    await chooseHotspot('编辑剧情热区');
    const areas = interaction.locator('.choice-editor');
    const left = areas.first(), right = areas.nth(1);
    const target = left.getByLabel('点击后前往', { exact: true });
    const original = await target.inputValue();
    const binding = left.locator('.interaction-blueprint');
    const performance = page.locator('.passage-section[data-node-kind="standalone"]');
    await binding.locator('summary').click();
    await binding.getByLabel('选择互动蓝图').selectOption(graph.id);
    await shot('interaction-blueprint-picker');
    await binding.getByRole('button', { name: '插入蓝图' }).click();
    await expect(binding.locator('summary')).toContainText(graph.name);
    await expect(binding).toContainText('左侧回应');
    await expect(performance).toHaveCount(1);
    const inserted = await target.inputValue();
    assert.notEqual(inserted, original);
    await expect(performance).toHaveAttribute('id', `node-${inserted}`);
    await page.locator('.header-actions').getByRole('button', { name: '撤销', exact: true }).click();
    await expect(performance).toHaveCount(0);
    await expect(target).toHaveValue(original);
    await page.locator('.header-actions').getByRole('button', { name: '重做', exact: true }).click();
    await expect(target).toHaveValue(inserted);
    await binding.scrollIntoViewIfNeeded();
    await shot('interaction-blueprint');
    await binding.getByRole('button', { name: '查看演出' }).click();
    await expect(performance).toHaveClass(/active/);
    await interaction.locator('.passage-header').click();
    await button('试玩互动').click();
    await status('running');
    await expect(report).toContainText('左侧 · 点击演出');
    await expect(report).toContainText('右侧回应');
    await button('停止试玩（Shift+F5）').click();
    await expect(workspace).toHaveCount(0);
    await line.click();
    await chooseHotspot('编辑剧情热区');
    await right.locator('.interaction-blueprint summary').click();
    await right.getByRole('button', { name: '新建并绑定蓝图' }).click();
    const canvas = page.locator('[aria-label="蓝图节点画布"]:visible');
    await expect(canvas).toHaveAttribute('data-graph-id', /.+/);
    const createdGraph = await canvas.getAttribute('data-graph-id');
    assert.ok(createdGraph && createdGraph !== graph.id);
    await expect(page.getByLabel('蓝图资源', { exact: true })).toHaveValue('graph:' + createdGraph);
    await page.locator('[data-workspace-tab="script"]').click();
    await button('模块编辑').click();
    await line.click();
    await chooseHotspot('编辑剧情热区');
    await expect(right.locator('.interaction-blueprint summary')).toContainText('点击右侧');
    await binding.locator('summary').click();
    await binding.getByRole('button', { name: '编辑蓝图' }).click();
    await expect(canvas).toHaveAttribute('data-graph-id', graph.id);
    console.log('互动区域插入蓝图、保留后文、撤销重做、定位演出、试玩新连接与新建和打开蓝图通过。');
    const failure = await page.evaluate(async () => {
      const { project } = await window.studio!.getInitial();
      project.nodes.find(node => node.kind === 'passage')!.lines[1].voiceId = 'missing';
      return window.studio!.preview(project, { mode: 'window' });
    });
    assert.ok(!failure.ok && failure.diagnostics.some(issue => issue.lineId === 'river' && issue.assetId === 'missing'));
    assert.deepEqual(errors, []);
    console.log('编辑器未保存修改、本句起播、断点、单步、继续、暂停、定位、F5、停止、错误定位和会话清理均通过。');
  } catch (error) {
    console.error(events.slice(-7).map(event => [event.kind, event.phase, event.message, event.lineId, event.blueprintDebug?.site?.nodeId]), errors);
    await shot('failure').catch(() => undefined);
    throw error;
  } finally { if (!record.closeObserved) await closeAuthorUiElectron(app, record); }
}

export async function runGodotPreview(selected: GodotPreviewSuite[]) {
  try {
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'TEMP', 'TMP', 'TMPDIR']) {
      process.env[key] = path.join(scratch, key);
      await fs.mkdir(process.env[key]!, { recursive: true });
    }
    for (const name of selected) {
      console.log('Godot 试玩验收：' + name);
      await suites[name]();
    }
  } finally {
    assert.equal(path.dirname(await fs.realpath(output)), parent);
    assert.equal(await fs.realpath(scratch), path.join(output, 'scratch'));
    await fs.rm(scratch, { recursive: true, maxRetries: 6, retryDelay: 200 });
    if (!(await fs.readdir(output)).length) await fs.rmdir(output);
  }
}
