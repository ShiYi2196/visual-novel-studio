import assert from 'node:assert/strict';
import { defaultPageParts } from './lib/default-page-parts';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { connectPageToButton, createCustomUiPage } from '../src/core/game-flow';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { requireProjectFormat, uiStageDisplayProjectFormat } from '../src/core/project-format';
import { silentUiSounds } from '../src/core/ui-button-behavior-state';
import { createUiEventGraph, ensureUiClickEvent } from '../src/core/ui-logic';
import { addUiObjectStageDisplay } from '../src/core/ui-objects';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot } from './lib/text-typography';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { createUiStageDisplayRun, stageDisplayQa, writeUiStageDisplayAssets } from './lib/ui-stage-display-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createUiStageDisplayRun('runtime');
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const { firstPicture: cyan, secondPicture: orange } = stageDisplayQa;
const report: Record<string, unknown> = { suite: 'stage-display-page-session-runtime', status: 'running', sdk };
const ids = { start: 'qa_lease_start', fromTitle: 'qa_lease_from_title', fromStory: 'qa_lease_from_story', play: 'qa_lease_play', host: 'qa_lease_host', logic: 'qa_lease_logic' };
const line = { id: 'qa_lease_story_line', text: '剧情舞台没有页面接收端。' };
const captures = ['01-page-fresh.png', '02-page-playing.png', '03-title-restored.png', '04-page-reopened.png', '05-story-without-receiver.png', '06-story-page-receiver.png', '07-story-fallback-restored.png'] as const;

function fixture() {
  const project = createProject('标题演出接收会话验收');
  project.id = 'qa_ui_stage_display_lease';
  project.playerDefaults = { textSpeed: 0, fullscreen: false, windowSize: '1280x720' };
  project.ui.pages = { main: { layout: 'custom', backgroundOpacity: 0 }, say: { showQuickMenu: false } };
  project.assets = [cyan, orange].map(picture => ({ id: picture.id, name: picture.file, kind: 'image', path: `assets/${picture.file}`, width: 256, height: 144 }));
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines = [{ ...line, actions: [{ kind: 'background', assetId: orange.id, transition: 'none' }] }];
  const button = (id: string, page: UiComponent['page'], text: string, x: number, y: number, action?: UiComponent['action']): UiComponent => ({
    id, page, kind: 'button', name: text, text, x, y, width: .22, height: .10, action, ...silentUiSounds,
  });
  project.ui.components = [
    button(ids.fromTitle, 'main', '打开页面演出', .16, .13),
    button(ids.start, 'main', '进入剧情', .54, .13, 'start'),
    button(ids.fromStory, 'say', '打开同一演出页', .54, .55),
  ];
  const custom = createCustomUiPage(project, '独立页面演出');
  custom.opening = { presentation: 'page', input: 'block', wait: false };
  custom.background = '#101a27';
  const { closeInput, closeObject } = defaultPageParts(custom);
  closeObject.x = .62; closeObject.y = .82;
  const addObject = (id: string, x: number, y: number, width: number, height: number): UiComponent => ({ id, page: 'custom', kind: 'panel', objectRoot: true, name: id, text: '', x, y, width, height });
  const owner = addObject(ids.logic, .04, .06, .12, .09);
  custom.components.push(owner, addObject(ids.host, .20, .36, .31, .33), button(ids.play, 'custom', '在本页显示青色背景', .62, .40));
  const attachment = addUiObjectStageDisplay(project, custom.id, ids.host);
  owner.controller = { version: 1, routes: [{ kind: 'stageDisplay', targetId: attachment.id }] };
  connectPageToButton(project, custom.id, 'ui:main', ids.fromTitle, 'replace', false, true);
  connectPageToButton(project, custom.id, 'ui:say', ids.fromStory, 'replace', false, true);
  const graph = createUiEventGraph(project, custom.id, '本页画面');
  const click = ensureUiClickEvent(project, graph, ids.play, custom.id);
  const show = blueprintNodeDefaults('showBackground');
  show.properties = { assetId: cyan.id };
  graph.nodes.push(show);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, click.id, 'exec', show.id, 'exec_in'), undefined);
  requireProjectFormat(project, uiStageDisplayProjectFormat);
  return { project: projectSchema.parse(project), pageId: custom.id, closeId: closeInput.id, target: attachment.id };
}

function nativeSource({ pageId, closeId, target }: ReturnType<typeof fixture>) {
  const widget = (id: string) => py('vn_component_' + id);
  return `${flowRuntimeTraceSource(output)}
init -999 python:
    import renpy as qa_stage_lease_engine
    qa_stage_lease_engine.safe_mode_checked = True

init python:
    def qa_stage_lease_open():
        return ${py(pageId)} in vn_ui_open_pages and renpy.get_widget("vn_blueprint_pages", ${widget(closeId)}) is not None

    def qa_stage_lease_surface():
        return renpy.get_widget("vn_blueprint_pages", ${py('vn_stage_display_' + target)}) is not None

testsuite global:
    before testcase:
        $ _test.timeout = 22
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase isolated_page_stage_does_not_leak_and_story_fallback_recovers:
    pause until screen "main_menu"
    assert eval (vn_current_node is None and qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    click id ${widget(ids.fromTitle)} pos (0.5, 0.5)
    pause until eval qa_stage_lease_open()
    assert eval (vn_current_node is None and not qa_stage_lease_surface())
    $ qa_stage_first_lease = vn_ui_page_sessions[${py(pageId)}]["token"]
    screenshot ${py(captures[0])}
    click id ${widget(ids.play)} pos (0.5, 0.5)
    pause until eval qa_stage_lease_surface()
    assert eval (vn_current_node is None and vn_ui_page_sessions[${py(pageId)}]["token"] == qa_stage_first_lease)
    screenshot ${py(captures[1])}
    click id ${widget(closeId)} pos (0.5, 0.5)
    pause until eval (${py(pageId)} not in vn_ui_open_pages and renpy.get_screen("main_menu") is not None)
    assert eval (vn_current_node is None and not qa_stage_lease_surface())
    screenshot ${py(captures[2])}
    click id ${widget(ids.fromTitle)} pos (0.5, 0.5)
    pause until eval qa_stage_lease_open()
    assert eval (vn_current_node is None and not qa_stage_lease_surface() and vn_ui_page_sessions[${py(pageId)}]["token"] != qa_stage_first_lease)
    screenshot ${py(captures[3])}
    click id ${widget(closeId)} pos (0.5, 0.5)
    pause until eval (${py(pageId)} not in vn_ui_open_pages and renpy.get_screen("main_menu") is not None)
    click id ${widget(ids.start)} pos (0.5, 0.5)
    pause until screen "say"
    assert eval (vn_current_line == ${py(line.id)} and not qa_stage_lease_surface())
    screenshot ${py(captures[4])}
    click id ${widget(ids.fromStory)} pos (0.5, 0.5)
    pause until eval (qa_stage_lease_open() and qa_stage_lease_surface())
    assert eval (vn_current_line == ${py(line.id)} and qa_stage_lease_surface())
    screenshot ${py(captures[5])}
    click id ${widget(closeId)} pos (0.5, 0.5)
    pause until eval (${py(pageId)} not in vn_ui_open_pages and renpy.get_screen("say") is not None)
    assert eval (vn_current_line == ${py(line.id)} and not qa_stage_lease_surface())
    screenshot ${py(captures[6])}
`;
}

type Color = readonly [number, number, number];
type Probe = readonly [number, number, Color, boolean];
const probes: readonly Probe[][] = [
  [[.35, .50, cyan.rgb, false], [.78, .61, cyan.rgb, false]],
  [[.35, .50, cyan.rgb, true], [.78, .61, cyan.rgb, false]],
  [[.35, .50, cyan.rgb, false], [.78, .61, cyan.rgb, false]],
  [[.35, .50, cyan.rgb, false], [.78, .61, cyan.rgb, false]],
  [[.35, .50, orange.rgb, true], [.78, .38, orange.rgb, true]],
  [[.35, .50, orange.rgb, true], [.35, .50, cyan.rgb, false], [.78, .38, orange.rgb, false]],
  [[.35, .50, orange.rgb, true], [.78, .38, orange.rgb, true]],
];

async function pixels() {
  return Promise.all(captures.map(async (name, index) => {
    const file = await findScreenshot(path.join(output, 'screenshots'), name);
    assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file));
    assert.ok(bitmap.width >= 800 && bitmap.height >= 450, name);
    const details = probes[index].map(([x, y, rgb, present]) => {
      const offset = (Math.round(y * bitmap.height) * bitmap.width + Math.round(x * bitmap.width)) * 4;
      const actual = [...bitmap.data.subarray(offset, offset + 3)];
      return { x, y, rgb, actual, present, ok: actual.every((channel, channelIndex) => Math.abs(channel - rgb[channelIndex]) <= 4) === present };
    });
    return { file: path.relative(output, file), sha256: await uiObjectsDigest(file), details };
  }));
}

let failure: unknown;
try {
  for (const directory of [saves, temp]) await fs.mkdir(directory);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const authored = fixture(), { project } = authored;
  const projectFile = path.join(source, 'project.vns.json');
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await writeUiStageDisplayAssets(source);
  await saveProject(projectFile, project);
  const sourceDigest = await uiObjectsDigest(projectFile);
  report.fixture = { pageId: authored.pageId, target: authored.target, sha256: sourceDigest };
  const native = nativeSource(authored);
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, native, result, 1);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces', 'process.json'), 'utf8')).values as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(trace.pid) && trace.pid > 0);
  assert.equal(path.relative(saves, trace.savedir), ''); assert.match(trace.engine, /8\.5\.3/);
  report.process = trace;
  assert.equal(await uiObjectsDigest(projectFile), sourceDigest);
} catch (error) { failure = error; report.status = 'failed'; }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const preservationFailure = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES);
  failure ??= preservationFailure;
  if (!report.evidenceError) {
    try {
      if (!failure) {
        const checked = await pixels(); report.pixels = checked;
        assert.deepEqual(checked.flatMap(image => image.details.filter(probe => !probe.ok).map(probe => ({ image: image.file, ...probe }))), []);
        report.pixelAssertions = checked.reduce((total, image) => total + image.details.length, 0);
      }
    } catch (error) { failure ??= error; }
    try {
      const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.scratchCleanup = cleanup;
      assert.deepEqual(cleanup.errors, []);
    } catch (error) { report.scratchCleanupError = String(error); failure ??= error; }
  }
  report.status = failure ? 'failed' : 'passed';
  if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}
if (failure) throw failure;
