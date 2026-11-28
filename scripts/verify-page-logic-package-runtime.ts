/**
 * 带着自己逻辑的页面进包后的实机验收。作者的对话页有跟随游戏数据的文字、一个按钮的点击事件、
 * 页面变量和界面动画；对话历史页是一个按「台词记录」重复的面板。两页导出成一个真实的扩展文件夹，
 * 加进另一部作品、逐页采用、生成游戏，在 Ren'Py 里点击和翻页核对，最后逐页恢复并移除扩展。
 * 只使用合成作品和隔离的存档目录。
 */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures, type BlueprintNodeType } from '../src/core/blueprint';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { shareablePages } from '../src/core/extension-authoring';
import { isExtensionMediaPath, packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { planExtension } from '../src/core/extensions';
import { addGameDataParameter } from '../src/core/game-data';
import { assetFiles, createProject, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { addUiAnimationTrack, createUiAnimationClip } from '../src/core/ui-animation-clips';
import { createUiEventGraph, createUiParameterBinding, ensureUiClickEvent } from '../src/core/ui-logic';
import { listUiParameterBindings, uiParameterBindingMarker } from '../src/core/ui-parameter-links';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { validateProject } from '../src/core/validate';
import { exportExtension } from '../src/desktop/extension-export';
import { ExtensionLibrary, readExtensionFolder, verifyProjectExtensionMedia } from '../src/desktop/extension-library';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { uiImageFixturePng } from './lib/ui-image-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const runId = new Date().toISOString().replaceAll(':', '-') + '-' + Math.random().toString(16).slice(2, 8);
const output = path.join(root, 'artifacts/stage-viewport-2026-11-25/page-logic-package', runId);
const scratch = path.join(output, 'scratch');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const checks: string[] = [];
const report: Record<string, unknown> = { status: 'running', sdk, output };
const record = (message: string) => { checks.push(message); console.log(`PASS ${checks.length}: ${message}`); };
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);

/** What the adopting work's own story says: (speaker's name, words). */
const lines: readonly (readonly [string, string])[] = [['阿青', '渡口的船还没来。'], ['', '雾很大，对岸一点也看不见。'], ['老周', '再等一等吧。']];
const moved = { opacity: 0.4, x: 0.84 };

/** The author's work, made with the editor's own operations. */
function authorWork() {
  const project = createProject('作者的作品');
  project.id = 'page_logic_author';
  project.assets.push({ id: 'badge_art', name: '徽记', kind: 'image', path: 'assets/badge.png', width: 64, height: 32 });
  const speaker = addGameDataParameter(project, 'speaker'), spoken = addGameDataParameter(project, 'hasSpeaker');
  const on = (page: UiComponent['page']) => (id: string, kind: UiComponent['kind'], name: string, more: Partial<UiComponent>): UiComponent => ({ id, kind, name, page, text: '', x: 0, y: 0, width: .3, height: .08, ...more });
  const say = on('say'), history = on('history');
  project.ui.pages = { say: { layout: 'custom' }, history: { layout: 'custom' } };
  project.ui.components.push(
    // Shown only while someone speaks, and says who: both read from what the game offers.
    say('say_name', 'text', '名牌', { x: .06, y: .62, width: .2, text: '说话人', propertyControls: { text: { mode: 'follow', parameterId: speaker } },
      visibleWhen: { kind: 'compare', variableId: spoken, operator: 'eq', value: true }, style: { background: '#2a3c4a', textColor: '#ffe7a8' } }),
    say('say_body', 'text', '台词', { x: .06, y: .72, width: .88, height: .2, binding: 'dialogue', style: { background: '#16222b' } }),
    say('say_note', 'text', '旁注', { x: .06, y: .05, width: .2, text: '旁注', style: { background: '#3a2c4a' } }),
    say('say_tally', 'text', '点击提示', { x: .3, y: .05, width: .2, text: '还没点过', style: { background: '#3a2c4a' } }),
    say('say_go', 'button', '点我', { x: .54, y: .05, width: .14, text: '点我' }),
    say('say_badge', 'image', '徽记', { x: .72, y: .05, width: .1, height: .09, assetId: 'badge_art' }),
    history('hist_shade', 'panel', '底', { width: 1, height: 1, style: { background: '#0f1518' } }),
    history('hist_title', 'text', '标题', { x: .1, y: .04, width: .5, text: '台词记录' }),
    history('hist_area', 'panel', '记录区域', { x: .1, y: .14, width: .8, height: .68, style: { background: '#1a262c' }, layout: { version: 1, paddingLeft: 12, paddingTop: 12, paddingRight: 12, paddingBottom: 12 } }),
    history('hist_row', 'panel', '一条记录', { parentId: 'hist_area', childLayer: 'foreground', width: 1, height: .16, style: { background: '#33464f' },
      layout: { version: 1, paddingLeft: 10, paddingTop: 8, paddingRight: 10, paddingBottom: 8 }, repeat: { source: 'history', gap: 8 } }),
    history('hist_back', 'button', '返回', { x: .1, y: .86, width: .16, text: '返回', action: 'return' }),
  );
  const [nameId, wordsId] = addUiRepeatContent(project, 'hist_row');
  const part = (id: string) => project.ui.components.find(component => component.id === id)!;
  part(nameId).id = 'hist_name';
  part(wordsId).id = 'hist_words';

  // What the dialogue page does: its button counts in a page variable, changes another control and plays the page's animation.
  const count = createBlueprintVariable(project, { scope: 'page', pageId: 'ui:say' }, '点击次数', 'number', 0);
  const clip = createUiAnimationClip(project, 'ui:say');
  clip.name = '徽记移开';
  clip.duration = 0.4;
  for (const property of ['opacity', 'x'] as const) addUiAnimationTrack(clip, part('say_badge'), property).keys.at(-1)!.value = moved[property];
  const graph = createUiEventGraph(project, 'ui:say', '对话页');
  let previous = ensureUiClickEvent(project, graph, 'say_go', 'ui:say');
  const state = { scope: 'page', pageId: 'ui:say', variableId: count.id };
  const read = blueprintNodeDefaults('getVariable'), increment = blueprintNodeDefaults('math');
  Object.assign(read.properties, state);
  increment.properties.b = 1;
  graph.nodes.push(read, increment);
  synchronizeBlueprintNodeValuePins(project, graph, read);
  assert.equal(connectBlueprintPins(graph, read.id, 'value', increment.id, 'a'), undefined);
  const steps: [BlueprintNodeType, Record<string, string | number | boolean>][] = [
    ['setVariable', state],
    ['setUiProperty', { componentId: 'say_tally', property: 'text', value: '点过了' }],
    ['playUiAnimation', { animationId: clip.id }],
  ];
  for (const [type, properties] of steps) {
    const node = blueprintNodeDefaults(type);
    Object.assign(node.properties, properties);
    graph.nodes.push(node);
    synchronizeBlueprintNodeValuePins(project, graph, node);
    if (type === 'setVariable') assert.equal(connectBlueprintPins(graph, increment.id, 'result', node.id, 'value'), undefined);
    assert.equal(connectBlueprintPins(graph, previous.id, previous.type.startsWith('event') ? 'exec' : 'exec_out', node.id, 'exec_in'), undefined);
    previous = node;
  }
  synchronizeBlueprintSignatures(project);
  // And a link of the kind earlier works keep: a managed graph that copies the parameter into the control.
  const link = createUiParameterBinding(project, 'say_note', 'text', speaker, 'ui:say');
  return { project, speaker, spoken, count, clip, graph, link };
}

/** Another author's work: its own characters and story, and it already reads who is speaking. */
function adoptingWork() {
  const project = createProject('另一部作品');
  project.id = 'page_logic_work';
  project.characters.push({ id: 'qing', name: '阿青', color: '#ffd9a0', expressions: [] }, { id: 'zhou', name: '老周', color: '#a0c8ff', expressions: [] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines = lines.map(([speaker, words], index) => ({ id: 'line_' + (index + 1), speakerId: speaker === '阿青' ? 'qing' : speaker === '老周' ? 'zhou' : undefined, text: words, actions: [] }));
  const speaker = addGameDataParameter(project, 'speaker');
  project.variables.push({ id: 'own_number', name: '作品自己的数值', type: 'number', initial: 1, persistent: false });
  return { project, speaker };
}

const tests = String.raw`init 1000 python:
    import builtins as qa_builtins, json as qa_json, os as qa_os, sys as qa_sys, time as qa_time
    qa_lines = @@LINES@@
    qa_ids = @@IDS@@
    qa_report = qa_builtins.dict()

    def qa_note(name, value):
        # Kept beside the game so the checks that follow can read what was drawn.
        if name in qa_report and qa_report[name] == value:
            return value
        qa_report[name] = value
        with open(qa_os.path.join(config.basedir, "qa-report.json"), "w", encoding="utf-8") as out:
            out.write(qa_json.dumps(qa_report, default=float, ensure_ascii=False, indent=1))
        return value

    def qa_texts(root):
        found = []
        def walk(d):
            if isinstance(d, renpy.text.text.Text):
                found.append(d.get_all_text().replace("{{", "{"))
            for child in d.visit():
                if child is not None:
                    walk(child)
        walk(root)
        return found

    def qa_words(screen, name):
        # What a control shows; None while it is not drawn.
        widget = renpy.get_widget(screen, "vn_component_" + qa_ids[name])
        return None if widget is None else "".join(qa_texts(widget))

    def qa_say():
        return [qa_words("say", name) for name in ("name", "body", "note", "tally")]

    def qa_count():
        # The page's own variable, read the way its event graphs read it.
        return vn_ui_state_get("ui:say", qa_ids["count"])

    def qa_target(widget):
        return None if widget is None else dict(kind=type(widget).__name__, component=getattr(widget, "vn_component_id", None), button=isinstance(widget, renpy.display.behavior.Button))

    def qa_watch_move():
        pygame, focus = renpy.display.core.pygame, renpy.display.focus
        original_get, original_handler = pygame.event.get, focus.mouse_handler
        trace = qa_builtins.list()
        def read_events(*args, **kwargs):
            events = original_get(*args, **kwargs)
            for event in events:
                if event.type == pygame.MOUSEMOTION and getattr(event, "test", False) and len(trace) < 24:
                    caller = qa_sys._getframe(1)
                    trace.append(dict(source="queue", pointer=event.pos, file=qa_os.path.basename(caller.f_code.co_filename), function=caller.f_code.co_name, line=caller.f_lineno))
            return events
        def handle(event, x, y, default=False):
            result = original_handler(event, x, y, default=default)
            if event is not None and event.type == pygame.MOUSEMOTION and getattr(event, "test", False) and len(trace) < 24:
                trace.append(dict(source="focus", pointer=(x, y), focus=qa_target(focus.get_focused())))
            return result
        qa_watch_move.saved = (original_get, original_handler, trace)
        pygame.event.get, focus.mouse_handler = read_events, handle

    def qa_unwatch_move():
        saved = getattr(qa_watch_move, "saved", None)
        if saved:
            renpy.display.core.pygame.event.get, renpy.display.focus.mouse_handler = saved[:2]
            qa_watch_move.saved = None
            qa_note("move_delivery", saved[2])

    def qa_observe(label):
        page, variable = "ui:say", qa_ids["count"]
        session = vn_ui_native_page_scope(page, create=False)
        token = session["token"] if session else None
        records = {key[2]: row["values"].get(variable) for key, row in vn_ui_state_records.items() if key[:2] == ("native", page)}
        try:
            value = qa_count() if session and vn_ui_native_page_alive(session) else None
        except Exception as error:
            value = dict(error=str(error))
        pointer = renpy.test.testmouse.mouse_pos
        target = renpy.display.render.focus_at_point(*pointer) if pointer is not None else None
        return qa_note(label, dict(line=vn_game_data("dialogue"), token=token, stored=records.get(token), records=records,
            initial=vn_ui_state_definitions[page][variable]["initial"], value=value, pointer=pointer, hit=qa_target(getattr(target or renpy.display.focus.global_focus, "widget", None)),
            focus=qa_target(renpy.display.focus.get_focused()), grab=qa_target(renpy.display.focus.get_grab())))

    def qa_fresh_page(previous, label):
        current = qa_observe(label)
        return (current["token"] is not None and current["token"] != qa_report[previous]["token"]
            and current["stored"] is None and current["value"] == current["initial"] == 0)

    def qa_press(key):
        node = renpy.test.testexecution.node_executor.node
        renpy.test.testkey.down(node, key)
        renpy.test.testkey.up(node, key)

    def qa_badge():
        return [round(vn_ui_get(qa_ids["badge"], "opacity"), 4), round(vn_ui_get(qa_ids["badge"], "x"), 4)]

    def qa_rows():
        # The texts of every row the list built, top to bottom.
        viewport = renpy.get_widget("history", "vn_repeat_" + qa_ids["row"])
        return [qa_texts(child) for child in viewport.child.children]

testsuite global:
    before testcase:
        $ _test.timeout = 40.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_time = 30
    after testcase:
        $ qa_unwatch_move()
        if not screen "main_menu":
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

testcase a_page_brings_what_it_does:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until screen "say"
    pause 0.6
    # The name plate says who is speaking in this work; so does the note, through the link the page brought.
    assert eval qa_note("first", qa_say()) == ["阿青", qa_lines[0][1], "阿青", "还没点过"]
    $ qa_observe("first_page")
    assert eval qa_report["first_page"]["token"] is not None and qa_report["first_page"]["stored"] is None and qa_report["first_page"]["value"] == 0
    assert eval qa_note("badge_before", qa_badge()) == [1.0, 0.72]
    screenshot "dialogue-before-click.png"
    click id @@GO@@ pos (0.5, 0.5)
    pause 1.2
    # The click ran the page's own event graph: its page variable, another control's text, its animation.
    $ qa_observe("after_click")
    assert eval qa_report["after_click"]["token"] == qa_report["first_page"]["token"] and qa_report["after_click"]["stored"] == qa_report["after_click"]["value"] == 1
    assert eval qa_note("clicked", qa_say()) == ["阿青", qa_lines[0][1], "阿青", "点过了"]
    assert eval qa_note("badge_after", qa_badge()) == @@MOVED@@
    # The click was the button's: the story is still on the same line.
    assert eval vn_game_data("dialogue") == qa_lines[0][1]
    screenshot "dialogue-after-click.png"
    if eval ((qa_report["after_click"]["focus"] or {}).get("component") != qa_ids["go"]):
        move id @@GO@@ pos (0.6, 0.5)
        pause 0.3
    assert eval (qa_observe("on_button")["focus"] or {}).get("component") == qa_ids["go"] and qa_report["on_button"]["grab"] is None
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause 0.6
    $ qa_observe("return_on_button")
    assert eval qa_report["return_on_button"]["line"] == qa_lines[0][1] and qa_report["return_on_button"]["token"] == qa_report["first_page"]["token"] and qa_report["return_on_button"]["stored"] == qa_report["return_on_button"]["value"] == 2
    move pos (640, 400)
    pause 0.3
    $ qa_observe("after_move")
    assert eval qa_report["after_move"]["pointer"] == (640, 400) and qa_report["after_move"]["grab"] is None
    if eval ((qa_report["after_move"]["focus"] or {}).get("button")):
        move pos (608, 384)
        pause 0.3
    assert eval (qa_observe("away_for_keyboard")["focus"] or {}).get("kind") == "SayBehavior"
    run Function(qa_press, "K_RETURN", _update_screens=False)
    pause until eval qa_observe("after_single_return")["line"] == qa_lines[1][1]
    pause 0.6
    assert eval qa_fresh_page("first_page", "second_page")
    assert eval qa_note("narrated", qa_say())[:3] == [None, qa_lines[1][1], ""]
    run Function(qa_press, "K_SPACE", _update_screens=False)
    pause until eval qa_observe("after_single_space")["line"] == qa_lines[2][1]
    pause 0.6
    assert eval qa_fresh_page("second_page", "third_page")
    assert eval len({qa_report[label]["token"] for label in ("first_page", "second_page", "third_page")}) == 3
    assert eval qa_note("third", qa_say())[:3] == ["老周", qa_lines[2][1], "老周"]
    $ qa_note("kept", [qa_count(), qa_badge(), qa_say()[3]])
    screenshot "dialogue-third-line.png"

    # The history page of the package: one row for every line this work has said.
    run ShowMenu("history")
    pause until screen "history"
    pause 0.8
    assert eval qa_note("rows", qa_rows()) == qa_lines
    assert eval qa_words("history", "title") == "台词记录"
    screenshot "history.png"
    click id @@BACK@@ pos (0.5, 0.5)
    pause until screen "say"
    pause 0.4
    assert eval vn_game_data("dialogue") == qa_lines[2][1]

testcase b_logical_advance_after_click:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until screen "say"
    pause 0.6
    click id @@GO@@ pos (0.5, 0.5)
    pause 1.2
    assert eval qa_observe("legacy_click")["value"] == 1 and qa_report["legacy_click"]["line"] == qa_lines[0][1]
    $ qa_watch_move()
    move pos (640, 400)
    pause 0.3
    $ qa_observe("legacy_after_move")
    $ qa_legacy_deadline = qa_time.monotonic() + 3.0
    advance until eval qa_observe("legacy_advance")["line"] == qa_lines[1][1] or qa_time.monotonic() >= qa_legacy_deadline
    if eval (qa_report["legacy_advance"]["line"] == qa_lines[0][1]):
        $ qa_observe("legacy_stalled")
        assert eval (qa_report["legacy_stalled"]["focus"] or {}).get("component") == qa_ids["go"] and (qa_report["legacy_stalled"]["hit"] or {}).get("kind") == "SayBehavior" and qa_report["legacy_stalled"]["grab"] is None and qa_report["legacy_stalled"]["stored"] == 1
        run Function(qa_press, "K_RETURN", _update_screens=False)
        pause 0.6
        $ qa_observe("stalled_single_return")
        if eval (qa_report["stalled_single_return"]["line"] == qa_lines[0][1]):
            assert eval qa_report["stalled_single_return"]["stored"] == 2 and qa_report["stalled_single_return"]["token"] == qa_report["legacy_click"]["token"]
            move pos (608, 384)
            pause 0.3
            $ qa_observe("stalled_second_move")
            if eval ((qa_report["stalled_second_move"]["focus"] or {}).get("kind") == "SayBehavior"):
                run Function(qa_press, "K_RETURN", _update_screens=False)
            else:
                click pos (608, 384)
        pause until eval qa_observe("stalled_recovery")["line"] == qa_lines[1][1]
    pause 0.6
    assert eval qa_fresh_page("legacy_click", "legacy_second_page") and qa_report["legacy_second_page"]["line"] == qa_lines[1][1]
`;

try {
  await fs.mkdir(scratch, { recursive: true });
  await isolateRenpySaves(scratch);

  // The author's work on disk, and the package written from it by the editor's own export.
  const author = authorWork();
  assert.deepEqual(errors(author.project), []);
  const authorRoot = path.join(scratch, 'author');
  await fs.mkdir(path.join(authorRoot, 'assets'), { recursive: true });
  await fs.writeFile(path.join(authorRoot, 'assets/badge.png'), uiImageFixturePng());
  const authored = (await saveProject(path.join(authorRoot, 'project.vns.json'), author.project)).project;
  assert.deepEqual(shareablePages(authored).map(page => page.slot), ['say', 'history']);
  const metadata = { id: 'verification.page-logic', name: '会动的对话页和台词记录（验收用）', version: '1.0.0', author: '叙事工坊验收', license: '仅用于本机验收，不分发', description: '对话页带着事件蓝图、页面变量和界面动画，对话历史页按台词记录重复。' };
  const packageParent = path.join(scratch, 'package');
  await fs.mkdir(packageParent);
  const folder = await exportExtension(authored, authorRoot, packageParent, { pages: ['say', 'history'], blueprints: [] }, metadata);
  const source = await readExtensionFolder(folder);
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(source.manifest.bindings, [], 'what the game supplies is not asked of the adopting work');
  const held = source.project, heldGraphs = projectGraphs(held);
  assert.deepEqual(heldGraphs.map(graph => [graph.id, graph.uiPageId, graph.uiInstanceId]), [[author.graph.id, 'ui:say', 'base'], [author.link.id, 'ui:say', 'base']]);
  assert.deepEqual(held.ui.pageVariables, { 'ui:say': [author.count] });
  assert.deepEqual(held.ui.animations?.map(clip => [clip.id, clip.tracks.map(track => [track.componentId, track.property])]), [[author.clip.id, [['say_badge', 'opacity'], ['say_badge', 'x']]]]);
  const supplied = held.variables.map(variable => variable.source).sort();
  assert.deepEqual(supplied, ['hasSpeaker', 'historyDialogue', 'historySpeaker', 'speaker']);
  assert.deepEqual(errors(held), []);
  report.package = { pages: source.manifest.provides.map(item => item.name), graphs: heldGraphs.map(graph => graph.name), pageVariables: Object.values(held.ui.pageVariables ?? {}).flat().map(variable => variable.name),
    animations: held.ui.animations?.map(clip => clip.name), gameData: supplied, files: source.manifest.files.length, bindings: source.manifest.bindings.length };
  record(`作者的对话页和对话历史页导出为一个扩展文件夹并重新读取：带着 ${heldGraphs.length} 张事件蓝图、1 个页面变量、1 段界面动画和 ${source.manifest.files.length} 个素材文件；读取的 ${supplied.length} 项游戏数据不要求使用者提供参数。`);

  // Added to another work through the library on this machine.
  const library = new ExtensionLibrary(path.join(scratch, 'library'), path.join(scratch, 'no-bundled'));
  const added = await library.add(path.join(folder, 'extension.vns.json'));
  const fromLibrary = await library.source(added.id, added.version);
  const workRoot = path.join(scratch, 'work'), workFile = path.join(workRoot, 'project.vns.json');
  const own = adoptingWork();
  let work = (await saveProject(workFile, own.project)).project;
  const before = errors(work), pristine = structuredClone(work);
  const plan = planExtension(work, { kind: 'install', packageId: added.id, bindings: {} }, fromLibrary);
  assert.equal(plan.canApply, true, plan.problems.join('；'));
  assert.ok(plan.candidate);
  const media = new Set(plan.candidate.assets.flatMap(assetFiles).filter(isExtensionMediaPath));
  await library.prepare(added, workRoot, media);
  work = (await saveProject(workFile, plan.candidate)).project;
  await verifyProjectExtensionMedia(workRoot, media);
  const installed = work.extensions!.installed[0];
  // The work's own 「当前说话人」 is the one the package reads; the rest were added, each once.
  assert.equal(installed.gameData?.parameters[author.speaker], own.speaker);
  assert.equal(installed.gameData?.added.length, 3);
  assert.deepEqual(work.variables.filter(variable => variable.source).map(variable => variable.source).sort(), supplied);
  assert.deepEqual([work.ui, projectGraphs(work)], [pristine.ui, []], 'adding only records: the pages in use and the blueprints are as they were');
  assert.deepEqual(errors(work), before);
  report.install = { impacts: plan.impacts, media: media.size };
  record(`加入本机扩展库并添加到另一部作品：作品原有的「当前说话人」直接沿用，另外 3 项游戏数据各添加一个只读参数；此时作品的页面和蓝图没有变化。`);

  const offered = added.provides.filter(item => item.kind === 'page');
  const adoption: Record<string, string[]> = {};
  for (const page of offered) {
    const step = planExtension(work, { kind: 'adopt', packageId: added.id, resourceId: page.id });
    assert.equal(step.canApply, true, `${page.name}：${step.problems.join('；')}`);
    assert.ok(step.candidate);
    adoption[page.name] = step.impacts;
    work = step.candidate;
  }
  work = (await saveProject(workFile, work)).project;
  assert.deepEqual(errors(work).filter(message => !before.includes(message)), []);
  const idMap = work.extensions!.installed[0].idMap;
  const given = (key: string) => { const id = idMap[key]; assert.ok(id, `the work has no identity for ${key}`); return id; };
  // Each page is the author's page, once the identities the work gave are read back.
  const names = new Map([...Object.entries(idMap).map(([key, id]) => [id, key.slice(key.lastIndexOf('/') + 1)] as const),
    ...Object.entries(work.extensions!.installed[0].gameData!.parameters).map(([theirs, mine]) => [mine, theirs] as const)]);
  const plain = (value: unknown, map?: Map<string, string>) => JSON.parse(JSON.stringify(value), (_key, item) => typeof item === 'string' ? map?.get(item) ?? item : item);
  for (const page of offered) if (page.kind === 'page') assert.deepEqual(plain(visiblePage(work, 'base', page.slot).components, names), plain(visiblePage(authored, 'base', page.slot).components), page.name);
  const graphs = projectGraphs(work);
  assert.deepEqual(graphs.map(graph => graph.id), [given(`page_say/graph/${author.graph.id}`), given(`page_say/graph/${author.link.id}`)]);
  // A link's signature is written anew for the work's identities, so it is compared by what the editor makes of it.
  const unsigned = (list: BlueprintGraph[]) => list.map(graph => ({ ...graph, nodes: graph.nodes.map(node => ({ ...node, properties: Object.fromEntries(Object.entries(node.properties).filter(([key]) => key !== uiParameterBindingMarker)) })) }));
  assert.deepEqual(plain(unsigned(graphs), names), plain(unsigned(projectGraphs(authored))), 'the event graphs are the author\'s, under the work\'s identities');
  const links = listUiParameterBindings(work, given('page_say/control/say_note'), 'ui:say');
  assert.deepEqual(links.map(link => [link.graphId, link.property, link.variableId, link.managed, link.origin]), [[given(`page_say/graph/${author.link.id}`), 'text', own.speaker, true, 'marked']]);
  assert.deepEqual(plain(work.ui.pageVariables, names), plain(authored.ui.pageVariables));
  assert.deepEqual(plain(work.ui.animations, names), plain(authored.ui.animations));
  report.adoption = adoption;
  record(`逐页采用 ${offered.length} 个页面并保存：没有新增校验错误；控件、${graphs.length} 张事件蓝图、页面变量和界面动画与作者的逐项相同，只有编号换成了作品自己的。`);

  // The game: the pages and what they do are the package's, the story is the work's own.
  const game = path.join(scratch, 'game');
  const built = await buildProject({ project: work, projectDir: workRoot, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.equal(built.ok, true, `Ren'Py build failed: ${built.log.slice(-4000)} ${JSON.stringify(built.diagnostics).slice(0, 3000)}`);
  const control = (id: string) => given(`page_say/control/${id}`), q = pythonLiteral;
  const ids = { name: control('say_name'), body: control('say_body'), note: control('say_note'), tally: control('say_tally'), badge: control('say_badge'), go: control('say_go'),
    count: given(`page_say/variable/${author.count.id}`), row: given('page_history/control/hist_row'), title: given('page_history/control/hist_title') };
  // The test language reads one simple expression after "eval"; parentheses make any expression one.
  const script = tests.replaceAll('@@LINES@@', q(lines.map(line => [...line]))).replaceAll('@@IDS@@', q(ids)).replaceAll('@@MOVED@@', q([moved.opacity, moved.x]))
    .replaceAll('@@GO@@', q('vn_component_' + control('say_go'))).replaceAll('@@BACK@@', q('vn_component_' + given('page_history/control/hist_back')))
    .replace(/^(\s+(?:assert|advance until|pause until) eval )(.+)$/gm, '$1($2)');
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), script);
  await fs.writeFile(path.join(output, 'testcases.rpy'), script);
  await fs.copyFile(path.join(game, 'game/screens.rpy'), path.join(output, 'generated-screens.rpy'));
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves'), timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
  const drawn = JSON.parse(await fs.readFile(path.join(game, 'qa-report.json'), 'utf8').catch(() => '{}')) as Record<string, any>;
  await fs.writeFile(path.join(output, 'drawn.json'), JSON.stringify(drawn, null, 2));
  assert.equal(result.code, 0, result.log.slice(-6000));
  assert.equal(Number(result.log.match(/Test cases\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]), 2, result.log.slice(-3000));
  const screenshots = (await fs.readdir(path.join(output, 'screenshots'))).filter(name => name.endsWith('.png')).sort();
  assert.deepEqual(screenshots, ['dialogue-after-click.png', 'dialogue-before-click.png', 'dialogue-third-line.png', 'history.png']);
  report.runtime = { cases: 2, assertions: Number(result.log.match(/Assertions\s*:\s*\d+\s*\|\s*(\d+) passed/)?.[1]), screenshots, afterTwoMoreLines: drawn.kept,
    pageInstances: [drawn.first_page, drawn.second_page, drawn.third_page], keyboard: [drawn.after_click, drawn.on_button, drawn.return_on_button, drawn.after_move, drawn.after_single_return, drawn.after_single_space],
    logicalAdvance: [drawn.legacy_click, drawn.legacy_after_move, drawn.legacy_advance, drawn.legacy_second_page],
    logicalStall: drawn.legacy_stalled ?? null, afterStalledReturn: drawn.stalled_single_return ?? null, afterSecondMove: drawn.stalled_second_move ?? null, recovery: drawn.stalled_recovery ?? null, motionDelivery: drawn.move_delivery };
  record(`在 Ren'Py 中运行（${(report.runtime as { assertions: number }).assertions} 条断言）：名牌和旁注随这部作品的说话人变化，旁白时名牌隐藏；点击按钮后页面变量由 0 变 1、提示文字改为“点过了”、徽记按动画移到终点并变淡，台词没有被推进；对话历史页为 ${lines.length} 句台词各画一行，点“返回”回到对白。`);
  record('按钮有焦点时一次回车使点击次数从 1 变 2、对白不动；对白有焦点后一次回车进入第二句、一次空格进入第三句。每句的页面实例编号都不同，新实例没有写入记录，读到初值 0。');
  record(drawn.legacy_stalled ? '旧逻辑推进停滞：指针已离开，焦点仍是按钮，计数未变。停滞时的单次回车和恢复过程另见快照。' : '对照组一次移开后，旧逻辑推进进入第二句；本次未复现停滞。');

  // Giving it all back leaves the work as it was.
  for (const page of offered) {
    const step = planExtension(work, { kind: 'restore', packageId: added.id, resourceId: page.id });
    assert.equal(step.canApply, true, step.problems.join('；'));
    work = step.candidate!;
  }
  const removal = planExtension(work, { kind: 'remove', packageId: added.id });
  assert.equal(removal.canApply, true, removal.problems.join('；'));
  const left = (await saveProject(workFile, removal.candidate!)).project;
  // A work that has used an extension keeps the newer file format; nothing else of the package remains.
  assert.deepEqual({ ...left, schemaVersion: pristine.schemaVersion }, pristine);
  report.removal = removal.impacts;
  record('逐页恢复后移除扩展：作品回到添加前的内容，自己原有的「当前说话人」参数保留。');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
  console.error(report.error);
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  if (report.status === 'failed') report.cleanup = { retained: [scratch], reason: '保留本次失败现场供诊断；调查结束后只清理该次 scratch。' };
  else try { report.cleanup = await cleanVerificationDirectories(output, ['scratch']); } catch (error) { report.cleanup = { error: String(error) }; }
  report.checks = checks;
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
