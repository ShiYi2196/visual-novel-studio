import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createCustomUiPage } from '../src/core/game-flow';
import { createProject, projectSchema, type BlueprintGraph, type BlueprintNode, type UiComponent } from '../src/core/model';
import { mainButtonSlot, materializeMainButton } from '../src/core/ui-native-main';
import { createUiConfirmationLayout } from '../src/core/ui-native-text-authoring';
import { insertUiAuthoringObject } from '../src/core/ui-object-recipes';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { validateProject } from '../src/core/validate';
import { saveProject } from '../src/desktop/project-store';
import { pythonLiteral as py } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { finishFlowNativeVerification, flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { findScreenshot } from './lib/text-typography';
import { createObjectWorkflowRun, objectWorkflowQa as marks, workflowComponent, writeObjectWorkflowAssets } from './lib/ui-object-workflow-fixture';
import { uiObjectsDigest } from './lib/ui-objects-fixture';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const { root, output, scratch } = await createObjectWorkflowRun('native-actions');
const game = path.join(scratch, 'game'), source = path.join(scratch, 'source'), saves = path.join(scratch, 'saves'), temp = path.join(scratch, 'temp');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const previous = Object.fromEntries(['TEMP', 'TMP', 'RENPY_PATH_TO_SAVES'].map(key => [key, process.env[key]]));
const report: Record<string, unknown> = { suite: 'ui-object-native-actions', status: 'running', sdk };
const qa = { page: '港口日志', prompt: '要在航海志留下标记吗？', line: 'qa_actions_sail', story: '系统入口把船带到了海上。',
  result: 'qa_page_result', reason: 'qa_page_reason', answer: 'qa_confirm_response', unlocked: 'qa_gallery_public',
  public: '港湾封面', locked: '隐藏画面的原名', publicKey: 'qa_open_gallery_record', privateKey: 'qa_locked_gallery_record' } as const;
const privateImage = { id: 'qa_actions_private_image', name: '未公开的原图', file: 'qa-actions-private.png', rgb: [247, 9, 172] } as const;
const files = ['01-custom-page.png', '02-confirm.png', '03-confirmed.png', '04-gallery-rows.png', '05-gallery-detail.png', '06-started-story.png'] as const;

function fixture() {
  const project = createProject('组合式原生页面操作验收'); project.id = 'qa_composed_native_actions';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', textSpeed: 0 };
  project.ui.pages = { say: { showQuickMenu: false }, gallery: { layout: 'custom' } };
  project.assets = [marks.idle, marks.activeMark, privateImage].map(asset => ({ id: asset.id, kind: 'image', category: 'scene', name: asset.name, path: 'assets/' + asset.file, width: 64, height: 64 }));
  project.variables.push(...[qa.result, qa.reason, qa.answer].map(id => ({ id, name: id, type: 'string' as const, initial: '尚未返回', persistent: false })),
    { id: qa.unlocked, name: '此组已公开', type: 'boolean', initial: true, persistent: false });
  const passage = project.nodes.find(item => item.kind === 'passage'); assert.ok(passage); passage.lines = [{ id: qa.line, text: qa.story, actions: [] }];
  const start = materializeMainButton(project, mainButtonSlot('start')), gallery = materializeMainButton(project, mainButtonSlot('gallery'));
  const custom = createCustomUiPage(project, qa.page); const close = custom.components.find(part => !!part.objectId && part.kind === 'button'); assert.ok(close);
  createUiConfirmationLayout(project);
  const response = (action: 'confirmYes' | 'confirmNo') => {
    const matches = project.ui.components.filter(part => part.page === 'messageBox').flatMap(part => part.controller?.routes ?? []).filter(route => route.kind === 'action' && route.action === action);
    assert.equal(matches.length, 1);
    const button = workflowComponent(project, matches[0].targetId);
    assert.ok(button.objectId && button.kind === 'button' && button.action === undefined);
    return button.id;
  };
  const yes = response('confirmYes'), no = response('confirmNo');

  const graph = (name: string) => { const result = createBlueprintGraph('ui', name); project.blueprints.push(result); return result; };
  const node = (graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties']) => { const item = blueprintNodeDefaults(type); Object.assign(item.properties, properties); graph.nodes.push(item); return item; };
  const wire = (graph: BlueprintGraph, from: BlueprintNode, output: string, to: BlueprintNode, input = 'exec_in') => assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined);
  const opener = graph('打开日志并记下关闭结果'), show = node(opener, 'showUiPage', { pageId: custom.id, wait: true });
  const result = node(opener, 'setVariable', { variableId: qa.result }), reason = node(opener, 'setVariable', { variableId: qa.reason });
  wire(opener, opener.nodes[0], 'exec', show); wire(opener, show, 'exec_out', result); wire(opener, show, 'result', result, 'value');
  wire(opener, result, 'exec_out', reason); wire(opener, show, 'reason', reason, 'value');
  const question = graph('实际确认结果'), confirm = node(question, 'confirmMessage', { message: qa.prompt }); wire(question, question.nodes[0], 'exec', confirm);
  for (const [pin, value] of [['yes', '已同意'], ['no', '已拒绝']] as const) wire(question, confirm, pin, node(question, 'setVariable', { variableId: qa.answer, value }));
  const button = (page: 'main' | 'gallery', y: number, text: string, action: UiComponent['action'], blueprintId?: string) => {
    const owner = insertUiAuthoringObject(project, `ui:${page}`, 'button', { name: text, text, x: .68, y, width: .24, height: .09, action, blueprintId });
    const part = project.ui.components.find(item => item.kind === 'button' && item.objectId === owner.id); assert.ok(part); return part.id;
  };
  const open = button('main', .26, '查看日志', 'blueprint', opener.id), ask = button('main', .43, '询问船员', 'blueprint', question.id), back = button('gallery', .86, '离开画廊', 'return');
  const area = insertUiAuthoringObject(project, 'ui:gallery', undefined, { name: '回忆列表区域', x: .15, y: .1, width: .66, height: .68 });
  const row = insertUiAuthoringObject(project, 'ui:gallery', undefined, { name: '一条记录', parentId: area.id, x: 0, y: 0, width: 1, height: .30 });
  row.repeat = { source: 'galleryEntries', pageSize: 2, gap: 10 };
  const visible = { kind: 'compare' as const, variableId: qa.unlocked, operator: 'eq' as const, value: true };
  row.list = { lockedAssetId: marks.activeMark.id, galleryGroups: [
    { id: qa.publicKey, name: qa.public, assetIds: [marks.idle.id], unlockWhen: visible },
    { id: qa.privateKey, name: qa.locked, assetIds: [privateImage.id], unlockWhen: { ...visible, value: false } },
  ] };
  const [image, record] = addUiRepeatContent(project, row.id); const action = workflowComponent(project, record);
  assert.equal(workflowComponent(project, image).recordImage, 'thumbnail'); assert.equal(action.recordAction, 'activate');
  const name = project.ui.components.find(part => part.objectId === action.objectId && part.kind === 'text'); assert.ok(name && name.propertyControls?.text && action.text === '');
  const items = [...project.ui.components, ...custom.components]; assert.ok(items.every(item => item.objectRoot || item.objectId));
  assert.ok(start.objectId && gallery.objectId); assert.equal(start.action, 'start'); assert.equal(gallery.action, 'gallery');
  return { project: projectSchema.parse(project), ids: { start: start.id, gallery: gallery.id, open, close: close.id, custom: custom.id, ask, yes, no, back, row: row.id, record, image } };
}

function cases(ids: ReturnType<typeof fixture>['ids']) {
  const widget = (id: string) => py('vn_component_' + id), click = (id: string) => `click id ${widget(id)} pos (.5, .5)`;
  const value = (id: string) => `vn_parameter_get(${py(id)})`;
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init -999 python:
    import renpy as qa_actions_engine
    qa_actions_engine.safe_mode_checked = True

init python:
    def qa_actions_records():
        screen = renpy.get_screen("gallery")
        rows = {}
        if screen is not None:
            def inspect(child):
                action = getattr(child, "action", None)
                if isinstance(child, VnSkinButton) and isinstance(action, VnUiRecordAction) and action.component_id == ${py(ids.record)}:
                    rows[action.key] = bool(child.is_sensitive())
            screen.visit_all(inspect)
        return rows

testsuite global:
    before testcase:
        $ _test.timeout = 20
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ qa_trace("process", pid=qa_trace_os.getpid(), savedir=config.savedir, engine=renpy.version_string)
        pause until screen "main_menu"
    teardown:
        exit

testcase factory_close_and_modal_answers_resume_the_real_caller:
    assert eval (qa_trace_os.path.normcase(config.savedir) == qa_trace_os.path.normcase(${py(saves)}))
    ${click(ids.open)}
    pause until eval (${py(ids.custom)} in vn_ui_open_pages)
    assert eval (vns_test_rendered_texts("vn_blueprint_pages").count(${py(qa.page)}) == 1 and ${value(qa.result)} == "尚未返回")
    screenshot ${py(files[0])}
    ${click(ids.close)}
    pause until eval (${py(ids.custom)} not in vn_ui_open_pages and ${value(qa.reason)} == "completed")
    assert eval (renpy.get_screen("main_menu") is not None and ${value(qa.result)} == "完成" and ${value(qa.reason)} == "completed")
    ${click(ids.ask)}
    pause until screen "confirm"
    assert eval (vns_test_rendered_texts("confirm").count(${py(qa.prompt)}) == 1 and ${value(qa.answer)} == "尚未返回")
    assert eval (renpy.get_widget("confirm", ${widget(ids.no)}) is not None and renpy.get_widget("confirm", ${widget(ids.yes)}) is not None)
    screenshot ${py(files[1])}
    ${click(ids.no)}
    pause until eval (renpy.get_screen("confirm") is None and ${value(qa.answer)} == "已拒绝")
    assert eval (renpy.get_screen("main_menu") is not None and ${value(qa.answer)} == "已拒绝")
    $ qa_trace("cancel", result=${value(qa.answer)}, custom_result=${value(qa.result)}, custom_reason=${value(qa.reason)})
    ${click(ids.ask)}
    pause until screen "confirm"
    ${click(ids.yes)}
    pause until eval (renpy.get_screen("confirm") is None and ${value(qa.answer)} == "已同意")
    assert eval (renpy.get_screen("main_menu") is not None and ${value(qa.answer)} == "已同意")
    $ qa_trace("accept", result=${value(qa.answer)})
    screenshot ${py(files[2])}

testcase native_menu_slots_and_actionable_record_thumbnails:
    assert eval (renpy.get_widget("main_menu", "vn_main_gallery") is None and renpy.get_widget("main_menu", "vn_main_start") is None)
    assert eval (renpy.get_widget("main_menu", ${widget(ids.gallery)}) is not None and renpy.get_widget("main_menu", ${widget(ids.start)}) is not None)
    ${click(ids.gallery)}
    pause until screen "gallery"
    pause until eval (len(qa_actions_records()) == 2)
    assert eval (renpy.get_widget("gallery", ${py('vn_repeat_' + ids.row)}) is not None and qa_actions_records() == {${py(qa.publicKey)}: True, ${py(qa.privateKey)}: False})
    assert eval (vns_test_rendered_texts("gallery").count(${py(qa.public)}) == 1 and ${py(qa.locked)} not in vns_test_rendered_texts("gallery"))
    move pos (8, 8)
    $ qa_trace("gallery", rows=qa_actions_records(), words=vns_test_rendered_texts("gallery"))
    screenshot ${py(files[3])}
    click ${py(qa.public)}
    pause until screen "vn_gallery_image"
    assert eval (renpy.get_screen("vn_gallery_image").scope["paths"] == [${py('assets/' + marks.idle.file)}])
    screenshot ${py(files[4])}
    click id "vn_gallery_close" pos (.5, .5)
    pause until eval (renpy.get_screen("vn_gallery_image") is None and renpy.get_screen("gallery") is not None)
    ${click(ids.back)}
    pause until screen "main_menu"
    keysym "K_RETURN" id ${widget(ids.start)} pos (.5, .5)
    pause until screen "say"
    assert eval (vn_current_line == ${py(qa.line)} and renpy.get_widget("say", "what").get_all_text() == ${py(qa.story)})
    $ qa_trace("story", line=vn_current_line, words=vns_test_rendered_texts("say"))
    screenshot ${py(files[5])}
`;
}

async function checkImages() {
  return Promise.all(files.map(async name => {
    const file = await findScreenshot(path.join(output, 'screenshots'), name); assert.ok(file, name);
    const bitmap = PNG.sync.read(await fs.readFile(file)); assert.ok(bitmap.width >= 800 && bitmap.height >= 450);
    const count = (color: readonly number[]) => {
      let found = 0;
      for (let offset = 0; offset < bitmap.data.length; offset += 4) if (color.every((value, index) => Math.abs(value - bitmap.data[offset + index]) <= 3)) found++;
      return found;
    };
    const pixels = name === files[3] || name === files[4] ? { opened: count(marks.idle.rgb), placeholder: count(marks.activeMark.rgb), private: count(privateImage.rgb) } : undefined;
    if (pixels) {
      assert.ok(pixels.opened > 500, `${name} 没有显示解锁贴图：${pixels.opened}`);
      assert.equal(pixels.private, 0, `${name} 显示了未解锁的原图`);
      if (name === files[3]) assert.ok(pixels.placeholder > 500, `锁定条目缺少占位图：${pixels.placeholder}`);
    }
    return { file: path.relative(output, file), sha256: await uiObjectsDigest(file), pixels };
  }));
}

let failure: unknown;
try {
  await fs.mkdir(saves); await fs.mkdir(temp); process.env.TEMP = temp; process.env.TMP = temp; await isolateRenpySaves(scratch);
  const { project, ids } = fixture(), tests = cases(ids); report.ids = ids;
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  await writeObjectWorkflowAssets(source);
  const hidden = new PNG({ width: 64, height: 64 }); hidden.data.fill(Buffer.from([...privateImage.rgb, 255]));
  await fs.writeFile(path.join(source, 'assets', privateImage.file), PNG.sync.write(hidden));
  const projectFile = path.join(source, 'project.vns.json'); await saveProject(projectFile, project);
  await fs.copyFile(projectFile, path.join(output, 'fixture-project.vns.json')); report.projectSha256 = await uiObjectsDigest(projectFile);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const built = await buildProject({ project, projectDir: source, sdkRoot: sdk, outputDir: game, development: true });
  await fs.writeFile(path.join(output, 'build.log'), built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)); assert.ok(built.ok, built.log + JSON.stringify(built.diagnostics));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const played = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: saves, timeoutMs: 130000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), played.log); recordFlowNativeResult(report, tests, played, 2);
  const session = JSON.parse(await fs.readFile(path.join(output, 'traces/process.json'), 'utf8')).values as { pid: number; savedir: string; engine: string };
  assert.ok(Number.isSafeInteger(session.pid) && session.pid > 0); assert.equal(path.relative(saves, session.savedir), ''); assert.match(session.engine, /8\.5\.3/); report.process = session;
  assert.equal(await uiObjectsDigest(projectFile), report.projectSha256);
} catch (error) { failure = error; report.status = 'failed'; report.error = error instanceof Error ? error.stack : String(error); }
finally {
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  const preservation = await finishFlowNativeVerification(output, game, report, previous.RENPY_PATH_TO_SAVES); failure ??= preservation;
  if (!report.evidenceError) {
    if (!failure) try { report.images = await checkImages(); } catch (error) { failure = error; }
    try { const cleanup = await cleanVerificationDirectories(output, ['scratch']); report.scratchCleanup = cleanup; assert.deepEqual(cleanup.errors, []); }
    catch (error) { report.scratchCleanupError = String(error); failure ??= error; }
  }
  report.status = failure ? 'failed' : 'passed'; if (failure) report.error = failure instanceof Error ? failure.stack : String(failure);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
}
if (failure) throw failure;
