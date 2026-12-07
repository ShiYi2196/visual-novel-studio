import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectSchema } from '../src/core/model';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { plainDirectory } from './lib/game-template-files';
import { fixtureList, managedListFixture, writeManagedListAssets } from './lib/managed-lists-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)));
assert.equal(path.relative(root, await fs.realpath('.')), ''); assert.ok(!process.env.VNS_INSTALLED_EXE);
let parent = root;
for (const directory of ['artifacts','list-components-and-templates-2026-12-02','runtime']) { parent = path.join(parent, directory); await fs.mkdir(parent, {recursive:true}); await plainDirectory(parent); }
const output = path.join(parent, 'managed-lists-' + randomUUID()), source = path.join(output,'source'), game = path.join(output,'game'), saves = path.join(output,'saves');
await fs.mkdir(output); await plainDirectory(output);
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), previous = process.env.RENPY_PATH_TO_SAVES;
const project = projectSchema.parse(managedListFixture()), left = fixtureList(project,'gallery_left'), right = fixtureList(project,'gallery_right'), voice = fixtureList(project,'voice_host'), music = fixtureList(project,'music_host');
const cell = (list: typeof left, role: 'image' | 'activate') => list.cells[0].parts[list.slots[role]!], slider = voice.items[0].row!.parts[voice.slots.slider!];
const click = (id: string) => `click id ${py('vn_component_' + id)} pos (0.5, 0.5)`;
const tests = `${flowRuntimeTraceSource(output)}
init python:
    def qa_list_key(): return vn_ui_controller_page_key('ui:main')
    def qa_list_show(part): return vn_managed_list_show(part, qa_list_key())

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.screenshot_directory = 'tests/screenshots'
        $ preferences.transitions = 0
        $ qa_trace('process', pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
    teardown:
        exit

testcase managed_gallery_keeps_each_owner_and_captured_identity:
    pause until screen "main_menu"
    pause until eval qa_list_key() in vn_ui_interface_records
    $ persistent.vn_unlocks = set(['jade'])
    $ renpy.restart_interaction()
    pause until eval qa_list_show(${py(cell(left,'image'))})['image'] == 'jade'
    pause until eval vn_ui_image_get(${py(cell(left,'image'))}, 'imageStatus') == 'loaded'
    $ qa_stale = VnManagedListAction(${py(cell(left,'activate'))}, qa_list_key())
    ${click(left.chrome.nextPage!)}
    pause until eval qa_list_show(${py(cell(left,'image'))})['item'] == 'second'
    assert eval not qa_stale.get_sensitive() and not qa_list_show(${py(cell(left,'activate'))})['enabled']
    assert eval qa_list_show(${py(cell(left,'image'))})['image'] == 'ink' and qa_list_show(${py(cell(right,'image'))})['image'] == 'jade'
    $ qa_stale()
    assert eval not qa_list_show(${py(left.chrome.viewerImage)})['visible']
    screenshot '01-gallery-page-isolation.png'
    ${click(cell(right,'activate'))}
    pause until eval qa_list_show(${py(right.chrome.viewerImage)})['visible']
    assert eval qa_list_show(${py(right.chrome.viewerImage)})['image'] == 'jade' and not qa_list_show(${py(right.chrome.nextImage)})['enabled']
    ${click(right.chrome.zoom!)}
    assert eval qa_list_show(${py(right.chrome.viewerImage)})['zoom']
    screenshot '02-editable-viewer.png'
    ${click(right.chrome.close!)}
    pause until eval not qa_list_show(${py(right.chrome.viewerImage)})['visible']
    assert eval qa_list_show(${py(cell(left,'image'))})['item'] == 'second'
    $ qa_trace('gallery', left=qa_list_show(${py(cell(left,'image'))}), right=qa_list_show(${py(cell(right,'image'))}))

testcase managed_voice_and_music_use_separate_owned_channels:
    pause until screen "main_menu"
    pause until eval qa_list_key() in vn_ui_interface_records
    $ qa_slider = vn_ui_control_event_key(${py(slider)}, qa_list_key())
    assert eval qa_slider[0] == 'managedSlider' and qa_slider[1] == qa_list_key() and qa_slider[3] == 'first'
    $ vn_ui_control_bar_changed(${py(slider)}, .36, page_key=qa_slider)
    assert eval abs(vn_preference_get('characterVolume', 'lin') - .36) < .015 and abs(vn_preference_get('characterVolume', 'yu') - 1.0) < .015
    ${click(voice.items[0].row!.parts[voice.slots.activate!])}
    pause until eval renpy.music.get_playing(channel='vn_list_voice') == 'assets/tone.wav'
    $ vn_ui_control_bar_changed(${py(slider)}, .61, page_key=qa_slider)
    assert eval abs(renpy.audio.audio.get_channel('vn_list_voice').get_context().secondary_volume - .61) < .015
    $ vn_preference_set('characterVolume', .82, 'yu', refresh=False)
    assert eval abs(renpy.audio.audio.get_channel('vn_list_voice').get_context().secondary_volume - .61) < .015
    $ renpy.music.play('assets/bed.wav', channel='music', loop=True)
    pause until eval renpy.music.get_playing(channel='music') == 'assets/bed.wav'
    ${click(cell(music,'activate'))}
    pause until eval renpy.music.get_playing(channel='music') == 'assets/tone.wav'
    assert eval vn_managed_list_audio['music']['owner'] == 'music_host' and vn_managed_list_audio['music']['before']['path'] == 'assets/bed.wav'
    ${click(music.chrome.stop!)}
    pause until eval 'music' not in vn_managed_list_audio and 'bed.wav' in (renpy.music.get_playing(channel='music') or '')
    assert eval 'bed.wav' in (renpy.music.get_playing(channel='music') or '')
    ${click(cell(music,'activate'))}
    pause until eval 'music' in vn_managed_list_audio
    $ qa_stale_stop = VnManagedListAction(${py(music.chrome.stop)}, qa_list_key())
    $ renpy.music.play('assets/tone.wav', channel='music', loop=True)
    $ qa_replacement_serial = vn_ui_page_audio_serial()
    $ qa_stale_stop()
    assert eval vn_ui_page_audio_serial() == qa_replacement_serial
    $ vn_ui_set('voice_host', 'active', False)
    pause until eval 'vn_list_voice' not in vn_managed_list_audio
    $ vn_ui_set('voice_host', 'active', True)
    $ vn_ui_control_bar_changed(${py(slider)}, .97, page_key=qa_slider)
    assert eval abs(vn_preference_get('characterVolume', 'lin') - .61) < .015
    screenshot '03-player-volume.png'
    $ qa_trace('voice', gain=vn_preference_get('characterVolume', 'lin'), remaining=list(vn_managed_list_audio.keys()))

testcase closed_page_rejects_the_previous_slider_and_button:
    pause until screen "main_menu"
    pause until eval qa_list_key() in vn_ui_interface_records
    $ qa_old_slider = vn_ui_control_event_key(${py(slider)}, qa_list_key())
    $ qa_old_button = VnManagedListAction(${py(voice.items[0].row!.parts[voice.slots.activate!])}, qa_list_key())
    $ qa_gain = vn_preference_get('characterVolume','lin')
    ${click('open_system_menu')}
    pause until screen "preferences"
    assert eval not qa_old_button.get_sensitive() and not vn_ui_control_output_current(${py(slider)}, qa_old_slider)
    $ vn_ui_control_bar_changed(${py(slider)}, .13 if qa_gain > .5 else .77, page_key=qa_old_slider)
    $ qa_old_button()
    assert eval vn_preference_get('characterVolume','lin') == qa_gain and 'vn_list_voice' not in vn_managed_list_audio
    $ qa_trace('oldOwner', key=str(qa_old_slider[1]), gain=qa_gain)
`;
const report: Record<string,unknown> = { suite:'managed-lists', status:'running', sdk };
let failure: unknown;
try {
  await fs.mkdir(saves); await isolateRenpySaves(output); await writeManagedListAssets(source);
  await fs.writeFile(path.join(source,'project.vns.json'), JSON.stringify(project)); await fs.writeFile(path.join(output,'testcases.rpy'), tests);
  const build = await buildProject({project, projectDir:source, sdkRoot:sdk, outputDir:game, development:true});
  await fs.writeFile(path.join(output,'build.log'), build.log + '\n' + JSON.stringify(build.diagnostics,null,2)); assert.ok(build.ok, build.log + JSON.stringify(build.diagnostics));
  await fs.writeFile(path.join(game,'game','testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test','--report-detailed'], {savedir:saves, timeoutMs:130000, env:{ RENPY_RENDERER:'gl2' }});
  await fs.writeFile(path.join(output,'runtime.log'), result.log); recordFlowNativeResult(report, tests, result, 3);
  const processTrace = JSON.parse(await fs.readFile(path.join(output,'traces','process.json'),'utf8')).values;
  assert.match(processTrace.engine,/8\.5\.3/); assert.equal(path.relative(saves,processTrace.savedir),''); report.process = processTrace; report.status = 'passed';
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally { const cleanupError = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanupError; }
if (failure) throw failure;
