import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { uiStoryPlaybackFixture } from '../tests/fixtures/ui-story-playback';
import { storyFlowVoicePath, storyFlowVoiceWav } from '../tests/fixtures/story-flow-editor';
import { uiFixturePng } from './lib/ui-fixture-image';
import { buildProject, runRenpy } from '../src/runtime/service';
import { isolateRenpySaves } from './lib/renpy-saves';
import { finishFlowNativeVerification, flowRuntimeOutput, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';

process.env.VNS_ARTIFACT_ROOT ??= path.resolve('artifacts/system-page-roles-2026-11-30/runtime');
const output = flowRuntimeOutput('story-playback'), game = path.join(output, 'game'), source = path.join(output, 'source');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk'), priorSaves = process.env.RENPY_PATH_TO_SAVES;
const tests = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
init python:
    def qa_story_click(screen, widget):
        control = renpy.get_widget(screen, widget)
        if control is None or renpy.test.testfocus.focus_from_displayable(control) is None: raise AssertionError("控件不可点击：" + widget)
        renpy.test.testmouse.click_mouse(1, *renpy.test.testfocus.find_position(control, (.5, .5)))

    def qa_count_words(what):
        return sum(entry.what == what for entry in _history_list if getattr(entry, "kind", None) != "current")

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ preferences.text_cps = 0
        $ _test.screenshot_directory = "tests/screenshots"
    teardown:
        exit

testcase title_rejects_story:
    pause until screen "main_menu"
    click id "vn_component_title_attempt" pos (.5, .5)
    pause until screen "notify"
    assert eval bool(renpy.get_screen("main_menu")) and not vn_story_jobs and vn_var_resumed == 0
    assert eval "标题或独立系统菜单" in renpy.get_screen("notify").scope["message"]

${[['click_plan_call', 'recall', 1], ['event_graph_call', 'graph_recall', 2]].map(([name, button, value]) => `testcase ${name}:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    pause until "翻看口供"
    $ qa_saved_token = vn_ui_page_token("investigation")
    run Function(qa_story_click, "vn_blueprint_pages", "vn_component_${button}", _update_screens=False)
    pause until "锁芯有一道刮痕。"
    assert eval vn_current_node == "testimony" and vn_story_dialogue_page == "testimony_skin" and renpy.context_nesting_level() == 0
    assert eval vn_current_voice_log["assetId"] == "court_voice" and vn_ui_page_token("investigation") == qa_saved_token and "investigation" not in vn_ui_visible_page_order()
    assert eval getattr(renpy.get_widget("say", "what"), "vn_component_ctc", None) is not None
    assert eval vn_stage_display_target() == "testimony_stage" and renpy.get_widget("say", "vn_stage_display_testimony_stage") is not None
    screenshot "${name}-spoken.png"
    advance until "窗边还有水渍。"
    assert eval qa_count_words("锁芯有一道刮痕。") == 1 and vn_var_resumed == 0
    run Rollback() until "锁芯有一道刮痕。"
    advance until "窗边还有水渍。"
    run FileSave("${name}", confirm=False, slot=True)
    assert eval renpy.can_load("${name}") and qa_count_words("锁芯有一道刮痕。") == 1
    advance until screen "choice"
    run Function(qa_story_click, "choice", "vn_native_choice_0", _update_screens=False)
    pause until eval vn_var_resumed == ${value}
    assert eval vn_ui_page_token("investigation") == qa_saved_token and vn_var_visited == 1 and vn_story_dialogue_page is None
    run FileLoad("${name}", confirm=False, slot=True)
    pause until "窗边还有水渍。"
    assert eval vn_current_line == "second_line" and vn_var_resumed == 0 and vn_var_visited == 0
    advance until screen "choice"
    run Function(qa_story_click, "choice", "vn_native_choice_0", _update_screens=False)
    pause until eval vn_var_resumed == ${value}
    assert eval vn_var_visited == 1 and vn_ui_page_token("investigation") == qa_saved_token and qa_count_words("锁芯有一道刮痕。") == 1 and qa_count_words("窗边还有水渍。") == 1
    run Function(qa_trace, "${name}", token=qa_saved_token, resume=vn_var_resumed, visited=vn_var_visited, lineHistory=qa_count_words("锁芯有一道刮痕。"))
    screenshot "${name}-restored-page.png"
    run Function(qa_story_click, "vn_blueprint_pages", "vn_component_leave", _update_screens=False)
    pause until "调查结束。"
    advance until screen "main_menu"
`).join('\n')}
testcase jump_enters_mainline:
    pause until screen "main_menu"
    click id "vn_main_start" pos (.5, .5)
    pause until "翻看口供"
    run Function(qa_story_click, "vn_blueprint_pages", "vn_component_depart", _update_screens=False)
    pause until "前往下一处现场。"
    assert eval vn_current_node == "mainline" and vn_story_dialogue_page == "ui:say" and "investigation" not in vn_ui_open_pages
    assert eval vn_var_resumed == 0 and not vn_story_jobs and renpy.context_nesting_level() == 0
    assert eval renpy.get_widget("say", "what") is not None and getattr(renpy.get_widget("say", "what"), "vn_component_ctc", None) is None and vn_stage_display_target() is None
    screenshot "jump-mainline.png"
    run Function(qa_trace, "jump", resume=vn_var_resumed, page=vn_story_dialogue_page)
    run ShowMenu("preferences")
    pause until screen "preferences"
    click id "vn_component_menu_attempt" pos (.5, .5)
    pause until screen "notify"
    assert eval "标题或独立系统菜单" in renpy.get_screen("notify").scope["message"] and not vn_story_jobs and vn_var_resumed == 0
    keysym "K_ESCAPE"
    pause until "前往下一处现场。"
    advance until screen "main_menu"
`;
const report: Record<string, unknown> = { status:'running', sdk, output };
let failure: unknown;
try {
  const project = uiStoryPlaybackFixture();
  const page = project.ui.customPages.find(item => item.id === 'testimony_skin')!;
  const owner = page.components.find(item => item.id === 'speaker_host')!, spoken = page.components.find(item => item.id === 'spoken')!;
  const member = { page:'custom', kind:'panel', text:'', x:0, y:0, width:1, height:1 } as const;
  page.components.push({ ...member, id:'testimony_body', objectRoot:true, parentId:owner.id, x:spoken.x, y:spoken.y, width:spoken.width, height:spoken.height },
    { ...member, id:'testimony_indicator', objectId:owner.id, dialogueIndicator:{version:1, targetId:spoken.id, assetId:'testimony_marker', width:24} },
    { ...member, id:'testimony_frame', objectRoot:true, x:.55, y:.12, width:.37, height:.33 },
    { ...member, id:'testimony_stage', objectId:'testimony_frame', stageDisplay:{version:1, fit:'contain'} });
  delete spoken.parentId; delete spoken.binding;
  Object.assign(spoken, {objectId:'testimony_body', x:0, y:0, width:1, height:1});
  owner.controller = { version:1, routes:[{kind:'text', binding:'dialogue', targetId:spoken.id}, {kind:'stageDisplay', targetId:'testimony_stage'}] };
  const picture = 'assets/testimony-marker.png';
  project.assets.push({id:'testimony_marker', name:'证物标记', kind:'image', path:picture, width:8, height:8});
  const passage = project.nodes.find(node => node.id === 'testimony');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({kind:'background', assetId:'testimony_marker', transition:'none'});
  await fs.mkdir(path.join(source, path.dirname(picture)), {recursive:true});
  await fs.writeFile(path.join(source, picture), uiFixturePng());
  await fs.mkdir(path.join(source, path.dirname(storyFlowVoicePath)), {recursive:true});
  await fs.writeFile(path.join(source, storyFlowVoicePath), storyFlowVoiceWav());
  await fs.writeFile(path.join(output, 'fixture.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  await isolateRenpySaves(output);
  const built = await buildProject({project, projectDir:source, outputDir:game, sdkRoot:sdk});
  assert.ok(built.ok, JSON.stringify(built));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test','--report-detailed'], {savedir:path.join(output,'saves'), timeoutMs:180000, env:{RENPY_RENDERER:'gl2', PYTHONUNBUFFERED:'1'}, onData:text=>process.stdout.write(text)});
  await fs.writeFile(path.join(output, 'run.log'), result.log); recordFlowNativeResult(report, tests, result, 4); report.status='passed';
} catch (error) { failure=error; report.status='failed'; report.error=String(error); }
finally { const cleanup = await finishFlowNativeVerification(output, game, report, priorSaves); failure ??= cleanup; }
if (failure) throw failure;
