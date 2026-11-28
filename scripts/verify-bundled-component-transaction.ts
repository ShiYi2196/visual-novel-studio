import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { behaviorScriptPins, compileBehaviorScript } from '../src/core/behavior-script';
import { effectiveUiComponents, projectSchema, type Project } from '../src/core/model';
import { uiBehaviorPageDispatch } from '../src/core/ui-behavior-dispatch';
import { insertUiObject } from '../src/core/ui-objects';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { blueprintNativeCase, blueprintShots, checkBlueprintEvidence, deriveBlueprintProbe } from './lib/bundled-component-graph-probe';
import { confirmObjects, digest, inside, isolate, newRun, projectFile, readProject, regular, stageSnapshotAssets, verifySources, type DesktopSkin, type Fingerprints } from './lib/bundled-components-fixture';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { templateFixtureDirectory } from './lib/retired-template-fixtures';
import { findScreenshot } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const run = await newRun('runtime'), sdk = path.resolve(process.env.VNS_RENPY_SDK ?? inside(run.root, 'resources/runtime'));
const source = inside(run.scratch, 'source'), game = inside(run.scratch, 'game'), saves = inside(run.scratch, 'saves'), evidence = inside(run.output, 'neutral-transaction');
const initial = ['等候署名', '泊位乙', '校对栏只读'], accepted = ['行舟', '渡口的灯亮了。', initial[2]], attempted = ['未提交的发言人', '未提交的台词', '不应改写的校对文字'];
const speakerParameter = 'qa_bundle_transaction_speaker', lockedParameter = 'qa_bundle_transaction_lock', graphId = 'qa_bundle_transaction_present';
const script = `function present(speaker: component, dialogue: component, locked: component): void {
  if (getText(speaker) === ${JSON.stringify(initial[0])}) {
    setText(speaker, ${JSON.stringify(accepted[0])});
    setText(dialogue, ${JSON.stringify(accepted[1])});
  } else {
    setText(speaker, ${JSON.stringify(attempted[0])});
    setText(dialogue, ${JSON.stringify(attempted[1])});
    setText(locked, ${JSON.stringify(attempted[2])});
  }
}`;
type DesktopMounts = { host: string; other: string; ids: string[]; scriptId: string; text: string; otherText: string };
type Probe = { graph: string; owner: string; instance: string; button: string; targets: string[] };
type State = { values: string[]; words: string[][]; variables: string[]; overrides: (string | null)[]; rects: number[][] };
const shots = ['01-before.png', '02-committed.png', '03-rejected.png'];

function derive(project: Project, saved: DesktopMounts): Probe {
  assert.ok(saved && saved.ids.length === 2 && new Set(saved.ids).size === 2);
  const parts = effectiveUiComponents(project.ui).filter(item => item.page === 'main'), find = (id: string) => { const part = parts.find(item => item.id === id); assert.ok(part, id); return part; };
  const original = project.blueprints.find(graph => graph.id === saved.scriptId); assert.ok(original?.script && original.componentDefinition);
  const owners = [find(saved.host), find(saved.other)], receivers = [find(saved.text), find(saved.otherText)];
  assert.notEqual(receivers[0].id, receivers[1].id); assert.notEqual(owners[0].id, owners[1].id);
  const mounts = owners.map((owner, index) => {
    assert.ok(owner.objectRoot && receivers[index].kind === 'text' && receivers[index].objectId === owner.id);
    const instance = owner.scriptBehaviors?.find(item => item.id === saved.ids[index]); assert.ok(instance?.definition && instance.graphId === original.id && instance.event === 'show');
    assert.deepEqual(instance.inputs.target, { source: 'component', componentId: receivers[index].id }); return instance;
  });
  assert.deepEqual(mounts[1].inputs.caption, { source: 'constant', value: initial[1] });
  assert.ok(!project.blueprints.some(graph => graph.id === graphId));
  for (const [id, name, value] of [[speakerParameter, '验收发言人', initial[0]], [lockedParameter, '验收校对栏', initial[2]]]) {
    assert.ok(!project.variables.some(variable => variable.id === id)); project.variables.push({ id, name, type: 'string', initial: value, persistent: false });
  }
  for (const [index, owner] of owners.entries()) {
    delete owner.parentId; delete owner.layout;
    Object.assign(owner, { x: index ? .51 : .04, y: .025, width: .45, height: .115, layer: 200 });
    const receiver = receivers[index]; assert.ok(!receiver.binding && !receiver.propertyControls?.text);
    receiver.style = { ...receiver.style, fontSize: 36, align: 'left', textColor: '#ffffff', background: '#253341' };
  }
  receivers[0].propertyControls = { ...receivers[0].propertyControls, text: { mode: 'sync', parameterId: speakerParameter } };
  const lockRoot = insertUiObject(project, 'ui:main', 'text', { name: '校对栏', text: '', x: .04, y: .24, width: .23, height: .08, layer: 200, style: { fontSize: 23, textColor: '#ffffff' }, propertyControls: { text: { mode: 'follow', parameterId: lockedParameter } } });
  const triggerRoot = insertUiObject(project, 'ui:main', 'button', { name: '逐句呈现按钮', text: '呈现下一句', action: undefined, x: .04, y: .41, width: .24, height: .10, layer: 200 });
  const peers = effectiveUiComponents(project.ui).filter(part => part.page === 'main');
  const button = peers.find(part => part.objectId === triggerRoot.id && part.kind === 'button'), locked = peers.find(part => part.objectId === lockRoot.id && part.kind === 'text');
  assert.ok(button && !button.action && locked?.propertyControls?.text?.mode === 'follow');
  project.blueprints.push({ ...structuredClone(original), id: graphId, name: '实机双目标对白', script: { ...original.script, source: script }, ...behaviorScriptPins(compileBehaviorScript(script)), componentDefinition: { version: 1, targets: { speaker: 'text', dialogue: 'text', locked: 'text' } } });
  const [mount] = mounts, targets = [saved.text, saved.otherText, locked.id];
  Object.assign(mount, { graphId, event: 'click', sourceId: button.id });
  mount.inputs = Object.fromEntries(['speaker', 'dialogue', 'locked'].map((field, index) => [field, { source: 'component' as const, componentId: targets[index] }]));
  const dispatch = uiBehaviorPageDispatch(project, peers); assert.deepEqual(dispatch.problems, []);
  assert.deepEqual(dispatch.entries.get('click:' + button.id)?.map(entry => [entry.host.id, entry.behavior.id, entry.graph.id]), [[saved.host, mount.id, graphId]]);
  return { graph: graphId, owner: saved.host, instance: mount.id, button: button.id, targets };
}

function testcase(probe: Probe) {
  const widget = py('vn_component_' + probe.button), instance = py([probe.owner, probe.instance]);
  return `${flowRuntimeTraceSource(evidence)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_tx_engine
    qa_tx_engine.safe_mode_checked = True

init 999 python:
    qa_tx_events = []
    qa_tx_active = None
    qa_tx_targets = ${py(probe.targets)}
    qa_tx_public = ${py({ speaker: probe.targets[0], dialogue: probe.targets[1], locked: probe.targets[2] })}
    qa_tx_execute_impl = vn_script_execute
    qa_tx_group_impl = vn_ui_set_script_targets
    qa_tx_commit_impl = vn_ui_property_commit

    def qa_tx_execute(graph_id, arguments, component_instance=None):
        global qa_tx_active
        if graph_id != ${py(probe.graph)}: return qa_tx_execute_impl(graph_id, arguments, component_instance)
        assert qa_tx_active is None and list(component_instance) == ${instance} and arguments == qa_tx_public
        ordinal = len(qa_tx_events)
        record = dict(instance=list(component_instance), page=vn_bp_task.get('page'), token=vn_bp_task.get('pageToken'), commits=0, groups=[], error=None)
        qa_tx_events.append(record)
        qa_tx_active = record
        try:
            return qa_tx_execute_impl(graph_id, arguments, component_instance)
        except Exception as error:
            message = str(error)
            if ordinal != 1 or not message.startswith('函数“present”') or '单向跟随参数' not in message: raise
            record['error'] = message
        finally:
            qa_tx_active = None
            qa_trace('events', events=qa_tx_events)

    def qa_tx_group(writes, public_targets, require_target):
        if qa_tx_active is not None: qa_tx_active['groups'].append([list(row) for row in writes])
        return qa_tx_group_impl(writes, public_targets, require_target)

    def qa_tx_commit(*args, **kwargs):
        if qa_tx_active is not None: qa_tx_active['commits'] += 1
        return qa_tx_commit_impl(*args, **kwargs)

    vn_script_execute, vn_ui_set_script_targets, vn_ui_property_commit = qa_tx_execute, qa_tx_group, qa_tx_commit

    def qa_tx_words(identity):
        widget = renpy.get_widget('main_menu', 'vn_component_' + identity)
        words = []
        if widget is not None:
            def collect(displayable):
                if isinstance(displayable, renpy.text.text.Text): words.append(displayable.get_all_text())
            widget.visit_all(collect)
        return words

    def qa_tx_state():
        return dict(values=[vn_ui_get(identity, 'text') for identity in qa_tx_targets], words=[qa_tx_words(identity) for identity in qa_tx_targets],
            variables=[vn_parameter_get(identity) for identity in ${py([speakerParameter, lockedParameter])}], overrides=[vn_ui_overrides.get(identity, {}).get('text') for identity in qa_tx_targets],
            rects=[[vn_ui_layout_observe(identity, prop) for prop in ('screenX', 'screenY', 'screenWidth', 'screenHeight')] for identity in qa_tx_targets])

    def qa_tx_visible(wanted):
        visible = vns_test_rendered_texts('main_menu')
        return all(qa_tx_words(identity).count(text) == 1 and visible.count(text) == 1 for identity, text in zip(qa_tx_targets, wanted))

testsuite global:
    before testcase:
        $ _test.timeout = 35
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = 'tests/screenshots'
        $ preferences.transitions = 0
        $ preferences.text_cps = 0
        $ qa_trace('process', pid=qa_trace_os.getpid(), savedir=config.savedir, appdata=qa_trace_os.environ.get('APPDATA'), save_root=qa_trace_os.environ.get('RENPY_PATH_TO_SAVES'), version=renpy.version_string)
    teardown:
        exit

testcase neutral_script_transaction_real_button:
    pause until screen "main_menu"
    move pos (4, 4)
    pause until eval (qa_tx_visible(${py(initial)}))
    assert eval (renpy.get_widget('main_menu', ${widget}) is not None and len(qa_tx_events) == 0)
    assert eval (qa_tx_state()['values'] == ${py(initial)} and vn_ui_property_control(qa_tx_targets[0], 'text')['mode'] == 'sync' and vn_ui_property_control(qa_tx_targets[2], 'text')['mode'] == 'follow')
    $ qa_trace('before', **qa_tx_state())
    screenshot ${py(shots[0])}
    click id ${widget} pos (.5, .5)
    move pos (4, 4)
    pause until eval (len(qa_tx_events) == 1 and qa_tx_visible(${py(accepted)}))
    assert eval (qa_tx_events[0]['error'] is None and qa_tx_events[0]['commits'] == 1 and qa_tx_events[0]['page'] == 'ui:main' and qa_tx_events[0]['token'] is not None)
    assert eval (qa_tx_state()['values'] == ${py(accepted)} and qa_tx_state()['variables'] == ${py([accepted[0], initial[2]])} and qa_tx_state()['overrides'] == ${py([null, accepted[1], null])})
    $ qa_trace('committed', **qa_tx_state())
    screenshot ${py(shots[1])}
    click id ${widget} pos (.5, .5)
    move pos (4, 4)
    pause until eval (len(qa_tx_events) == 2)
    assert eval (qa_tx_events[1]['error'] is not None and qa_tx_events[1]['commits'] == 0 and qa_tx_events[1]['token'] == qa_tx_events[0]['token'] and qa_tx_events[1]['instance'] == qa_tx_events[0]['instance'])
    assert eval (qa_tx_visible(${py(accepted)}) and not any(text in vns_test_rendered_texts('main_menu') for text in ${py(attempted)}))
    assert eval (qa_tx_state()['values'] == ${py(accepted)} and qa_tx_state()['variables'] == ${py([accepted[0], initial[2]])} and qa_tx_state()['overrides'] == ${py([null, accepted[1], null])})
    $ qa_trace('rejected', **qa_tx_state())
    screenshot ${py(shots[2])}
`;
}

async function pixelChanges(project: Project, rects: number[][], images: string[]) {
  const captures = await Promise.all(images.map(async name => { const file = await findScreenshot(inside(evidence, 'screenshots'), name); assert.ok(file, name); return { file: path.relative(run.output, file), sha256: await digest(file), png: PNG.sync.read(await fs.readFile(file)) }; }));
  const frames = captures.map(item => item.png), [before] = frames;
  assert.ok(before.width >= 800 && before.height >= 450); for (const image of frames.slice(1)) assert.deepEqual([image.width, image.height], [before.width, before.height]);
  const regions = rects.slice(0, 2).map(([left, top, width, height]) => {
    const x1 = Math.ceil(left * before.width / project.width), x2 = Math.floor((left + width) * before.width / project.width);
    const y1 = Math.ceil(top * before.height / project.height), y2 = Math.floor((top + height) * before.height / project.height);
    assert.ok(x1 >= 0 && y1 >= 0 && x2 <= before.width && y2 <= before.height && x2 - x1 > 100 && y2 - y1 > 20);
    const changes = frames.slice(1).map((frame, index) => {
      let significant = 0, different = 0;
      for (let row = y1; row < y2; row++) for (let column = x1; column < x2; column++) {
        const offset = (row * before.width + column) * 4, previous = frames[index];
        const delta = Math.max(...[0, 1, 2].map(channel => Math.abs(previous.data[offset + channel] - frame.data[offset + channel])));
        if (delta > 16) significant++; if (delta) different++;
      }
      return { significant, different };
    });
    return { rect: [x1, y1, x2, y2], changes };
  });
  assert.ok(regions[0].rect[2] < regions[1].rect[0], '两处像素证据不得重叠。');
  return { width: before.width, height: before.height, images: captures.map(({ file, sha256 }) => ({ file, sha256 })), regions };
}

async function pixels(project: Project, rects: number[][]) {
  const comparisons = await pixelChanges(project, rects, shots);
  const regions = comparisons.regions.map(({ rect, changes: [committed, rejected] }) => {
    assert.ok(committed.significant > 40, `成功后文字区域像素没有明显变化：${committed.significant}`); assert.equal(rejected.different, 0, '被拒绝后同一文字区域的像素必须完全一致。');
    return { rect, committedPixels: committed.significant, rejectedPixels: rejected.different };
  });
  return { ...comparisons, regions };
}

async function blueprintPixels(project: Project, rects: number[][]) {
  const comparisons = await pixelChanges(project, rects, blueprintShots);
  comparisons.regions.forEach(({ changes }, target) => changes.forEach((change, click) => {
    if (click === target) assert.ok(change.significant > 40, `点击第 ${click + 1} 个按钮，接线文字应发生可见变化。`);
    else assert.equal(change.different, 0, `点击第 ${click + 1} 个按钮，未接线文字区域应逐像素保持原样。`);
  }));
  return comparisons;
}

const native: Record<string, unknown> = {}, report: Record<string, unknown> = { suite: 'bundled-component-transaction', status: 'running', sdk, native };
let failure: unknown, isolation: Awaited<ReturnType<typeof isolate>> | undefined, fingerprints: Fingerprints | undefined, immutable: { file: string; sha256: string } | undefined, phase = '核对真实桌面保存件';
try {
  isolation = await isolate(run.scratch); await fs.mkdir(evidence); await fs.mkdir(source); await fs.mkdir(saves); const saveRoot = await isolateRenpySaves(run.scratch);
  const requested = process.env.VNS_BUNDLED_COMPONENTS_EDITOR_RUN; assert.ok(requested, '请设置 VNS_BUNDLED_COMPONENTS_EDITOR_RUN 为本轮已通过的 editor/run-*。');
  const folder = path.resolve(requested); assert.match(path.relative(inside(run.evidence, 'editor'), folder), /^run-[a-z0-9]+$/i); assert.equal(path.relative(folder, await fs.realpath(folder)), '');
  const editorFile = await regular(inside(folder, 'report.json')), editor = JSON.parse(await fs.readFile(editorFile, 'utf8'));
  assert.equal(editor.suite, 'bundled-components-editor'); assert.equal(editor.status, 'passed'); assert.deepEqual(editor.errors, []);
  const sourcesFile = await regular(inside(folder, 'sources.json')); assert.equal(await digest(sourcesFile), editor.sourcesSha256);
  fingerprints = JSON.parse(await fs.readFile(sourcesFile, 'utf8')) as Fingerprints; await verifySources(run.root, fingerprints);
  const snapshot = editor.snapshots['studio-neutral'] as DesktopSkin, official = templateFixtureDirectory(run.root, 'studio-neutral');
  assert.equal(snapshot.template, 'studio-neutral'); assert.equal(snapshot.project, 'studio-neutral.vns.json'); assert.equal(await digest(await regular(inside(official, projectFile))), snapshot.sourceSha256);
  const file = await regular(inside(folder, snapshot.project)); assert.equal(await digest(file), snapshot.sha256); immutable = { file, sha256: snapshot.sha256 };
  const local = inside(source, projectFile); await fs.copyFile(file, local, fs.constants.COPYFILE_EXCL); assert.equal(await digest(local), snapshot.sha256);
  const project = await readProject(local); confirmObjects(project); await stageSnapshotAssets(official, project, source);
  const probe = derive(project, editor.observations.instances), blueprint = deriveBlueprintProbe(project, editor.observations.instances); projectSchema.parse(project); await fs.writeFile(local, JSON.stringify(project, null, 2));
  report.inputs = { desktop: file, desktopSha256: snapshot.sha256, desktopReportSha256: await digest(editorFile), officialSha256: snapshot.sourceSha256, verifiedSourcesSha256: editor.sourcesSha256, derivedSha256: await digest(local), probe, script, blueprint };
  phase = '编译隔离副本并真实点击'; const tests = testcase(probe) + blueprintNativeCase(blueprint); await fs.writeFile(inside(evidence, 'testcases.rpy'), tests);
  let playError: unknown;
  try {
    const built = await buildProject({ project: await readProject(local), projectDir: source, outputDir: game, sdkRoot: sdk, spineRuntimeDir: inside(run.root, 'resources/spine'), development: true });
    await fs.writeFile(inside(evidence, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
    await fs.writeFile(inside(game, 'game/testcases.rpy'), tests);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 150000, env: { RENPY_RENDERER: 'gl2' } });
    await fs.writeFile(inside(evidence, 'runtime.log'), result.log); recordFlowNativeResult(native, tests, result, 2);
  } catch (error) { playError = error; }
  const preservation = await finishFlowNativeVerification(evidence, game, native, isolation.env.RENPY_PATH_TO_SAVES, { cleanup: false }); if (playError || preservation) throw playError ?? preservation;
  phase = '比对两个用例六帧的状态和像素';
  const trace = async (name: string) => JSON.parse(await fs.readFile(await regular(inside(evidence, 'traces', name + '.json')), 'utf8')).values;
  const processInfo = await trace('process'); assert.ok(Number.isSafeInteger(processInfo.pid) && processInfo.pid > 0); assert.match(processInfo.version, /8\.5\.3/);
  for (const [actual, expected] of [[processInfo.savedir, saves], [processInfo.appdata, isolation.env.APPDATA], [processInfo.save_root, saveRoot]]) assert.equal(path.relative(expected, actual), '');
  assert.throws(() => process.kill(processInfo.pid, 0), (error: NodeJS.ErrnoException) => error.code === 'ESRCH', '本次记录的游戏进程必须已经退出。'); report.process = { ...processInfo, exited: true };
  const { events } = await trace('events'); assert.equal(events.length, 2);
  for (const [index, entry] of events.entries()) {
    assert.deepEqual(entry.instance, [probe.owner, probe.instance]); assert.equal(entry.page, 'ui:main'); assert.notEqual(entry.token, null); assert.equal(entry.token, events[0].token);
    const writes = (index ? attempted : accepted.slice(0, 2)).map((value, field) => [probe.targets[field], 'text', value]); assert.deepEqual(entry.groups, [writes]); assert.equal(entry.commits, index ? 0 : 1);
    if (index) assert.match(entry.error, /单向跟随参数/); else assert.equal(entry.error, null);
  }
  const [before, committed, rejected] = await Promise.all(['before', 'committed', 'rejected'].map(trace)) as State[];
  assert.deepEqual(before.values, initial); assert.deepEqual(committed.values, accepted); assert.deepEqual(committed, rejected);
  assert.deepEqual(before.variables, [initial[0], initial[2]]); assert.deepEqual(committed.overrides, [null, accepted[1], null]); assert.deepEqual(committed.variables, [accepted[0], initial[2]]);
  for (const frame of [before, committed, rejected]) frame.words.forEach((words, index) => assert.equal(words.filter(text => text === frame.values[index]).length, 1));
  report.events = events; report.states = { before, committed, rejected }; report.pixels = await pixels(project, committed.rects);
  const blueprintEvidence = checkBlueprintEvidence(blueprint, await trace('graph-events'), await Promise.all(['graph-before', 'graph-first', 'graph-second'].map(trace)));
  report.blueprint = { ...blueprintEvidence, pixels: await blueprintPixels(project, blueprintEvidence.states.before.rects) };
} catch (error) { failure = error; }
finally {
  isolation?.restore();
  try { if (immutable) { assert.equal(await digest(await regular(immutable.file)), immutable.sha256); report.desktopUnchanged = true; } if (fingerprints) { await verifySources(run.root, fingerprints); report.officialSourcesUnchanged = true; } } catch (error) { failure ??= error; report.inputIntegrityError = String(error); }
  try { if (native.evidenceError) throw Error('原生证据未保存完整，本次隔离副本已保留。'); const cleanup = await cleanVerificationDirectories(run.output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); } catch (error) { failure ??= error; report.cleanupError = String(error); }
  report.status = failure ? 'failed' : 'passed'; report.phase = phase; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(inside(run.output, 'report.json'), JSON.stringify(report, null, 2)); console.log(inside(run.output, 'report.json'));
}
if (failure) throw failure;
