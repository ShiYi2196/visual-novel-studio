import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult, flowRuntimeTraceSource } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = path.resolve('.');
const output = path.join(path.resolve(process.env.VNS_ARTIFACT_ROOT ?? 'artifacts/creator-backlog-2026-12-01/character-appearance'), 'runtime', `run-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}`);
const source = path.join(output, 'source'), game = path.join(output, 'game'), saves = path.join(output, 'saves');
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const raw = createProject('角色表情非发言真机验收'); raw.width = 800; raw.height = 450; raw.playerDefaults = { textSpeed: 0, fullscreen: false, masterVolume: 0 };
const colors: Record<string, [number, number, number]> = { hero_portrait: [190, 50, 70], hero_happy_portrait: [234, 166, 61], hero_listening_portrait: [73, 159, 149], friend_portrait: [71, 107, 184] };
raw.assets.push(...Object.keys(colors).map(id => ({ id, name: id, path: id + '.png', kind: 'image' as const, width: 120, height: 220 })));
raw.characters = [
  { id: 'hero', name: '主角', color: '#ffffff', defaultExpressionId: 'hero_normal', expressions: [{ id: 'hero_normal', name: '平静', assetId: 'hero_portrait' }, { id: 'hero_happy', name: '开心', assetId: 'hero_happy_portrait' }, { id: 'hero_listen', name: '倾听', assetId: 'hero_listening_portrait' }], nonSpeakerAppearance: { mode: 'expression', expressionId: 'hero_listen' } },
  { id: 'friend', name: '朋友', color: '#ffffff', expressions: [{ id: 'friend_normal', name: '平静', assetId: 'friend_portrait' }], nonSpeakerAppearance: { mode: 'color', tint: '#6688aacc', opacity: .4 } },
];
type Show = Extract<StageAction, { kind: 'show' }>;
const show = (characterId: string, expressionId: string): Show => ({ kind: 'show', characterId, expressionId, instanceId: characterId + '_main', x: characterId === 'hero' ? .3 : .7, y: 1, scale: 1, layer: 10, lifetime: 'persistent', transition: 'none' });
const passage = raw.nodes.find(node => node.kind === 'passage')!;
passage.lines = [
  { id: 'hero_first', speakerId: 'hero', text: '主角先说话', actions: [show('hero', 'hero_happy'), show('friend', 'friend_normal')] },
  { id: 'friend_reply', speakerId: 'friend', text: '朋友说话', actions: [] },
  { id: 'narration_all', text: '旁白时全员倾听', actions: [] },
  { id: 'narration_explicit', text: '旁白明确指定主角表情', actions: [show('hero', 'hero_happy')] },
  { id: 'hero_return', speakerId: 'hero', text: '主角恢复剧情表情', actions: [] },
];
const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_click(): renpy.test.testmouse.click_mouse(1, 760, 80)
    def qa_actor_look(tag):
        actor = vn_actor_instances[tag]
        return vn_actor_render_appearance(tag, actor["characterId"], actor["expressionId"])

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ preferences.text_cps = 0
        $ preferences.afm_enable = False
    teardown:
        exit

testcase non_speaker_round_trip:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until "主角先说话"
    assert eval qa_actor_look("vn_instance_hero_main") == ("hero_happy", None, 1.0)
    assert eval qa_actor_look("vn_instance_friend_main") == ("friend_normal", None, 1.0)
    $ hero_display = renpy.display.core.displayable_by_tag("master", "vn_instance_hero_main")
    screenshot "01-speaker.png"
    $ qa_click()
    pause until "朋友说话"
    assert eval qa_actor_look("vn_instance_hero_main") == ("hero_listen", None, 1.0)
    assert eval qa_actor_look("vn_instance_friend_main") == ("friend_normal", None, 1.0)
    assert eval renpy.display.core.displayable_by_tag("master", "vn_instance_hero_main") is hero_display
    $ qa_click()
    pause until "旁白时全员倾听"
    assert eval qa_actor_look("vn_instance_hero_main") == ("hero_listen", None, 1.0)
    assert eval qa_actor_look("vn_instance_friend_main") == ("friend_normal", "#6688aacc", .4)
    screenshot "02-narration.png"
    $ qa_click()
    pause until "旁白明确指定主角表情"
    assert eval qa_actor_look("vn_instance_hero_main") == ("hero_happy", None, 1.0)
    assert eval qa_actor_look("vn_instance_friend_main") == ("friend_normal", "#6688aacc", .4)
    $ qa_click()
    pause until "主角恢复剧情表情"
    assert eval qa_actor_look("vn_instance_hero_main") == ("hero_happy", None, 1.0)
    assert eval qa_actor_look("vn_instance_friend_main") == ("friend_normal", "#6688aacc", .4)
`;
const report: Record<string, unknown> = { status: 'running', output, temporaryPaths: [source, game, saves, path.join(output, 'renpy-saves')] };
let failure: unknown;
try {
  await fs.mkdir(source, { recursive: true }); await isolateRenpySaves(output);
  for (const [id, rgb] of Object.entries(colors)) {
    const png = new PNG({ width: 120, height: 220 });
    const pixel = [...rgb, 255];
    for (let offset = 0; offset < png.data.length; offset += 4) png.data.set(pixel, offset);
    await fs.writeFile(path.join(source, id + '.png'), PNG.sync.write(png));
  }
  const project = projectSchema.parse({ ...raw, schemaVersion: 29 }); await fs.writeFile(path.join(output, 'fixture.vns.json'), JSON.stringify(project, null, 2)); await fs.writeFile(path.join(source, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: true }); assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests); const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 180000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' }, onData: text => process.stdout.write(text) }); await fs.writeFile(path.join(output, 'run.log'), result.log); recordFlowNativeResult(report, tests, result, 1); report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, previousSaves); failure ??= cleanup; }
if (failure) throw failure;
