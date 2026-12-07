import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { characterFramingPreset, detachDisplayPreset, displayPresetPlacement, resolveShowAction } from '../src/core/character-presets';
import { createProject, projectSchema, type StageAction } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { textAssistance } from '../src/core/text-completion';
import { actionText, textCommandAction } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';

function fixture() {
  const project = createProject(); project.width = 800; project.height = 500;
  project.assets = [{ id: 'portrait', name: '立绘', path: 'portrait.png', kind: 'image', width: 500, height: 800, visibleBounds: { x: 50, y: 100, width: 200, height: 500 } }];
  project.characters = [{ id: 'hero', name: '甲', color: '#ffffff', expressions: [{ id: 'normal', name: '常态', assetId: 'portrait' }], defaultDisplayPresetId: 'left', defaultFramingId: 'custom', framingPresets: [{ id: 'custom', name: '特写', top: .1, bottom: 1.6 }] }];
  const show: Extract<StageAction, { kind: 'show' }> = { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 10, transition: 'dissolve' };
  return { project, show };
}

test('站位与可见边界独立组合，透明边缘不参与构图，屏外底部不裁切', () => {
  const { project } = fixture();
  for (const [position, center] of [['left', .25], ['right', .75]] as const) for (const frameId of ['half', 'full', 'custom']) {
    const frame = characterFramingPreset(project, 'hero', frameId)!, pose = displayPresetPlacement(project, 'hero', 'normal', position, frameId);
    assert.ok(Math.abs(pose.x - 100 * pose.scale / 800 - center) < 1e-10);
    assert.ok(Math.abs(pose.y - 700 * pose.scale / 500 - frame.top) < 1e-10);
    assert.ok(Math.abs(pose.y - 200 * pose.scale / 500 - frame.bottom) < 1e-10);
  }
  project.characters[0].displayPresets = [{ id: 'offset', name: '下移', x: .25, y: 1.2, scale: 1, useDefaultFraming: true }];
  const first = displayPresetPlacement(project, 'hero', 'normal', 'left', 'custom'), shifted = displayPresetPlacement(project, 'hero', 'normal', 'offset', 'custom');
  assert.equal(shifted.scale, first.scale); assert.equal(shifted.x, first.x); assert.ok(Math.abs(shifted.y - first.y - .2) < 1e-10);
});

test('各自默认、稳定引用、继承、旧缩放与原图站位，读回不迁移', () => {
  const { project, show } = fixture(), character = project.characters[0];
  const read = (presetId?: string, framingId?: string) => resolveShowAction(project, { ...show, presetId, framingId });
  assert.equal(read('right').scale, 1.5); assert.equal(read(undefined, 'full').x, read('left', 'full').x);
  assert.equal(read('default').x, read('left', 'custom').x);
  character.defaultDisplayPresetId = 'right'; character.defaultFramingId = 'full';
  assert.equal(read('left', 'custom').scale, 1.5); assert.equal(read(undefined, 'custom').x, read('right', 'custom').x);
  project.characters.push({ id: 'child', name: '乙', color: '#ffffff', baseCharacterId: 'hero', expressions: [], framingPresets: [{ id: 'low', name: '俯视', top: -.2, bottom: .8 }] });
  assert.equal(characterFramingPreset(project, 'child', 'custom')?.name, '特写');
  character.displayPresets = [{ id: 'legacy', name: '旧原图', x: .23, y: .42, scale: .67, useDefaultFraming: false }, { id: 'relative', name: '旧构图', x: .2, y: 1.2, scale: .85, useDefaultFraming: true }];
  delete character.defaultFramingId; delete character.framingPresets; character.portraitFraming = { x: .44, top: .22, visibleFraction: .8 };
  const old = JSON.stringify(character); assert.equal(read('legacy').x, .23); assert.equal(read('legacy').scale, .67); assert.ok(Math.abs(read('relative').scale - .78 / .8 * .85) < 1e-12);
  assert.equal(JSON.stringify(character), old);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, 29);
  const legacyProject = { ...project, characters: [character] };
  assert.equal(withAuthorWorkflowFormat(legacyProject).schemaVersion, project.schemaVersion);
  assert.equal(projectSchema.parse(legacyProject).characters[0].framingPresets, undefined);
  const manual = detachDisplayPreset(project, { ...show, characterId: '', expressionId: '', presetId: 'right', framingId: 'full' }, 'hero');
  assert.equal(manual.characterId, ''); assert.equal(manual.expressionId, ''); assert.equal(manual.x, read('right', 'full').x); assert.ok(!('framingId' in manual));
});

test('指令分支、子字段补全和保存往返保留另一项预设与旧文本', () => {
  const { project } = fixture();
  for (const source of ['@显示角色：角色=甲，立绘构图=特写', '@显示角色：角色=甲，站位=右，立绘构图=全身', '@显示角色：角色=甲，变换={"纵向位置":1.24}', '@显示角色：甲，常态，0.25，0.6，1.3']) {
    const action = textCommandAction(project, source)!; assert.equal(action.kind, 'show'); assert.deepEqual(textCommandAction(project, actionText(project, action)), action);
  }
  const completions = (source: string) => textAssistance(project, source, source.length, true)!;
  const assisted = completions('@显示角色：变换={"缩放":2}');
  assert.deepEqual(JSON.parse(assisted.items.find(item => item.label === '横向位置')!.insertText), { 缩放: 2, 横向位置: .5 });
  assert.deepEqual(completions('@显示视频：变换=').items.map(item => item.label), ['横向位置', '纵向位置', '宽度', '高度']);
  assert.ok(completions('@文字演出：速度=瞬间显示，').parameterEdits?.some(item => item.label === '时长'));
  assert.ok(completions('@文字演出：速度=瞬间显示，').parameterEdits?.some(item => item.label === '每秒字数'));
  assert.ok(completions('@文字演出：速度=按速度，').parameterEdits?.some(item => item.label === '每秒字数'));
  assert.ok(completions('@连线过渡：方式=直接切换，').parameterEdits?.some(item => item.label === '时长'));
  assert.ok(completions('@连线过渡：方式=直接切换，').parameterEdits?.some(item => item.label === '颜色'));
});

test('旧格式的手动摆放保持原参数和工程版本，格式 29 的整组变换保持同一坐标', () => {
  const { project, show } = fixture();
  const legacy = createProject('旧格式'); legacy.characters = [{ id: 'hero', name: '甲', color: '#ffffff', expressions: project.characters[0].expressions }]; legacy.assets = project.assets;
  const manual = { ...show, y: -.2, scale: .8, layer: 25, transition: 'dissolve' as const };
  const old = actionText(legacy, manual);
  assert.match(old, /缩放=0\.8，纵向位置=-0\.2，图层=25/); assert.doesNotMatch(old, /变换=/);
  legacy.scriptText = { format: 'vns-text-1', content: old }; assert.equal(withAuthorWorkflowFormat(legacy).schemaVersion, legacy.schemaVersion);
  const upgraded = withAuthorWorkflowFormat(project), grouped = actionText(upgraded, manual);
  assert.match(grouped, /变换=\{/); assert.deepEqual(textCommandAction(upgraded, grouped), textCommandAction(legacy, old));
  for (const placement of [{ framingId: 'full' }, { framingId: 'full', presetId: 'default' }]) {
    const actor = { ...show, transition: 'dissolve' as const, ...placement };
    assert.deepEqual(textCommandAction(upgraded, actionText(upgraded, actor)), actor);
  }
});

test('封装蓝图、数据线、TS 预演和游戏编译采用同一站位与构图', () => {
  const { project, show } = fixture();
  const action = { ...show, presetId: 'right', framingId: 'custom' }, graph = blueprintFromPerformance(project, [action]);
  const node = graph.nodes.find(item => item.type === 'showCharacter')!;
  assert.equal(node.properties.framingId, 'custom'); assert.ok(node.pins.some(pin => pin.id === 'framingId'));
  const value = blueprintNodeDefaults('literal'); value.properties.value = 'full'; graph.nodes.push(value);
  assert.equal(connectBlueprintPins(graph, value.id, 'value', node.id, 'framingId'), undefined);
  project.blueprints.push(graph);
  const emitted = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id }], previewActionContext(project))[0];
  assert.ok(emitted.kind === 'show'); assert.equal(emitted.scale, resolveShowAction(project, { ...action, framingId: 'full' }).scale);
  const native = compileProject(withAuthorWorkflowFormat(project)); assert.deepEqual(native.diagnostics.filter(item => item.severity === 'error'), []);
  assert.match(native.files['game/story.rpy'], /vn_bp_show_speaker\(/);
});
