import assert from 'node:assert/strict';
import path from 'node:path';
import { effectiveUiComponents, type Project, type UiComponent } from '../../src/core/model';
import { uiBuiltinCornerBadge } from '../../src/core/ui-builtin-components';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { componentEngineIds, componentEngineItemColor, componentEngineMetadata, componentEngineStage, componentStory, componentVariables, readOnlyComponentProbe, type ComponentEngineFixture } from './component-engine-fixture';
import { renderedScreenTextHelper } from './renpy-screen-test';

function componentView(fixture: ComponentEngineFixture, project: Project, remapComponent: (id: string) => string, remapAsset: (id: string) => string, remapVariable: (id: string) => string, openingLine: string, openingText: string, followupLine: string, followupText: string, installedParts?: ReadonlyMap<string, UiComponent>) {
  const firstSlot = fixture.inventoryRoots[0];
  const badges = [firstSlot.art, firstSlot.quantity, firstSlot.trigger].map(source => {
    const host = remapComponent(source.id);
    const badge = (part: UiComponent | undefined) => part?.scriptBehaviors?.find(mount => mount.builtin?.type === uiBuiltinCornerBadge.type);
    const original = badge(source), actual = installedParts ? badge(installedParts.get(host)) : original;
    const fields = original?.builtin?.fields;
    assert.ok(fields && typeof fields.label === 'string' && typeof fields.asset === 'string', `角标夹具缺少图像或标签：${source.id}`);
    assert.ok(actual?.builtin, `接收工程缺少内置角标：${host}`);
    assert.deepEqual(actual.builtin.fields, { ...fields, asset: remapAsset(fields.asset) });
    const assetId = remapAsset(fields.asset), asset = project.assets.find(item => item.id === assetId);
    assert.ok(asset?.path, `角标素材没有保存到测试工程：${assetId}`);
    return { id: actual.id, host, kind: source.kind, label: fields.label, assetId, assetPath: asset.path.replaceAll('\\', '/'), color: componentEngineItemColor(Number(fields.asset.slice(-2))), widget: 'vn_builtin_' + actual.id };
  });
  return {
    openingLine, openingText, followupLine, followupText,
    short: { host: remapComponent(fixture.shortRoot.id), label: remapComponent(fixture.shortLabel.id) },
    long: { host: remapComponent(fixture.longRoot.id), label: remapComponent(fixture.longLabel.id) },
    continueButton: remapComponent(fixture.continueButton.id),
    event: { host: remapComponent(fixture.eventRoot.id), label: remapComponent(fixture.eventLabel.id), timerLabel: remapComponent(fixture.eventTimerLabel.id), button: remapComponent(fixture.eventButton.id), slider: remapComponent(fixture.eventSlider.id), input: remapComponent(fixture.eventTextInput.id) },
    variables: { shown: remapVariable(componentVariables.shown), hidden: remapVariable(componentVariables.hidden), slider: remapVariable(componentVariables.slider), text: remapVariable(componentVariables.text) },
    slots: fixture.inventoryRoots.map(slot => ({ host: remapComponent(slot.owner.id), art: remapComponent(slot.art.id), text: remapComponent(slot.quantity.id), button: remapComponent(slot.trigger.id), asset: remapAsset(slot.assetId), count: slot.count })),
    badges,
  };
}

type NativeView = ReturnType<typeof componentView>;

export function installedComponentNativeView(fixture: ComponentEngineFixture, project: Project, openingLine: string, openingText: string, followupLine: string, followupText: string): NativeView {
  const installation = project.extensions?.installed.find(item => item.id === componentEngineMetadata.id);
  assert.ok(installation, '接收工程保存重开后没有实际安装记录。');
  const page = installation.resources.find(item => item.kind === 'page' && item.slot === 'say');
  assert.ok(page, '接收工程缺少采用的对话页。');
  const adopted = project.extensions?.adoptions.some(item => item.packageId === installation.id && item.resourceId === page.id && item.slot === 'say');
  assert.ok(adopted, '扩展对话页没有实际采用。');
  const parts = new Map(effectiveUiComponents(project.ui).filter(part => part.page === 'say').map(part => [part.id, part]));
  const componentId = (source: string) => {
    const mapped = installation.idMap[`${page.id}/control/${source}`];
    assert.ok(mapped && mapped !== source && parts.has(mapped), `组件引用没有归入接收工程：${source}`);
    return mapped;
  };
  const assetId = (source: string) => {
    const mapped = installation.idMap[source];
    assert.ok(mapped && mapped !== source && project.assets.some(asset => asset.id === mapped), `素材引用没有归入接收工程：${source}`);
    return mapped;
  };
  const variableId = (source: string) => {
    const mapped = installation.bindings[source];
    assert.ok(mapped && mapped !== source && project.variables.some(variable => variable.id === mapped), `作品变量没有绑定到接收工程：${source}`);
    return mapped;
  };
  const view = componentView(fixture, project, componentId, assetId, variableId, openingLine, openingText, followupLine, followupText, parts);
  const mount = (id: string) => {
    const result = parts.get(id)?.scriptBehaviors?.find(item => item.version === 2);
    assert.ok(result, `接收工程缺少有效的第二版挂载：${id}`);
    return result;
  };
  for (const [timer, seconds] of [[view.short, 4], [view.long, 7]] as const) {
    assert.equal(mount(timer.host).graphId, installation.idMap[fixture.graphs.countdown.id]);
    assert.deepEqual(mount(timer.host).inputs.target, { source: 'component', componentId: timer.label });
    assert.deepEqual(mount(timer.host).inputs.seconds, { source: 'constant', value: seconds });
  }
  const event = mount(view.event.host);
  assert.equal(event.graphId, installation.idMap[fixture.graphs.eventMatrix.id]);
  for (const key of ['shown', 'hidden'] as const) assert.deepEqual(event.inputs[key], { source: 'variable', variableId: view.variables[key], access: 'readWrite' });
  assert.equal(parts.get(view.event.slider)?.parameterId, view.variables.slider);
  assert.equal(parts.get(view.event.input)?.parameterId, view.variables.text);
  for (const slot of view.slots) {
    const entry = mount(slot.host);
    assert.equal(entry.graphId, installation.idMap[fixture.graphs.itemCell.id]);
    assert.deepEqual(entry.inputs.icon, { source: 'asset', assetId: slot.asset });
    assert.deepEqual(entry.inputs.image_target, { source: 'component', componentId: slot.art });
    assert.deepEqual(entry.inputs.label, { source: 'component', componentId: slot.text });
    assert.equal(entry.eventSources?.on_click, slot.button);
    assert.equal(parts.get(slot.art)?.assetId, undefined);
  }
  return view;
}

type NativeCase = { name: string; commands: string[] };
const wait = (expression: string) => `pause until eval (${expression})`;
const check = (expression: string) => `assert eval (${expression})`;
const key = (name: string) => `keysym ${py(name)}`;
const clickWidget = (id: string, position = '(.5, .5)') => `click id ${py(id)} pos ${position}`;
const click = (id: string) => clickWidget('vn_component_' + id);
const shot = (name: string) => `screenshot ${py(name)}`;
const trace = (name: string, values: string) => `$ qa_component_trace(${py(name)}, ${values})`;
const field = (id: string, name: string) => `vn_ui_get(${py(id)}, ${py(name)})`;
const text = (id: string) => field(id, 'text');
const enabled = (id: string) => field(id, 'enabled');
const parameter = (id: string) => `vn_parameter_get(${py(id)})`;
const visible = (screen: string, words: string) => `${py(words)} in vns_test_rendered_texts(${py(screen)})`;
const widget = (screen: string, id: string) => `renpy.get_widget(${py(screen)}, ${py(id)}) is not None`;
const badge = (screen: string, mountId: string, label: string, assetPath: string, color: readonly number[]) => `qa_component_badge_drawn(${py(screen)}, ${py(mountId)}, ${py(label)}, ${py(assetPath)}, ${py([...color])})`;
const saved = (name: string) => `renpy.session[${py('qa_ce_' + name)}]`;
const testcase = (record: NativeCase) => `testcase ${record.name}:\n${record.commands.map(command => '    ' + command).join('\n')}\n`;

function starts(view: Pick<NativeView, 'openingLine' | 'openingText'>) {
  return ['pause until screen "main_menu"', clickWidget('vn_main_start'), wait(`vn_current_line == ${py(view.openingLine)} and ${visible('say', view.openingText)}`)];
}

function initial(view: NativeView) {
  const clock = (timer: NativeView['short'], seconds: number) => {
    const state = `qa_component_state(${py(timer.host)})`;
    return `${state} == ${seconds} and ${text(timer.label)} == ${py(String(seconds))}`;
  };
  const state = (host: string, name: string) => `qa_component_state(${py(host)}, ${py(name)})`;
  const timers = `qa_component_countdowns(${py(view.short.host)}, ${py(view.long.host)})`;
  const drawPair = `qa_component_draws(${py(view.short.label)}, ${py(view.long.label)}, ${timers})`;
  const beginning = [...starts(view), `$ qa_component_snapshot("first-draw")`, wait(`qa_component_records(${py(view.short.host)}) and qa_component_records(${py(view.long.host)})`), check(clock(view.short, 4)), check(clock(view.long, 7)),
    trace('initial-draw-' + view.short.host, `pair=${drawPair}, buttonEnabled=${enabled(view.continueButton)}, buttonSensitive=qa_component_button_sensitive("say", ${py(view.continueButton)}), short=qa_component_widget_details("say", ${py(view.short.label)}), long=qa_component_widget_details("say", ${py(view.long.label)}), button=qa_component_widget_details("say", ${py(view.continueButton)})`),
    check(`${drawPair} and ${enabled(view.continueButton)} is False and qa_component_button_sensitive("say", ${py(view.continueButton)}) is False`),
    check(`${parameter(view.variables.shown)} == 1 and ${parameter(view.variables.hidden)} == 0 and ${text(view.event.label)} == "show:页面显示"`),
    check(`qa_component_record(${py(view.short.host)})["key"] != qa_component_record(${py(view.long.host)})["key"]`)];
  return { beginning, clock, state, timers, drawPair };
}

function nativeInventory(view: NativeView, prefix: 'author' | 'installed'): NativeCase {
  const { beginning, state } = initial(view);
  const showChecks = view.slots.flatMap(slot => [
    check(`${state(slot.host, 'quantity')} == ${slot.count} and ${text(slot.text)} == "${slot.count}" and qa_component_draw_text("say", ${py(slot.text)}, "${slot.count}")`),
    check(`qa_component_image_asset(${py(slot.art)}) == ${py(slot.asset)} and ${widget('say', 'vn_image_' + slot.art)}`),
  ]);
  return { name: `${prefix}_inventory_blueprint_twelve_real_slots`, commands: [...beginning,
    wait(`all(vn_ui_get(identity, "imageStatus") == "loaded" for identity in ${py(view.slots.map(slot => slot.art))})`),
    ...showChecks,
    ...view.badges.map(item => check(`${widget('say', item.widget)} and ${visible('say', item.label)} and ${badge('say', item.id, item.label, item.assetPath, item.color)}`)),
    check(`len(set(qa_component_image_asset(identity) for identity in ${py(view.slots.map(slot => slot.art))})) == 12`),
    trace(`${prefix}-inventory`, `assets=[qa_component_image_asset(identity) for identity in ${py(view.slots.map(slot => slot.art))}], quantities=[qa_component_state(identity, "quantity") for identity in ${py(view.slots.map(slot => slot.host))}]`),
    shot(`${prefix}-inventory-twelve.png`),
    ...view.slots.flatMap(slot => [
      click(slot.button),
      wait(`${text(view.event.label)} == "message:${slot.count}"`),
      check(`qa_component_draw_text("say", ${py(view.event.label)}, "message:${slot.count}") and vn_current_line == ${py(view.openingLine)}`),
    ]),
    wait(`all(qa_component_state(identity, "ticks") >= 1 for identity in ${py(view.slots.map(slot => slot.host))})`),
    check(`all(qa_component_state(identity, "quantity") == index + 1 for index, identity in enumerate(${py(view.slots.map(slot => slot.host))}))`),
    shot(`${prefix}-inventory-click-message.png`),
  ] };
}

function nativeAuthorCases(fixture: ComponentEngineFixture, view: NativeView): NativeCase[] {
  const { beginning, clock, state, timers, drawPair } = initial(view);
  const opening = `vn_current_line == ${py(view.openingLine)}`;
  const stage = py(componentEngineIds.stageMinigame), stageId = py(fixture.stageObjectId);
  const stageWidget = 'vn_stage_object_' + fixture.stageObjectId;
  const stageOutletId = py(fixture.stageOutlet.id), stageOutletWidget = 'vn_stage_display_' + fixture.stageOutlet.id;
  const stageOutletBounds = `vn_ui_layout_row(${stageOutletId})["bounds"]`;
  const stageHotspotScale = Math.min(componentEngineStage.outlet.width, componentEngineStage.outlet.height);
  const stagePage = 'vn_minigame_custom';
  const stageWidgetHitMatch = `qa_component_stage_hotspot_matches(${py(stagePage)}, ${py(stageWidget)}, ${stage}, ${stageId})`;
  const stageBadgeAsset = fixture.project.assets.find(asset => asset.id === 'qa_item_art_02');
  assert.ok(stageBadgeAsset, '舞台角标缺少独立的绘制素材。');
  const stageBadge = badge(stagePage, componentEngineStage.badge.mountId, componentEngineStage.badge.label, stageBadgeAsset.path!, componentEngineItemColor(2));
  const stageRows = `qa_component_on_screen(${py(stagePage)}, vn_stage_object_hotspots, ${stage})`;
  const stageRow = `next((row for row in ${stageRows} if row["id"] == ${stageId}), None)`;
  const shown = parameter(view.variables.shown), hidden = parameter(view.variables.hidden);
  const portrait = `renpy.showing(vn_actor_tag(${py(fixture.stageActor.characterId)}, ${py(fixture.stageActor.instanceId)}))`;
  const baselinePose = `[${componentEngineStage.original.x}, ${componentEngineStage.original.y}, ${componentEngineStage.original.scale}, ${componentEngineStage.original.rotation}, ${componentEngineStage.original.opacity}]`;
  const partial = `${timers} == [3, 6]`;
  const completed = `${clock(view.short, 0)} and ${enabled(view.continueButton)} is True`;
  const second = `vn_current_line == ${py(view.followupLine)} and ${visible('say', view.followupText)}`;
  const secondFresh = `${timers} == [4, 7] and ${shown} == 2 and ${hidden} == 1 and ${enabled(view.continueButton)} is False`;
  return [
    { name: 'author_countdowns_advance_via_completion_message', commands: [...beginning,
      `$ ${saved('started')} = qa_component_clock.monotonic()`, wait(partial), check(`${drawPair} and ${opening} and ${enabled(view.continueButton)} is False`),
      wait(completed), check(`${timers} == [0, 3] and ${drawPair} and ${opening}`),
      check(`qa_component_clock.monotonic() - ${saved('started')} >= 3.0 and qa_component_button_sensitive("say", ${py(view.continueButton)}) is True`),
      trace('timer-completion', `counts=${timers}, sinceFirstDraw=qa_component_clock.monotonic() - ${saved('started')}, button=${enabled(view.continueButton)}`),
      shot('author-countdown-independent.png'), click(view.continueButton), wait(second), check(`${portrait} and vn_stage_object_get(${stageId}) is None and ${secondFresh}`),
    ] },
    { name: 'author_countdowns_midway_save_load_resume', commands: [...beginning,
      wait(partial), check(drawPair), `$ ${saved('save_pair')} = ${timers}`, `$ ${saved('save_keys')} = qa_component_countdown_keys(${py(view.short.host)}, ${py(view.long.host)})`,
      'run FileSave("component_countdowns_midway", confirm=False, slot=True)', 'assert eval renpy.can_load("component_countdowns_midway")',
      wait(completed), check(`${timers} == [0, 3] and ${drawPair}`),
      'run FileLoad("component_countdowns_midway", confirm=False, slot=True)',
      wait(`${opening} and ${drawPair}`), check(`${timers} == ${saved('save_pair')} and ${timers} == [3, 6] and ${enabled(view.continueButton)} is False`),
      check(`qa_component_countdown_keys(${py(view.short.host)}, ${py(view.long.host)}) == ${saved('save_keys')} and ${shown} == 1 and ${hidden} == 0`),
      trace('midway-restored', `saved=${saved('save_pair')}, restored=${timers}, button=${enabled(view.continueButton)}`), shot('author-countdown-loaded.png'),
      wait(`${timers} == [2, 5]`), check(drawPair), wait(completed), check(`${timers} == [0, 3] and ${drawPair}`),
      click(view.continueButton), wait(second), check(secondFresh),
    ] },
    { name: 'author_countdowns_real_story_rollback', commands: [...beginning,
      wait(partial), check(drawPair), `$ ${saved('rollback_pair')} = ${timers}`, `$ ${saved('rollback_keys')} = qa_component_countdown_keys(${py(view.short.host)}, ${py(view.long.host)})`, key('dismiss'), wait(second),
      check(`${secondFresh} and qa_component_countdown_keys(${py(view.short.host)}, ${py(view.long.host)}) != ${saved('rollback_keys')}`),
      wait(completed), check(`${timers} == [0, 3] and ${drawPair}`),
      'run Rollback()', wait(`${opening} and qa_component_records(${py(view.short.host)}) and qa_component_records(${py(view.long.host)}) and ${drawPair}`),
      check(`${timers} == ${saved('rollback_pair')} and ${timers} == [3, 6] and ${enabled(view.continueButton)} is False and ${shown} == 1 and ${hidden} == 0`),
      check(`qa_component_countdown_keys(${py(view.short.host)}, ${py(view.long.host)}) == ${saved('rollback_keys')}`),
      trace('rollback-restored', `previousCheckpoint=${saved('rollback_pair')}, restored=${timers}, button=${enabled(view.continueButton)}`), shot('author-countdown-rollback.png'),
      wait(`${timers} == [2, 5]`), check(drawPair),
    ] },
    { name: 'author_multi_event_sources_and_close', commands: [...beginning,
      click(view.event.button), wait(`${text(view.event.label)} == "click:按钮点击"`), check(`qa_component_draw_text("say", ${py(view.event.label)}, "click:按钮点击")`),
      clickWidget('vn_component_' + view.event.slider + '_control', '(.75, .5)'), wait(`${parameter(view.variables.slider)} > 60`),
      check(`${text(view.event.label)} == "value:" + str(int(${parameter(view.variables.slider)}))`),
      clickWidget('vn_component_' + view.event.input + '_edit'), `type "ENGINE-QA" id ${py('vn_component_' + view.event.input)}`,
      `keysym "K_RETURN" id ${py('vn_component_' + view.event.input)}`, wait(`${text(view.event.label)} == "text:ENGINE-QA"`),
      check(`${parameter(view.variables.text)} == "ENGINE-QA" and qa_component_draw_text("say", ${py(view.event.label)}, "text:ENGINE-QA")`),
      wait(`${state(view.event.host, 'timer_ticks')} >= 1`),
      check(`${state(view.event.host, 'timer_ticks')} == int(${state(view.event.host, 'timer_ticks')}) and ${text(view.event.timerLabel)} == "timer:" + str(int(${state(view.event.host, 'timer_ticks')}))`),
      click(view.slots[11].button), wait(`${text(view.event.label)} == "message:12"`), check(`qa_component_draw_text("say", ${py(view.event.label)}, "message:12")`),
      trace('event-sources', `count=${state(view.event.host, 'timer_ticks')}, slider=${parameter(view.variables.slider)}, text=${parameter(view.variables.text)}, message=${text(view.event.label)}, shown=${shown}, hidden=${hidden}`),
      shot('author-seven-events.png'), wait(completed), click(view.continueButton), wait(second), check(secondFresh), wait(completed), click(view.continueButton), 'pause until screen "vn_minigame_custom"',
      wait(`${shown} == 2 and ${hidden} == 2 and not qa_component_records()`), check(`${shown} == 2 and ${hidden} == 2 and not getattr(vn_component_end_page, "failures", ())`),
      trace('events-after-close', `shown=${shown}, hidden=${hidden}, sayInstances=len(qa_component_records())`),
    ] },
    nativeInventory(view, 'author'),
    { name: 'author_stage_actor_click_is_scoped_to_actual_minigame', commands: [...beginning, wait(completed), click(view.continueButton), wait(second),
      check(`${portrait} and vn_stage_object_get(${stageId}) is None and not vn_stage_object_hotspots(${stage})`),
      check(`renpy.get_screen("vn_minigame_custom") is None and not (${widget('say', stageWidget)})`),
      check(secondFresh), wait(completed), click(view.continueButton), 'pause until screen "vn_minigame_custom"',
      wait(widget(stagePage, stageWidget) + ` and ${widget(stagePage, stageOutletWidget)}`),
      check(`${portrait} and vn_stage_object_get(${stageId}) == ${stageId} and vn_stage_object_read(${stageId}, "visible") is True`),
      check(`vn_stage_display_target() == ${stageOutletId} and qa_component_on_screen(${py(stagePage)}, vn_stage_display_receiving, ${stageOutletId}) and ${widget(stagePage, stageOutletWidget)}`),
      check(`abs(${stageOutletBounds}[0] - ${componentEngineStage.outlet.x * 1280}) < 1 and abs(${stageOutletBounds}[1] - ${componentEngineStage.outlet.y * 720}) < 1 and abs(${stageOutletBounds}[2] - ${componentEngineStage.outlet.width * 1280}) < 1 and abs(${stageOutletBounds}[3] - ${componentEngineStage.outlet.height * 720}) < 1`),
      check(`len(${stageRows}) == 1 and ${stageRow} is not None and vn_minigame_get("stage_hotspot_clicked") is None and ${enabled(fixture.stageSuccess.id)} is False`),
      check(`${stageRow}["x"] >= ${stageOutletBounds}[0] and ${stageRow}["y"] >= ${stageOutletBounds}[1] and ${stageRow}["x"] + ${stageRow}["width"] <= ${stageOutletBounds}[0] + ${stageOutletBounds}[2] and ${stageRow}["y"] + ${stageRow}["height"] <= ${stageOutletBounds}[1] + ${stageOutletBounds}[3] and ${stageRow}["width"] < 0.21 * 1280 and ${stageRow}["height"] < 0.38 * 720`),
      check(stageWidgetHitMatch),
      wait(stageBadge), check(`${stageBadge} and ${visible(stagePage, componentEngineStage.badge.label)}`),
      shot('author-stage-builtin-corner-badge.png'),
      shot('author-stage-scaled-outlet.png'),
      click(fixture.stageRead.id), wait(`${text(fixture.stagePosition.id)} == "舞台横向位置: 0.5"`),
      check(`vn_stage_object_read(${stageId}, "x") == 0.5 and qa_component_draw_text(${py(stagePage)}, ${py(fixture.stagePosition.id)}, "舞台横向位置: 0.5")`),
      `$ ${saved('stage_initial_row')} = dict(${stageRow})`, shot('author-stage-read-live-property.png'),
      click(fixture.stageMove.id), wait(`abs(vn_stage_object_read(${stageId}, "x") - ${componentEngineStage.moved.x}) < .001 and abs(vn_stage_object_read(${stageId}, "opacity") - ${componentEngineStage.moved.opacity}) < .001`),
      check(`0.5 < ${stageRow}["x"] / 1280.0 < ${componentEngineStage.moved.x} and ${stageRow}["x"] - ${saved('stage_initial_row')}["x"] > ${(componentEngineStage.moved.x - componentEngineStage.original.x) * 1280 * stageHotspotScale - 2}`),
      check(`${stageRow}["x"] >= ${stageOutletBounds}[0] and ${stageRow}["x"] + ${stageRow}["width"] <= ${stageOutletBounds}[0] + ${stageOutletBounds}[2] and ${stageRow}["width"] < 0.21 * 1280`),
      check(stageWidgetHitMatch),
      check(`abs(vn_actor_instances[vn_actor_tag(${py(fixture.stageActor.characterId)}, ${py(fixture.stageActor.instanceId)})]["pose"][0] - ${componentEngineStage.moved.x}) < .001`),
      click(fixture.stageRead.id), wait(`${text(fixture.stagePosition.id)} == "舞台横向位置: 0.74"`),
      check(`qa_component_draw_text(${py(stagePage)}, ${py(fixture.stagePosition.id)}, "舞台横向位置: 0.74") and ${stageRow}["x"] > ${saved('stage_initial_row')}["x"]`),
      shot('author-stage-animated-hotspot-moved.png'),
      `$ ${saved('stage_camera_baseline')} = dict(${stageRow})`,
      `$ ${saved('stage_view_baseline')} = qa_component_stage_view_pose()`,
      click(fixture.stageCamera.id), wait(`10 <= abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"]) < 28 and bool(vn_running_blueprint_events)`),
      'run qa_component_save_stage("component_stage_camera")', 'assert eval renpy.can_load("component_stage_camera")',
      wait(`not vn_running_blueprint_events and abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"]) >= 32`),
      'run FileLoad("component_stage_camera", confirm=False, slot=True)',
      'pause until screen "vn_minigame_custom"',
      check(`abs(${saved('stage_camera_loaded')}["pose"]["camera_transform"]["xoffset"] - ${saved('stage_camera_saved')}["pose"]["camera_transform"]["xoffset"]) < 5 and vn_stage_object_read(${stageId}, "x") == ${componentEngineStage.moved.x}`),
      check(`abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"] - qa_component_stage_view_pose()["camera_transform"]["xoffset"] * ${stageHotspotScale}) < 2`),
      trace('stage-camera-restored', `saved=${saved('stage_camera_saved')}, loaded=${saved('stage_camera_loaded')}, restored=${stageRow}, pose=qa_component_stage_view_pose()`),
      shot('author-stage-camera-loaded.png'),
      wait(`not vn_running_blueprint_events and qa_component_stage_view_pose()["camera_transform"]["xoffset"] == 64 and ${stageWidgetHitMatch}`),
      check(`vn_stage_object_read(${stageId}, "x") == ${componentEngineStage.moved.x} and abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"]) >= 32 and 0 <= ${stageRow}["x"] < 1280`),
      check(`${stageRow}["x"] >= ${stageOutletBounds}[0] and ${stageRow}["y"] >= ${stageOutletBounds}[1] and ${stageRow}["x"] + ${stageRow}["width"] <= ${stageOutletBounds}[0] + ${stageOutletBounds}[2] and ${stageRow}["y"] + ${stageRow}["height"] <= ${stageOutletBounds}[1] + ${stageOutletBounds}[3]`),
      shot('author-stage-camera-reprojected-hotspot.png'),
      check(stageWidgetHitMatch),
      'click pos (64, 500)', check(`vn_minigame_get("stage_hotspot_clicked") is None and ${enabled(fixture.stageSuccess.id)} is False`),
      clickWidget(stageWidget), wait(`vn_minigame_get("stage_hotspot_clicked") is True and abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"]) < 4`),
      check(`vn_stage_object_read(${stageId}, "x") == ${componentEngineStage.moved.x} and abs(${stageRow}["x"] - ${saved('stage_camera_baseline')}["x"]) < 4`),
      check(`${enabled(fixture.stageSuccess.id)} is True and qa_component_draw_text("vn_minigame_custom", ${py(fixture.stageStatus.id)}, "收到热区消息")`),
      trace('stage-click', `target=${stageId}, hotspot=${stageRows}[0], receiver=${text(fixture.stageStatus.id)}, successButton=${enabled(fixture.stageSuccess.id)}`),
      shot('author-stage-hotspot-clicked.png'),
      `$ ${saved('stage_motion_samples')} = []`,
      click(fixture.stageCamera.id), wait(`qa_component_stage_motion_watch(${py(stageWidget)}, ${stage}, ${stageId})`),
      check(`len(${saved('stage_motion_samples')}) >= 4 and all(sample["maximumError"] < 1.5 for sample in ${saved('stage_motion_samples')})`),
      trace('stage-motion-focus', `samples=${saved('stage_motion_samples')}`),
      clickWidget(stageWidget, '(.97, .9)'), wait(`qa_component_stage_view_pose()["camera_transform"]["xoffset"] == 0 and not vn_running_blueprint_events`),
      click(fixture.stageCamera.id), wait('10 < qa_component_stage_view_pose()["camera_transform"]["xoffset"] < 30'),
      clickWidget(stageWidget, '(.97, .9)'), wait('qa_component_stage_view_pose()["camera_transform"]["xoffset"] == 0 and not vn_running_blueprint_events'),
      check(`vn_minigame_get("stage_hotspot_clicked") is True and qa_component_stage_view_pose()["camera_transform"]["xoffset"] == 0`),
      shot('author-stage-moving-edge-click.png'),
      click(fixture.stageCamera.id), wait('qa_component_stage_view_pose()["camera_transform"]["xoffset"] == 64 and not vn_running_blueprint_events'),
      click(fixture.stageSuccess.id), wait(`vn_current_node == ${py(componentEngineIds.stageResult)} and ${visible('say', componentStory.result)}`),
      check(`not vn_minigame_context and vn_stage_object_get(${stageId}) is None and not vn_stage_object_hotspots(${stage}) and vn_stage_display_target() is None and not (${widget(stagePage, stageOutletWidget)})`),
      check(`${portrait} and all(abs(actual - expected) < .001 for actual, expected in zip(vn_actor_instances[vn_actor_tag(${py(fixture.stageActor.characterId)}, ${py(fixture.stageActor.instanceId)})]["pose"], ${baselinePose}))`),
      check(`${enabled(fixture.stageSuccess.id)} is False and ${text(fixture.stageStatus.id)} == "没有收到热区消息"`),
      check(`qa_component_stage_view_pose() == ${saved('stage_view_baseline')}`),
      trace('stage-restored-after-exit', `pose=vn_actor_instances[vn_actor_tag(${py(fixture.stageActor.characterId)}, ${py(fixture.stageActor.instanceId)})]["pose"], context=vn_minigame_context, hotspots=vn_stage_object_hotspots(${stage})`),
    ] },
  ];
}

export function componentNativeCases(fixture: ComponentEngineFixture, name: 'author' | 'installed' | 'legacy', installed?: NativeView) {
  const identity = (id: string) => id;
  const original = componentView(fixture, fixture.project, identity, identity, identity, componentEngineIds.openingLine, componentStory.opening, componentEngineIds.secondLine, componentStory.second);
  const build = (): NativeCase[] => {
    if (name === 'author') return nativeAuthorCases(fixture, original);
    if (name === 'installed') {
      assert.ok(installed);
      const { beginning, clock, timers, drawPair } = initial(installed);
      return [{ name: 'installed_countdowns_in_recipient_own_story', commands: [...beginning,
        wait(`${clock(installed.short, 0)} and ${enabled(installed.continueButton)} is True`),
        check(`${timers} == [0, 3] and ${drawPair} and vn_current_line == ${py(installed.openingLine)}`),
        check(`qa_component_button_sensitive("say", ${py(installed.continueButton)}) is True and ${visible('say', installed.openingText)}`),
        trace('installed-recipient-dialogue', `text=${py(installed.openingText)}, counts=${timers}, button=${enabled(installed.continueButton)}`), shot('installed-countdowns-recipient.png'),
        click(installed.continueButton), wait(`vn_current_line == ${py(installed.followupLine)} and ${visible('say', installed.followupText)}`),
        check(`${visible('say', installed.followupText)} and qa_component_draw_text("say", ${py(installed.event.label)}, "show:页面显示") and ${timers} == [4, 7] and ${parameter(installed.variables.shown)} == 2 and ${parameter(installed.variables.hidden)} == 1`),
        trace('installed-recipient-followup', `line=vn_current_line, text=${py(installed.followupText)}, counts=${timers}`), shot('installed-recipient-followup.png'),
      ] }, nativeInventory(installed, 'installed')];
    }
    return [{ name: 'legacy_v1_component_unmodified_format_22', commands: [...starts(original),
      wait(`${text(componentEngineIds.legacyLabel)} == ${py(componentStory.legacy)}`),
      check(`qa_component_draw_text("say", ${py(componentEngineIds.legacyLabel)}, ${py(componentStory.legacy)}) and not qa_component_records()`),
      trace('legacy-readback', `caption=${text(componentEngineIds.legacyLabel)}, hasV2Runtime="vn_component_definitions" in globals()`),
      shot('legacy-format-22.png'),
    ] }];
  };
  const cases = build().filter(record => process.env.VNS_COMPONENT_ENGINE_MODE !== 'stage' || record.name === 'author_stage_actor_click_is_scoped_to_actual_minigame');
  const shots = cases.flatMap(item => item.commands.flatMap(line => line.startsWith('screenshot ') ? [JSON.parse(line.slice(11)) as string] : []));
  return { names: cases.map(item => item.name), shots, render(destination: string, saves: string, appData: string) {
    const expectedSave = py(saves.replaceAll('\\', '/')), expectedAppData = py(appData.replaceAll('\\', '/'));
    return `init -999 python:
    import renpy as qa_component_engine
    qa_component_engine.safe_mode_checked = True
${readOnlyComponentProbe(path.join(destination, 'traces'))}
${renderedScreenTextHelper}
init 100 python:
    def qa_component_snapshot(phase):
        records = [dict(host=record.get("host"), mount=record.get("mount"), key=record.get("key"), state=record.get("state"), timers=record.get("timers")) for record in qa_component_records()]
        variables = {identity: globals().get("vn_var_" + identity) for identity in ${py(Object.values((installed ?? original).variables))}}
        sessions = [dict(token=record.get("token"), page=record.get("page"), didShow=record.get("didShow"), closed=record.get("closed")) for record in globals().get("vn_ui_native_page_sessions", {}).values()]
        qa_component_trace(phase + "-" + str(qa_component_clock.monotonic_ns()), line=globals().get("vn_current_line"), records=records, variables=variables, sessions=sessions, failures=list(getattr(globals().get("vn_component_end_page"), "failures", ())))

    def qa_component_countdowns(short, long):
        return [qa_component_state(short), qa_component_state(long)]

    def qa_component_countdown_keys(short, long):
        return [qa_component_record(short)["key"], qa_component_record(long)["key"]]

    def qa_component_draw_text(screen_name, identity, value):
        screen = renpy.get_screen(screen_name)
        if screen is None: return False
        widget = screen.widgets.get("vn_component_" + identity)
        if widget is None: return False
        matches = []
        def collect(displayable):
            if not isinstance(displayable, renpy.text.text.Text): return
            drawn = renpy.test.testfocus.focus_from_displayable(displayable)
            if drawn is not None and drawn.w > 0 and drawn.h > 0 and displayable.get_all_text() == value:
                matches.append(displayable)
        widget.visit_all(collect)
        return bool(matches)

    def qa_component_draws(short, long, values):
        if not all(value == int(value) for value in values): return False
        return qa_component_draw_text("say", short, str(int(values[0]))) and qa_component_draw_text("say", long, str(int(values[1])))

    def qa_component_widget_details(screen_name, identity):
        screen = renpy.get_screen(screen_name)
        widget = screen.widgets.get("vn_component_" + identity) if screen is not None else None
        base = screen.base_widgets.get("vn_component_" + identity) if screen is not None else None
        texts = []
        def collect(displayable):
            if isinstance(displayable, renpy.text.text.Text):
                drawn = renpy.test.testfocus.focus_from_displayable(displayable)
                texts.append(dict(text=displayable.get_all_text(), width=drawn.w if drawn is not None else None, height=drawn.h if drawn is not None else None))
        if widget is not None: widget.visit_all(collect)
        return dict(widget=type(widget).__name__, base=type(base).__name__, texts=texts)

    def qa_component_badge_drawn(screen_name, mount_id, label, asset_path, expected_rgb):
        screen = renpy.get_screen(screen_name)
        badge = screen.widgets.get("vn_builtin_" + mount_id) if screen is not None else None
        if badge is None: return False
        image_paths = []
        def collect(displayable):
            filename = getattr(displayable, "filename", None)
            if isinstance(filename, str): image_paths.append(filename.replace(chr(92), "/"))
        screen.visit_all(collect)
        if asset_path not in image_paths or label not in vns_test_rendered_texts(screen_name) or not renpy.loadable(asset_path): return False
        pixel = renpy.display.im.Image(asset_path).load().get_at((0, 0))
        return [pixel.r, pixel.g, pixel.b] == expected_rgb

    def qa_component_button_sensitive(screen_name, identity):
        screen = renpy.get_screen(screen_name)
        if screen is None: return None
        button = screen.base_widgets.get("vn_component_" + identity)
        return button.is_sensitive() if isinstance(button, renpy.display.behavior.Button) else None

    def qa_component_on_screen(screen_name, query, *args):
        screen = renpy.get_screen(screen_name)
        if screen is None: return None
        renpy.display.screen.push_current_screen(screen)
        try:
            return query(*args)
        finally:
            renpy.display.screen.pop_current_screen()

    def qa_component_stage_view_pose():
        scene = renpy.game.context().scene_lists
        return {field: {name: getattr(getattr(getattr(scene, field).get("master"), "state", None), name, fallback) for name, fallback in (("xoffset", 0.0), ("yoffset", 0.0), ("zoom", 1.0), ("rotate", 0.0))} for field in ("layer_transform", "camera_transform")}

    def qa_component_stage_view_snapshot():
        context = vn_minigame_context or {}
        snapshot = context.get("stageViewCurrent") or {}
        transform = snapshot.get("camera_transform")
        scene = renpy.game.context().scene_lists
        current = scene.camera_transform.get("master")
        return dict(token=context.get("token"), prepared=context.get("stageObjectsPrepared"), currentTime=renpy.display.core.get_time(), savedTime=(snapshot.get("camera_list") or (None,))[0], liveTime=scene.camera_list.get("master", (None,))[0], savedOffset=getattr(getattr(transform, "state", None), "xoffset", None), liveOffset=getattr(getattr(current, "state", None), "xoffset", None), savedSt=getattr(transform, "st", None), liveSt=getattr(current, "st", None), owner=getattr(renpy.context(), "vn_stage_object_view_owner", None), task=vn_bp_task)

    def qa_component_save_stage(slot):
        saved = dict(pose=qa_component_stage_view_pose(), snapshot=qa_component_stage_view_snapshot(), nesting=renpy.context_nesting_level())
        renpy.session["qa_ce_stage_camera_saved"] = saved
        qa_component_trace("stage-camera-before-save", **saved)
        renpy.run(FileSave(slot, confirm=False, slot=True))

    def qa_component_stage_loaded():
        if not (vn_minigame_context or {}).get("stageViewCurrent"): return
        loaded = dict(pose=qa_component_stage_view_pose(), snapshot=qa_component_stage_view_snapshot(), nesting=renpy.context_nesting_level())
        renpy.session["qa_ce_stage_camera_loaded"] = loaded
        qa_component_trace("stage-camera-after-load", **loaded)

    config.after_load_callbacks.append(qa_component_stage_loaded)

    def qa_component_stage_motion_watch(widget_id, minigame_id, object_id):
        widget = renpy.get_widget("vn_minigame_custom", widget_id)
        row = next((item for item in qa_component_on_screen("vn_minigame_custom", vn_stage_object_hotspots, minigame_id) if item["id"] == object_id), None)
        if widget is None or row is None: return False
        focus = renpy.test.testfocus.focus_from_displayable(widget)
        offset = qa_component_stage_view_pose()["camera_transform"]["xoffset"]
        if focus is not None and 0 < offset < 64:
            drawn = (focus.x, focus.y, focus.w, focus.h)
            expected = (row["x"], row["y"], row["width"], row["height"])
            error = max(abs(actual - target) for actual, target in zip(drawn, expected))
            renpy.session["qa_ce_stage_motion_samples"].append(dict(offset=offset, drawn=drawn, expected=expected, maximumError=error))
        return offset == 64 and not vn_running_blueprint_events

    def qa_component_stage_hotspot_matches(screen_name, widget_id, minigame_id, object_id):
        screen = renpy.get_screen(screen_name)
        widget = renpy.get_widget(screen_name, widget_id) if screen is not None else None
        if widget is None: return False
        row = next((item for item in qa_component_on_screen(screen_name, vn_stage_object_hotspots, minigame_id) if item["id"] == object_id), None)
        if row is None: return False
        position = renpy.test.testfocus.find_position(widget, (.5, .5))
        expected = (row["x"] + row["width"] / 2.0, row["y"] + row["height"] / 2.0)
        matched = all(abs(actual - target) < 1.5 for actual, target in zip(position, expected))
        if not matched: qa_component_trace("stage-hotspot-mismatch", position=position, expected=expected, row=row, pose=qa_component_stage_view_pose(), nesting=renpy.context_nesting_level())
        return matched

testsuite global:
    before testcase:
        $ _test.timeout = 22.0
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ qa_component_trace("engine", savedir=qa_component_os.path.realpath(config.savedir), appdata=qa_component_os.path.realpath(qa_component_os.environ["APPDATA"]), version=renpy.version(), pid=qa_component_os.getpid())
        move pos (8, 8)
    after testcase:
        $ qa_component_snapshot("after-testcase")
        if eval not main_menu:
            run MainMenu(confirm=False)
        pause until screen "main_menu"
    teardown:
        exit

${cases.map(record => testcase({ ...record, commands: [
  `assert eval qa_component_os.path.realpath(config.savedir) == qa_component_os.path.realpath(${expectedSave})`,
  `assert eval qa_component_os.path.realpath(qa_component_os.environ["APPDATA"]) == qa_component_os.path.realpath(${expectedAppData})`,
  ...record.commands,
] })).join('\n')}`;
  } };
}
