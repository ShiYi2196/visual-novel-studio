import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { projectSchema, type Project } from '../src/core/model';
import { uiStageDisplayProjectFormat } from '../src/core/project-format';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot } from './lib/text-typography';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { createUiStageDisplayRun, stageDisplayComponent, stageDisplayComponents, stageDisplayQa, writeUiStageDisplayAssets } from './lib/ui-stage-display-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch, evidenceRoot } = await createUiStageDisplayRun('runtime');
const source = path.join(scratch, 'source'), game = path.join(scratch, 'game'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const projectFile = path.join(source, 'project.vns.json');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { suite: 'stage-display-runtime', status: 'running', sdk };
const { first, second, counter, tone, sound, ids, rects, movedX, firstPicture, secondPicture, maskPicture } = stageDisplayQa;
const snapshots = ['01-dialogue-selected.png', '02-custom-selected.png', '03-dialogue-restored.png', '04-dialogue-stage-moved.png', '05-next-dialogue.png', '06-dialogue-stage-hidden.png', '07-dialogue-stage-reshown.png'] as const;
type SnapshotName = typeof snapshots[number];
type Color = readonly [number, number, number];
type Sample = { name: string; position: readonly [number, number]; rgb: Color; present?: boolean };

async function loadSnapshot() {
  assert.equal(process.argv.length, 3, '请传入本轮桌面验收生成的 saved-project.vns.json。');
  const snapshot = path.resolve(process.argv[2]), relative = path.relative(path.join(evidenceRoot, 'editor'), snapshot).split(path.sep).join('/');
  assert.match(relative, /^run-[a-z0-9]+\/saved-project\.vns\.json$/i, '只接受本轮专项桌面保存件。');
  assert.equal(path.relative(snapshot, await fs.realpath(snapshot)), '', '桌面保存件路径不能经过重解析点。');
  const data = await fs.readFile(snapshot, 'utf8'), project = projectSchema.parse(JSON.parse(data));
  assert.equal(project.id, stageDisplayQa.projectId);
  assert.equal(project.schemaVersion, uiStageDisplayProjectFormat);
  assert.equal(project.ui.pages?.say?.stageViewport, undefined);
  const custom = project.ui.customPages.find(page => page.name === stageDisplayQa.customName);
  assert.ok(custom && custom.opening?.presentation === 'page');
  const close = custom.components.find(component => component.kind === 'button'); assert.ok(close);
  const wantRoute = (logic: string, owner: string, fit: 'contain' | 'cover') => {
    const routes = stageDisplayComponent(project, logic).controller?.routes;
    assert.equal(routes?.length, 1); const route = routes?.[0];
    assert.ok(route?.kind === 'stageDisplay');
    const attachment = stageDisplayComponent(project, route.targetId), object = stageDisplayComponent(project, owner);
    assert.ok(object.objectRoot && !object.objectId && !object.parentId && !attachment.parentId);
    assert.equal(attachment.objectId, owner); assert.equal(attachment.kind, 'panel');
    assert.deepEqual(attachment.stageDisplay, { version: 1, fit });
    return route.targetId;
  };
  const say = wantRoute(ids.sayLogic, ids.sayRight, 'contain'), other = wantRoute(ids.customLogic, ids.customLeft, 'cover');
  assert.equal(stageDisplayComponents(project).filter(component => component.stageDisplay).length, 4);
  const digest = await uiObjectsDigest(snapshot);
  report.editorSnapshot = { relative, sha256: digest, say, custom: other };
  return { project, snapshot, digest, customId: custom.id, closeId: close.id };
}

function nativeSource(project: Project, customId: string, closeId: string) {
  const widget = (id: string) => py('vn_component_' + id);
  const start = stageDisplayComponent(project, ids.start);
  const titleCenter = `(${Math.round((start.x + start.width / 2) * project.width)}, ${Math.round((start.y + start.height / 2) * project.height)})`;
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_stage_display_engine
    qa_stage_display_engine.safe_mode_checked = True

init python:
    qa_stage_music_before = None
    qa_stage_music_during = None

    def qa_stage_channel(filename, channel):
        return (renpy.music.get_playing(channel=channel) or "").replace(chr(92), "/").endswith("/" + filename)

    def qa_stage_music_position():
        position = renpy.music.get_pos(channel="music")
        return position if qa_stage_channel(${py(tone.file)}, "music") and position is not None else -1.0

    def qa_stage_dialogue(line, text):
        widget = renpy.get_widget("say", "what")
        return vn_current_line == line and widget is not None and widget.get_all_text() == text and vns_test_rendered_texts("say").count(text) == 1

    def qa_stage_counter():
        return vn_parameter_get(${py(counter.id)})

    def qa_stage_right_left():
        return round(vn_ui_layout_observe(${py(ids.sayRight)}, "screenX"), 3)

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

testcase projected_stage_reuses_one_live_scene_between_independent_receivers:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    click pos ${titleCenter}
    pause until screen "say"
    assert eval (qa_stage_dialogue(${py(first.id)}, ${py(first.text)}) and qa_stage_counter() == 1)
    assert eval (abs(qa_stage_right_left() - ${Math.round(rects.sayRight.x * project.width * 1000) / 1000}) < 2)
    pause until eval (qa_stage_channel(${py(sound.file)}, "sound") and qa_stage_music_position() >= 0)
    assert eval (qa_stage_music_position() >= 0 and qa_stage_channel(${py(sound.file)}, "sound"))
    screenshot ${py(snapshots[0])}
    pause until eval (qa_stage_music_position() > 1.8 and not qa_stage_channel(${py(sound.file)}, "sound"))
    $ qa_stage_music_before = qa_stage_music_position()
    $ qa_trace("say-before", line=vn_current_line, entries=qa_stage_counter(), music=qa_stage_music_before, sound=renpy.music.get_playing(channel="sound"), targetLeft=qa_stage_right_left())
    click id ${widget(ids.open)} pos (0.5, 0.5)
    pause until eval (${py(customId)} in vn_ui_open_pages and renpy.get_widget("vn_blueprint_pages", ${widget(closeId)}) is not None)
    assert eval (vn_current_line == ${py(first.id)} and qa_stage_counter() == 1)
    assert eval (${py(stageDisplayQa.customName)} in vns_test_rendered_texts("vn_blueprint_pages") and ${py(first.text)} not in vns_test_rendered_texts("vn_blueprint_pages"))
    assert eval (qa_stage_music_position() >= qa_stage_music_before - .15 and not qa_stage_channel(${py(sound.file)}, "sound"))
    $ qa_stage_music_during = qa_stage_music_position()
    $ qa_trace("custom", line=vn_current_line, entries=qa_stage_counter(), music=qa_stage_music_during, sound=renpy.music.get_playing(channel="sound"), pages=list(vn_ui_open_pages))
    screenshot ${py(snapshots[1])}
    click id ${widget(closeId)} pos (0.5, 0.5)
    pause until eval (${py(customId)} not in vn_ui_open_pages and qa_stage_dialogue(${py(first.id)}, ${py(first.text)}))
    assert eval (qa_stage_counter() == 1 and qa_stage_music_position() >= qa_stage_music_during - .15)
    assert eval (not qa_stage_channel(${py(sound.file)}, "sound"))
    $ qa_trace("say-restored", line=vn_current_line, entries=qa_stage_counter(), music=qa_stage_music_position(), sound=renpy.music.get_playing(channel="sound"))
    screenshot ${py(snapshots[2])}
    click id ${widget(ids.move)} pos (0.5, 0.5)
    pause until eval abs(qa_stage_right_left() - ${movedX * project.width}) < 2
    assert eval (qa_stage_dialogue(${py(first.id)}, ${py(first.text)}) and qa_stage_counter() == 1)
    $ qa_trace("say-moved", line=vn_current_line, entries=qa_stage_counter(), targetLeft=qa_stage_right_left())
    screenshot ${py(snapshots[3])}
    $ vn_ui_set(${py(ids.sayRight)}, "visible", False)
    pause .15
    assert eval (not vn_ui_get(${py(ids.sayRight)}, "visible") and qa_stage_dialogue(${py(first.id)}, ${py(first.text)}) and qa_stage_counter() == 1)
    screenshot ${py(snapshots[5])}
    $ vn_ui_set(${py(ids.sayRight)}, "visible", True)
    pause .15
    assert eval (vn_ui_get(${py(ids.sayRight)}, "visible") and qa_stage_dialogue(${py(first.id)}, ${py(first.text)}) and qa_stage_counter() == 1)
    screenshot ${py(snapshots[6])}
    click pos (0.94, 0.86)
    pause until eval qa_stage_dialogue(${py(second.id)}, ${py(second.text)})
    assert eval (qa_stage_dialogue(${py(second.id)}, ${py(second.text)}) and qa_stage_counter() == 1)
    assert eval (qa_stage_music_position() >= qa_stage_music_during - .15 and not qa_stage_channel(${py(sound.file)}, "sound"))
    $ qa_trace("next-line", line=vn_current_line, entries=qa_stage_counter(), music=qa_stage_music_position(), targetLeft=qa_stage_right_left())
    screenshot ${py(snapshots[4])}
`;
}

const point = (name: string, x: number, y: number, rgb: Color, present = true): Sample => ({ name, position: [x, y], rgb, present });
const sayPoints = [
  point('活动对白接收区', .82, .31, firstPicture.rgb),
  point('未选对白接收区', .25, .24, firstPicture.rgb, false),
  point('空白对象不接收', .49, .21, firstPicture.rgb, false),
  point('完整显示的留边', .82, .092, firstPicture.rgb, false),
  point('留边使用游戏底色而非调试棋盘', .82, .092, [0, 0, 0]),
  point('外部不泄露原舞台', .96, .40, firstPicture.rgb, false),
  point('前景顺序遮挡舞台', .695, .235, maskPicture.rgb),
];
const samples: Record<SnapshotName, Sample[]> = {
  '01-dialogue-selected.png': sayPoints,
  '02-custom-selected.png': [
    point('独立页面已选接收区', .23, .48, firstPicture.rgb),
    point('填充裁切覆盖左上角', .105, .283, firstPicture.rgb),
    point('未选独立页面接收区', .74, .50, firstPicture.rgb, false),
    point('独立页面遮挡底层其余舞台', .82, .315, firstPicture.rgb, false),
    point('外部不泄露原舞台', .96, .40, firstPicture.rgb, false),
  ],
  '03-dialogue-restored.png': sayPoints,
  '04-dialogue-stage-moved.png': [
    point('显示跟随对象实时移动', .50, .27, firstPicture.rgb),
    point('原位置清除', .84, .31, firstPicture.rgb, false),
    point('移动后仍保持遮挡顺序', .695, .235, maskPicture.rgb),
  ],
  '05-next-dialogue.png': [
    point('新台词更新同一活动接收区', .50, .27, secondPicture.rgb),
    point('已选接收区没有复用上个画面', .50, .27, firstPicture.rgb, false),
    point('未选处没有跳出旧的全屏舞台', .25, .24, secondPicture.rgb, false),
    point('外部不泄露新舞台', .96, .40, secondPicture.rgb, false),
  ],
  '06-dialogue-stage-hidden.png': [
    point('对象隐藏后没有灰色调试棋盘格', .50, .27, [0, 0, 0]),
    point('隐藏对象内无舞台', .50, .27, firstPicture.rgb, false),
    point('隐藏不泄露原始全屏舞台', .96, .40, firstPicture.rgb, false),
    point('隐藏不切换到另一个未接对象', .25, .24, firstPicture.rgb, false),
    point('其他前景组件保持绘制', .695, .235, maskPicture.rgb),
  ],
  '07-dialogue-stage-reshown.png': [
    point('重新显示后恢复同一位置与画面', .50, .27, firstPicture.rgb),
    point('重新显示仍限制在接收对象内', .96, .40, firstPicture.rgb, false),
  ],
};

async function verifyPixels() {
  return Promise.all(snapshots.map(async name => {
    const file = await findScreenshot(path.join(output, 'screenshots'), name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)); assert.ok(bitmap.width >= 800 && bitmap.height >= 450, name);
    const observed = samples[name].map(({ name: sample, position, rgb, present }) => {
      const [horizontal, vertical] = position;
      const offset = (Math.round(vertical * bitmap.height) * bitmap.width + Math.round(horizontal * bitmap.width)) * 4;
      const actual = [...bitmap.data.subarray(offset, offset + 3)];
      const matches = actual.every((channel, index) => Math.abs(channel - rgb[index]) <= 4);
      return { sample, position, expected: rgb, actual, present, ok: matches === present };
    });
    return { file: path.relative(output, file), width: bitmap.width, height: bitmap.height, sha256: await uiObjectsDigest(file), observed };
  }));
}

let failure: unknown;
try {
  for (const directory of [saves, temp]) await fs.mkdir(directory);
  process.env.TEMP = temp; process.env.TMP = temp;
  await isolateRenpySaves(scratch);
  const { project, snapshot, digest, customId, closeId } = await loadSnapshot();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await writeUiStageDisplayAssets(source);
  await saveProject(projectFile, project);
  const original = structuredClone(project), sourceDigest = await uiObjectsDigest(projectFile);
  const native = nativeSource(project, customId, closeId);
  await fs.writeFile(path.join(output, 'testcases.rpy'), native);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(output, 'build-manifest.json'));
  await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), native);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  recordFlowNativeResult(report, native, result, 1);
  const trace = JSON.parse(await fs.readFile(path.join(output, 'traces', 'process.json'), 'utf8')).values as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(trace.pid) && trace.pid > 0);
  assert.equal(path.relative(saves, trace.savedir), ''); assert.match(trace.engine, /8\.5\.3/);
  report.process = trace;
  assert.equal(await uiObjectsDigest(projectFile), sourceDigest);
  assert.equal(await uiObjectsDigest(snapshot), digest);
  assert.deepEqual(project, original);
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const evidenceFailure = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES);
  failure ??= evidenceFailure;
  if (!report.evidenceError) {
    try {
      if (!failure) {
        const pixels = await verifyPixels(); report.pixels = pixels;
        const failed = pixels.flatMap(image => image.observed.filter(sample => !sample.ok).map(sample => ({ image: image.file, ...sample })));
        assert.deepEqual(failed, []);
        report.pixelAssertions = pixels.reduce((total, image) => total + image.observed.length, 0);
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
