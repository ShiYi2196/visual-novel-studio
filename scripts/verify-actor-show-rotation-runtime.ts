import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { actorShowRotationFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { textCommandAction } from '../src/core/text-script';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

process.env.VNS_ARTIFACT_ROOT ??= 'artifacts/parameter-value-editing-2026-12-01';
const output = flowRuntimeOutput('actor-show-rotation'), source = path.join(output, 'source'), game = path.join(output, 'game');
const sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk', previousSaves = process.env.RENPY_PATH_TO_SAVES;
const project = createProject('角色显示旋转原生验收');
project.width = 800;
project.height = 450;
project.playerDefaults = { fullscreen: false, textSpeed: 0 };
project.assets = [{ id: 'portrait', kind: 'image', name: '测试立绘', path: 'portrait.png', width: 60, height: 120 }];
const face = { id: 'normal', name: '普通', assetId: 'portrait' };
project.characters = [
  { id: 'legacy', name: '旧角色', color: '#ffffff', expressions: [{ ...face, id: 'legacy_normal' }] },
  { id: 'hero', name: '新角色', color: '#ffffff', expressions: [face], actorTransitions: { enter: { mode: 'none', duration: 0 }, expression: { mode: 'dissolve', duration: .25 } },
    actorMotions: [{ id: 'tilt', name: '抬头', phase: 'enter', duration: .25, amount: 1, curves: { rotation: [{ at: 0, value: 10, easing: 'linear' }, { at: 1, value: 15, easing: 'linear' }] } }] },
];
type Show = Extract<StageAction, { kind: 'show' }>;
const show: Show = { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .64, y: .68, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' };
const rotated = textCommandAction(project, '@显示角色：角色=新角色，表情=普通，显示范围=持续显示，变换={"横向位置":0.64,"纵向位置":0.68,"旋转":-32}', true);
assert.ok(rotated?.kind === 'show');
const legacy: Show = { ...show, characterId: 'legacy', expressionId: 'legacy_normal', x: .28, rotation: 35 };
const named: Show = { ...show, rotation: 25, actorMotion: { id: 'tilt' } };
const moving = { ...legacy, transition: 'move', duration: .3, rotation: -50 } as const;
const graph = blueprintFromPerformance(project, [{ ...show, characterId: '', expressionId: '', rotation: 30 }]);
const showNode = graph.nodes.find(node => node.type === 'showCharacter')!, angle = blueprintNodeDefaults('literal');
angle.properties.value = 63;
angle.pins[0].dataType = 'number';
graph.nodes.push(angle);
assert.equal(connectBlueprintPins(graph, angle.id, 'value', showNode.id, 'rotation'), undefined);
project.blueprints.push(graph);
const passage = project.nodes.find(node => node.kind === 'passage')!;
project.entryId = passage.id;
passage.lines = [
  { id: 'first', text: 'First rotations.', actions: [legacy, named] },
  { id: 'same', text: 'Same rotations.', actions: [named] },
  { id: 'changed', text: 'Different rotations.', actions: [moving, rotated] },
  { id: 'blueprint', text: 'Blueprint rotation.', speakerId: 'hero', actions: [{ kind: 'blueprint', blueprintId: graph.id }] },
  { id: 'legacy_default', text: 'Legacy zero.', actions: [{ ...legacy, rotation: undefined }] },
];
const valid = projectSchema.parse(withAuthorWorkflowFormat(project));
assert.equal(valid.schemaVersion, actorShowRotationFormat);
const expected = Object.fromEntries(passage.lines.map(line => {
  const preview = linePreviewSnapshot(valid, { nodeId: passage.id, lineId: line.id });
  return [line.id, { hero: preview.after.actors.get('hero')?.rotation, legacy: preview.after.actors.get('legacy')?.rotation }];
}));
assert.deepEqual(expected, { first: { hero: 40, legacy: 35 }, same: { hero: 40, legacy: 35 }, changed: { hero: -32, legacy: -50 }, blueprint: { hero: 63, legacy: -50 }, legacy_default: { hero: 63, legacy: 0 } });

const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_actor(character):
        return renpy.display.core.displayable_by_tag("master", "vn_actor_" + character)
    def qa_cached_angle(character):
        return vn_actor_instances["vn_actor_" + character]["pose"][3]
    def qa_angle(character):
        tag = "vn_actor_" + character
        return vn_actor_departure_pose(qa_actor(character), vn_actor_instances[tag])[3]
    def qa_next():
        renpy.test.testmouse.click_mouse(1, 760, 88)

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 2
        $ preferences.afm_enable = False
    teardown:
        exit

testcase show_rotation_roundtrip:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until "First rotations."
    $ qa_first = qa_actor("hero")
    assert eval qa_cached_angle("legacy") == ${expected.first.legacy} and qa_cached_angle("hero") == 25
    assert eval abs(qa_angle("hero") - ${expected.first.hero}) < .01 and abs(qa_angle("legacy") - ${expected.first.legacy}) < .01
    screenshot "01-direct-and-named.png"
    $ qa_next()
    pause until "Same rotations."
    assert eval qa_actor("hero") is qa_first and abs(qa_angle("hero") - ${expected.same.hero}) < .01
    run FileSave("qa_show_rotation", confirm=False, slot=True)
    assert eval renpy.can_load("qa_show_rotation")
    $ qa_next()
    pause until "Different rotations."
    assert eval qa_actor("hero") is not qa_first and abs(qa_angle("hero") - (${expected.changed.hero})) < .01
    assert eval abs(qa_angle("legacy") - (${expected.changed.legacy})) < .01
    $ qa_trace("changed", hero=qa_angle("hero"), legacy=qa_angle("legacy"))
    screenshot "02-different-angles.png"
    run FileLoad("qa_show_rotation", confirm=False, slot=True)
    pause until "Same rotations."
    assert eval abs(qa_angle("hero") - ${expected.same.hero}) < .01 and abs(qa_angle("legacy") - ${expected.same.legacy}) < .01
    screenshot "03-loaded.png"
    $ qa_next()
    pause until "Different rotations."
    $ qa_next()
    pause until "Blueprint rotation."
    assert eval abs(qa_angle("hero") - ${expected.blueprint.hero}) < .01 and abs(qa_angle("legacy") - (${expected.blueprint.legacy})) < .01
    screenshot "04-blueprint.png"
    run Rollback() until "Different rotations."
    assert eval abs(qa_angle("hero") - (${expected.changed.hero})) < .01 and abs(qa_angle("legacy") - (${expected.changed.legacy})) < .01
    $ qa_next()
    pause until "Blueprint rotation."
    $ qa_next()
    pause until "Legacy zero."
    assert eval abs(qa_angle("legacy") - ${expected.legacy_default.legacy}) < .01 and abs(qa_angle("hero") - ${expected.legacy_default.hero}) < .01
`;

const report: Record<string, unknown> = { status: 'running', output, expected };
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true });
  await isolateRenpySaves(output);
  const png = new PNG({ width: 60, height: 120 });
  for (let row = 0; row < png.height; row++) for (let column = 0; column < png.width; column++) {
    png.data.set(row < 24 || column < 12 ? [240, 188, 40, 255] : [47, 186, 136, 255], (row * png.width + column) * 4);
  }
  await fs.writeFile(path.join(source, 'portrait.png'), PNG.sync.write(png));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project: valid, projectDir: source, outputDir: game, sdkRoot: sdk, development: true });
  await fs.writeFile(path.join(output, 'build.json'), JSON.stringify(built, null, 2));
  assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.copyFile(path.join(game, 'game/story.rpy'), path.join(output, 'generated-story.rpy'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 90000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'run.log'), result.log);
  recordFlowNativeResult(report, tests, result, 1);
  report.status = 'passed';
} catch (error) {
  failure = error;
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack : String(error);
} finally {
  const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves);
  failure ??= cleanup;
}
if (failure) throw failure;
