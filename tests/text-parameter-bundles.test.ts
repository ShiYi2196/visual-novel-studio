import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { textAssistance } from '../src/core/text-completion';
import { textParameterBundleEdit } from '../src/core/text-parameter-bundles';
import { applyTextDocumentEdit, textDocument } from '../src/core/text-document';
import { beginTextParameterDraft, confirmTextParameterDraft } from '../src/core/text-parameter-draft';
import { textCommandAction } from '../src/core/text-script';

const project = createProject('参数组');
project.characters = [{ id: 'hero', name: '晓岚', color: '#ffffff', expressions: [{ id: 'smile', name: '微笑', assetId: 'portrait' }], actorMotions: [{ id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} }] }];
project.assets = [{ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.svg', width: 300, height: 600 }];
const hint = (source: string) => { const document = textDocument(source); return textAssistance(project, document.text, document.text.length, true, source)!; };
const group = (source: string, name = '入场') => hint(source).parameterBundles!.find(bundle => bundle.name === name)!;
const values = (bundle: ReturnType<typeof group>) => Object.fromEntries(bundle.fields.map(field => [field.parameter.name, field.value]));

test('阶段参数为完整编辑单元，角色与媒体、文字演出共用明确入口', () => {
  assert.deepEqual(hint('@显示角色：').parameterBundles!.map(bundle => [bundle.name, bundle.fields.length]), [['入场', 6], ['更新', 2], ['离场', 6]]);
  assert.deepEqual(hint('@隐藏角色：').parameterBundles![0].fields.map(field => field.parameter.name), ['转场', '时长', '离场动画', '离场动画关系', '离场动画秒数', '离场动画幅度']);
  for (const command of ['显示图片', '显示视频', '显示文字']) assert.deepEqual(hint(`@${command}：`).parameterBundles!.map(bundle => bundle.name), ['入场', '离场', '替换']);
  assert.deepEqual(hint('@隐藏对象：').parameterBundles!.map(bundle => bundle.name), ['离场']);
  assert.deepEqual(hint('@文字演出：').parameterBundles!.map(bundle => [bundle.name, bundle.fields.length]), [['入场', 10], ['退场', 11]]);
});

test('已设置状态来自显式原文，0、否、明确默认与仅打开草案区分', () => {
  const source = '@显示角色：角色=晓岚，图层=0，等待完成=否，站位预设=角色默认，入场秒数=0';
  const assistance = hint(source);
  assert.equal(assistance.parameterValues!.图层, '0'); assert.equal(assistance.parameterValues!.等待完成, '否');
  assert.equal(assistance.parameterValues!.站位预设, '角色默认'); assert.equal(assistance.parameterValues!.入场秒数, '0');
  assert.equal(assistance.parameterValues!.离场秒数, undefined);
  assert.deepEqual(hint('@显示角色：').parameterValues, {});
  const draft = beginTextParameterDraft(project, source, source.length, assistance, assistance.parameterEdits!.find(item => item.label === '离场秒数')!)!;
  assert.ok(draft); assert.equal(assistance.parameterValues!.离场秒数, undefined); assert.equal(draft.assistance.parameterValues!.离场秒数, undefined);
});

test('组内多字段一次写入，稳定引用、变换及其他阶段原样保留', () => {
  const source = '@显示角色：角色=晓岚【hero】，表情=微笑，变换={"旋转":12}，离场秒数=2，等待完成=否';
  const bundle = group(source), before = structuredClone(bundle);
  const edit = textParameterBundleEdit(bundle, { ...values(bundle), 入场过渡: '移动', 入场秒数: '.7', 入场动画: '点头【nod】', 入场动画秒数: '2', 入场动画幅度: '.5', 入场动画关系: '同时播放' });
  assert.deepEqual(bundle, before);
  const document = textDocument(source);
  const result = applyTextDocumentEdit(document, { start: edit.replaceStart!, end: edit.replaceEnd!, text: edit.insertText });
  assert.match(result.source, /角色=晓岚【hero】/); assert.match(result.source, /变换=\{"旋转":12\}/); assert.match(result.source, /离场秒数=2/);
  const action = textCommandAction(project, result.source)!; assert.ok(action.kind === 'show');
  assert.equal(action.rotation, 12); assert.equal(action.wait, false); assert.deepEqual(action.actorMotion, { id: 'nod', duration: 2, amount: .5, blend: 'parallel' });
});

test('清除整组保留其他阶段与旧位置参数的意义', () => {
  const source = '@显示角色：晓岚，微笑，0.3，0.7，1.2，0，否，入场秒数=1，离场秒数=2';
  const bundle = group(source), original = textCommandAction(project, source)!;
  const edit = textParameterBundleEdit(bundle, {}), action = textCommandAction(project, edit.insertText)!;
  assert.ok(action.kind === 'show' && original.kind === 'show');
  assert.equal(action.x, original.x); assert.equal(action.y, original.y); assert.equal(action.scale, original.scale); assert.equal(action.layer, 0); assert.equal(action.wait, false);
  assert.doesNotMatch(edit.insertText, /入场/); assert.match(edit.insertText, /离场秒数=2/);
  assert.equal(hint(edit.insertText).parameterValues!.入场秒数, undefined);
});

test('未选择动画不可留孤立覆盖，非法数值及换行不产生编辑', () => {
  const bundle = group('@显示角色：角色=晓岚');
  assert.throws(() => textParameterBundleEdit(bundle, { 入场动画: '无', 入场动画秒数: '2' }), /先选择/);
  assert.throws(() => textParameterBundleEdit(bundle, { 入场秒数: '-1' }), /小于 0/);
  assert.throws(() => textParameterBundleEdit(bundle, { 入场秒数: 'NaN' }), /有效数值/);
  assert.throws(() => textParameterBundleEdit(bundle, { 入场秒数: '1，图层=3' }), /格式/);
  assert.throws(() => textParameterBundleEdit(bundle, { 入场动画: '点头\n@隐藏角色：晓岚' }), /换行/);
  assert.match(textParameterBundleEdit(bundle, { 入场秒数: '0' }).insertText, /入场秒数=0/);
});

test('异常或重复命名参数解释并拒绝组提交，不悄悄覆盖', () => {
  for (const source of ['@显示角色：角色=晓岚，入场秒数=1，入场秒数=2', '@显示角色：未知=3', '@显示角色：角色="未闭合']) {
    const bundle = group(source); assert.ok(bundle.problem);
    assert.throws(() => textParameterBundleEdit(bundle, values(bundle)));
  }
});

test('字段搜索可打开整组草案，确认后清除拼音，旧快照被拒绝', () => {
  const source = '@显示角色：角色=晓岚，ruchangmiaoshu';
  const assistance = hint(source), item = assistance.items.find(item => item.kind === '参数名' && item.label === '入场秒数')!;
  assert.ok(item);
  const draft = beginTextParameterDraft(project, source, source.length, assistance, item)!;
  const bundle = draft.assistance.parameterBundles!.find(bundle => bundle.name === '入场')!;
  const edit = textParameterBundleEdit(bundle, { ...values(bundle), 入场秒数: '1.5', 入场过渡: '渐变' });
  const result = confirmTextParameterDraft(draft, source, edit)!;
  assert.doesNotMatch(result.insertText, /ruchangmiaoshu/); assert.match(result.insertText, /入场秒数=1.5/); assert.match(result.insertText, /入场过渡=渐变/);
  assert.equal(confirmTextParameterDraft(draft, source + '外部修改', edit), undefined);
});

test('自动角色的动画选项跟随当前台词，保存稳定标识不依赖显示名', () => {
  const source = '@显示角色：\n晓岚：开始。';
  const assistance = textAssistance(project, source, source.indexOf('\n'), true)!;
  const motion = assistance.parameterBundles![0].fields.find(field => field.parameter.name === '入场动画')!;
  assert.equal(motion.choices.find(choice => choice.id === 'nod')!.insertText, '点头【nod】');
});

test('图片与旧隐藏角色的整组编辑仍使用原有指令执行结构', () => {
  const image = group('@显示图片：图片=立绘【portrait】，对象ID=sample');
  const action = textCommandAction(project, textParameterBundleEdit(image, { 入场过渡: '渐变', 入场秒数: '.6' }).insertText)!;
  assert.equal(action.kind, 'visual');
  const hide = group('@隐藏角色：晓岚，溶解，0.5，否，2', '离场');
  const hidden = textCommandAction(project, textParameterBundleEdit(hide, { ...values(hide), 时长: '1.2', 离场动画: '点头【nod】', 离场动画关系: '同时播放' }).insertText)!;
  assert.ok(hidden.kind === 'hide'); assert.equal(hidden.characterId, 'hero'); assert.equal(hidden.wait, false); assert.equal(hidden.instanceId, '2');
});
