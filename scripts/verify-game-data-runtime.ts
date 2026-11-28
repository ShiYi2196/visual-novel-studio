/**
 * 游戏数据与「按数据重复」的实机验收：把夹具作品编译成 Ren'Py 游戏，在真实运行中核对
 * - 对白页上跟随游戏数据的控件随每句台词变化；
 * - 按「台词记录」重复的面板为每条记录画一行，行随长台词增高，隐藏的控件让出位置；
 * - 250 条记录时的打开耗时、滚动、条数上限与滚动条。
 * 只使用合成作品和隔离存档目录。
 */
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProject } from '../src/core/validate';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { createGameDataFixture, gameDataIconPng, gameDataLines } from './lib/game-data-fixture';
import { isolateRenpySaves } from './lib/renpy-saves';
import { preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sdk = process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime');
const runId = new Date().toISOString().replaceAll(':', '-') + '-' + Math.random().toString(16).slice(2, 8);
const output = path.join(root, 'artifacts/game-data-sources-2026-11-24/runtime', runId);
const source = path.join(output, 'source'), game = path.join(output, 'game');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', output, sdk };
const save = async () => { await fs.mkdir(output, { recursive: true }); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); };

const many = 250;
const tests = String.raw`init 1000 python:
    import json as qa_json, os as qa_os, time as qa_time
    qa_lines = @@LINES@@
    qa_report = {}

    def qa_note(name, value):
        # Kept beside the game so the checks that follow can read what was drawn.
        qa_report[name] = value
        with open(qa_os.path.join(config.basedir, "qa-report.json"), "w") as out:
            out.write(qa_json.dumps(qa_report, default=float, ensure_ascii=False, indent=1))
        return value

    def qa_plain(d):
        return d.get_all_text().replace("{{", "{")

    def qa_texts(root):
        found = []
        def walk(d):
            if isinstance(d, renpy.text.text.Text):
                found.append(qa_plain(d))
            for child in d.visit():
                if child is not None:
                    walk(child)
        if root is not None:
            walk(root)
        return found

    def qa_readout(identity):
        # What a control of the dialogue page shows; None while it is not drawn.
        widget = renpy.get_widget("say", "vn_component_" + identity)
        return None if widget is None else "".join(qa_texts(widget))

    def qa_say():
        return [qa_readout("qa_speaker"), qa_readout("qa_words"), qa_readout("qa_chapter"), qa_readout("qa_scene")]

    def qa_origin(target):
        # Where the game put the target's top-left corner, following every container's own placement.
        def walk(d, x, y):
            if d is target:
                return (x, y)
            children = getattr(d, "children", None)
            if not children:
                child = getattr(d, "child", None)
                children = [child] if child is not None else []
            offsets = getattr(d, "offsets", None) or []
            for index, child in enumerate(children):
                dx, dy = offsets[index] if index < len(offsets) else (0, 0)
                found = walk(child, x + dx, y + dy)
                if found is not None:
                    return found
            return None
        return walk(renpy.get_screen("vn_blueprint_pages"), 0, 0)

    def qa_text_height(d, width):
        # What the drawn text itself needs at that width, at the game's own resolution.
        if d.dirty or d.displayables is None:
            d.update()
        renders = dict((child, renpy.display.render.render(child, width, d.style.size, 0, 0)) for child in d.displayables)
        return renpy.text.text.Layout(d, width, 32768, renders, drawable_res=False, size_only=True).size[1]

    def qa_list(identity):
        # The list as drawn: where it scrolls, where every record's row belongs
        # ("plan"), and the top, height and texts of each row the game built ("rows").
        viewport = renpy.get_widget("vn_blueprint_pages", "vn_repeat_" + identity)
        box, rows, run = viewport.child, [], qa_runs[identity]
        for index, child in enumerate(box.children):
            texts = []
            def walk(d, clip):
                if isinstance(d, renpy.display.viewport.Viewport):
                    clip = d
                if isinstance(d, renpy.text.text.Text):
                    texts.append({"words": qa_plain(d), "box": [clip.style.xmaximum, clip.style.ymaximum], "overflow": clip.yadjustment.range, "tall": qa_text_height(d, clip.style.xmaximum), "size": d.style.size})
                for sub in d.visit():
                    if sub is not None:
                        walk(sub, clip)
            walk(child, None)
            rows.append({"top": box.offsets[index][1], "height": child.style.ymaximum, "texts": texts})
        bars = []
        renpy.get_screen("vn_blueprint_pages").visit_all(lambda d: bars.append(d) if isinstance(d, renpy.display.behavior.Bar) and d.adjustment is viewport.yadjustment else None)
        origin = qa_origin(viewport)
        # (top, height) of every record's row, from the layout the game drew with.
        plan = [[top, vn_ui_layout_size(identity, "height", layout)] for key, record, top, layout in qa_plan(run)]
        return {"left": origin[0], "top": origin[1], "width": viewport.style.xmaximum, "height": viewport.style.ymaximum,
            "value": viewport.yadjustment.value, "range": viewport.yadjustment.range, "bars": len(bars), "rows": rows,
            "count": run["count"], "total": run["total"], "content": box.style.ymaximum, "plan": plan}

    def qa_plan(run):
        # Every record's place in the list, worked out again by the game's own functions.
        spec, top, plan = run["spec"], run["y"], []
        for key, record in vn_ui_repeat_records(run):
            layout = vn_ui_repeat_row(run, record)
            if vn_ui_get(spec["row"], "visible"):
                plan.append((key, record, top, layout))
                top += vn_ui_layout_size(spec["row"], "height", layout) + spec["gap"]
        qa_row_original(None)
        return plan

    def qa_pixels(points):
        # The colour the player sees at each point of the game's own resolution.
        surface = renpy.display.draw.screenshot(renpy.game.interface.surftree)
        scale = surface.get_width() / float(config.screen_width)
        return [list(surface.get_at((min(surface.get_width() - 1, int(x * scale)), min(surface.get_height() - 1, int(y * scale)))))[:3] for x, y in points]

    def qa_row_pixels(name, drawn, x, offsets):
        # For every row that is fully in view: the colours at a few heights measured from its top or bottom edge.
        points, owners = [], []
        for index, row in enumerate(drawn["rows"]):
            top = drawn["top"] + row["top"] - drawn["value"]
            if top < drawn["top"] or top + row["height"] > drawn["top"] + drawn["height"]:
                continue
            for label, edge, offset in offsets:
                y = (top if edge == "top" else top + row["height"]) + offset
                points.append((drawn["left"] + x, y))
                owners.append((index, label))
        colours = qa_pixels(points)
        return qa_note(name, [{"row": owner[0], "at": owner[1], "colour": colour} for owner, colour in zip(owners, colours)])

    def qa_fill(count):
        # A long playthrough: every third line narrated, every seventh long, one with tags and a written brace.
        _history_list[:] = []
        for index in range(count):
            entry = renpy.character.HistoryEntry()
            entry.kind = "adv"
            entry.who = None if index % 3 == 1 else ("满穗" if index % 2 else "良")
            entry.what = ("第 %d 句。" % (index + 1)) + (qa_lines[2][1] if index % 7 == 3 else "")
            entry.who_args, entry.what_args, entry.window_args, entry.show_args, entry.image_tag, entry.voice, entry.rollback_identifier = {}, {}, {}, {}, None, None, None
            _history_list.append(entry)
        _history_list[-2].what = "{b}粗体{/b}和{{花括号}，第 %d 句。" % (count - 1)

    # How long the game takes over a list, measured around the real functions of
    # this generated game only: working it out (from the list's first statement
    # to the end of its loop, "planned" being the part that lays every record
    # out) and drawing it (the list's own viewport).
    qa_evaluations, qa_draws, qa_runs = [], [], {}
    qa_begin_original, qa_row_original, qa_render_original = vn_ui_repeat_begin, vn_game_row, renpy.display.viewport.Viewport.render

    def qa_begin(spec, rows, scroll):
        qa_begin.started, qa_begin.rows, qa_begin.inside = qa_time.perf_counter(), 0, True
        try:
            run = qa_begin_original(spec, rows, scroll)
        finally:
            qa_begin.inside = False
        qa_begin.planned = qa_time.perf_counter() - qa_begin.started
        qa_runs[spec["row"]] = run
        return run
    qa_begin.started, qa_begin.inside = None, False

    def qa_row(record=None):
        if not qa_begin.inside:
            if record is not None:
                qa_begin.rows += 1
            elif qa_begin.started is not None:
                qa_evaluations.append([qa_time.perf_counter() - qa_begin.started, qa_begin.rows, qa_begin.planned])
                qa_begin.started = None
        return qa_row_original(record)

    def qa_render(self, width, height, st, at):
        started = qa_time.perf_counter()
        result = qa_render_original(self, width, height, st, at)
        if type(self) is renpy.display.viewport.Viewport and isinstance(self.child, renpy.display.layout.MultiBox):
            qa_draws.append([qa_time.perf_counter() - started, len(self.child.children)])
        return result

    vn_ui_repeat_begin, vn_game_row = qa_begin, qa_row
    renpy.display.viewport.Viewport.render = qa_render

    def qa_timing(name):
        value = {"evaluations": list(qa_evaluations), "draws": list(qa_draws)}
        del qa_evaluations[:]
        del qa_draws[:]
        return qa_note(name, value)

    def qa_scroll(identity, value):
        # Scroll the way a bar or a drag does: through the list's own adjustment.
        renpy.get_widget("vn_blueprint_pages", "vn_repeat_" + identity).yadjustment.change(value)
        renpy.restart_interaction()

testsuite global:
    before testcase:
        $ _test.timeout = 40.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.afm_time = 30
    teardown:
        exit

testcase game_data_on_the_dialogue_page:
    pause until screen "main_menu"
    click id "vn_main_start"
    pause until screen "say"
    pause 0.4
    assert eval vn_game_data("speaker") == "满穗" and vn_game_data("hasSpeaker") is True and vn_game_data("dialogue") == "我们走吧。"
    assert eval vn_game_data("chapter") == "第一章" and vn_game_data("scene") == "开场"
    assert eval vn_game_data("skipping") is False and vn_game_data("autoForward") is False
    assert eval qa_note("say_spoken", qa_say()) == ["满穗", "我们走吧。", "第一章", "开场"]
    # A record's values have nothing to say outside a row.
    assert eval vn_game_data("historyDialogue") == "" and vn_game_data("historySpeaker") == "" and vn_game_data("historyHasSpeaker") is False
    screenshot "say-spoken.png"
    advance until eval vn_game_data("dialogue") == qa_lines[1][1]
    pause 0.4
    assert eval vn_game_data("speaker") == "" and vn_game_data("hasSpeaker") is False
    # The name plate is shown only while someone speaks.
    assert eval qa_note("say_narrated", qa_say()) == [None, "天色将明。", "第一章", "开场"]
    screenshot "say-narrated.png"
    advance until eval vn_game_data("dialogue") == qa_lines[2][1]
    pause 0.4
    assert eval qa_note("say_long", qa_say()) == ["良", qa_lines[2][1], "第一章", "开场"]
    run Preference("auto-forward", "enable")
    assert eval vn_game_data("autoForward") is True
    run Preference("auto-forward", "disable")
    assert eval vn_game_data("autoForward") is False
    advance until eval vn_game_data("dialogue") == qa_lines[3][1]
    pause 0.4
    assert eval qa_say() == ["满穗", "嗯。", "第一章", "开场"]
    # Going back a line takes the readouts back with it.
    run Rollback()
    pause 0.4
    assert eval qa_note("say_rolled_back", qa_say()) == ["良", qa_lines[2][1], "第一章", "开场"]
    advance until eval vn_game_data("dialogue") == qa_lines[3][1]
    pause 0.4

    # 台词记录 as the game keeps it, then one row for each of its records.
    assert eval [[record["historySpeaker"], record["historyDialogue"]] for record in vn_game_list("history")] == qa_lines
    assert eval [record["historyHasSpeaker"] for record in vn_game_list("history")] == [True, False, True, True]
    $ vn_ui_open_page("log_page")
    pause until eval "log_page" in vn_ui_open_pages
    pause 0.6
    $ qa_free = qa_note("free", qa_list("log_row"))
    assert eval [[text["words"] for text in row["texts"]] for row in qa_free["rows"]] == [["满穗", "我们走吧。"], ["天色将明。"], ["良", qa_lines[2][1]], ["满穗", "嗯。"]]
    assert eval all(text["overflow"] == 0 for row in qa_free["rows"] for text in row["texts"])
    assert eval qa_free["bars"] == 0
    $ qa_timing("free_timing")
    $ qa_row_pixels("free_pixels", qa_free, 5, [("top", "top", 3), ("bottom", "bottom", -3), ("below", "bottom", 5)])
    screenshot "list-free.png"
    # The page's own state is untouched by drawing rows, and the dialogue readouts still describe the line on screen.
    assert eval vn_game_data("historyDialogue") == "" and vn_game_data("dialogue") == qa_lines[3][1]
    run Function(vn_ui_close_page, "log_page")
    pause until eval "log_page" not in vn_ui_open_pages

    $ vn_ui_open_page("stack_page")
    pause until eval "stack_page" in vn_ui_open_pages
    pause 0.6
    $ qa_stack = qa_note("stack", qa_list("stack_row"))
    assert eval [[text["words"] for text in row["texts"]] for row in qa_stack["rows"]] == [["满穗", "我们走吧。"], ["", "天色将明。"], ["良", qa_lines[2][1]], ["满穗", "嗯。"]]
    assert eval all(text["overflow"] == 0 for row in qa_stack["rows"] for text in row["texts"])
    assert eval qa_stack["bars"] == 1
    $ qa_timing("stack_timing")
    $ qa_row_pixels("stack_pixels", qa_stack, 40, [("top", "top", 2), ("bar", "bottom", -26), ("bottom", "bottom", -2)])
    screenshot "list-stacked.png"
    run Function(vn_ui_close_page, "stack_page")
    pause until eval "stack_page" not in vn_ui_open_pages

    # A long playthrough: every record has its place, only the rows near the view are built.
    run Function(qa_fill, @@MANY@@)
    assert eval len(vn_game_list("history")) == @@MANY@@
    assert eval vn_game_list("history")[-2]["historyDialogue"] == "粗体和{花括号}，第 %d 句。" % (@@MANY@@ - 1)
    $ vn_ui_open_page("log_page")
    pause until eval "log_page" in vn_ui_open_pages
    pause 1.0
    $ qa_many = qa_note("many", qa_list("log_row"))
    $ qa_timing("many_timing")
    assert eval qa_many["count"] == @@MANY@@ and len(qa_many["plan"]) == @@MANY@@
    assert eval 4 < len(qa_many["rows"]) < 60
    assert eval qa_many["content"] == qa_many["total"] and qa_many["range"] == qa_many["total"] - qa_many["height"]
    # It opens at the newest record: the last row built, at the last place of the plan, ending the list.
    assert eval qa_many["range"] > 0 and abs(qa_many["value"] - qa_many["range"]) < 1
    assert eval qa_many["rows"][-1]["texts"][-1]["words"] == "第 %d 句。" % @@MANY@@
    assert eval qa_many["rows"][-1]["top"] == qa_many["plan"][-1][0] and qa_many["rows"][-1]["top"] + qa_many["rows"][-1]["height"] == qa_many["total"]
    assert eval qa_many["rows"][-2]["texts"][-1]["words"] == "粗体和{花括号}，第 %d 句。" % (@@MANY@@ - 1)
    assert eval all(text["overflow"] == 0 for row in qa_many["rows"] for text in row["texts"])
    $ qa_row_pixels("many_pixels", qa_many, 5, [("top", "top", 3), ("bottom", "bottom", -3)])
    screenshot "list-many-newest.png"
    scroll amount -6 pos (640, 360)
    pause 0.4
    $ qa_wheel = qa_note("many_after_wheel", qa_list("log_row")["value"])
    $ qa_timing("many_scroll_timing")
    assert eval qa_wheel < qa_many["value"] - 20
    screenshot "list-many-scrolled.png"
    # Far from the rows that were built: the list builds the ones now in view.
    run Function(qa_scroll, "log_row", 0)
    pause 0.6
    $ qa_first = qa_note("many_top", qa_list("log_row"))
    $ qa_timing("many_top_timing")
    assert eval qa_first["value"] == 0 and qa_first["rows"][0]["top"] == 0
    assert eval qa_first["rows"][0]["texts"][-1]["words"] == "第 1 句。" and qa_first["rows"][1]["texts"][-1]["words"] == "第 2 句。"
    assert eval 4 < len(qa_first["rows"]) < 60 and qa_first["rows"][-1]["top"] < qa_first["height"] * 3
    $ qa_row_pixels("many_top_pixels", qa_first, 5, [("top", "top", 3), ("bottom", "bottom", -3), ("below", "bottom", 5)])
    screenshot "list-many-oldest.png"
    # Wheel down notch by notch, across the edge of what was built: rows are there wherever the view stops.
    scroll amount 40 pos (640, 360)
    pause 0.8
    $ qa_down = qa_note("many_down", qa_list("log_row"))
    $ qa_timing("many_down_timing")
    assert eval qa_down["value"] > qa_first["height"] * 3
    assert eval min(row["top"] for row in qa_down["rows"]) <= qa_down["value"] and max(row["top"] + row["height"] for row in qa_down["rows"]) >= qa_down["value"] + qa_down["height"]
    $ qa_row_pixels("many_down_pixels", qa_down, 5, [("top", "top", 3), ("bottom", "bottom", -3)])
    screenshot "list-many-down.png"
    run Function(vn_ui_close_page, "log_page")
    pause until eval "log_page" not in vn_ui_open_pages

    # Opened again, it starts at the newest record again.
    $ vn_ui_open_page("log_page")
    pause until eval "log_page" in vn_ui_open_pages
    pause 0.6
    $ qa_reopened = qa_note("many_reopened", qa_list("log_row"))
    $ qa_timing("many_reopened_timing")
    assert eval qa_reopened["value"] == qa_reopened["range"] and qa_reopened["rows"][-1]["texts"][-1]["words"] == "第 %d 句。" % @@MANY@@
    run Function(vn_ui_close_page, "log_page")
    pause until eval "log_page" not in vn_ui_open_pages

    # 最多显示条数: only the newest records, and they still read as they should.
    $ vn_ui_open_page("stack_page")
    pause until eval "stack_page" in vn_ui_open_pages
    pause 0.6
    $ qa_limited = qa_note("limited", qa_list("stack_row"))
    $ qa_timing("limited_timing")
    assert eval [row["texts"][1]["words"][:8] for row in qa_limited["rows"]] == [record["historyDialogue"][:8] for record in vn_game_list("history")[-6:]]
    assert eval qa_limited["bars"] == 1
    screenshot "list-limited.png"
    run Function(vn_ui_close_page, "stack_page")
    pause until eval "stack_page" not in vn_ui_open_pages
    assert eval vn_game_data("historyDialogue") == ""
`;

try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true });
  await isolateRenpySaves(output);
  const project = createGameDataFixture();
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message), []);
  await fs.writeFile(path.join(source, 'project.vns.json'), JSON.stringify(project, null, 2));
  await fs.writeFile(path.join(source, 'assets/qa-icon.png'), gameDataIconPng());
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2));
  assert.ok(built.ok, 'build failed: ' + built.log.slice(-4000) + JSON.stringify(built.diagnostics));
  // The test language reads one simple expression after "eval"; parentheses make any expression one.
  const script = tests.replaceAll('@@LINES@@', pythonLiteral(gameDataLines.map(line => [...line]))).replaceAll('@@MANY@@', String(many))
    .replace(/^(\s+(?:assert|advance until|pause until) eval )(.+)$/gm, '$1($2)');
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), script);
  await fs.writeFile(path.join(output, 'testcases.rpy'), script);
  for (const name of ['screens.rpy', '00-vn-game-data.rpy']) await fs.copyFile(path.join(game, 'game', name), path.join(output, 'generated-' + name));
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(output, 'saves'), timeoutMs: 240_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  await preserveRenpyScreenshots(game, path.join(output, 'screenshots'));
  const drawn = JSON.parse(await fs.readFile(path.join(game, 'qa-report.json'), 'utf8').catch(() => '{}')) as Record<string, any>;
  await fs.writeFile(path.join(output, 'drawn.json'), JSON.stringify(drawn, null, 2));
  report.code = result.code;
  report.assertions = Number(result.log.match(/Assertions\s*:\s*(\d+)/)?.[1]);
  await save();
  assert.ok(result.code === 0 && /Test cases\s*:\s*1\s*\|\s*1 passed/.test(result.log), result.log.slice(-6000));

  // What the rows look like, from what the game itself reported.
  const checks: string[] = [];
  const near = (actual: number, expected: number, slack = 1.01) => Math.abs(actual - expected) <= slack;
  const sameColour = (a: number[], b: number[], slack = 14) => a.every((channel, index) => Math.abs(channel - b[index]) <= slack);
  const hex = (colour: string) => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16));
  const stepsDown = (list: any, gap: number, name: string) => {
    for (let index = 1; index < list.rows.length; index++) {
      const before = list.rows[index - 1], row = list.rows[index];
      assert.ok(near(row.top, before.top + before.height + gap), `${name}: row ${index} starts at ${row.top}, expected ${before.top + before.height + gap}`);
    }
  };

  // Freely laid out rows: 0.15 of the area's content (0.76 of 720, minus 12 + 12 of padding).
  const free = drawn.free, areaContent = 720 * .76 - 24, designed = Math.round(areaContent * .15);
  assert.ok(near(free.left, 1280 * .08 + 14) && near(free.top, 720 * .12 + 12), `the list starts at ${free.left}, ${free.top}`);
  assert.ok(near(free.width, 1280 * .84 - 28) && near(free.height, areaContent), `the list is ${free.width} x ${free.height}`);
  stepsDown(free, 10, 'free');
  assert.equal(free.rows[0].top, 0);
  for (const index of [0, 1, 3]) assert.ok(near(free.rows[index].height, designed), `a short record keeps the designed height: ${free.rows[index].height} vs ${designed}`);
  const long = free.rows[2], longWords = long.texts[1], shortWords = free.rows[0].texts[1];
  assert.ok(long.height > designed * 1.5, `the long record's row grew: ${long.height}`);
  assert.ok(longWords.tall > shortWords.tall * 2.5, `the long words take several lines: ${longWords.tall} vs ${shortWords.tall}`);
  assert.ok(near(longWords.box[1], longWords.tall), `the words' box is exactly as tall as the words: ${longWords.box[1]} vs ${longWords.tall}`);
  // The row keeps what was designed around its contents: 8 above and 8 below.
  assert.ok(near(long.height, longWords.box[1] + 16), `the row is the words plus its padding: ${long.height} vs ${longWords.box[1] + 16}`);
  assert.equal(longWords.size, shortWords.size);
  assert.ok(near(free.rows[1].texts[0].box[0], shortWords.box[0]), 'hiding the name does not move the words');
  checks.push(`自由排列：4 条记录 4 行，短台词行高 ${free.rows[0].height}px（设计值 ${designed}px），长台词行 ${long.height}px，文字框 ${longWords.box[1]}px 与实际排版高度 ${longWords.tall}px 一致，上下各留 8px`);
  const rowColour = hex('#33464f'), areaColour = hex('#1a262c');
  for (const sample of drawn.free_pixels) assert.ok(sameColour(sample.colour, sample.at === 'below' ? areaColour : rowColour), `free row ${sample.row} ${sample.at}: ${sample.colour}`);
  assert.ok(drawn.free_pixels.some((sample: any) => sample.row === 2 && sample.at === 'bottom'), 'the long row was sampled');
  checks.push(`自由排列：${drawn.free_pixels.length} 个取样点的行底色与行间区域底色都画在预期位置（含增高后的长行底边）`);

  // Stacked rows: the bar sits under the words however long they are.
  const stack = drawn.stack;
  stepsDown(stack, 6, 'stack');
  const stackDesigned = Math.round(720 * .8 * .2);
  for (const index of [0, 1, 3]) assert.ok(near(stack.rows[index].height, stackDesigned), `stacked short row: ${stack.rows[index].height} vs ${stackDesigned}`);
  assert.ok(stack.rows[2].height > stackDesigned * 1.4, `stacked long row grew: ${stack.rows[2].height}`);
  assert.ok(near(stack.rows[2].texts[1].box[1], stack.rows[2].texts[1].tall), 'stacked words fit exactly');
  assert.ok(near(stack.rows[2].texts[0].box[1], stack.rows[0].texts[0].box[1]), 'the name keeps its own height in a taller row');
  const stackRow = hex('#2c3a2c');
  for (const sample of drawn.stack_pixels) {
    if (sample.at === 'bar') assert.ok(!sameColour(sample.colour, stackRow, 20), `stack row ${sample.row}: the bar is drawn near the bottom (${sample.colour})`);
    else assert.ok(sameColour(sample.colour, stackRow), `stack row ${sample.row} ${sample.at}: ${sample.colour}`);
  }
  assert.ok(drawn.stack_pixels.filter((sample: any) => sample.at === 'bar').length >= 3, 'bars were sampled in several rows');
  checks.push(`纵向排列：长台词行 ${stack.rows[2].height}px（设计值 ${stackDesigned}px），名字高度不变，分隔条在每一行都与行底保持设计时的距离`);

  // 250 records: each has its place in the list, and the rows built are a run of those places around the view.
  const big = drawn.many, plan = big.plan as [number, number][];
  for (let index = 1; index < plan.length; index++) assert.ok(near(plan[index][0], plan[index - 1][0] + plan[index - 1][1] + 10), `place ${index} follows place ${index - 1}`);
  assert.equal(plan[0][0], 0);
  assert.ok(near(big.total, plan.at(-1)![0] + plan.at(-1)![1]), `the list is as long as its places: ${big.total}`);
  const tall = plan.filter(([, height]) => height > designed * 1.5).length;
  assert.ok(tall >= 30 && tall <= 40, `${tall} long rows`);
  const rowColourOnly = (name: string, least: number) => {
    const samples = drawn[name] as { row: number; at: string; colour: number[] }[];
    assert.ok(samples.length >= least, `${name}: ${samples.length} samples`);
    for (const sample of samples) assert.ok(sameColour(sample.colour, sample.at === 'below' ? areaColour : rowColour), `${name} row ${sample.row} ${sample.at}: ${sample.colour}`);
    return samples.length;
  };
  const builtWhereTheyBelong = (name: string) => {
    const list = drawn[name], start = plan.findIndex(([top]) => top === list.rows[0].top);
    assert.ok(start >= 0, `${name}: the first row built is at a place of the list`);
    list.rows.forEach((row: any, index: number) => assert.deepEqual([row.top, row.height], plan[start + index], `${name}: row ${index} is at place ${start + index}`));
    // Whatever is in view was built.
    assert.ok(list.rows[0].top <= list.value || start === 0, `${name}: nothing missing above the view`);
    assert.ok(list.rows.at(-1).top + list.rows.at(-1).height >= Math.min(list.total, list.value + list.height), `${name}: nothing missing below the view`);
    return { from: start + 1, to: start + list.rows.length };
  };
  const newest = builtWhereTheyBelong('many'), oldest = builtWhereTheyBelong('many_top'), middle = builtWhereTheyBelong('many_down'), reopened = builtWhereTheyBelong('many_reopened');
  assert.equal(newest.to, many);
  assert.equal(oldest.from, 1);
  assert.equal(reopened.to, many);
  assert.ok(big.rows.some((row: any) => row.texts.length === 1) && big.rows.some((row: any) => row.texts.length === 2), 'narrated rows hide the name');
  const sampled = rowColourOnly('many_pixels', 6) + rowColourOnly('many_top_pixels', 6) + rowColourOnly('many_down_pixels', 6);
  checks.push(`${many} 条记录：列表总长 ${big.total}px、${tall} 行因长台词增高；只生成视野附近的行——停在最新时第 ${newest.from}～${newest.to} 条，滚到最旧时第 ${oldest.from}～${oldest.to} 条，滚轮连续向下 40 格后第 ${middle.from}～${middle.to} 条（滚动位置 ${Math.round(drawn.many_down.value)}），重新打开又回到最新`);
  checks.push(`${many} 条记录：三处停留位置共 ${sampled} 个取样点都画着行，生成的每一行都在它该在的位置`);

  // How long the game took, as it measured itself. Reported, not judged: one run on one machine.
  const ms = (value: number) => Math.round(value * 10000) / 10;
  const timing = (name: string) => {
    const found = drawn[name] as { evaluations: [number, number, number][]; draws: [number, number][] };
    return { evaluations: found.evaluations.map(([took, rows, planned]) => ({ ms: ms(took), planMs: ms(planned), rows })), draws: found.draws.map(([took, rows]) => ({ ms: ms(took), rows })) };
  };
  const timings = Object.fromEntries(['free_timing', 'stack_timing', 'many_timing', 'many_scroll_timing', 'many_top_timing', 'many_down_timing', 'many_reopened_timing', 'limited_timing'].map(name => [name, timing(name)]));
  report.timing = {
    note: '毫秒；本机单次运行，仅供数量级参考。evaluations 是游戏每次重新计算列表（从列表的第一条语句到循环结束）的耗时，planMs 是其中为全部记录排定位置的部分，rows 是这次生成的行数；draws 是列表视口每次绘制的耗时。',
    records: many, ...timings,
  };
  const opened = timings.many_timing, again = timings.many_reopened_timing, down = timings.many_down_timing;
  assert.ok(opened.evaluations.length >= 1 && opened.evaluations.every(sample => sample.rows === big.rows.length), JSON.stringify(opened.evaluations));
  const each = (samples: { ms: number }[]) => samples.map(sample => sample.ms).join('／') || '无';
  checks.push(`${many} 条记录耗时：首次打开计算 ${each(opened.evaluations)}ms（其中排定全部位置 ${opened.evaluations.map(sample => sample.planMs).join('／')}ms）、绘制 ${each(opened.draws)}ms；再次打开计算 ${each(again.evaluations)}ms、绘制 ${each(again.draws)}ms；滚轮 40 格期间重新计算 ${down.evaluations.length} 次（${each(down.evaluations)}ms）`);
  checks.push(`滚轮在已生成范围内滚动 6 格：重新计算 ${timings.many_scroll_timing.evaluations.length} 次，滚动位置 ${Math.round(big.value)} → ${Math.round(drawn.many_after_wheel)}`);
  assert.equal(drawn.limited.rows.length, 6);
  checks.push('最多显示条数 6：只画最新 6 条，滚动条 1 个；未开启滚动条的列表 0 个');
  checks.push('对白页：说话人／台词／章节／小章节读数随每句变化，旁白时名牌隐藏，自动播放开关、回退一句后读数一致');
  report.checks = checks;
  report.status = 'passed';
  for (const check of checks) console.log('PASS ' + check);
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
  console.error(report.error);
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES; else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  // The generated game, its saves and the fixture source are scratch; reports, logs and screenshots stay.
  try { report.cleanup = await cleanVerificationDirectories(output, ['game', 'saves', 'renpy-saves', 'source']); } catch (error) { report.cleanup = { error: String(error) }; }
  await save();
  console.log(output);
}
