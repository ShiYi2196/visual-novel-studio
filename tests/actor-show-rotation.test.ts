import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintFromPerformance } from '../src/core/blueprint-authoring';
import { blueprintNodeDefaults, connectBlueprintPins } from '../src/core/blueprint';
import { resolveShowAction } from '../src/core/character-presets';
import { initialPreviewStage, linePlaybackPlan, sampleLinePlayback } from '../src/core/line-preview';
import { actionSchema, createProject, projectSchema, type StageAction } from '../src/core/model';
import { actorShowRotationFormat, withAuthorWorkflowFormat, withStoredTextFormat } from '../src/core/project-format';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { changeTextCharacterPlacement } from '../src/core/text-command-placement';
import { actionText, applyTextScript, projectToText, textCommandAction } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';

type Show = Extract<StageAction, { kind: 'show' }>;

function fixture() {
  const project = createProject('角色显示旋转');
  project.assets = [{ id: 'portrait', kind: 'image', name: '立绘', path: 'portrait.png' }];
  project.characters = [{ id: 'hero', name: '晓岚', color: '#ffffff', expressions: [{ id: 'normal', name: '普通', assetId: 'portrait' }] }];
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const show: Show = { kind: 'show', characterId: 'hero', expressionId: 'normal', x: .5, y: 1, scale: 1, layer: 10, transition: 'dissolve' };
  return { project, passage, show };
}

test('显示角色变换往返保留任意有限角度、零和旧坐标次序', () => {
  const { project, passage, show } = fixture();
  for (const rotation of [-720.25, 0, 23.5]) {
    const action = { ...show, x: .25, scale: .7, rotation };
    assert.deepEqual(textCommandAction(project, actionText(project, action)), action);
  }
  assert.deepEqual(textCommandAction(project, '@显示角色：晓岚，普通，0.25，0.7，1.3，33，否'), { ...show, x: .25, y: 1.3, scale: .7, layer: 33, wait: false });
  assert.throws(() => textCommandAction(project, '@显示角色：角色=晓岚，变换={"旋转":2,"rotation":3}', true), /无效或重复/);
  assert.ok(!actionSchema.safeParse({ ...show, rotation: Infinity }).success);
  passage.lines[0].actions = [{ ...show, x: .31, rotation: 45 }];
  const upgraded = withAuthorWorkflowFormat(project);
  assert.equal(upgraded.schemaVersion, actorShowRotationFormat);
  assert.ok(!projectSchema.safeParse(project).success);
  const restored = applyTextScript(projectSchema.parse(upgraded), projectToText(upgraded));
  assert.deepEqual(restored.issues, []);
  const restoredPassage = restored.project.nodes.find(node => node.id === passage.id);
  assert.ok(restoredPassage?.kind === 'passage');
  assert.deepEqual(restoredPassage.lines[0].actions, passage.lines[0].actions);
});

test('带旋转的站位与构图切手动后保持坐标、人物和旋转', () => {
  const { project, show } = fixture();
  const linked = { ...show, presetId: 'right', framingId: 'full', rotation: -35.5 };
  const source = actionText(project, linked);
  assert.deepEqual(textCommandAction(project, source), linked);
  const detached = textCommandAction(project, changeTextCharacterPlacement(project, source, 'manual'), true);
  assert.equal(detached?.kind, 'show');
  const { presetId, framingId, ...expected } = resolveShowAction(project, linked);
  assert.deepEqual(detached, expected);
  const automatic = '@显示角色：站位=右，立绘构图=全身，变换={"rotation":-35.5}';
  const manual = textCommandAction(project, changeTextCharacterPlacement(project, automatic, 'manual', 'hero'), true);
  assert.ok(manual?.kind === 'show');
  assert.equal(manual.characterId, '');
  assert.equal(manual.rotation, -35.5);
  assert.equal(manual.scale, expected.scale);
});

test('新格式仅由显示旋转实参触发，不由普通变换、镜头或默认蓝图引脚触发', () => {
  const { project, show } = fixture();
  const plainGraph = blueprintFromPerformance(project, [show]);
  const node = plainGraph.nodes.find(item => item.type === 'showCharacter')!;
  project.blueprints.push(plainGraph);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, project.schemaVersion);
  const store = (content: string) => withStoredTextFormat({ schemaVersion: 1, scriptText: { content } }).schemaVersion;
  assert.equal(store('旁白：把变换写成 {"旋转":35}'), 1);
  assert.equal(store('@镜头：旋转=35'), 1);
  assert.equal(store('@显示角色：变换={"横向位置":0.25}'), 29);
  assert.equal(store('/show：变换={"rotation":0}'), actorShowRotationFormat);
  const literal = blueprintNodeDefaults('literal');
  literal.properties.value = -68;
  literal.pins[0].dataType = 'number';
  plainGraph.nodes.push(literal);
  assert.equal(connectBlueprintPins(plainGraph, literal.id, 'value', node.id, 'rotation'), undefined);
  assert.equal(withAuthorWorkflowFormat(project).schemaVersion, actorShowRotationFormat);
  const result = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: plainGraph.id }], previewActionContext(project))[0];
  assert.ok(result?.kind === 'show');
  assert.equal(result.rotation, -68);
  const compiled = compileProject(withAuthorWorkflowFormat(project));
  assert.deepEqual(compiled.diagnostics.filter(item => item.severity === 'error'), []);
  assert.match(compiled.files['game/story.rpy'], /vn_bp_show_speaker\([^\n]+rotation=-68\)/);
});

test('仅角度变化不去重，旋转作为旧移动、命名动画和附加曲线的基础姿态', () => {
  const { project, show } = fixture();
  const empty = initialPreviewStage();
  const actions = (action: StageAction) => expandPreviewActions(project, [action], previewActionContext(project));
  const base: Show = { ...show, rotation: 20, lifetime: 'persistent', actorTransitions: { enter: { mode: 'none', duration: 0 }, expression: { mode: 'dissolve', duration: .2 } } };
  const first = sampleLinePlayback(empty, linePlaybackPlan(empty, actions(base)), 0).state;
  assert.equal(first.actors.get('hero')?.rotation, 20);
  const changed = linePlaybackPlan(first, actions({ ...base, rotation: -45 }));
  assert.equal(changed.steps[0].actorUnchanged, false);
  assert.equal(changed.dialogueAt, 200);
  const blended = sampleLinePlayback(first, changed, 100).state.actorBlends?.get('hero');
  assert.equal(blended?.previous?.rotation, 20);
  assert.equal(blended?.current?.rotation, -45);
  const final = sampleLinePlayback(first, changed, 200).state;
  const repeated = linePlaybackPlan(final, actions({ ...base, rotation: -45 }));
  assert.equal(repeated.steps[0].actorUnchanged, true);
  assert.equal(repeated.dialogueAt, 0);
  const moving = linePlaybackPlan(first, actions({ ...show, rotation: 40, transition: 'move', duration: 1 }));
  assert.ok(Math.abs(sampleLinePlayback(first, moving, 500).state.actors.get('hero')!.rotation - (20 + 20 * Math.SQRT1_2)) < 1e-9);
  const frame = (value: number) => [{ at: 0, easing: 'linear' as const, value }, { at: 1, easing: 'linear' as const, value }];
  project.characters[0].actorMotions = [{ id: 'tilt', name: '摇摆', phase: 'enter', duration: 1, amount: 1, curves: { rotation: frame(10) } }];
  const named = actions({ ...base, actorMotion: { id: 'tilt' }, moveOffsets: { rotation: frame(5) }, afterOffsets: { rotation: frame(7) } });
  const plan = linePlaybackPlan(empty, named);
  assert.equal(sampleLinePlayback(empty, plan, 500).state.actors.get('hero')?.rotation, 35);
  assert.equal(sampleLinePlayback(empty, plan, 2000).state.actors.get('hero')?.rotation, 42);
});
