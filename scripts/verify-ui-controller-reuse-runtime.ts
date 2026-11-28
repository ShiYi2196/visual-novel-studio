import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { projectSchema, type Project } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { createSkin, isolateReuse, reuseActor, reuseLines, reuseObject, reusePackage, reuseRun, skinIds, skinKeys, verifyReadonlySources, verifyReuseConnections, type ReuseSkin } from './lib/ui-controller-reuse-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch, evidenceRoot } = await reuseRun('dual-skin-runtime');
const sdkRoot = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const results: Partial<Record<ReuseSkin, Record<string, unknown>>> = {}, sourceProjects: Project[] = [];
const report: Record<string, unknown> = { suite: 'dual-skin-runtime', sdk: sdkRoot, status: 'running', skins: results };
const restore = await isolateReuse(scratch);
let failure: unknown, phase = '检查已通过的桌面保存件';
const quote = pythonLiteral;
const screenshotNames = ['01-spoken.png', '02-narrated.png', '03-next-speaker.png'];

async function readEditorRun() {
  const selected = process.env.VNS_CONTROLLER_REUSE_EDITOR_RUN; assert.ok(selected, '请设置 VNS_CONTROLLER_REUSE_EDITOR_RUN 为本轮已通过的 dual-skin-editor/run-* 目录，不使用手工接线替代品。');
  const folder = path.resolve(selected), parent = path.join(evidenceRoot, 'dual-skin-editor');
  assert.match(path.relative(parent, folder), /^run-[a-z0-9]+$/i); assert.equal(path.relative(folder, await fs.realpath(folder)), '');
  const evidence = JSON.parse(await fs.readFile(path.join(folder, 'report.json'), 'utf8'));
  assert.equal(evidence.suite, 'dual-skin-editor'); assert.equal(evidence.status, 'passed'); assert.deepEqual(evidence.errors, []);
  assert.equal(evidence.package?.id, reusePackage.id); assert.equal(evidence.package?.version, reusePackage.version); assert.equal(evidence.package?.mediaCount, 0);
  const shared = path.join(folder, 'shared', `${reusePackage.id}-${reusePackage.version}`);
  for (const [file, sha] of [['project.vns.json', evidence.package.sha256], ['extension.vns.json', evidence.package.manifestSha256]]) {
    const target = path.join(shared, file); assert.equal(path.relative(target, await fs.realpath(target)), ''); assert.equal(await uiObjectsDigest(target), sha);
  }
  report.editor = { run: path.relative(evidenceRoot, folder), reportSha256: await uiObjectsDigest(path.join(folder, 'report.json')), packageSha256: evidence.package.sha256 };
  return { folder, evidence };
}

function runtimeTests(project: Project, key: ReuseSkin, destination: string, saves: string) {
  const spec = skinIds(key), other = skinIds(skinKeys.find(item => item !== key)!);
  const widget = (id: string) => quote('vn_component_' + id);
  const rect = (id: string) => { const item = reuseObject(project, id); return [item.x * project.width, item.y * project.height, item.width * project.width, item.height * project.height]; };
  const [first, second, third] = reuseLines;
  return `${flowRuntimeTraceSource(destination)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_reuse_engine
    qa_reuse_engine.safe_mode_checked = True

init python:
    def qa_reuse_rect(identity):
        return [round(vn_ui_layout_observe(identity, field), 4) for field in ("screenX", "screenY", "screenWidth", "screenHeight")]

    def qa_reuse_near(identity, expected):
        return all(abs(actual - target) < 1.5 for actual, target in zip(qa_reuse_rect(identity), expected))

    def qa_reuse_line(line, body, actor):
        words = vns_test_rendered_texts("say")
        what, who = renpy.get_widget("say", "what"), renpy.get_widget("say", "who")
        if vn_current_line != line or words.count(body) != 1 or what is None or what.get_all_text() != body:
            return False
        if actor is None:
            return who is None and ${quote(reuseActor.name)} not in words
        return who is not None and who.get_all_text() == actor and words.count(actor) == 1

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, version=renpy.version_string)
    teardown:
        exit

testcase native_reused_presenter_${key}:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(saves)}))
    assert eval (vns_test_rendered_texts("main_menu").count("仅标题页的文字") == 1 and renpy.get_widget("main_menu", ${widget(spec.guard)}) is not None)
    assert eval (renpy.get_widget("main_menu", ${widget(spec.next)}) is None)
    click id ${widget(spec.start)} pos (0.5, 0.5)
    pause until screen "say"
    pause until eval (vn_current_line == ${quote(first.id)})
    assert eval (qa_reuse_line(${quote(first.id)}, ${quote(first.text)}, ${quote(reuseActor.name)}))
    assert eval (all(renpy.get_widget("say", item) is not None for item in ${quote([spec.background, spec.speaker, spec.dialogue, spec.next, spec.history].map(id => 'vn_component_' + id))}))
    assert eval (all(renpy.get_widget("say", item) is None for item in ${quote([spec.guard, other.background, other.speaker, other.dialogue, other.next].map(id => 'vn_component_' + id))}) and "仅标题页的文字" not in vns_test_rendered_texts("say"))
    assert eval (qa_reuse_near(${quote(spec.background)}, ${quote(rect(spec.background))}) and qa_reuse_near(${quote(spec.speaker)}, ${quote(rect(spec.speaker))}))
    assert eval (qa_reuse_near(${quote(spec.dialogue)}, ${quote(rect(spec.dialogue))}) and qa_reuse_near(${quote(spec.next)}, ${quote(rect(spec.next))}))
    $ qa_trace("spoken", line=vn_current_line, words=vns_test_rendered_texts("say"), body=${quote(spec.dialogue)}, bodyRect=qa_reuse_rect(${quote(spec.dialogue)}), button=${quote(spec.next)}, buttonRect=qa_reuse_rect(${quote(spec.next)}), background=${quote(spec.background)}, backgroundRect=qa_reuse_rect(${quote(spec.background)}))
    screenshot "01-spoken.png"
    click id ${widget(spec.next)} pos (0.5, 0.5)
    pause until eval (vn_current_line == ${quote(second.id)})
    pause .25
    assert eval (qa_reuse_line(${quote(second.id)}, ${quote(second.text)}, None))
    assert eval (${quote(first.text)} not in vns_test_rendered_texts("say") and ${quote(third.text)} not in vns_test_rendered_texts("say"))
    $ qa_trace("narrated", line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot "02-narrated.png"
    click id ${widget(spec.history)} pos (0.5, 0.5)
    pause until screen "history"
    assert eval (vn_current_line == ${quote(second.id)})
    click id "vn_game_menu_return" pos (0.5, 0.5)
    pause until screen "say"
    assert eval (renpy.get_screen("history") is None and qa_reuse_line(${quote(second.id)}, ${quote(second.text)}, None))
    click id ${widget(spec.next)} pos (0.5, 0.5)
    pause until eval (vn_current_line == ${quote(third.id)})
    pause .25
    assert eval (qa_reuse_line(${quote(third.id)}, ${quote(third.text)}, ${quote(reuseActor.name)}))
    assert eval (${quote(second.text)} not in vns_test_rendered_texts("say"))
    $ qa_trace("next", line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot "03-next-speaker.png"
`;
}

async function keepDiagnostics(game: string, destination: string) {
  await preserveRenpyScreenshots(game, path.join(destination, 'screenshots'));
  for (const file of ['log.txt', 'errors.txt', 'traceback.txt', 'test-report.html', 'game/errors.txt', 'game/traceback.txt', 'game/test-report.html']) {
    const bytes = await fs.readFile(path.join(game, file)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (bytes) { const target = path.join(destination, 'diagnostics', file); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.writeFile(target, bytes); }
  }
}

try {
  const { folder, evidence } = await readEditorRun();
  for (const key of skinKeys) {
    phase = skinIds(key).name + '：核对桌面实际保存的工程与真实模板外观';
    const details: Record<string, unknown> = { status: 'running' }; results[key] = details;
    const selection = evidence.skins[key], snapshot = path.join(folder, key + '.vns.json');
    assert.equal(path.relative(snapshot, await fs.realpath(snapshot)), ''); assert.equal(selection.snapshot, path.basename(snapshot));
    assert.equal(await uiObjectsDigest(snapshot), selection.sha256); assert.equal(selection.packageSha256, evidence.package.sha256);
    const project = projectSchema.parse(JSON.parse(await fs.readFile(snapshot, 'utf8'))); sourceProjects.push(project);
    verifyReuseConnections(project, key, selection.owner, true); assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
    const base = path.join(scratch, key), source = path.join(base, 'source'), game = path.join(base, 'game'), saves = path.join(base, 'saves'), destination = path.join(output, key);
    await fs.mkdir(saves, { recursive: true }); await fs.mkdir(destination); await isolateRenpySaves(base);
    const expected = await createSkin(key, root, source); assert.deepEqual(expected.sources, selection.sources); assert.deepEqual(project.assets, expected.project.assets);
    assert.deepEqual(project.nodes, expected.project.nodes); assert.deepEqual(project.ui.components.filter(item => item.id !== selection.owner), expected.project.ui.components);
    const sourceFile = path.join(source, 'project.vns.json'); await saveProject(sourceFile, project);
    const savedSha = await uiObjectsDigest(sourceFile); details.input = { snapshot: selection.snapshot, desktopSha256: selection.sha256, stagingSha256: savedSha, packageSha256: selection.packageSha256 };
    assert.deepEqual(projectSchema.parse(JSON.parse(await fs.readFile(sourceFile, 'utf8'))), project);
    try {
      phase = skinIds(key).name + '：编译并点击真实播放器';
      const built = await buildProject({ project, projectDir: source, sdkRoot, outputDir: game, development: true });
      await fs.writeFile(path.join(destination, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
      await fs.copyFile(path.join(game, 'build-manifest.json'), path.join(destination, 'build-manifest.json'));
      const tests = runtimeTests(project, key, destination, saves);
      await fs.writeFile(path.join(destination, 'testcases.rpy'), tests); await fs.writeFile(path.join(game, 'game', 'testcases.rpy'), tests);
      const result = await runRenpy(sdkRoot, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 130000, env: { RENPY_RENDERER: 'gl2' } });
      await fs.writeFile(path.join(destination, 'runtime.log'), result.log); recordFlowNativeResult(details, tests, result, 1);
      const trace = async (name: string) => JSON.parse(await fs.readFile(path.join(destination, 'traces', name + '.json'), 'utf8')).values;
      const processInfo = await trace('process'); assert.ok(Number.isSafeInteger(processInfo.pid) && processInfo.pid > 0); assert.match(processInfo.version, /8\.5\.3/); assert.equal(path.relative(saves, processInfo.savedir), '');
      details.process = processInfo; const spoken = await trace('spoken'), narrated = await trace('narrated'), next = await trace('next');
      assert.deepEqual([spoken.line, narrated.line, next.line], reuseLines.map(line => line.id)); assert.ok(!narrated.words.includes(reuseActor.name));
      details.spoken = spoken; details.narrated = narrated; details.next = next;
    } finally { await keepDiagnostics(game, destination); }
    const pictures = await Promise.all(screenshotNames.map(async name => {
      const file = await findScreenshot(path.join(destination, 'screenshots'), name); assert.ok(file, name); const bitmap = PNG.sync.read(await fs.readFile(file));
      assert.ok(bitmap.width >= 800 && bitmap.height >= 450); return { name, file: path.relative(output, file), width: bitmap.width, height: bitmap.height, sha256: await uiObjectsDigest(file) };
    }));
    details.screenshots = pictures; assert.equal(new Set(pictures.map(item => item.sha256)).size, pictures.length);
    await verifyReadonlySources(root, key, expected.sources); assert.equal(await uiObjectsDigest(snapshot), selection.sha256); assert.equal(await uiObjectsDigest(sourceFile), savedSha);
    details.status = 'passed'; await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, phase }, null, 2));
  }
  phase = '对照两套真实布局、同一剧本与独立的点击证据';
  const [first, second] = await Promise.all(skinKeys.map(async key => JSON.parse(await fs.readFile(path.join(output, key, 'traces/spoken.json'), 'utf8')).values));
  assert.notEqual(first.body, second.body); assert.notDeepEqual(first.bodyRect, second.bodyRect); assert.notDeepEqual(first.buttonRect, second.buttonRect);
  assert.deepEqual(sourceProjects[0].nodes, sourceProjects[1].nodes); assert.equal(first.line, second.line);
  report.comparison = { sameStory: true, samePackageSha256: evidence.package.sha256, bodyRects: [first.bodyRect, second.bodyRect], buttonRects: [first.buttonRect, second.buttonRect] };
  report.cases = skinKeys.reduce((sum, key) => sum + Number(results[key]!.passedCases), 0);
  report.assertions = skinKeys.reduce((sum, key) => sum + Number(results[key]!.passedAssertions), 0);
} catch (error) { failure = error; }
finally {
  restore();
  try { const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); } catch (error) { report.cleanupError = String(error); failure ??= error; }
  report.status = failure ? 'failed' : 'passed'; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify({ ...report, phase }, null, 2)); console.log(path.join(output, 'report.json'));
}
if (failure) throw failure;
