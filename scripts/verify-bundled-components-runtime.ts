import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { behaviorScriptTextWriteInputs } from '../src/core/behavior-script-authoring';
import type { Project, UiComponent } from '../src/core/model';
import { resolveUiLayout } from '../src/core/ui-layout';
import { uiPrefabInstanceFor } from '../src/core/ui-prefab';
import { resolveUiBehaviorEventSource } from '../src/core/ui-script-behaviors';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { confirmObjects, digest, inputAction, inside, isolate, newRun, pageParts, presenterInstance, projectFile, readProject, regular, skins, stageSnapshotAssets, templates, verifySources, type DesktopSkin, type Fingerprints, type Template } from './lib/bundled-components-fixture';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { templateFixtureDirectory } from './lib/retired-template-fixtures';
import { findScreenshot } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const run = await newRun('runtime'), isolation = await isolate(run.scratch), sdk = path.resolve(process.env.VNS_RENPY_SDK ?? inside(run.root, 'resources/runtime'));
const runs: Partial<Record<Template, Record<string, unknown>>> = {}, report: Record<string, unknown> = { suite: 'bundled-components-runtime', sdk, runs, status: 'running' };
const fileNames = ['01-title.png', '02-hover.png', '03-settings.png', '04-narration.png', '05-history.png', '06-choices.png', '07-selected.png'];
const volumeFileNames = ['03b-volume-muted.png', '03c-volume-adjusted.png'];
const packageRuns: { id: string; definition: string; targets: string[]; bodyRect: number[]; bodyColor: number[] }[] = [];
type TitleWrite = { id: string; caption: string };
type AuthoredTitle = { writes: TitleWrite[]; event: { label: string; host: string; instance: string } };
let failure: unknown, phase = '核对本轮桌面保存件';

function authoredTitle(project: Project, saved: { text: string; otherText: string; host: string; other: string; ids: string[]; scriptId: string; blueprintId: string; blueprintInstance: string; source: string }): AuthoredTitle {
  assert.ok(saved && [saved.text, saved.otherText, saved.host, saved.other, saved.scriptId].every(id => typeof id === 'string' && id.length > 0));
  assert.notEqual(saved.text, saved.otherText); assert.notEqual(saved.host, saved.other); assert.equal(new Set(saved.ids).size, 2);
  const main = pageParts(project, 'main'), script = project.blueprints.find(graph => graph.id === saved.scriptId); assert.ok(script?.script && script.componentDefinition);
  const event = main.find(component => component.id === saved.host)?.scriptBehaviors?.find(instance => instance.id === saved.blueprintInstance);
  assert.ok(event?.definition && event.graphId === saved.blueprintId && event.event === 'click' && event.sourceId === saved.source);
  assert.equal(inputAction(project, 'main', 'preferences').id, saved.source);
  const writes = [{ id: saved.text, caption: '泊位甲', host: saved.host }, { id: saved.otherText, caption: '泊位乙', host: saved.other }].map(({ id, caption, host }, index) => {
    const part = main.find(component => component.id === id), owner = main.find(component => component.id === host);
    const mount = owner?.scriptBehaviors?.find(instance => instance.id === saved.ids[index]); assert.ok(owner?.objectRoot && part?.kind === 'text' && part.objectId === host && mount?.definition);
    assert.equal(mount.graphId, script.id); assert.deepEqual(mount.inputs.target, { source: 'component', componentId: id }); assert.deepEqual(mount.inputs.caption, { source: 'constant', value: caption });
    assert.notEqual(part.text, caption, '标题的画面文字必须由实例实际写入。'); return { id, caption };
  });
  return { writes, event: { label: 'vn_blueprint_' + saved.blueprintId, host: saved.host, instance: event.id } };
}

function navigation(project: Project) {
  const entry = project.nodes.find(node => node.id === project.entryId); assert.ok(entry?.kind === 'start');
  let next = entry.next; const visited = new Set<string>();
  while (next && !visited.has(next)) {
    visited.add(next); const node = project.nodes.find(item => item.id === next); assert.ok(node, next);
    if (node.kind === 'passage') {
      const lines = node.lines.filter(line => !line.silent && line.text); if (!lines.length) { next = node.next; continue; }
      const menu = project.nodes.find(item => item.id === node.next); assert.ok(menu?.kind === 'choice' && menu.choices.length >= 2);
      const choice = menu.choices[0]; let destination = project.nodes.find(item => item.id === choice.target);
      while (destination?.kind === 'set' && !visited.has(destination.id)) { visited.add(destination.id); const target = destination.next; destination = project.nodes.find(item => item.id === target); }
      assert.ok(destination?.kind === 'passage'); const landed = destination.lines.find(line => !line.silent && line.text); assert.ok(landed); return { lines, menu, choice, landed, landedNode: destination.id };
    }
    assert.equal(node.kind, 'set'); if (node.kind === 'set') next = node.next;
  }
  throw Error('本轮模板缺少可观察的开场与第一个分支。');
}

function prefabVolumeRows(project: Project) {
  const peers = pageParts(project, 'preferences'), page = 'ui:preferences';
  const slider = (channel: 'soundVolume' | 'musicVolume') => {
    const found = peers.filter(part => part.objectId && part.kind === 'preference' && part.preference === channel && uiPrefabInstanceFor(project, part.id, page));
    assert.equal(found.length, 1, `设置页缺少独立的 ${channel} 预制体滑块。`); return found[0];
  };
  const changed = slider('soundVolume'), unchanged = slider('musicVolume');
  const active = uiPrefabInstanceFor(project, changed.id, page)!, reference = uiPrefabInstanceFor(project, unchanged.id, page)!;
  assert.equal(active.prefabId, reference.prefabId); assert.notEqual(active.id, reference.id);
  const handlers = peers.flatMap(host => (host.scriptBehaviors ?? []).filter(instance => instance.event === 'valueChanged' && resolveUiBehaviorEventSource(peers, host, instance)?.id === changed.id).map(instance => ({ host, instance })));
  assert.equal(handlers.length, 1, '音效行必须由其数值变化实例更新读数。'); const { host, instance } = handlers[0];
  const graph = project.blueprints.find(graph => graph.id === instance.graphId); assert.ok(instance.definition && graph?.script && graph.componentDefinition);
  assert.equal(uiPrefabInstanceFor(project, host.id, page)?.id, active.id);
  const valuePin = graph.exposedInputs.filter(pin => pin.dataType === 'number' && instance.inputs[pin.id]?.source === 'value'); assert.equal(valuePin.length, 1);
  const targetPins = [...behaviorScriptTextWriteInputs(graph)]; assert.equal(targetPins.length, 1); const target = instance.inputs[targetPins[0]]; assert.ok(target?.source === 'component');
  const slot = active.baseline.components.find(part => active.ids[part.id] === target.componentId); assert.equal(slot?.kind, 'text'); assert.ok(slot);
  const targetIds = [target.componentId, reference.ids[slot.id]]; assert.notEqual(targetIds[0], targetIds[1]);
  const rows = [changed, unchanged].map((bar, index) => {
    const row = index === 0 ? active : reference, id = targetIds[index], part = peers.find(part => part.id === id);
    assert.ok(part?.objectId && part.kind === 'text' && !part.binding); assert.equal(uiPrefabInstanceFor(project, id, page)?.id, row.id);
    return { channel: bar.preference!, slider: bar.id, target: id, instance: row.id };
  });
  return { rows, host: host.id, id: instance.id, graph: graph.id, valuePin: valuePin[0].id, targetPin: targetPins[0], reverse: !!changed.slider?.reverse };
}

function state(project: Project, key: Template) {
  const start = inputAction(project, 'main', 'start'), settings = inputAction(project, 'main', 'preferences'), history = inputAction(project, 'say', 'history');
  const button = (src: UiComponent) => 'vn_component_' + src.id;
  const back = (page: 'history' | 'preferences') => { const id = pageParts(project, page).find(item => item.kind === 'button' && item.action === 'return'); return id ? button(id) : 'vn_game_menu_return'; };
  const main = pageParts(project, 'main'), say = pageParts(project, 'say'), choices = pageParts(project, 'choice');
  const body = say.find(part => part.objectId && part.kind === 'text' && part.binding === 'dialogue'), who = say.find(part => part.objectId && part.kind === 'text' && part.binding === 'speaker');
  assert.ok(body && who, '渲染端必须消费宿主逻辑指定的文字组件。');
  const choice = choices.find(part => !!part.objectId && part.kind === 'choiceList') ?? choices.find(part => part.repeat?.source === 'choices'); assert.ok(choice, '选项必须由页面已创作的组件/重复行绘制。');
  const geometry = resolveUiLayout(main, project).get(start.id)?.bounds, bodyRect = resolveUiLayout(say, project).get(body.id)?.bounds, choiceRect = resolveUiLayout(choices, project).get(choice.id)?.bounds;
  assert.ok(geometry && bodyRect && choiceRect); const ui = key === 'aihong' ? main.find(part => part.kind === 'image' && part.skin?.hover && part.objectId === start.objectId) : undefined;
  if (key === 'aihong') assert.ok(ui, '哀鸿标题开始按钮须以独立图片保存交互图标。');
  return { start: button(start), settings: button(settings), history: button(history), startId: start.id, body: body.id, who: who.id, choiceWidget: (choice.repeat ? 'vn_repeat_' : 'vn_component_') + choice.id,
    settingsBack: back('preferences'), historyBack: back('history'), geometry, bodyRect, choiceRect, choiceList: choice, icon: ui, volumes: key === 'studio-wayfarer' || key === 'studio-martial-growth' ? prefabVolumeRows(project) : undefined, ...navigation(project) };
}

function volumeInteraction(volume: ReturnType<typeof prefabVolumeRows>) {
  const active = volume.rows[0], widget = py('vn_component_' + active.slider + '_control');
  const mute = volume.reverse ? '.995' : '.005', middle = volume.reverse ? '.25' : '.75';
  return `    $ qa_volume_bindings = vn_script_bindings["ui:preferences"][${py('valueChanged:' + active.slider)}]
    assert eval (len(qa_volume_bindings) == 1 and qa_volume_bindings[0]["graphId"] == ${py(volume.graph)} and qa_volume_bindings[0]["host"] == ${py(volume.host)} and qa_volume_bindings[0]["id"] == ${py(volume.id)} and qa_volume_bindings[0].get("definition") is True)
    assert eval (qa_volume_bindings[0]["inputs"][${py(volume.valuePin)}] == {"source": "value"} and qa_volume_bindings[0]["inputs"][${py(volume.targetPin)}] == {"source": "component", "componentId": ${py(active.target)}} and not vn_ui_controls[${py(active.slider)}]["handlers"])
    assert eval (all(isinstance(renpy.get_widget("preferences", "vn_component_" + row["slider"] + "_control"), VnUiBar) for row in qa_bundle_volume_rows))
    pause until eval (all(qa_bundle_volume_matches(row) for row in qa_bundle_volumes()))
    $ qa_volume_before = qa_bundle_volumes()
    assert eval (qa_volume_before[0]["value"] > 0 and all(qa_bundle_volume_matches(row) for row in qa_volume_before))
    $ qa_trace("volume-before", rows=qa_volume_before)
    move id ${widget} pos (${mute}, .5)
    click id ${widget} pos (${mute}, .5)
    pause until eval (qa_bundle_volumes()[0]["value"] == 0 and qa_bundle_volumes()[0]["words"] == ["静音"])
    $ qa_volume_muted = qa_bundle_volumes()
    assert eval (all(qa_bundle_volume_matches(row) for row in qa_volume_muted) and qa_volume_muted[0]["text"] == "静音" and qa_volume_muted[1] == qa_volume_before[1])
    $ qa_trace("volume-muted", rows=qa_volume_muted)
    screenshot ${py(volumeFileNames[0])}
    move id ${widget} pos (${middle}, .5)
    click id ${widget} pos (${middle}, .5)
    pause until eval (.68 < qa_bundle_volumes()[0]["value"] < .83 and qa_bundle_volume_matches(qa_bundle_volumes()[0]))
    $ qa_volume_adjusted = qa_bundle_volumes()
    assert eval (qa_volume_adjusted[0]["text"] != qa_volume_muted[0]["text"] and qa_volume_adjusted[1] == qa_volume_before[1] and all(qa_bundle_volume_matches(row) for row in qa_volume_adjusted))
    $ qa_trace("volume-adjusted", rows=qa_volume_adjusted)
    screenshot ${py(volumeFileNames[1])}
`;
}

function native(project: Project, key: Template, dir: string, saves: string, current: ReturnType<typeof state>, authored?: AuthoredTitle, presenterId?: string) {
  const click = (id: string) => `click id ${py(id)} pos (.5, .5)`;
  const words = (text: string) => py(text);
  const line = (row: typeof current.lines[number]) => {
    const speaker = row.speakerId && project.characters.find(item => item.id === row.speakerId)?.name;
    const ready = `vn_current_line == ${py(row.id)} and renpy.get_widget("say", "what") is not None${speaker ? ' and renpy.get_widget("say", "who") is not None' : ''}`;
    return `    pause until eval (${ready})\n    assert eval (renpy.get_widget("say", "what").get_all_text() == ${words(row.text)} and vns_test_rendered_texts("say").count(${words(row.text)}) == 1${speaker ? ' and renpy.get_widget("say", "who").get_all_text() == ' + py(speaker) : ''})`;
  };
  const first = current.lines[0], second = current.lines[1];
  const writes = authored?.writes ?? [], title = writes.map(({ id, caption }) => `    pause until eval (vn_ui_get(${py(id)}, "text") == ${py(caption)})\n    assert eval (qa_bundle_widget_texts(${py(id)}).count(${py(caption)}) == 1 and vns_test_rendered_texts("main_menu").count(${py(caption)}) == 1)\n`).join('');
  return `${flowRuntimeTraceSource(dir)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_bundle_engine
    qa_bundle_engine.safe_mode_checked = True

init python:
    def qa_bundle_widget_texts(component_id, screen_name="main_menu"):
        widget = renpy.get_widget(screen_name, "vn_component_" + component_id)
        words = []
        if widget is not None:
            def collect(displayable):
                if isinstance(displayable, renpy.text.text.Text):
                    words.append(displayable.get_all_text())
            widget.visit_all(collect)
        return words
${current.volumes ? `    qa_bundle_volume_rows = ${py(current.volumes.rows)}
    def qa_bundle_volumes():
        return [dict(row, value=vn_ui_get(row["slider"], "numberValue"), preference=vn_preference_get(row["channel"]), text=vn_ui_get(row["target"], "text"), words=qa_bundle_widget_texts(row["target"], "preferences")) for row in qa_bundle_volume_rows]
    def qa_bundle_volume_matches(row):
        expected = "静音" if row["value"] == 0 else "%d%%" % int(row["value"] * 100 + .5)
        return abs(row["preference"] - row["value"]) < .00001 and row["words"] == [expected] and row["text"] == expected and expected in vns_test_rendered_texts("preferences")
` : ''}
${authored ? `    qa_bundle_clicks = []
    def qa_bundle_observe_label(name, abnormal):
        if name == ${py(authored.event.label)}:
            task = vn_bp_task or {}
            qa_bundle_clicks.append([name, list(task.get("componentInstance") or ()), task.get("page")])
            qa_trace("title-clicks", events=qa_bundle_clicks)
    config.label_callbacks.append(qa_bundle_observe_label)
` : ''}

testsuite global:
    before testcase:
        $ _test.timeout = 40
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, appdata=qa_trace_os.environ.get("APPDATA"), version=renpy.version_string)
    teardown:
        exit

testcase bundled_${key.replaceAll('-', '_')}_input_and_story:
    pause until screen "main_menu"
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    move pos (4, 4)
    pause .35
    assert eval (renpy.get_widget("main_menu", ${py(current.start)}) is not None and renpy.get_widget("main_menu", ${py(current.settings)}) is not None)
${presenterId ? `    assert eval (not renpy.has_label(${py('vn_blueprint_' + presenterId)}) and ${py(presenterId)} not in vn_script_programs and ${py(presenterId)} not in vn_script_instance_graphs.values())\n` : ''}${title}${writes.length ? `    $ qa_trace("title-writes", targets=[dict(id=target, caption=vn_ui_get(target, "text"), words=qa_bundle_widget_texts(target)) for target in ${py(writes.map(write => write.id))}])\n` : ''}    screenshot ${py(fileNames[0])}
    move id ${py(current.start)} pos (.5, .5)
    pause until eval (vn_ui_get(${py(current.startId)}, "hovered") is True)
    pause .25
    screenshot ${py(fileNames[1])}
${authored ? '    assert eval (not qa_bundle_clicks)\n' : ''}    ${click(current.settings)}
    pause until screen "preferences"
${authored ? `    assert eval (qa_bundle_clicks == ${py([[authored.event.label, [authored.event.host, authored.event.instance], 'ui:main']])})\n` : ''}    assert eval (renpy.get_widget("preferences", ${py(current.settingsBack)}) is not None)
    screenshot ${py(fileNames[2])}
${current.volumes ? volumeInteraction(current.volumes) : ''}    ${click(current.settingsBack)}
    pause until screen "main_menu"
    keysym "K_RETURN" id ${py(current.start)} pos (.5, .5)
${line(first)}
    assert eval (renpy.get_widget("say", ${py('vn_component_' + current.body)}) is not None)
    $ qa_trace("body", id=${py(current.body)}, rect=[vn_ui_layout_observe(${py(current.body)}, field) for field in ("screenX", "screenY", "screenWidth", "screenHeight")], line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot ${py(fileNames[3])}
${second ? `    advance until ${py(second.text)}\n${line(second)}\n    assert eval (renpy.get_widget("say", ${py('vn_component_' + current.who)}) is not None)\n` : ''}    ${click(current.history)}
    pause until screen "history"
    assert eval (vn_current_line == ${py(second?.id ?? first.id)} and renpy.get_widget("history", ${py(current.historyBack)}) is not None)
    screenshot ${py(fileNames[4])}
    ${click(current.historyBack)}
    pause until screen "say"
    assert eval (vn_current_line == ${py(second?.id ?? first.id)} and renpy.get_screen("history") is None)
    advance until screen "choice"
    assert eval (vn_current_node == ${py(current.menu.id)} and renpy.get_widget("choice", ${py(current.choiceWidget)}) is not None)
    $ renpy.test.testkey.down(renpy.test.testexecution.node_executor.node, "K_LCTRL")
    pause .25
    $ renpy.test.testkey.up(renpy.test.testexecution.node_executor.node, "K_LCTRL")
    assert eval (renpy.get_screen("choice") is not None and vn_current_node == ${py(current.menu.id)})
    assert eval (${py(current.choice.text)} in vns_test_rendered_texts("choice"))
    screenshot ${py(fileNames[5])}
    click ${py(current.choice.text)}
${line(current.landed)}
    assert eval (vn_current_node == ${py(current.landedNode)} and renpy.get_screen("choice") is None)
    $ qa_trace("branch", line=vn_current_line, node=vn_current_node)
    screenshot ${py(fileNames[6])}
`;
}

async function pictures(destination: string, project: Project, current: ReturnType<typeof state>, key: Template, source: string) {
  const names = current.volumes ? [...fileNames, ...volumeFileNames] : fileNames;
  const files = await Promise.all(names.map(async name => { const file = await findScreenshot(inside(destination, 'screenshots'), name); assert.ok(file, name); const png = PNG.sync.read(await fs.readFile(file)); assert.ok(png.width >= 800 && png.height >= 450); return { file: path.relative(run.output, file), sha256: await digest(file), png }; }));
  const first = files[0].png, hover = files[1].png, area = current.geometry;
  const scaleX = first.width / project.width, scaleY = first.height / project.height; let changed = 0;
  for (let y = Math.max(0, Math.ceil((area.y + 1) * scaleY)); y < Math.min(first.height, Math.floor((area.y + area.height - 1) * scaleY)); y++) for (let x = Math.max(0, Math.ceil((area.x + 1) * scaleX)); x < Math.min(first.width, Math.floor((area.x + area.width - 1) * scaleX)); x++) {
    const index = (y * first.width + x) * 4; if ([0, 1, 2].some(offset => Math.abs(first.data[index + offset] - hover.data[index + offset]) > 12)) changed++;
  }
  assert.ok(changed > 32, `${key} 开始按钮移入后没有可分辨的局部像素变化：${changed}`);
  let texture: { samples: number; matched: number; idleSha256: string; hoverSha256: string } | undefined;
  let choiceBackdrop: { samples: number; rowFillPixels: number; distinctColors: number } | undefined;
  if (current.icon) {
    const art = async (id?: string) => { const asset = project.assets.find(item => item.id === id); assert.ok(asset); const file = await regular(inside(source, asset.path)); return { png: PNG.sync.read(await fs.readFile(file)), hash: await digest(file) }; };
    const idleArt = await art(current.icon.assetId), hoverArt = await art(current.icon.skin?.hover); assert.notEqual(idleArt.hash, hoverArt.hash);
    const idle = idleArt.png, over = hoverArt.png; assert.deepEqual([idle.width, idle.height], [over.width, over.height]);
    const dist = (left: Buffer, leftOffset: number, right: Buffer, rightOffset: number) => [0, 1, 2].reduce((sum, channel) => sum + Math.abs(left[leftOffset + channel] - right[rightOffset + channel]), 0);
    let samples = 0, matched = 0;
    for (let y = 2; y < idle.height - 2; y += 2) for (let x = 2; x < idle.width - 2; x += 2) {
      const pixel = (y * idle.width + x) * 4;
      if (idle.data[pixel + 3] < 248 || over.data[pixel + 3] < 248 || dist(idle.data, pixel, over.data, pixel) < 75) continue;
      const screenX = Math.floor((area.x + (x + .5) / idle.width * area.width) * scaleX), screenY = Math.floor((area.y + (y + .5) / idle.height * area.height) * scaleY);
      if (screenX < 0 || screenY < 0 || screenX >= first.width || screenY >= first.height) continue;
      const actual = (screenY * first.width + screenX) * 4, idleDistance = dist(first.data, actual, idle.data, pixel), hoverDistance = dist(hover.data, actual, over.data, pixel);
      samples++; if (idleDistance < 95 && hoverDistance < 95 && idleDistance + hoverDistance + 30 < dist(first.data, actual, over.data, pixel) + dist(hover.data, actual, idle.data, pixel)) matched++;
    }
    assert.ok(samples >= 50 && matched > samples / 2, `普通和悬停截图必须分别匹配真实两张按钮图片：${matched}/${samples}`);
    texture = { samples, matched, idleSha256: idleArt.hash, hoverSha256: hoverArt.hash };
    const fill = current.choiceList.style?.background, rowHeight = current.choiceList.list?.itemHeight;
    assert.ok(fill && /^#[a-f0-9]{6}$/i.test(fill) && rowHeight && current.choiceList.kind === 'choiceList');
    const rows = current.menu.choices.length, occupied = rows * rowHeight + (rows - 1) * (current.choiceList.list?.gapY ?? 10), rect = current.choiceRect;
    assert.ok(rect.height - occupied > 40, '此模板须有列表行以外的场景区域可供比对。');
    const frame = files[5].png, colors = new Set<number>(), rowColor = Number.parseInt(fill.slice(1), 16);
    let sampled = 0, painted = 0;
    for (let y = Math.ceil((rect.y + occupied + 12) * frame.height / project.height); y < (rect.y + rect.height - 12) * frame.height / project.height; y += 5) {
      for (let x = Math.ceil((rect.x + 12) * frame.width / project.width); x < (rect.x + rect.width - 12) * frame.width / project.width; x += 7) {
        const rgb = frame.data.readUIntBE((y * frame.width + x) * 4, 3); colors.add(rgb); sampled++; if (rgb === rowColor) painted++;
      }
    }
    assert.ok(sampled > 100 && colors.size > 20 && painted < sampled / 4, `选项行以外应透出场景，不应铺满行底色：${painted}/${sampled}，${colors.size} 种颜色。`);
    choiceBackdrop = { samples: sampled, rowFillPixels: painted, distinctColors: colors.size };
  }
  const body = files[3].png, sample = (Math.floor(body.height * .82) * body.width + Math.floor(body.width * .11)) * 4;
  return { images: files.map(({ png, ...record }) => ({ ...record, width: png.width, height: png.height })), hoverPixels: changed, texture, choiceBackdrop, swatch: [...body.data.subarray(sample, sample + 3)] };
}

try {
  const requested = process.env.VNS_BUNDLED_COMPONENTS_EDITOR_RUN; assert.ok(requested, '请设置 VNS_BUNDLED_COMPONENTS_EDITOR_RUN 为本轮已通过的 editor/run-*。');
  const folder = path.resolve(requested); assert.match(path.relative(inside(run.evidence, 'editor'), folder), /^run-[a-z0-9]+$/i); assert.equal(path.relative(folder, await fs.realpath(folder)), '');
  const verification = inside(folder, 'report.json'), editor = JSON.parse(await fs.readFile(await regular(verification), 'utf8'));
  assert.equal(editor.status, 'passed'); assert.equal(editor.suite, 'bundled-components-editor'); assert.deepEqual(editor.errors, []); report.desktopReportSha256 = await digest(verification);
  const fingerprints = JSON.parse(await fs.readFile(await regular(inside(folder, 'sources.json')), 'utf8')) as Fingerprints; assert.equal(await digest(inside(folder, 'sources.json')), editor.sourcesSha256);
  await verifySources(run.root, fingerprints);
  for (const key of templates) {
    phase = `${key}：验证桌面保存的成品游戏`; const snapshot = (editor.snapshots as Record<Template, DesktopSkin>)[key]; assert.equal(snapshot.project, key + '.vns.json'); assert.equal(snapshot.template, key);
    const file = await regular(inside(folder, snapshot.project)), project = await readProject(file); assert.equal(await digest(file), snapshot.sha256); confirmObjects(project);
    const original = templateFixtureDirectory(run.root, key); assert.equal(await digest(inside(original, projectFile)), snapshot.sourceSha256);
    const base = inside(run.scratch, key), source = inside(base, 'source'), saves = inside(base, 'saves'), game = inside(base, 'game'), destination = inside(run.output, key);
    await fs.mkdir(source, { recursive: true }); await fs.mkdir(saves); await fs.mkdir(destination); await isolateRenpySaves(base);
    await stageSnapshotAssets(original, project, source); await fs.copyFile(file, inside(source, projectFile));
    const current = state(project, key), item: Record<string, unknown> = { inputSha256: snapshot.sha256 }; runs[key] = item;
    const authored = key === 'studio-neutral' ? authoredTitle(project, editor.observations.instances) : undefined, presenter = skins.some(skin => skin === key) ? presenterInstance(project) : undefined;
    const tests = native(project, key, destination, saves, current, authored, presenter?.graph.id); await fs.writeFile(inside(destination, 'testcases.rpy'), tests);
    let playedError: unknown;
    try {
      const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, spineRuntimeDir: inside(run.root, 'resources/spine'), outputDir: game, development: true });
      await fs.writeFile(inside(destination, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
      await fs.writeFile(inside(game, 'game/testcases.rpy'), tests);
      const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: key === 'aihong' ? 240000 : 150000, env: { RENPY_RENDERER: 'gl2' } });
      await fs.writeFile(inside(destination, 'runtime.log'), result.log); recordFlowNativeResult(item, tests, result, 1);
    } catch (error) { playedError = error; }
    const preserved = await finishFlowNativeVerification(destination, game, item, isolation.env.RENPY_PATH_TO_SAVES, { cleanup: false }); if (playedError || preserved) throw playedError ?? preserved;
    const trace = async (id: string) => JSON.parse(await fs.readFile(inside(destination, 'traces', id + '.json'), 'utf8')).values;
    const processInfo = await trace('process'); assert.equal(path.relative(saves, processInfo.savedir), ''); assert.equal(path.relative(isolation.env.APPDATA, processInfo.appdata), ''); assert.ok(Number.isSafeInteger(processInfo.pid)); assert.match(processInfo.version, /8\.5\.3/);
    const pixels = await pictures(destination, project, current, key, source), actual = await trace('body'); assert.equal(actual.id, current.body); assert.equal(actual.rect.length, 4);
    assert.ok(actual.rect.every((value: number, index: number) => Math.abs(value - [current.bodyRect.x, current.bodyRect.y, current.bodyRect.width, current.bodyRect.height][index]) <= 2));
    assert.equal((await trace('branch')).node, current.landedNode); Object.assign(item, { process: processInfo, ...pixels, body: actual, status: 'passed' });
    if (authored) {
      const actual = await trace('title-writes'); assert.deepEqual(actual.targets.map(({ id, caption }: TitleWrite) => ({ id, caption })), authored.writes); item.titleWrites = actual.targets;
      const click = await trace('title-clicks'); assert.deepEqual(click.events, [[authored.event.label, [authored.event.host, authored.event.instance], 'ui:main']]); item.titleClicks = click.events;
    }
    if (current.volumes) {
      const [before, muted, adjusted] = await Promise.all(['volume-before', 'volume-muted', 'volume-adjusted'].map(async name => (await trace(name)).rows));
      const [sound, music] = current.volumes.rows; assert.equal(before[0].target, sound.target); assert.equal(before[1].target, music.target);
      assert.deepEqual(muted[1], before[1]); assert.deepEqual(adjusted[1], before[1]); assert.equal(muted[0].value, 0); assert.deepEqual(muted[0].words, ['静音']);
      assert.ok(adjusted[0].value > .68 && adjusted[0].value < .83); assert.deepEqual(adjusted[0].words, [Math.round(adjusted[0].value * 100) + '%']);
      item.volumeRows = { wiring: current.volumes, before, muted, adjusted };
    }
    if (presenter) {
      const { instance, graph } = presenter, targets = Object.values(instance.inputs).flatMap(input => input.source === 'component' ? [input.componentId] : []);
      assert.ok(targets.includes(current.body) && targets.includes(current.who)); packageRuns.push({ id: graph.id, definition: JSON.stringify([graph.kind, graph.name, graph.exposedInputs, graph.componentDefinition]), targets, bodyRect: actual.rect, bodyColor: pixels.swatch });
    }
    assert.equal(await digest(inside(source, projectFile)), snapshot.sha256); await fs.writeFile(inside(destination, 'report.json'), JSON.stringify(item, null, 2));
  }
  assert.equal(packageRuns.length, 2); const [first, second] = packageRuns; assert.equal(first.id, second.id); assert.equal(first.definition, second.definition);
  assert.notDeepEqual(first.targets, second.targets); assert.notDeepEqual(first.bodyRect, second.bodyRect); assert.ok(first.bodyColor.some((channel, index) => Math.abs(channel - second.bodyColor[index]) > 30));
  report.presenter = packageRuns; await verifySources(run.root, fingerprints);
} catch (error) { failure = error; }
finally {
  isolation.restore();
  try { if (Object.values(runs).some(item => item.evidenceError)) throw Error('原生日志未完整保存，保留本次 scratch。'); const cleanup = await cleanVerificationDirectories(run.output, ['scratch']); report.cleanup = cleanup; assert.deepEqual(cleanup.errors, []); } catch (error) { failure ??= error; report.cleanupError = String(error); }
  report.status = failure ? 'failed' : 'passed'; report.phase = phase; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(inside(run.output, 'report.json'), JSON.stringify(report, null, 2)); console.log(inside(run.output, 'report.json'));
}
if (failure) throw failure;
