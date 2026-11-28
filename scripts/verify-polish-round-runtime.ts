import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { blueprintPin } from '../src/core/blueprint';
import { planExtension } from '../src/core/extensions';
import { createProject, newNode, type BlueprintGraph, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../src/core/project-format';
import { uiBehaviorIsRouteOnly } from '../src/core/ui-behavior-definition';
import { materializeUiBehaviorRouteNodesInPlace } from '../src/core/ui-behavior-graph';
import { migrateLegacyUiProject } from '../src/core/ui-project-migration';
import { validateProject } from '../src/core/validate';
import { readExtensionFolder } from '../src/desktop/extension-library';
import { buildProject, runRenpy } from '../src/runtime/service';
import { flowRuntimeTraceSource, recordFlowNativeResult } from './lib/flow-runtime-verification';
import { isolateRenpySaves } from './lib/renpy-saves';
import { renderedScreenTextHelper } from './lib/renpy-screen-test';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

if (process.env.VNS_INSTALLED_EXE) throw new Error('打磨真机验收仅使用隔离开发游戏。');

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const sdk = process.env.VNS_RENPY_SDK ?? 'E:/Tools/renpy-8.5.3-sdk';
const parent = path.join(root, 'artifacts/polish-round-2026-11-27/runtime');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'run-'));
const scratch = path.join(output, 'scratch');
const source = path.join(scratch, 'source');
const previousSaves = process.env.RENPY_PATH_TO_SAVES;
const runs: Record<string, unknown>[] = [];
const evidenceErrors: { operation: string; error: string }[] = [];
const report: Record<string, unknown> = { status: 'running', sdk, output, runs, evidenceErrors };

async function preserveEvidence<Value>(operation: string, action: () => Promise<Value>): Promise<Value> {
  try { return await action(); }
  catch (error) { evidenceErrors.push({ operation, error: String(error) }); throw error; }
}

async function preserveScreenshots(gameDir: string, destination: string) {
  for (const relative of ['tests/screenshots', 'game/tests/screenshots']) {
    const directory = path.join(gameDir, relative);
    const stat = await fs.stat(directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    });
    if (stat?.isDirectory()) await fs.cp(directory, destination, { recursive: true });
  }
}

function makePatternPng(width: number, height: number, red: number, green: number, blue: number, accentRed: number, accentGreen: number, accentBlue: number) {
  const image = new PNG({ width, height });
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const offset = (row * width + col) * 4;
      const inBand = row > height * 0.48 && row < height * 0.78 && col > width * 0.14 && col < width * 0.56;
      const checker = ((row >> 4) + (col >> 4)) % 2 === 0 ? 16 : 0;
      image.data[offset] = Math.min(255, (inBand ? accentRed : red) + checker);
      image.data[offset + 1] = Math.min(255, (inBand ? accentGreen : green) + checker);
      image.data[offset + 2] = Math.min(255, (inBand ? accentBlue : blue) + checker);
      image.data[offset + 3] = 255;
    }
  }
  return PNG.sync.write(image);
}

function makeWave(frequency: number, duration = 12) {
  const rate = 8000, samples = rate * duration, bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let sample = 0; sample < samples; sample++) {
    bytes.writeInt16LE(Math.round(Math.sin(sample * Math.PI * 2 * frequency / rate) * 320), 44 + sample * 2);
  }
  return bytes;
}

function baseHelpers() {
  return `init -999 python:
    import renpy as qa_engine
    qa_engine.safe_mode_checked = True
${flowRuntimeTraceSource(output)}
${renderedScreenTextHelper}
init python:
    def qa_collect_filenames(displayable):
        found = []
        filename = getattr(displayable, "filename", None)
        if isinstance(filename, str):
            found.append(filename.replace("\\\\", "/"))
        for child in displayable.visit():
            if child is not None and child is not displayable:
                found.extend(qa_collect_filenames(child))
        return found

    def qa_screen_images(screen_name):
        screen = renpy.get_screen(screen_name)
        if screen is None:
            return []
        found = []
        def collect(displayable):
            filename = getattr(displayable, "filename", None)
            if isinstance(filename, str):
                found.append(filename.replace("\\\\", "/"))
            if isinstance(displayable, VnUiImageSurface):
                result = getattr(displayable, "result", None) or {}
                if result.get("status") == "loaded":
                    asset_id = vn_ui_image_source(displayable.skin, displayable.state)
                    resolved = vn_bp_optional_asset(asset_id, "image") if asset_id else None
                    if isinstance(resolved, str):
                        found.append(resolved.replace("\\\\", "/"))
        screen.visit_all(collect)
        return sorted(set(found))

    def qa_media_ctc():
        text = renpy.get_widget("say", "what")
        if not text:
            return []
        return sorted(set(
            filename
            for holder in text.visit()
            if isinstance(holder, renpy.character.CTCPauseHolder)
            for filename in qa_collect_filenames(holder)
        ))

    def qa_media_file(channel="music"):
        audio = renpy.audio.audio
        with audio.lock:
            current = audio.get_channel(channel)
            playing = audio.renpysound.playing_name(current._number) if audio.pcm_ok and current._number is not None else None
        return playing.split(">", 1)[-1].replace("\\\\", "/") if playing else None

    def qa_media_position(channel="music"):
        return renpy.music.get_pos(channel=channel) or 0

testsuite global:
    before testcase:
        $ _test.timeout = 25
        $ _test.transition_timeout = .05
        $ _test.screenshot_directory = "tests/screenshots"
        $ preferences.text_cps = 0
        $ preferences.transitions = 0
        $ preferences.afm_enable = False
        $ preferences.set_mute("music", False)
    teardown:
        exit
`;
}

function buildMigratedLegacyScenario() {
  const project = createProject('旧版迁移真机验收');
  project.id = 'qa_polish_migrated_legacy';
  project.assets = [
    { id: 'asset_title_bg', name: '标题底图', kind: 'image', path: 'assets/title_bg.png', width: 640, height: 360 },
    { id: 'asset_btn_idle', name: '按钮常态图', kind: 'image', path: 'assets/btn_idle.png', width: 220, height: 64 },
    { id: 'asset_btn_hover', name: '按钮悬停图', kind: 'image', path: 'assets/btn_hover.png', width: 220, height: 64 },
    { id: 'asset_continue', name: '继续提示图', kind: 'image', path: 'assets/continue.png', width: 28, height: 16 },
    { id: 'asset_title_bgm', name: '标题配乐', kind: 'audio', path: 'assets/title_bgm.wav' },
    { id: 'asset_hover_sfx', name: '悬停音效', kind: 'audio', path: 'assets/hover.wav' },
    { id: 'asset_click_sfx', name: '点击音效', kind: 'audio', path: 'assets/click.wav' },
  ];
  project.characters = [{ id: 'char_hero', name: '沈澜', color: '#8fd3c8', expressions: [] }];
  Object.assign(project.ui, {
    menuBackgroundId: 'asset_title_bg',
    menuMusicId: 'asset_title_bgm',
    continueIndicatorId: 'asset_continue',
    continueIndicatorWidth: 28,
    hoverSoundId: 'asset_hover_sfx',
    clickSoundId: 'asset_click_sfx',
    pages: {
      main: { layout: 'custom' },
      say: { layout: 'custom', showQuickMenu: false },
    },
  });
  const legacyComponents: UiComponent[] = [
    { id: 'legacy_title_label', page: 'main', kind: 'text', name: '标题字', text: '潮痕长夜', binding: 'title', x: 0.08, y: 0.14, width: 0.5, height: 0.14, style: { fontSize: 52, textColor: '#f6f2e4' } },
    { id: 'legacy_start_btn', page: 'main', kind: 'button', name: '开始按钮', text: '开始旅程', action: 'start', assetId: 'asset_btn_idle', skin: { hover: 'asset_btn_hover' }, x: 0.08, y: 0.42, width: 0.24, height: 0.1, style: { fontSize: 26, textColor: '#ffffff' } },
    { id: 'legacy_say_box', page: 'say', kind: 'panel', name: '对白底板', text: '', x: 0.06, y: 0.68, width: 0.88, height: 0.26, style: { background: '#131d24dd', radius: 8 } },
    { id: 'legacy_speaker', page: 'say', kind: 'text', name: '说话人', text: '', binding: 'speaker', x: 0.09, y: 0.70, width: 0.35, height: 0.06, style: { fontSize: 26, textColor: '#f4d38c' } },
    { id: 'legacy_dialogue', page: 'say', kind: 'text', name: '对白正文', text: '', binding: 'dialogue', x: 0.09, y: 0.78, width: 0.82, height: 0.14, style: { fontSize: 24, textColor: '#f1f4f6' } },
  ];
  project.ui.components = legacyComponents;
  const dialogueLine = '迁移后的标题页与对话页正常运行。';
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.ok(passage.kind === 'passage');
  passage.lines = [{ id: 'migrated_line_1', speakerId: 'char_hero', text: dialogueLine, actions: [] }];

  const { project: migrated, summary } = migrateLegacyUiProject(project, { scope: 'all', includePageMedia: true });
  assert.equal(summary.canApply, true);
  assert.equal(migrated.ui.components.filter(component => !component.objectRoot && !component.objectId).length, 0);
  assert.equal(migrated.ui.menuBackgroundId, undefined);
  assert.equal(migrated.ui.menuMusicId, undefined);
  assert.equal(migrated.ui.continueIndicatorId, undefined);
  assert.ok(migrated.ui.components.some(component => component.pageAudio));
  assert.ok(migrated.ui.components.some(component => component.dialogueIndicator));
  assert.ok(migrated.ui.components.some(component => component.pageSound));
  assert.deepEqual(validateProject(migrated).filter(issue => issue.severity === 'error'), []);

  const startButton = migrated.ui.components.find(component => component.page === 'main' && component.kind === 'button');
  assert.ok(startButton, '迁移后应存在标题开始按钮组件');
  const startWidgetId = `vn_component_${startButton.id}`;
  const testcase = `${baseHelpers()}
testcase migrated_legacy_and_page_sound:
    pause until screen "main_menu"
    pause until eval qa_media_file() == "assets/title_bgm.wav" and qa_media_position() > 0
    pause until eval "assets/title_bg.png" in qa_screen_images("main_menu")
    assert eval qa_media_file() == "assets/title_bgm.wav"
    assert eval "assets/title_bg.png" in qa_screen_images("main_menu")
    assert eval style.vn_page_main_button.hover_sound == "assets/hover.wav"
    assert eval style.vn_page_main_button.activate_sound == "assets/click.wav"
    assert eval vn_ui_hover_overrides.get(${JSON.stringify(startButton.id)}) == "assets/hover.wav"
    assert eval vn_ui_defaults.get(${JSON.stringify(startButton.id)}, {}).get("clickSound") == "asset_click_sfx"
    $ qa_trace("migrated-title", music=qa_media_file(), images=qa_screen_images("main_menu"), pageHover=style.vn_page_main_button.hover_sound, pageClick=style.vn_page_main_button.activate_sound)
    screenshot "01-migrated-title.png"
    click id ${JSON.stringify(startWidgetId)} pos (0.5, 0.5)
    pause until ${JSON.stringify(dialogueLine)}
    pause .25
    assert eval qa_media_ctc() == ["assets/continue.png"]
    assert eval "沈澜" in vns_test_rendered_texts("say") and ${JSON.stringify(dialogueLine)} in vns_test_rendered_texts("say")
    $ qa_trace("migrated-dialogue", ctc=qa_media_ctc(), texts=vns_test_rendered_texts("say"))
    screenshot "02-migrated-dialogue.png"
`;
  return { name: 'migrated_legacy', project: migrated, testcase };
}

async function buildTideArchiveScenario() {
  const baseProject = createProject('潮痕档案110真机验收');
  baseProject.id = 'qa_polish_tide_archive_110';
  baseProject.assets = [
    { id: 'asset_scene_quay', name: '码头现场底图', kind: 'image', path: 'assets/scene_quay.png', width: 640, height: 360 },
  ];
  const tideSource = await readExtensionFolder(path.join(root, 'resources/extensions/studio.tide-archive-1.1.0'));
  const planned = planExtension(baseProject, { kind: 'install', packageId: tideSource.manifest.id }, tideSource);
  assert.ok(planned.canApply && planned.candidate, planned.problems.join('；'));
  const project = planned.candidate;
  const installedRecord = project.extensions?.installed.find(entry => entry.id === tideSource.manifest.id);
  assert.ok(installedRecord);
  const pageId = installedRecord.idMap['tide_evidence_page'];
  const firstOwnerId = installedRecord.idMap['tide_evidence_page/control/tide_first_owner'];
  assert.ok(pageId && firstOwnerId);

  const preset = project.gamePresets?.[0];
  assert.ok(preset);
  const movedPoint = '石阶旁的铜哨';
  const movedClue = '铜哨内壁刻着旧灯塔的编号。';
  preset.inputs = {
    ...preset.inputs,
    scene_image: 'asset_scene_quay',
    first_point: movedPoint,
    first_clue: movedClue,
    first_x: 0.16,
    first_y: 0.532,
    first_w: 0.365,
    first_h: 0.193,
    second_x: 0.58,
    second_y: 0.58,
    second_w: 0.34,
    second_h: 0.14,
  };

  project.variables.push({ id: 'found_clue', name: '调查线索', type: 'string', initial: '', persistent: false });
  const introLine = '潮水退去，信号室的门敞开着。';
  const resultLine = '调查员收好了从新位置找到的铜哨线索。';
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.ok(passage.kind === 'passage');
  passage.lines = [{ id: 'tide_intro_line', text: introLine, actions: [] }];

  const successPassage = newNode('passage', passage.sceneId);
  assert.ok(successPassage.kind === 'passage');
  successPassage.lines = [{ id: 'tide_success_line', text: resultLine, actions: [] }];
  successPassage.next = passage.next;

  const callNode = newNode('minigame', passage.sceneId);
  assert.ok(callNode.kind === 'minigame');
  Object.assign(callNode, {
    template: 'preset',
    name: '勘查信号室',
    presetId: preset.id,
    presetOutputs: { clue: 'found_clue' },
    success: successPassage.id,
    failure: passage.next,
    cancel: passage.next,
  });
  passage.next = callNode.id;
  project.nodes.push(callNode, successPassage);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);

  const quote = JSON.stringify;
  const testcase = `${baseHelpers()}
testcase tide_archive_110_moved_hotspot:
    pause until screen "main_menu"
    click id "vn_main_start" pos (0.5, 0.5)
    pause until ${quote(introLine)}
    advance until eval (${quote(pageId)} in vn_ui_open_pages)
    pause until eval (${quote(movedPoint)} in vns_test_rendered_texts("vn_blueprint_pages"))
    pause until eval "assets/scene_quay.png" in qa_screen_images("vn_blueprint_pages")
    assert eval "assets/scene_quay.png" in qa_screen_images("vn_blueprint_pages")
    assert eval abs(float(vn_ui_get(${quote(firstOwnerId)}, "x")) - 0.16) < 0.001
    assert eval abs(float(vn_ui_get(${quote(firstOwnerId)}, "y")) - 0.532) < 0.001
    assert eval abs(float(vn_ui_get(${quote(firstOwnerId)}, "width")) - 0.365) < 0.001
    assert eval abs(float(vn_ui_get(${quote(firstOwnerId)}, "height")) - 0.193) < 0.001
    $ qa_trace("tide-110-scene", images=qa_screen_images("vn_blueprint_pages"), rect=[vn_ui_get(${quote(firstOwnerId)}, "x"), vn_ui_get(${quote(firstOwnerId)}, "y"), vn_ui_get(${quote(firstOwnerId)}, "width"), vn_ui_get(${quote(firstOwnerId)}, "height")], texts=vns_test_rendered_texts("vn_blueprint_pages"))
    screenshot "03-tide-archive-110-scene.png"
    click pos (435, 415)
    pause until ${quote(resultLine)}
    assert eval vn_parameter_get("found_clue") == ${quote(movedClue)}
    assert eval vn_ui_last_page_completion["reason"] == "completed"
    $ qa_trace("tide-110-result", clue=vn_parameter_get("found_clue"), completion=vn_ui_last_page_completion)
    screenshot "04-tide-archive-110-result.png"
`;
  return { name: 'tide_archive_110', project, testcase };
}

function buildVisualRouteScenario() {
  const project = createProject('可视化路由蓝图真机验收');
  project.id = 'qa_polish_visual_route';
  project.characters = [{ id: 'char_guide', name: '陆遥', color: '#9cd6b8', expressions: [] }];
  project.ui.pages = {
    main: { layout: 'custom' },
    say: { layout: 'custom', showQuickMenu: false },
  };

  const mainLogic: BlueprintGraph = {
    id: 'visual_main_logic',
    name: '标题页路由逻辑',
    kind: 'function',
    nodes: [],
    links: [],
    exposedInputs: [blueprintPin('start_slot', '开始按钮', 'input', 'component')],
    exposedOutputs: [],
    componentDefinition: {
      version: 1,
      routes: { start_slot: { kind: 'action', action: 'start' } },
      targets: { start_slot: 'button' },
    },
  };
  const sayLogic: BlueprintGraph = {
    id: 'visual_say_logic',
    name: '对话页路由逻辑',
    kind: 'function',
    nodes: [],
    links: [],
    exposedInputs: [
      blueprintPin('speaker_slot', '说话人文字', 'input', 'component'),
      blueprintPin('dialogue_slot', '对白正文文字', 'input', 'component'),
    ],
    exposedOutputs: [],
    componentDefinition: {
      version: 1,
      routes: {
        speaker_slot: { kind: 'text', binding: 'speaker' },
        dialogue_slot: { kind: 'text', binding: 'dialogue' },
      },
      targets: { speaker_slot: 'text', dialogue_slot: 'text' },
    },
  };
  materializeUiBehaviorRouteNodesInPlace(mainLogic);
  materializeUiBehaviorRouteNodesInPlace(sayLogic);
  assert.equal(mainLogic.nodes.length, 2);
  assert.equal(mainLogic.links.length, 1);
  assert.equal(sayLogic.nodes.length, 4);
  assert.equal(sayLogic.links.length, 2);
  assert.equal(uiBehaviorIsRouteOnly(mainLogic), true);
  assert.equal(uiBehaviorIsRouteOnly(sayLogic), true);

  project.blueprints = [mainLogic, sayLogic];
  project.ui.components = [
    { id: 'main_bg_owner', page: 'main', kind: 'panel', name: '标题底色', text: '', objectRoot: true, x: 0, y: 0, width: 1, height: 1, layer: 0 },
    { id: 'main_bg_panel', page: 'main', kind: 'panel', name: '面板', text: '', objectId: 'main_bg_owner', x: 0, y: 0, width: 1, height: 1, style: { background: '#18242b' } },
    { id: 'main_title_owner', page: 'main', kind: 'panel', name: '主标题', text: '', objectRoot: true, x: 0.08, y: 0.18, width: 0.6, height: 0.14, layer: 1 },
    { id: 'main_title_text', page: 'main', kind: 'text', name: '文字', text: '可视化路由蓝图验收', objectId: 'main_title_owner', x: 0, y: 0, width: 1, height: 1, style: { fontSize: 44, textColor: '#f3efe2' } },
    { id: 'main_start_owner', page: 'main', kind: 'panel', name: '开始按钮对象', text: '', objectRoot: true, x: 0.08, y: 0.44, width: 0.24, height: 0.1, layer: 2 },
    { id: 'main_start_visual', page: 'main', kind: 'panel', name: '底板', text: '', objectId: 'main_start_owner', x: 0, y: 0, width: 1, height: 1, style: { background: '#2b6a64', hoverBackground: '#39887f', radius: 6 } },
    { id: 'main_start_text', page: 'main', kind: 'text', name: '文字', text: '进入对白', objectId: 'main_start_owner', x: 0, y: 0, width: 1, height: 1, style: { fontSize: 24, textColor: '#ffffff', align: 'center', textBox: 'caption' } },
    { id: 'main_start_btn', page: 'main', kind: 'button', name: '点击交互', text: '', objectId: 'main_start_owner', x: 0, y: 0, width: 1, height: 1, skin: { hideText: true }, style: { background: '#00000000', borderWidth: 0 } },
    {
      id: 'main_logic_owner', page: 'main', kind: 'panel', name: '标题逻辑对象', text: '', objectRoot: true, x: 0, y: 0, width: 0, height: 0, layer: 3,
      scriptBehaviors: [{ id: 'mount_main_logic', definition: true, graphId: mainLogic.id, event: 'show', inputs: { start_slot: { source: 'component', componentId: 'main_start_btn' } } }],
    },
    { id: 'say_box_owner', page: 'say', kind: 'panel', name: '对白底板', text: '', objectRoot: true, x: 0.06, y: 0.66, width: 0.88, height: 0.28, layer: 0 },
    { id: 'say_box_panel', page: 'say', kind: 'panel', name: '面板', text: '', objectId: 'say_box_owner', x: 0, y: 0, width: 1, height: 1, style: { background: '#162028e0', borderColor: '#67a99b', borderWidth: 2, radius: 8 } },
    { id: 'say_speaker_owner', page: 'say', kind: 'panel', name: '说话人对象', text: '', objectRoot: true, x: 0.09, y: 0.69, width: 0.36, height: 0.06, layer: 1 },
    { id: 'say_speaker_text', page: 'say', kind: 'text', name: '文字', text: '', objectId: 'say_speaker_owner', x: 0, y: 0, width: 1, height: 1, style: { fontSize: 26, textColor: '#f2cf84' } },
    { id: 'say_dialogue_owner', page: 'say', kind: 'panel', name: '正文对象', text: '', objectRoot: true, x: 0.09, y: 0.77, width: 0.82, height: 0.14, layer: 2 },
    { id: 'say_dialogue_text', page: 'say', kind: 'text', name: '文字', text: '', objectId: 'say_dialogue_owner', x: 0, y: 0, width: 1, height: 1, style: { fontSize: 24, textColor: '#f1f5f7' } },
    {
      id: 'say_logic_owner', page: 'say', kind: 'panel', name: '对白逻辑对象', text: '', objectRoot: true, x: 0, y: 0, width: 0, height: 0, layer: 3,
      scriptBehaviors: [{
        id: 'mount_say_logic',
        definition: true,
        graphId: sayLogic.id,
        event: 'show',
        inputs: {
          speaker_slot: { source: 'component', componentId: 'say_speaker_text' },
          dialogue_slot: { source: 'component', componentId: 'say_dialogue_text' },
        },
      }],
    },
  ];
  requireProjectFormat(project, pageAndBindingFormat(project));

  const spokenLine = '可视化路由节点成功驱动对白正文。';
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  assert.ok(passage.kind === 'passage');
  passage.lines = [{ id: 'visual_route_line_1', speakerId: 'char_guide', text: spokenLine, actions: [] }];
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);

  const quote = JSON.stringify;
  const testcase = `${baseHelpers()}
testcase visual_route_page_logic_blueprint:
    pause until screen "main_menu"
    assert eval "可视化路由蓝图验收" in vns_test_rendered_texts("main_menu")
    click id "vn_component_main_start_btn" pos (0.5, 0.5)
    pause until ${quote(spokenLine)}
    pause .25
    assert eval "陆遥" in vns_test_rendered_texts("say") and ${quote(spokenLine)} in vns_test_rendered_texts("say")
    $ qa_trace("visual-route-say", texts=vns_test_rendered_texts("say"))
    screenshot "05-visual-route-runtime.png"
`;
  return { name: 'visual_route_logic', project, testcase };
}

try {
  await fs.mkdir(path.join(source, 'assets'), { recursive: true });
  await isolateRenpySaves(scratch);
  await Promise.all([
    fs.writeFile(path.join(source, 'assets/title_bg.png'), makePatternPng(640, 360, 28, 44, 64, 48, 72, 96)),
    fs.writeFile(path.join(source, 'assets/scene_quay.png'), makePatternPng(640, 360, 22, 46, 56, 42, 92, 86)),
    fs.writeFile(path.join(source, 'assets/btn_idle.png'), makePatternPng(220, 64, 52, 94, 98, 52, 94, 98)),
    fs.writeFile(path.join(source, 'assets/btn_hover.png'), makePatternPng(220, 64, 78, 134, 138, 78, 134, 138)),
    fs.writeFile(path.join(source, 'assets/continue.png'), makePatternPng(28, 16, 240, 204, 68, 240, 204, 68)),
    fs.writeFile(path.join(source, 'assets/title_bgm.wav'), makeWave(220, 14)),
    fs.writeFile(path.join(source, 'assets/hover.wav'), makeWave(440, 2)),
    fs.writeFile(path.join(source, 'assets/click.wav'), makeWave(660, 2)),
  ]);

  const scenarios = [
    buildMigratedLegacyScenario(),
    await buildTideArchiveScenario(),
    buildVisualRouteScenario(),
  ];

  for (const scenario of scenarios) {
    const runRecord: Record<string, unknown> = { scenario: scenario.name };
    runs.push(runRecord);
    const gameDir = path.join(scratch, scenario.name);
    const projectFile = path.join(output, `${scenario.name}-project.json`);
    await preserveEvidence(`write ${projectFile}`, () => fs.writeFile(projectFile, JSON.stringify(scenario.project, null, 2)));
    const built = await buildProject({ project: scenario.project, projectDir: source, sdkRoot: sdk, outputDir: gameDir, development: true });
    const buildLog = path.join(output, `${scenario.name}-build.log`);
    await preserveEvidence(`write ${buildLog}`, () => fs.writeFile(buildLog, built.log + '\n' + JSON.stringify(built.diagnostics, null, 2)));
    assert.ok(built.ok, `${scenario.name} build failed: ${built.log} ${JSON.stringify(built.diagnostics)}`);

    await fs.writeFile(path.join(gameDir, 'game/testcases.rpy'), scenario.testcase);
    await fs.rm(path.join(gameDir, 'game/testcases.rpyc'), { force: true });
    const testcaseCopy = path.join(output, `${scenario.name}-testcases.rpy`);
    await preserveEvidence(`write ${testcaseCopy}`, () => fs.writeFile(testcaseCopy, scenario.testcase));

    const result = await preserveEvidence(`run renpy ${scenario.name}`, () =>
      runRenpy(sdk, gameDir, ['test', '--report-detailed'], {
        savedir: path.join(scratch, `saves-${scenario.name}`),
        timeoutMs: 180_000,
        env: { RENPY_RENDERER: 'gl2', PYTHONUNBUFFERED: '1' },
      }),
    );

    const logPath = path.join(output, `${scenario.name}-runtime.log`);
    const screenshotDir = path.join(output, 'screenshots');
    await fs.mkdir(screenshotDir, { recursive: true });
    const preserved = await Promise.allSettled([
      preserveEvidence(`write ${logPath}`, () => fs.writeFile(logPath, result.log)),
      preserveEvidence(`copy screenshots ${scenario.name}`, () => preserveScreenshots(gameDir, screenshotDir)),
      ...['traceback.txt', 'errors.txt', 'log.txt'].map(filename => {
        const origin = path.join(gameDir, filename);
        const destination = path.join(output, `${scenario.name}-${filename}`);
        return preserveEvidence(`copy ${origin}`, () =>
          fs.copyFile(origin, destination).catch(error => {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }),
        );
      }),
    ]);
    const failures = preserved.filter((item): item is PromiseRejectedResult => item.status === 'rejected');
    if (failures.length) throw new AggregateError(failures.map(item => item.reason), `原生验收证据未完整保留：${scratch}`);
    recordFlowNativeResult(runRecord, scenario.testcase, result, 1);
  }

  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error instanceof Error ? error.stack ?? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (previousSaves === undefined) delete process.env.RENPY_PATH_TO_SAVES;
  else process.env.RENPY_PATH_TO_SAVES = previousSaves;
  const reportPath = path.join(output, 'report.json');
  report.cleanup = { pending: true, path: scratch };
  try {
    await preserveEvidence(`write ${reportPath}`, () => fs.writeFile(reportPath, JSON.stringify(report, null, 2)));
  } catch {
    report.status = 'failed';
    process.exitCode = 1;
  }
  if (evidenceErrors.length) {
    report.cleanup = { retained: true, path: scratch, reason: '验收证据写入或复制失败，保留现场目录。' };
  } else {
    try {
      report.cleanup = await cleanVerificationDirectories(output, ['scratch']);
      assert.deepEqual((report.cleanup as { errors: unknown[] }).errors, []);
    } catch (error) {
      report.cleanupError = String(error);
      report.status = 'failed';
      process.exitCode = 1;
    }
  }
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(reportPath);
}
