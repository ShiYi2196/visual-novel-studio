import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Project, UiComponent } from '../src/core/model';
import { storyMenuEntries } from '../src/core/story-menu';
import { parseProject } from '../src/desktop/project-store';
import { TemplateLibrary } from '../src/desktop/template-library';
import { buildProject, runRenpy } from '../src/runtime/service';
import { isolateRenpySaves } from './lib/renpy-saves';
import { writeTestTone } from './lib/test-tone';

const suiteRoot = path.resolve('artifacts/ui-button-sounds-2026-11-20');
const output = path.resolve(process.env.VNS_ARTIFACT_ROOT || path.join(suiteRoot, `native-${randomUUID().slice(0, 8)}`));
assert.equal(path.dirname(output), suiteRoot, 'Choose a new run directory directly inside the button sound evidence folder.');
const sdk = path.resolve('resources/runtime');
const q = JSON.stringify;
const pyId = (id: string) => q(`vn_component_${id}`);

// Observe the real Ren'Py channel at the point files enter the queue. get_playing alone
// cannot distinguish one click from two consecutive starts of the same sound.
function suite(project: Project, tests: string) {
  return `init -999 python:
    import renpy as _qa_engine
    _qa_engine.safe_mode_checked = True

init 999 python:
    import renpy.audio.audio as _qa_audio
    qa_channel = _qa_audio.get_channel("vn_ui_feedback")
    qa_enqueued = []
    qa_original_enqueue = qa_channel.enqueue
    def qa_enqueue(filenames, *args, **kwargs):
        result = qa_original_enqueue(filenames, *args, **kwargs)
        if not kwargs.get("loop_only", False):
            qa_enqueued.extend(filenames)
        return result
    qa_channel.enqueue = qa_enqueue

    def qa_expect(expected):
        got = list(qa_enqueued)
        if got != expected:
            raise AssertionError("Expected UI audio %r; actually enqueued %r" % (expected, got))
        return True

    def qa_clear():
        renpy.music.stop(channel="vn_ui_feedback", fadeout=0)
        qa_enqueued.clear()

    def qa_playing():
        return renpy.music.get_playing(channel="vn_ui_feedback") or ""

testsuite global:
    before testcase:
        $ _test.timeout = 12.0
        $ _test.transition_timeout = .04
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.set_mute("music", True)
        $ preferences.set_mute("sfx", False)
        $ preferences.transitions = 0
        $ persistent.vn_seen_nodes = ${q(project.nodes.map(node => node.id))}
        pause until screen "main_menu"
        move pos (2, 2)
        pause .12
        $ qa_clear()
    teardown:
        exit

${tests.trim()}\n`;
}

const quiet = `    pause .16
    assert eval qa_expect([]) and not qa_playing()`;
const blankCases = `testcase blank_native_menu_starts_silent:
    move id "vn_main_preferences"
${quiet}
    click id "vn_main_preferences"
    pause until screen "preferences"
${quiet}`;

function templateCases(project: Project) {
  const entry = storyMenuEntries(project, 'flowchart')[0].id;
  const visit = (button: string, screen: string) => `    move id ${pyId(button)} pos (.5, .5)
${quiet}
    click id ${pyId(button)} pos (.5, .5)
    pause until screen ${q(screen)}
${quiet}`;
  return `testcase fresh_template_title_tabs_return_and_map_start_silent:
${visit('ai_title_gallery', 'gallery')}
${visit('ai_gallery_soundroom', 'music_room')}
${visit('ai_musicroom_buttonback', 'main_menu')}
${visit('ai_title_plotmap', 'flowchart')}
    move id ${pyId(`ai_flowchart_items_${entry}`)} pos (.5, .5)
${quiet}
    click id ${pyId(`ai_flowchart_items_${entry}`)} pos (.5, .5)
${quiet}`;
}

const pairs = ['work', 'page', 'own'] as const;
type Sound = typeof pairs[number];
const assetId = (pair: Sound, trigger: 'hover' | 'click') => `qa_${pair}_${trigger}`;
const tonePath = (id: string) => `assets/qa-feedback/${id}.wav`;
const soundFields = (pair: Sound) => ({ hoverSoundId: assetId(pair, 'hover'), clickSoundId: assetId(pair, 'click') });
async function authoredProject(template: Project, assets: string) {
  const project = structuredClone(template);
  Object.assign(project.ui, soundFields('work'));
  await fs.mkdir(path.join(assets, 'assets/qa-feedback'), { recursive: true });
  let frequency = 330;
  for (const pair of pairs) for (const trigger of ['hover', 'click'] as const) {
    const id = assetId(pair, trigger), relative = tonePath(id);
    project.assets.push({ id, kind: 'audio', category: 'sound', name: id, path: relative });
    await writeTestTone(path.join(assets, relative), 2, frequency += 55);
  }
  const addPage = (id: string, appearance: { hoverSoundId?: string; clickSoundId?: string }, rows: [string, Partial<UiComponent>][]) => {
    project.ui.customPages.push({ id, name: id, modal: true, background: '#233133', appearance, components: rows.map(([key, extra], i) => ({
      id: key, page: 'custom', kind: 'button', text: key, x: .30, y: .18 + i * .18, width: .40, height: .11, ...extra,
    })) });
  };
  addPage('qa_work', {}, [['qa_work_button', { action: 'transitions' }]]);
  addPage('qa_page', soundFields('page'), [['qa_inherit', { action: 'transitions' }], ['qa_explicit', { ...soundFields('own'), action: 'transitions' }], ['qa_muted', { hoverSoundId: null, clickSoundId: null, action: 'transitions' }]]);
  addPage('qa_silent_page', { hoverSoundId: '', clickSoundId: '' }, [['qa_page_muted', { action: 'transitions' }]]);
  const voice = 'qa_voice_line';
  project.assets.push({ id: voice, kind: 'audio', category: 'voice', name: '测试语音', path: `assets/qa-feedback/${voice}.wav` });
  await writeTestTone(path.join(assets, `assets/qa-feedback/${voice}.wav`), 2, 615);
  project.ui.components = project.ui.components.filter(item => item.page !== 'voiceCollection');
  const voicePage = (project.ui.pages ??= {}).voiceCollection ??= {};
  Object.assign(voicePage, { layout: 'custom', appearance: { ...voicePage.appearance, ...soundFields('page') } });
  for (const [id, custom] of [['qa_voice_custom', true], ['qa_voice_plain', false]] as const) {
    project.ui.components.push({ id: `${id}_items`, kind: 'voiceCollection', page: 'voiceCollection', text: '', x: .08, y: custom ? .14 : .63, width: .84, height: .20,
      ...(custom ? soundFields('own') : { hoverSoundId: null, clickSoundId: null }),
      list: { assetIds: [voice], showVoiceControls: false, itemHeight: 72, ...(custom ? { voiceSingleLine: true } : {}) },
    });
  }
  const map = project.ui.components.find(item => item.id === 'ai_flowchart_items')!;
  const inheritedMap = { ...structuredClone(map), id: 'qa_inherited_map', name: '继承页面音效', visibleWhen: { kind: 'compare' as const, variableId: 'qa_page_map', operator: 'eq' as const, value: true } };
  delete inheritedMap.clickSoundId; delete inheritedMap.hoverSoundId;
  project.variables.push({ id: 'qa_page_map', name: '显示继承音效的流程图', type: 'boolean', initial: false, persistent: false });
  project.ui.components.push(inheritedMap);
  const mapPage = (project.ui.pages ??= {}).flowchart ??= {};
  mapPage.appearance = { ...mapPage.appearance, ...soundFields('page') };
  map.visibleWhen = { kind: 'compare', variableId: 'qa_page_map', operator: 'eq', value: false };
  Object.assign(map, soundFields('own'));
  const oldTitle = project.ui.components.find(item => item.id === 'ai_title_plotmap')!;
  Object.assign(oldTitle, { clickSoundId: null, hoverSoundId: null });
  const saved = parseProject(JSON.parse(JSON.stringify(project))).project;
  assert.equal(saved.schemaVersion, 1, 'Legacy fixture must use the released project format.');
  return saved;
}

function legacyCases(project: Project) {
  const open = (id: string) => `    run Function(vn_ui_open_page, ${q(id)})
    pause until eval ${q(id)} in vn_ui_open_pages
    move pos (2, 2)
    pause .12
    $ qa_clear()`;
  const close = (id: string) => `    run Function(vn_ui_close_page, ${q(id)}, "")
    pause until eval ${q(id)} not in vn_ui_open_pages`;
  const visit = (button: string, screen: string) => `    move id ${pyId(button)} pos (.5, .5)
    click id ${pyId(button)} pos (.5, .5)
    pause until screen ${q(screen)}`;
  const returnFromMap = `    if eval not main_menu:
        run MainMenu(confirm=False, save=False)
    elif screen "flowchart":
        click id "vn_component_ai_flowchart_back" pos (.5, .5)
    pause until screen "main_menu"`;
  const check = (widget: string, pair?: Sound, keyboard = false) => {
    const hover = pair ? [tonePath(assetId(pair, 'hover'))] : [], click = pair ? [tonePath(assetId(pair, 'click'))] : [];
    return `    move pos (2, 2)
    pause .08
    $ qa_clear()
    move id ${pyId(widget)} pos (.5, .5)
    pause .15
    assert eval qa_expect(${q(hover)}) and qa_playing() == ${q(hover[0] ?? '')}
    $ qa_clear()
    ${keyboard ? 'keysym "K_RETURN" id' : 'click id'} ${pyId(widget)} pos (.5, .5)
    pause .15
    assert eval qa_expect(${q(click)}) and qa_playing() == ${q(click[0] ?? '')}`;
  };
  const entry = storyMenuEntries(project, 'flowchart')[0].id;
  return `testcase legacy_work_page_control_and_silence:
${open('qa_work')}
${check('qa_work_button', 'work')}
${close('qa_work')}
${open('qa_page')}
${check('qa_inherit', 'page')}
${check('qa_explicit', 'own', true)}
${check('qa_muted')}
    $ vn_ui_set("qa_inherit", "hoverSound", "")
    $ vn_ui_set("qa_inherit", "clickSound", "")
${check('qa_inherit')}
    $ vn_ui_reset("qa_inherit")
${check('qa_inherit', 'page')}
${close('qa_page')}
${open('qa_silent_page')}
${check('qa_page_muted')}
${close('qa_silent_page')}

testcase legacy_cancel_and_flow_item:
${open('qa_page')}
    move id "vn_component_qa_explicit" pos (.5, .5)
    pause .12
    $ qa_clear()
    $ renpy.test.testmouse.press_mouse(1)
    move pos (2, 2)
    $ renpy.test.testmouse.release_mouse(1)
${quiet}
${close('qa_page')}
${visit('ai_title_plotmap', 'flowchart')}
${check(`ai_flowchart_items_${entry}`, 'own')}
${returnFromMap}

testcase legacy_flow_item_inherits_page_sounds:
    $ vn_parameter_set("qa_page_map", True)
${visit('ai_title_plotmap', 'flowchart')}
${check(`qa_inherited_map_${entry}`, 'page')}
${returnFromMap}

testcase custom_and_plain_voice_items_respect_own_sound_and_silence:
    $ persistent.vn_unlocks = ["qa_voice_line"]
    $ persistent.vn_favorite_voices = []
${visit('ai_title_gallery', 'gallery')}
${visit('ai_gallery_voicecollection', 'voice_collection')}
${check('qa_voice_custom_items_qa_voice_line', 'own')}
    assert eval renpy.music.get_playing(channel="vn_replayvoice") == "assets/qa-feedback/qa_voice_line.wav"
${check('qa_voice_custom_items_favorite_qa_voice_line', 'own')}
    assert eval "qa_voice_line" in persistent.vn_favorite_voices
${check('qa_voice_plain_items_qa_voice_line')}
    assert eval renpy.music.get_playing(channel="vn_replayvoice") == "assets/qa-feedback/qa_voice_line.wav"
${check('qa_voice_plain_items_favorite_qa_voice_line')}
    assert eval "qa_voice_line" not in persistent.vn_favorite_voices`;
}

interface Result { name: string; cases: number; assertions: number }
const results: Result[] = [], failures: string[] = [];
const record = (name: string, data: unknown) => fs.writeFile(path.join(output, name), JSON.stringify(data, null, 2));
await fs.mkdir(suiteRoot, { recursive: true });
await fs.mkdir(output); // Never overwrite another run's evidence.
const parent = await fs.realpath(tmpdir()), temporary = await fs.mkdtemp(path.join(parent, 'vns-button-sound-'));
const env = ['APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'] as const;
const original = env.map(key => process.env[key]);
async function verify(name: string, project: Project, source: string, cases: string) {
  const run = path.join(temporary, name), game = path.join(run, 'game');
  const tests = suite(project, cases);
  await fs.writeFile(path.join(output, `${name}-testcases.rpy`), tests);
  await isolateRenpySaves(run);
  try {
    const build = await buildProject({ project, projectDir: source, outputDir: game, sdkRoot: sdk, development: false });
    await fs.writeFile(path.join(output, `${name}-build.log`), build.log + '\n' + JSON.stringify(build.diagnostics));
    assert.ok(build.ok, JSON.stringify(build.diagnostics));
    await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(run, 'saves'), timeoutMs: 140_000, env: { SDL_VIDEO_WINDOW_POS: '2400,0' } });
    await fs.writeFile(path.join(output, `${name}-runtime.log`), result.log);
    const expected = (tests.match(/^testcase /gm) ?? []).length, assertions = (tests.match(/^    assert /gm) ?? []).length;
    assert.ok(result.code === 0 && new RegExp(`Test cases\\s*:\\s*${expected}\\s*\\|\\s*${expected} passed`).test(result.log) && new RegExp(`Assertions\\s*:\\s*${assertions}\\s*\\|\\s*${assertions} passed`).test(result.log), result.log.slice(-6500));
    results.push({ name, cases: expected, assertions });
  } catch (error) { failures.push(name + ': ' + String(error)); }
}

try {
  for (const key of env.slice(0, 4)) {
    const dir = path.join(temporary, key === 'TMP' ? 'TEMP' : key);
    await fs.mkdir(dir, { recursive: true }); process.env[key] = dir;
  }
  const library = new TemplateLibrary(path.join(temporary, 'library'), path.resolve('resources/templates/aihong'));
  const projects = path.join(temporary, 'projects');
  const blank = await library.createProject('blank', 'blank', projects);
  await verify('blank', blank.project, path.dirname(blank.path!), blankCases);
  const fresh = await library.createProject('sample', 'aihong', projects), assets = path.dirname(fresh.path!);
  await verify('template', fresh.project, assets, templateCases(fresh.project));
  const legacy = await authoredProject(fresh.project, assets);
  await record('legacy-project.json', legacy);
  await verify('legacy', legacy, assets, legacyCases(legacy));
} catch (error) { failures.push(String(error)); }
finally {
  for (const [index, key] of env.entries()) {
    if (original[index] === undefined) delete process.env[key]; else process.env[key] = original[index];
  }
  const cleanup = { removed: [] as string[], errors: [] as string[] };
  try {
    const actual = await fs.realpath(temporary);
    assert.equal(path.relative(temporary, actual), '');
    assert.equal(path.relative(parent, actual), path.basename(temporary));
    assert.match(path.basename(temporary), /^vns-button-sound-[a-z0-9]+$/i);
    await fs.rm(temporary, { recursive: true, maxRetries: 4, retryDelay: 200 });
    cleanup.removed.push(temporary);
  } catch (error) { cleanup.errors.push(String(error)); failures.push('cleanup: ' + String(error)); }
  await record('report.json', { status: failures.length ? 'failed' : 'passed', results, failures, cleanup });
  console.log(path.join(output, 'report.json'));
  if (failures.length) { console.error(failures.join('\n')); process.exitCode = 1; }
}
