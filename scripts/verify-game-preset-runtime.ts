import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { gamePresetCall } from '../src/core/game-presets';
import { newNode, projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { investigationPackage, investigationPageId, investigationPresetId } from './lib/tide-archive-investigation';

const input = process.argv[2] ?? process.env.VNS_GAME_PRESET_PROJECT;
assert.ok(input, '请传入本轮玩法预设桌面验收保存的 saved-project.vns.json。');
const parent = path.resolve('artifacts/game-preset-editor-2026-11-27'), requested = path.resolve(input);
const desktopSnapshot = /^run-[a-z0-9-]+\/saved-project\.vns\.json$/i;
assert.match(path.relative(parent, requested).replaceAll('\\', '/'), desktopSnapshot, '只读取本轮桌面验收的合成工程。');
const sourceFile = await fs.realpath(requested);
assert.match(path.relative(await fs.realpath(parent), sourceFile).replaceAll('\\', '/'), desktopSnapshot);
const bytes = await fs.readFile(sourceFile), project = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
const quote = JSON.stringify, variable = 'recorded_clue', first = '钥匙上留着南塔的沙粒。', preserved = '这是调查前已写下的旁证。';
const title = '雨后的栈桥', point = '螺旋刻纹的钥匙';
const successLine = '调查员收起了线索。', cancelLine = '调查员空手离开。';
const northLine = '线索指向南塔，调查员改变了路线。', otherLine = '记录与南塔无关，调查员仍沿旧路前行。';
assert.equal(project.name, '礁岸调查验收');
assert.deepEqual(project.assets, []);
const record = project.extensions?.installed.find(item => item.id === investigationPackage.id); assert.ok(record);
const page = project.ui.customPages.find(item => item.id === record.idMap[investigationPageId]); assert.ok(page);
const original = project.gamePresets?.find(item => item.id === record.idMap[investigationPresetId]);
const baseline = record.resources.find(item => item.kind === 'gamePreset' && item.projectId === original?.id);
assert.ok(original && baseline?.kind === 'gamePreset');
assert.deepEqual(original, baseline.baseline);
const call = project.nodes.find(item => item.kind === 'minigame' && item.name === '调查信号室');
assert.ok(call?.kind === 'minigame' && call.template === 'preset');
const resolved = gamePresetCall(project, call);
assert.equal(resolved.preset.name, '栈桥的回声');
assert.equal(resolved.preset.inputs?.heading, original.inputs?.heading);
assert.notEqual(resolved.preset.id, original.id);
assert.deepEqual(call.presetInputs, { heading: title });
assert.equal(resolved.inputs.heading, title);
assert.equal(resolved.inputs.first_point, point);
assert.equal(resolved.inputs.first_clue, first);
assert.equal(typeof resolved.inputs.second_clue, 'string');
assert.equal(typeof resolved.inputs.second_point, 'string');
assert.deepEqual(resolved.outputs.map(({ id, variable: output }) => [id, output.id]), [['clue', variable]]);

const success = project.nodes.find(item => item.id === call.success);
const cancel = project.nodes.find(item => item.id === call.cancel);
assert.ok(success?.kind === 'passage' && cancel?.kind === 'passage');
assert.equal(success.lines[0]?.text, successLine);
assert.equal(cancel.lines[0]?.text, cancelLine);
const route = newNode('condition', call.sceneId, variable), north = newNode('passage', call.sceneId), other = newNode('passage', call.sceneId);
assert.ok(route.kind === 'condition' && north.kind === 'passage' && other.kind === 'passage');
route.condition = { kind: 'compare', variableId: variable, operator: 'eq', value: first };
route.yes = north.id; route.no = other.id;
north.lines[0].text = northLine; other.lines[0].text = otherLine;
north.next = other.next = success.next; success.next = route.id;
project.nodes.push(route, north, other);
assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);

const target = (suffix: string) => {
  const id = record.idMap[`${investigationPageId}/control/tide_${suffix}`];
  assert.ok(page.components.some(item => item.id === id && item.kind === 'button'), suffix);
  return quote(`vn_component_${id}`);
};
const pageId = quote(page.id), rendered = 'vns_test_rendered_texts("vn_blueprint_pages")';
const clue = `vn_parameter_get(${quote(variable)})`;
const closed = `vn_ui_page_token(${pageId}) is None and not any(record["page"] == ${pageId} for record in vn_ui_interface_records.values())`;
const runtimeParent = path.join(parent, 'runtime');
await fs.mkdir(runtimeParent, { recursive: true });
const output = await fs.mkdtemp(path.join(runtimeParent, 'run-')), source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = process.env.VNS_RENPY_SDK ?? path.resolve('resources/runtime'), previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', sourceFile, sha256: createHash('sha256').update(bytes).digest('hex'), sdk, project: project.id, preset: resolved.preset.id, page: page.id, condition: route.id };
const start = `
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until "灯塔的门开着。"`;
const open = `    advance until eval (${pageId} in vn_ui_open_pages)
    pause until eval (${quote(title)} in ${rendered})`;
const tests = `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
testsuite global:
    before testcase:
        $ _test.timeout = 24
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase edited_investigation_changes_story:${start}
    assert eval qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${quote(saves.replaceAll('\\', '/'))})
${open}
    assert eval (${quote(point)} in ${rendered} and ${quote(resolved.inputs.second_point)} in ${rendered} and ${quote(original.inputs?.heading ?? '')} not in ${rendered})
    assert eval (${clue} == "" and vn_ui_page_input(${pageId}, "heading") == ${quote(title)})
    $ qa_trace("player-investigation", inputs=vn_ui_page_sessions[${pageId}]["inputs"], rendered=${rendered})
    screenshot "01-player-investigation.png"
    click id ${target('first')} pos (0.5, 0.5)
    pause until ${quote(successLine)}
    assert eval (${clue} == ${quote(first)} and vn_minigame_result == "success" and vn_ui_last_page_completion["reason"] == "completed")
    assert eval (${closed})
    advance until ${quote(northLine)}
    assert eval vn_current_node == ${quote(north.id)}
    $ qa_trace("first-result", clue=${clue}, route=vn_current_node)
    screenshot "02-first-result-changes-story.png"
    advance until screen "main_menu"

testcase other_investigation_point:${start}
${open}
    click id ${target('second')} pos (0.5, 0.5)
    pause until ${quote(successLine)}
    assert eval (${clue} == ${quote(resolved.inputs.second_clue)} and vn_minigame_result == "success" and ${closed})
    advance until ${quote(otherLine)}
    assert eval vn_current_node == ${quote(other.id)}
    $ qa_trace("second-result", clue=${clue}, route=vn_current_node)
    screenshot "03-second-result-other-route.png"
    advance until screen "main_menu"

testcase cancel_preserves_previous_result:${start}
    $ vn_parameter_set(${quote(variable)}, ${quote(preserved)})
${open}
    assert eval ${clue} == ${quote(preserved)}
    click id ${target('cancel')} pos (0.5, 0.5)
    pause until ${quote(cancelLine)}
    assert eval (vn_current_node == ${quote(cancel.id)} and vn_minigame_result == "cancel" and vn_ui_last_page_completion["reason"] == "cancelled")
    assert eval (${clue} == ${quote(preserved)} and vn_ui_last_page_completion["outputs"] == {"clue": ${quote(resolved.outputs[0].fallback)}} and ${closed})
    $ qa_trace("cancel-result", clue=${clue}, route=vn_current_node, reason=vn_ui_last_page_completion["reason"])
    screenshot "04-cancel-preserves-previous-result.png"
    advance until screen "main_menu"
`;
let failure: unknown;
try {
  await fs.mkdir(source);
  await fs.writeFile(path.join(output, 'source-project.vns.json'), bytes);
  await fs.writeFile(path.join(output, 'condition-fixture.vns.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await isolateRenpySaves(output);
  const build = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(build, null, 2)); assert.ok(build.ok, JSON.stringify(build.diagnostics));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180_000,
    env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log); recordFlowNativeResult(report, tests, result, 3); report.status = 'passed';
} catch (reason) { failure = reason; report.status = 'failed'; report.error = String(reason); }
finally { const cleanupError = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanupError; }
if (failure) throw failure;
