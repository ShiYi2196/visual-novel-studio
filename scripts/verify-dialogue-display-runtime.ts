import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createAuthoringProject, projectSchema } from '../src/core/model';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { insertUiObject } from '../src/core/ui-objects';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';

const sdk = path.resolve('E:/Tools/renpy-8.5.3-sdk');
const family = path.resolve('artifacts/dialogue-display-component-2026-12-02/runtime');
await fs.mkdir(family, { recursive: true });
for (const custom of [false, true]) {
  const output = await fs.mkdtemp(path.join(family, custom ? 'custom-' : 'blank-'));
  const game = path.join(output, 'game'), source = path.join(output, 'source'), previous = process.env.RENPY_PATH_TO_SAVES;
  const report: Record<string, unknown> = { status: 'running', sdk, output, mode: custom ? '自定义页，不显示姓名' : '新建空白作品' };
  let failure: unknown;
  try {
    await fs.mkdir(source); await isolateRenpySaves(output);
    const project = createAuthoringProject('对白显示');
    project.playerDefaults = { fullscreen: false, textSpeed: 0, windowSize: '1280x720' };
    project.characters.push({ id: 'speaker_lin', name: '林岚', expressions: [], color: '#ffffff' });
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    passage.lines = [
      { id: 'bridge', speakerId: 'speaker_lin', text: '桥上的灯亮了。', actions: [] },
      { id: 'narration', text: '河面安静下来。', actions: [] },
      { id: 'bank', speakerId: 'speaker_lin', text: '我们走到对岸了。', actions: [] },
    ];
    const pageId = custom ? 'reading_room' : 'ui:say';
    if (custom) {
      project.ui.customPages.push({ id: pageId, name: '只显示台词', modal: true, components: [] });
      const owner = insertUiObject(project, pageId, undefined, { x: 0, y: 0, width: 1, height: 1 });
      addUiSystemPresenter(project, pageId, owner.id, 'say', true);
      project.ui.systemPageDefaults = { say: pageId };
      const frame = project.ui.customPages[0].components.find(item => item.name === '对白窗口')!;
      delete frame.scriptBehaviors![0].inputs.speaker;
    }
    const all = project.ui.components, page = custom ? project.ui.customPages[0].components : all.filter(item => item.page === 'say');
    const projection = resolveUiControllerPage(project, page, pageId);
    assert.deepEqual(projection.problems, []);
    const bodyId = projection.components.find(item => item.binding === 'dialogue')!.id;
    const start = all.find(item => item.page === 'main' && item.action === 'start')!;
    const quit = all.find(item => item.page === 'main' && item.action === 'quit')!;
    const next = page.find(item => item.action === 'advanceDialogue');
    const advance = next ? `click id "vn_component_${next.id}" pos (.5,.5)` : 'advance';
    const who = custom ? 'qa_text("who") is None' : 'qa_text("who") == "林岚"';
    const native = `
init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True

init python:
    def qa_text(slot):
        widget = renpy.get_displayable("say", slot)
        return widget.get_all_text() if widget is not None else None

testsuite global:
    before testcase:
        $ _test.timeout = 16
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

testcase local_quit_and_dialogue_targets:
    pause until screen "main_menu"
    click id "vn_component_${quit.id}" pos (.5,.5)
    pause until screen "confirm"
    assert eval vn_ui_confirmation_current() is not None
    keysym "K_ESCAPE"
    pause until eval renpy.get_screen("confirm") is None
    click id "vn_component_${start.id}" pos (.5,.5)
    pause until "桥上的灯亮了。"
    assert eval vn_current_line == "bridge" and qa_text("what") == "桥上的灯亮了。" and ${who}
    assert eval vn_ui_route_text("${bodyId}") == "dialogue"
    screenshot "01-角色对白.png"
    ${advance}
    pause until "河面安静下来。"
    assert eval vn_current_line == "narration" and qa_text("what") == "河面安静下来。" and qa_text("who") is None
    screenshot "02-旁白.png"
    ${advance}
    pause until "我们走到对岸了。"
    assert eval vn_current_line == "bank" and qa_text("what") == "我们走到对岸了。" and ${who}
`;
    await fs.writeFile(path.join(output, 'testcases.rpy'), native);
    const prepared = await buildProject({ project: projectSchema.parse(project), projectDir: source, outputDir: game, sdkRoot: sdk, development: true, freshGame: true });
    await fs.writeFile(path.join(output, 'build.log'), prepared.log + '\n' + JSON.stringify(prepared.diagnostics, null, 2));
    assert.ok(prepared.ok, prepared.log + '\n' + JSON.stringify(prepared.diagnostics));
    await fs.writeFile(path.join(game, 'game/zz_check_dialogue.rpy'), native);
    const result = await runRenpy(sdk, game, ['test', '--report-detailed', '--report-skipped'], { savedir: path.join(output, 'saves'), timeoutMs: 120000, env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' } });
    await fs.writeFile(path.join(output, 'native.log'), result.log);
    recordFlowNativeResult(report, native, result, 1);
    report.status = 'passed';
  } catch (error) { failure = error; report.status = 'failed'; report.error = String(error); }
  finally { const cleanup = await finishFlowNativeVerification(output, game, report, previous); failure ??= cleanup; }
  if (failure) throw failure;
}
