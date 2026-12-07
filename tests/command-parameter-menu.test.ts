import assert from 'node:assert/strict';
import test from 'node:test';
import { actorActionSummary } from '../src/core/actor-action-summary';
import { defaultShowCharacter, resolveShowAction, resolveShowTarget } from '../src/core/character-presets';
import { createProject } from '../src/core/model';
import { changeTextCharacterPlacement } from '../src/core/text-command-placement';
import { textAssistance, textTransformEdit } from '../src/core/text-completion';
import { actionText, textCommandAction } from '../src/core/text-script';
import { applyTextDocumentEdit, editTextDocument, refreshTextReferenceNames, textDocument } from '../src/core/text-document';

function fixture() {
  const project = createProject('指令参数');
  project.width = 800; project.height = 500;
  project.assets = [{ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.svg', width: 300, height: 600 }];
  project.characters = [{ id: 'hero', name: '晓岚', color: '#ffffff', expressions: [{ id: 'ai_expression_ad5b02400d6d2949855a', name: '微笑', assetId: 'portrait' }], defaultDisplayPresetId: 'left', defaultFramingId: 'full' }];
  return project;
}
const hint = (text: string) => textAssistance(fixture(), text, text.length, true)!;
const fields = (text: string, group: string) => {
  const result = hint(text);
  return result.parameterGroups?.find(item => item.name === group)?.indices.map(index => result.signature!.parameters[index].name) ?? [];
};

test('角色参数全部列出，不以分类或依赖值隐藏参数，摆放分支同组可见', () => {
  assert.deepEqual(fields('@显示角色：', '常用'), ['角色', '表情']);
  assert.deepEqual(fields('@显示角色：', '摆放'), ['站位预设', '立绘构图', '变换']);
  assert.deepEqual(fields('@显示角色：', '入场'), ['入场过渡', '入场秒数', '入场动画', '入场动画秒数', '入场动画幅度', '入场动画关系']);
  assert.deepEqual(fields('@显示角色：', '离场'), ['离场过渡', '离场秒数', '离场动画', '离场动画秒数', '离场动画幅度', '离场动画关系']);
  assert.ok(fields('@显示角色：角色=晓岚，入场动画=无，', '入场').includes('入场动画秒数'));
  assert.ok(fields('@显示角色：角色=晓岚，入场动画=点头，', '入场').includes('入场动画关系'));
  assert.ok(fields('@显示角色：角色=晓岚，入场过渡=立即，', '入场').includes('入场秒数'));
  assert.ok(fields('@显示角色：角色=晓岚，入场过渡=立即，入场秒数=2，', '入场').includes('入场秒数'));
  assert.deepEqual(fields('@显示角色：变换={"横向位置":0.2}', '摆放'), ['站位预设', '立绘构图', '变换']);
  const choices = hint('@显示角色：').parameterChoices!;
  assert.deepEqual(choices[0].alternatives.map(alternative => alternative.fields), [['站位预设', '立绘构图'], ['变换', '横向位置', '纵向位置', '缩放']]);
});

test('文字、图片与转场所有参数常驻；真正互斥项单选，预设样式仍允许覆盖', () => {
  for (const speed of ['瞬间显示', '按时长', '按速度']) assert.deepEqual(fields(`@文字演出：速度=${speed}，`, '逐字显示'), ['速度', '时长', '每秒字数']);
  assert.ok(fields('@文字演出：', '文字入场').includes('入场纵移'));
  assert.ok(fields('@文字演出：入场=逐字落下，', '文字入场').includes('入场纵移'));
  assert.ok(fields('@显示图片：显示范围=持续显示，', '显示与等待').includes('时长'));
  assert.ok(fields('@显示图片：显示范围=定时显示，', '显示与等待').includes('时长'));
  for (const mode of ['直接切换', '叠化', '纯色']) assert.deepEqual(fields(`@连线过渡：方式=${mode}，`, '画面过渡'), ['方式', '时长', '淡出', '停留', '淡入', '颜色']);
  assert.ok(!hint('@文字演出：').parameterChoices!.some(choice => choice.alternatives.some(alternative => alternative.fields.includes('预设'))));
  assert.ok(fields('@播放角色动画：', '角色动画').includes('动画'));
  assert.ok(fields('@播放角色动画：', '角色动画').includes('手动帧'));
});

const applyCompletion = (source: string, edit: NonNullable<ReturnType<typeof textAssistance>>['items'][number]) => {
  assert.equal(edit.problem, undefined);
  return source.slice(0, edit.replaceStart) + edit.insertText + source.slice(edit.replaceEnd);
};

test('直接点未选摆放分支安全切换、保留姿态，转回站位不残留变换', () => {
  const source = '@显示角色：角色=晓岚，站位=右，立绘构图=全身，图层=33';
  const result = hint(source), edit = result.parameterEdits!.find(edit => edit.label === '变换')!;
  const next = applyCompletion(source, edit);
  assert.ok(!next.includes('站位=') && !next.includes('立绘构图=')); assert.match(next, /图层=33/);
  const action = textCommandAction(fixture(), next)!; assert.ok(action.kind === 'show');
  const original = textCommandAction(fixture(), source)!; assert.ok(original.kind === 'show');
  const expected = resolveShowAction(fixture(), original);
  assert.equal(action.x, expected.x); assert.equal(action.y, expected.y); assert.equal(action.scale, expected.scale);
  const back = applyCompletion(next, hint(next).parameterEdits!.find(edit => edit.label === '站位预设')!);
  assert.ok(!back.includes('变换=')); assert.match(back, /站位预设=角色默认/);
  const unresolved = hint('@显示角色：站位=右').parameterEdits!.find(edit => edit.label === '变换')!;
  assert.match(unresolved.problem!, /先指定角色/);
});

test('文字时长与速度直接切换清除冲突数值、保留无关字段和原始引号', () => {
  const source = '@显示文字：文字="正文，保留【hero】"，速度=按时长，逐字时长=3，颜色=#abcdef';
  const edit = hint(source).parameterEdits!.find(edit => edit.label === '每秒字数')!;
  const next = applyCompletion(source, edit) + '20';
  assert.match(next, /文字="正文，保留【hero】"/); assert.match(next, /颜色=#abcdef/);
  assert.match(next, /速度=按速度/); assert.ok(!next.includes('逐字时长='));
  const action = textCommandAction(fixture(), next)!;
  assert.equal(action.kind, 'visual');
  const instant = hint(next).parameterChoices![0].alternatives.find(alternative => alternative.id === 'instant')!.change!;
  const final = applyCompletion(next, instant);
  assert.ok(!final.includes('每秒字数=') && !final.includes('逐字时长=')); assert.match(final, /速度=瞬间显示/);
  const malformed = hint('@文字演出：速度=按时长，未知参数=3').parameterChoices![0].alternatives.find(alternative => alternative.id === 'cps')!;
  assert.match(malformed.problem!, /未识别或重复/); assert.equal(malformed.change, undefined);
  const incomplete = hint('@文字演出：字体="未结束').parameterChoices![0].alternatives.find(alternative => alternative.id === 'cps')!;
  assert.match(incomplete.problem!, /引号没有闭合/);
});

test('动画预设与手动帧互斥，切换不丢角色稳定引用、编号与播放参数', () => {
  const source = '@播放角色动画：角色=晓岚【hero】，动画=点头【nod】，第几个=2，时长=2，等待完成=是';
  const edit = hint(source).parameterEdits!.find(edit => edit.label === '手动帧')!;
  const next = applyCompletion(source, edit) + '{}';
  assert.match(next, /角色=晓岚【hero】/); assert.match(next, /第几个=2/); assert.match(next, /等待完成=是/); assert.ok(!next.includes('动画='));
  const action = textCommandAction(fixture(), next)!; assert.ok(action.kind === 'playActorMotion'); assert.equal(action.motion.source, 'inline');
  const back = applyCompletion(next, hint(next).parameterEdits!.find(edit => edit.label === '动画')!);
  assert.ok(!back.includes('手动帧=')); assert.ok(back.endsWith('动画='));
});

test('转场互斥分支可直接选择，清除其他分支专用字段并保留目标', () => {
  const source = '@连线过渡：模块=海边【scene_entry】，出口=next，方式=叠化，时长=2';
  const next = applyCompletion(source, hint(source).parameterEdits!.find(edit => edit.label === '颜色')!);
  assert.match(next, /模块=海边【scene_entry】/); assert.match(next, /出口=next/); assert.match(next, /方式=纯色/); assert.ok(!next.includes('时长='));
});

test('搜索互斥参数时移除正在输入的搜索词，不把它当成另一个位置参数', () => {
  const source = '@文字演出：速度=按时长，时长=3，meimiaozishu';
  const edit = hint(source).items.find(item => item.kind === '参数名' && item.label === '每秒字数')!;
  const next = applyCompletion(source, edit);
  assert.doesNotMatch(next, /meimiaozishu|预设=|时长=3/);
  assert.match(next, /速度=按速度/); assert.ok(next.endsWith('每秒字数='));
});

test('从组合预设切手动保留真实姿态、自动角色与其余参数，旧位置参数仍按原顺序读取', () => {
  const project = fixture();
  const source = '@显示角色：表情=微笑，站位=右，立绘构图=全身，图层=33，等待完成=否，入场过渡=移动，入场秒数=0.7';
  const original = textCommandAction(project, source, true)!; assert.ok(original.kind === 'show');
  const expected = resolveShowAction(project, resolveShowTarget(project, original, 'hero')!);
  const changed = changeTextCharacterPlacement(project, source, 'manual', 'hero');
  const actual = textCommandAction(project, changed, true)!; assert.ok(actual.kind === 'show');
  assert.equal(actual.characterId, ''); assert.equal(actual.x, expected.x); assert.equal(actual.y, expected.y); assert.equal(actual.scale, expected.scale);
  assert.equal(actual.layer, 33); assert.equal(actual.wait, false); assert.deepEqual(actual.actorTransitions, original.actorTransitions);
  assert.ok(!actual.presetId && !actual.framingId);
  assert.deepEqual(textCommandAction(project, actionText(project, actual)), actual);
  const old = '@显示角色：晓岚，微笑，0.25，0.6，1.3，19，否';
  const named = changeTextCharacterPlacement(project, old, 'manual');
  assert.deepEqual(textCommandAction(project, named), textCommandAction(project, old));
  const preset = textCommandAction(project, changeTextCharacterPlacement(project, named, 'preset'))!;
  assert.ok(preset.kind === 'show'); assert.equal(preset.presetId, 'default'); assert.equal(preset.layer, 19); assert.equal(preset.wait, false);
  assert.throws(() => changeTextCharacterPlacement(project, '@显示角色：站位=右', 'manual'), /先指定角色/);
});

test('变换明细可直接填数值并保留其他字段，坐标别名不会写成重复字段', () => {
  const project = fixture(), source = '@显示角色：角色=晓岚，变换={"x":0.2,"缩放":0.7}，图层=31';
  const result = textAssistance(project, source, source.indexOf('，图层'), true)!;
  assert.ok(result.transform);
  assert.equal(result.transform.fields.find(field => field.name === '横向位置')!.value, .2);
  const edit = textTransformEdit(result.transform, result.transform.fields.find(field => field.name === '纵向位置')!, 1.8);
  const next = source.slice(0, edit.replaceStart) + edit.insertText + source.slice(edit.replaceEnd);
  const action = textCommandAction(project, next)!; assert.ok(action.kind === 'show');
  assert.equal(action.x, .2); assert.equal(action.y, 1.8); assert.equal(action.scale, .7); assert.equal(action.layer, 31);
  const image = hint('@显示图片：变换={"位置":[0.2,0.3],"缩放":[2,3]}').transform!;
  const imageEdit = textTransformEdit(image, image.fields.find(field => field.name === '位置 Y')!, .8);
  assert.deepEqual(JSON.parse(imageEdit.insertText), { 位置: [.2, .8], 缩放: [2, 3] });
  assert.equal(hint('@显示角色：变换={"x":"bad"}').transform, undefined);
});

test('自动角色摘要解析当前说话人的表情，不暴露内部 ID，不重复显示默认值', () => {
  const project = fixture(), expressionId = project.characters[0].expressions[0].id;
  const action = defaultShowCharacter({ expressionId });
  assert.equal(actorActionSummary(project, action, 'hero'), '晓岚（跟随台词） · 表情：微笑');
  assert.equal(actorActionSummary(project, defaultShowCharacter(), 'hero'), '晓岚（跟随台词）');
  assert.equal(actorActionSummary(project, action), '跟随台词角色 · 表情：待确定角色');
  assert.equal(actorActionSummary(project, { ...action, expressionId: 'missing' }, 'hero'), '晓岚（跟随台词） · 表情：已失效');
  const explicit = actorActionSummary(project, { ...action, instanceId: '2', presetId: 'right', framingId: 'full' }, 'hero');
  assert.match(explicit, /第 2 个.*站位：右.*构图：全身/); assert.doesNotMatch(explicit, /ai_expression|角色默认/);
  assert.equal(action.expressionId, expressionId);
});

test('站位、构图与动画隐藏编号但编辑其他参数和切换摆放时保留引用', () => {
  const project = fixture();
  project.characters[0].actorMotions = [{ id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} }];
  const raw = '@显示角色：角色=晓岚【hero】，站位预设=右【right】，立绘构图=全身【full】，入场动画=点头【nod】，图层=10';
  const document = textDocument(raw);
  assert.equal(document.text, '@显示角色：角色=晓岚，站位预设=右，立绘构图=全身，入场动画=点头，图层=10');
  const changed = editTextDocument(document, { start: document.text.length - 2, end: document.text.length, text: '30' });
  assert.equal(changed, raw.replace('图层=10', '图层=30'));
  const hint = textAssistance(project, document.text, document.text.indexOf('右'), true, raw)!;
  const field = hint.parameterEdits!.find(item => item.label === '站位预设')!;
  assert.match(field.insertText, /右【right】/);
  const viewed = applyTextDocumentEdit(document, { start: field.replaceStart!, end: field.replaceEnd!, text: field.insertText });
  assert.equal(viewed.source, raw);
  const manual = hint.placement!.change!;
  const result = applyTextDocumentEdit(document, { start: manual.replaceStart!, end: manual.replaceEnd!, text: manual.insertText });
  assert.match(result.source, /角色=晓岚【hero】/); assert.match(result.source, /入场动画=点头【nod】/);
  assert.doesNotMatch(textDocument(result.source).text, /【(?:right|full|hero|nod)】/);
  const action = textCommandAction(project, result.source, true)!;
  assert.ok(action.kind === 'show'); assert.equal(action.actorMotion && action.actorMotion.id, 'nod');
  assert.equal(textDocument('@显示文字：文字="正文【right】"\n旁白：保留【full】').text, '@显示文字：文字="正文【right】"\n旁白：保留【full】');
});

test('角色预设重命名按所属角色刷新，不混淆同名或同编号的另一位角色', () => {
  const project = fixture();
  project.characters[0].displayPresets = [{ id: 'right', name: '靠右，窗边', x: .8, y: 1, scale: 1, useDefaultFraming: true }];
  project.characters[0].framingPresets = [{ id: 'full', name: '完整立绘', top: .1, bottom: 1 }];
  project.characters.push({ id: 'other', name: '另一位', color: '#ffffff', expressions: [], displayPresets: [{ id: 'right', name: '远右', x: .9, y: 1, scale: 1, useDefaultFraming: true }] });
  const source = '@显示角色：站位预设=右【right】，立绘构图=全身【full】\n晓岚：保留【right】。\n@显示角色：角色=另一位【other】，站位预设=右【right】\n旁白：继续。';
  const refreshed = refreshTextReferenceNames(project, source);
  assert.equal(refreshed, '@显示角色：站位预设="靠右，窗边【right】"，立绘构图=完整立绘【full】\n晓岚：保留【right】。\n@显示角色：角色=另一位【other】，站位预设=远右【right】\n旁白：继续。');
  assert.equal(refreshTextReferenceNames(project, refreshed), refreshed);
});
