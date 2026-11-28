import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { effectiveUiComponents, type Project, type UiComponent } from '../src/core/model';
import { assetSourcePath, parseProject } from '../src/desktop/project-store';
import { pythonLiteral } from '../src/runtime/literals';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { isolateRenpySaves } from './lib/renpy-saves';
import { findScreenshot, preserveRenpyScreenshots } from './lib/text-typography';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const projectFile = path.resolve(process.env.VNS_HUNGRY_LAMB_PROJECT ?? path.join(root, '../示例作品/饿殍·城外歇脚（原版界面对照）/project.vns.json'));
const projectDir = path.dirname(projectFile);
const referenceRoom = process.env.VNS_HUNGRY_LAMB_REFERENCE_EXPORT && path.join(process.env.VNS_HUNGRY_LAMB_REFERENCE_EXPORT, 'Assets/Resources/starveling/texture/bg/客栈1.png');
const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? path.join(root, 'resources/runtime'));
const output = path.join(root, 'artifacts/hungry-lamb-reference-2026-11-25/runtime', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8));
const scratch = path.join(output, 'scratch'), game = path.join(scratch, 'game'), shots = path.join(output, 'screenshots');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const report: Record<string, unknown> = { status: 'running', projectFile, sdk, reference: {
  title: '原版 1.43 实机标题：1463 × 914 窗口，内容位于 (0,45) 至 (1463,868)。按钮中心按内容区换算。',
  dialogue: '原作官方对白画面（不是本机跑过的原版对白）：1920 × 1080，满穗立绘头顶约 y=127，正文首字约 x=202、y=871，八个快捷按钮在右下。',
  choice: '原版 SelectionItem.prefab 的根按钮 957 × 108。原作本机选项未实测；不把示例原创的选项文案及分支等同于原作剧情。',
} };
const titleCenters = { start: [245, 521], load: [245, 595], flowchart: [245, 667], gallery: [245, 742], preferences: [1333, 833], quit: [1412, 833] } as const;
const titleSprites = { start: 'title_button_start_normal_1', load: 'title_button_continue_normal', flowchart: 'title_button_load_normal_1', gallery: 'title_button_extra_normal_1', preferences: 'title_button_sys_normal', quit: 'title_button_exit_normal' } as const;
const quickCenters = { flowchart: 1316, save: 1398, load: 1480, auto: 1561, skip: 1643, history: 1724, preferences: 1805, hideInterface: 1887 } as const;
type Rect = [number, number, number, number];
const widget = (component: UiComponent) => 'vn_component_' + component.id;

function inputs(project: Project) {
  const controls = effectiveUiComponents(project.ui), on = (page: UiComponent['page']) => controls.filter(control => control.page === page);
  const button = (page: UiComponent['page'], action: NonNullable<UiComponent['action']>) => {
    const matches = on(page).filter(control => control.kind === 'button' && control.action === action);
    assert.equal(matches.length, 1, `${page} 应有一个真正的 ${action} 按钮`);
    return widget(matches[0]);
  };
  const buttons = <Keys extends string>(keys: Record<Keys, unknown>, page: UiComponent['page']) => Object.fromEntries(Object.keys(keys).map(action => [action, button(page, action as NonNullable<UiComponent['action']>)])) as Record<Keys, string>;
  const title = buttons(titleCenters, 'main'), quick = buttons(quickCenters, 'say');
  const titleInk = Object.fromEntries(Object.entries(titleSprites).map(([key, name]) => {
    const asset = project.assets.find(item => item.name === name);
    assert.ok(asset?.kind === 'image', '缺少原版简中标题按钮图片：' + name);
    return [key, assetSourcePath(projectDir, asset)];
  }));
  const logoAsset = project.assets.find(item => item.name === 'title_logo');
  const logo = on('main').find(control => control.kind === 'image' && logoAsset && control.assetId === logoAsset.id);
  assert.ok(logo && logoAsset, '标题书法应是独立图层');
  const coverAsset = project.assets.find(item => item.name === 'title-actors');
  const cover = on('main').find(control => control.kind === 'image' && coverAsset && control.assetId === coverAsset.id);
  assert.ok(cover && coverAsset?.width === 1920 && coverAsset.height === 1080, '良和穗必须是独立的全画幅透明层');
  const choices = on('choice').filter(control => control.kind === 'choiceList');
  assert.equal(choices.length, 1, '必须使用跟随剧情数据的选项列表');
  const plates = on('say').filter(control => ['image', 'panel'].includes(control.kind) && /nameplate|nam(e|ing)[_-]?(bg|plate|background)|名牌|姓名底|名字底|名框|姓名框/i.test([control.id, control.name, project.assets.find(asset => asset.id === control.assetId)?.name].join(' '))).map(widget);
  const speaker = project.characters.find(character => character.name === '满穗');
  const normal = speaker?.expressions.find(expression => expression.id === speaker.defaultExpressionId) ?? speaker?.expressions[0];
  const portrait = project.assets.find(asset => asset.id === normal?.assetId);
  assert.ok(speaker && portrait?.kind === 'image', '工程必须保留满穗的通常表情');
  const passages = project.nodes.filter(node => node.kind === 'passage');
  const lines = passages.flatMap(passage => passage.lines);
  const line = (id: string) => { const found = lines.find(item => item.id === id); assert.ok(found && found.text.trim(), '缺少剧情锚点：' + id); return found; };
  const arrival = line('line_arrival'), camp = arrival.actions.find(action => action.kind === 'background');
  assert.ok(camp?.kind === 'background');
  const fork = project.nodes.find(node => node.kind === 'choice');
  assert.ok(fork?.kind === 'choice' && fork.choices.length === 2);
  const branches = fork.choices.map(choice => {
    const branch = passages.find(node => node.id === choice.target);
    const joined = passages.find(node => node.id === branch?.next);
    assert.ok(branch?.lines[0]?.text && joined?.lines[0]?.text);
    return { choice, branch, joined };
  });
  assert.equal(branches[0].joined.id, branches[1].joined.id);
  assert.notEqual(branches[0].branch.id, branches[1].branch.id);
  return { title, quick, titleInk: { ...titleInk, logo: assetSourcePath(projectDir, logoAsset) } as Record<string, string>, logo: widget(logo), cover: widget(cover), coverPath: assetSourcePath(projectDir, coverAsset), choices: widget(choices[0]), plates, speaker, portrait, arrival, campTag: 'vn_background_' + camp.assetId, narrator: line('line_road'), named: line('line_man_sui'), branches };
}

function cases(data: ReturnType<typeof inputs>) {
  const literal = pythonLiteral;
  const click = (id: string) => `    click id ${literal(id)} pos (0.5, 0.5)`;
  const snapshot = (name: string, host: string, ids: Record<string, string>, actor?: string) => `    $ qa_reference_snapshot(${literal(name)}, ${literal(host)}, ${literal(ids)}, ${literal(actor ?? null)})`;
  const quickButton = (action: 'history' | 'preferences', line: string) => [`    run Function(renpy.test.testmouse.click_mouse, 1, ${quickCenters[action]}, 1050, _update_screens=False)`, `    pause until screen "${action}"`, `    assert screen "${action}"`, `    screenshot "quick-${action}.png"`, '    keysym "K_ESCAPE"', `    pause until ${literal(line)}`, `    assert eval vn_current_line == ${literal(data.named.id)}`];
  const speakerProbe = Object.fromEntries(data.plates.map(id => [id, id]));
  const checkPlates = (named: boolean) => data.plates.map(id => `    assert eval (qa_reference_rect("say", ${literal(id)}) is ${named ? 'not ' : ''}None)`);
  const actor = 'vn_actor_' + data.speaker.id;
  const roomProbe = !referenceRoom ? [] : [`    advance until ${literal(data.arrival.text)}`, '    pause 0.6',
    `    assert eval not vn_current_speaker and renpy.showing(${literal(actor)}) and renpy.showing(${literal(data.campTag)})`,
    `    run Function(renpy.show, ${literal(data.campTag)}, what=Image("qa_reference_inn.png"))`, '    pause 0.4', '    screenshot "inn-reference.png"',
    `    run Function(renpy.show, ${literal(data.campTag)})`, '    pause 0.2'];
  const branchCases = data.branches.map(({ choice, branch, joined }, index) => [
    `testcase hungry_lamb_${choice.id}:`, '    pause until screen "main_menu"', '    pause 0.4',
    ...(index === 0 ? ['    move pos (960, 400)', '    pause 0.2', snapshot('title', 'main_menu', { ...data.title, logo: data.logo, actors: data.cover }), '    screenshot "title.png"', click(data.title.preferences), '    pause until screen "preferences"', '    assert screen "preferences"', '    keysym "K_ESCAPE"', '    pause until screen "main_menu"'] : []),
    click(data.title.start), `    pause until ${literal(data.narrator.text)}`, '    pause 0.4',
    `    assert eval not vn_current_speaker and vn_current_line == ${literal(data.narrator.id)}`,
    `    assert eval renpy.get_widget("say", "who") is None and ${literal(data.speaker.name)} not in vns_test_rendered_texts("say")`, ...checkPlates(false),
    ...(index === 0 ? [snapshot('narration', 'say', { body: 'what', ...speakerProbe }), '    screenshot "narration.png"', ...roomProbe] : []),
    `    advance until ${literal(data.named.text)}`, '    pause 1.0', `    assert eval vn_current_speaker == ${literal(data.speaker.id)} and renpy.showing(${literal(actor)})`,
    `    assert eval ${literal(data.speaker.name)} in vns_test_rendered_texts("say")`, ...checkPlates(true),
    ...(index === 0 ? [snapshot('named', 'say', { body: 'what', ...data.quick, ...speakerProbe }, actor), '    screenshot "named.png"', ...quickButton('history', data.named.text), ...quickButton('preferences', data.named.text)] : []),
    '    advance until screen "choice"', '    pause 0.3', `    assert ${literal(choice.text)}`,
    snapshot('choices-' + index, 'choice', { first: data.choices + '_choice_0', second: data.choices + '_choice_1' }), `    screenshot "choices-${index}.png"`,
    `    run Function(qa_click_choice, ${literal(data.choices + '_choice_' + index)}, _update_screens=False)`, `    pause until ${literal(branch.lines[0].text)}`, `    assert eval vn_current_node == ${literal(branch.id)}`,
    `    screenshot "branch-${index}.png"`, `    advance until ${literal(joined.lines[0].text)}`, `    assert eval vn_current_node == ${literal(joined.id)}`,
    '    advance until screen "main_menu"', '    assert screen "main_menu"', '',
  ].join('\n'));
  return `${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init python:
    def qa_reference_rect(host, identity):
        item = renpy.get_widget(host, identity)
        focus = renpy.test.testfocus.focus_from_displayable(item) if item is not None else None
        if focus is None or focus.x is None or not focus.w or not focus.h:
            return None
        return [float(value) for value in (focus.x, focus.y, focus.w, focus.h)]

    def qa_reference_snapshot(name, host, identities, actor):
        qa_trace(name, boxes={key: qa_reference_rect(host, identity) for key, identity in identities.items()},
                 design=[config.screen_width, config.screen_height], actor=renpy.get_image_bounds(actor) if actor else None,
                 text=vns_test_rendered_texts(host))

    def qa_click_choice(identity):
        left, top, width, height = qa_reference_rect("choice", identity)
        renpy.test.testmouse.click_mouse(1, int(left + width / 2), int(top + height / 2))

testsuite global:
    before testcase:
        $ _test.timeout = 24.0
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
    teardown:
        exit

${branchCases.join('\n')}`;
}

function matchSprite(asset: PNG, drawn: PNG, rect: Rect, step: number, maxY = 1080) {
  let matching = 0, samples = 0;
  for (let row = 2; row < asset.height; row += step) for (let column = 2; column < asset.width; column += step) {
    const offset = (row * asset.width + column) * 4, designY = rect[1] + (row + .5) * rect[3] / asset.height;
    if (asset.data[offset + 3] < 248 || designY < 0 || designY >= maxY) continue;
    const horizontal = Math.floor((rect[0] + (column + .5) * rect[2] / asset.width) * drawn.width / 1920);
    const vertical = Math.floor(designY * drawn.height / 1080);
    if (horizontal < 0 || horizontal >= drawn.width) continue;
    samples++;
    const screenOffset = (vertical * drawn.width + horizontal) * 4;
    if ([0, 1, 2].every(channel => Math.abs(asset.data[offset + channel] - drawn.data[screenOffset + channel]) < 36)) matching++;
  }
  return { matching, samples, fraction: matching / Math.max(samples, 1) };
}

async function inspectScreens(data: ReturnType<typeof inputs>) {
  const traces = async (name: string) => JSON.parse(await fs.readFile(path.join(output, 'traces', name + '.json'), 'utf8')).values as { boxes: Record<string, Rect | null>; design: number[]; actor: Rect | null };
  const image = async (name: string) => { const file = await findScreenshot(shots, name + '.png'); assert.ok(file, '缺少截图：' + name); return PNG.sync.read(await fs.readFile(file)); };
  const near = (actual: number, expected: number, tolerance: number, label: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}：实机 ${actual.toFixed(1)}，参照 ${expected.toFixed(1)} ± ${tolerance}`);
  const box = (value: Rect | null, key: string) => { assert.ok(value?.length === 4 && value.every(Number.isFinite), `找不到实际绘制范围：${key}`); return value; };
  const measure = (rect: Rect) => ({ centerX: rect[0] + rect[2] / 2, centerY: rect[1] + rect[3] / 2, width: rect[2], height: rect[3] });
  const title = await traces('title'), named = await traces('named'), narration = await traces('narration');
  assert.deepEqual(title.design, [1920, 1080]);
  const titleImage = await image('title'), titlePixels: Record<string, ReturnType<typeof matchSprite>> = {};
  for (const [key, file] of Object.entries(data.titleInk)) {
    const pixels = matchSprite(PNG.sync.read(await fs.readFile(file)), titleImage, box(title.boxes[key], key), 3);
    titlePixels[key] = pixels;
    assert.ok(pixels.samples >= 50 && pixels.fraction >= .7, `${key} 的标题实机像素与对应的简中精灵不吻合：${pixels.matching}/${pixels.samples}`);
  }
  const coverPixels = matchSprite(PNG.sync.read(await fs.readFile(data.coverPath)), titleImage, box(title.boxes.actors, '良和穗'), 12, 985);
  assert.ok(coverPixels.samples > 1500 && coverPixels.fraction >= .78, `实机标题中没有正确画出双人层：${coverPixels.matching}/${coverPixels.samples}`);
  for (const [key, [horizontal, vertical]] of Object.entries(titleCenters)) {
    const actual = measure(box(title.boxes[key], key));
    near(actual.centerX, horizontal / 1463 * 1920, 17, '标题 ' + key + ' 中心 X');
    near(actual.centerY, (vertical - 45) / 823 * 1080, 18, '标题 ' + key + ' 中心 Y');
    near(actual.width, ['preferences', 'quit'].includes(key) ? 86 : 263, 5, '标题 ' + key + ' 宽');
  }
  for (const [key, horizontal] of Object.entries(quickCenters)) {
    const actual = measure(box(named.boxes[key], key));
    near(actual.centerX, horizontal, 16, '对白快捷项 ' + key + ' 中心 X');
    near(actual.centerY, 1050, 15, '对白快捷项 ' + key + ' 中心 Y');
  }
  const body = box(narration.boxes.body, '旁白文字');
  near(body[0], 202, 30, '旁白左边缘'); near(body[1], 871, 38, '旁白首行');
  const original = PNG.sync.read(await fs.readFile(assetSourcePath(projectDir, data.portrait)));
  const drawn = await image('named');
  near(drawn.width / drawn.height, 1920 / 1080, .01, '游戏截图画幅');
  const actor = box(named.actor, '满穗立绘');
  const opaqueTop = Array.from({ length: original.height }, (_, row) => row).find(row => {
    let visible = 0;
    for (let column = 0; column < original.width; column++) if (original.data[(row * original.width + column) * 4 + 3] >= 180) visible++;
    return visible >= 4;
  });
  assert.notEqual(opaqueTop, undefined, '立绘里没有可见像素');
  const head = actor[1] + opaqueTop! * actor[3] / original.height;
  near(head, 127, 22, '与官方图相比的满穗头顶'); near(actor[0] + actor[2] / 2, 960, 25, '满穗水平中心');
  assert.ok(actor[1] + actor[3] > 1100, '原作这处取景中立绘下端延伸到画面外');
  const portraitPixels = matchSprite(original, drawn, actor, 9, 700);
  assert.ok(portraitPixels.samples >= 120 && portraitPixels.fraction >= .78, `游戏截图与满穗原始立绘不吻合：${portraitPixels.matching}/${portraitPixels.samples}`);
  const forks = [];
  for (const index of [0, 1]) {
    const choices = (await traces('choices-' + index)).boxes;
    const first = measure(box(choices.first, '拨火')), second = measure(box(choices.second, '递水'));
    for (const item of [first, second]) {
      near(item.centerX, 960, 20, '原版选项水平中心'); near(item.width, 957, 20, '原版选项预制体宽'); near(item.height, 108, 5, '原版选项预制体高');
    }
    assert.ok(second.centerY - first.centerY >= first.height - 1, '两个剧情选项不能重叠');
    forks.push(choices);
  }
  assert.deepEqual(forks[0], forks[1], '两次开局的两个分支命中区必须一致');
  const screenshots = ['title', 'narration', 'named', 'quick-history', 'quick-preferences', 'choices-0', 'choices-1', 'branch-0', 'branch-1'];
  if (referenceRoom) {
    const room = PNG.sync.read(await fs.readFile(referenceRoom));
    assert.deepEqual([room.width, room.height], [1920, 1080]);
    const actual = await image('inn-reference');
    const pixels = matchSprite(room, actual, [0, 0, 1920, 1080], 15, 610);
    assert.ok(pixels.fraction >= .72, '临时同镜头对照未显示原作客栈');
    report.referenceRoom = { file: '客栈1.png', pixels, screenshot: 'inn-reference.png', scope: '只在隔离游戏换一次背景，台词仍为样品原创。' };
    screenshots.push('inn-reference');
  }
  for (const name of screenshots) assert.ok(await findScreenshot(shots, name + '.png'), '缺少截图：' + name);
  return { title: title.boxes, titlePixels, coverPixels, dialogue: named.boxes, actor, head, portraitPixels, choices: forks, screenshots };
}

await fs.mkdir(output, { recursive: true });
try {
  await isolateRenpySaves(scratch);
  const source = await fs.readFile(projectFile);
  const project = parseProject(JSON.parse(source.toString('utf8'))).project;
  const credits = project.extensions?.credits?.find(entry => entry.id === 'local.hungry-lamb-art');
  assert.deepEqual(new Set(credits?.resourceIds), new Set(project.assets.map(asset => asset.id)), '实际使用的本机素材都应注明来源');
  for (const asset of project.assets) {
    assert.ok(!asset.externalPath && !Object.keys(asset.externalFiles ?? {}).length, `示例不能依赖导出目录：${asset.name}`);
    assert.ok((await fs.stat(assetSourcePath(projectDir, asset))).isFile(), `找不到本机副本：${asset.name}`);
  }
  report.portableAssets = project.assets.length;
  const data = inputs(project);
  const tests = cases(data);
  await fs.writeFile(path.join(output, 'testcases.rpy'), tests);
  const build = await buildProject({ project, projectDir, sdkRoot: sdk, outputDir: game, development: true });
  const log = build.log + '\n' + JSON.stringify(build.diagnostics, null, 2);
  await fs.writeFile(path.join(output, 'build.log'), log);
  assert.ok(build.ok, log);
  if (referenceRoom) await fs.copyFile(referenceRoom, path.join(game, 'game/qa_reference_inn.png'));
  await fs.writeFile(path.join(game, 'game/testcases.rpy'), tests);
  const result = await runRenpy(sdk, game, ['test', '--report-detailed'], { savedir: path.join(scratch, 'saves'), timeoutMs: 180_000, env: { RENPY_RENDERER: 'gl2' } });
  await fs.writeFile(path.join(output, 'runtime.log'), result.log);
  await preserveRenpyScreenshots(game, shots);
  recordFlowNativeResult(report, tests, result, 2);
  report.measured = await inspectScreens(data);
  assert.deepEqual(await fs.readFile(projectFile), source, '验收不应改写示例工程');
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(report.error); process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const cleanup = await cleanVerificationDirectories(output, ['scratch']);
  report.cleanup = cleanup;
  if (cleanup.errors.length) { report.status = 'failed'; process.exitCode = 1; }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(path.join(output, 'report.json'));
}
