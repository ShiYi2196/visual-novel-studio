import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { textAssistance, textTransformEdit } from '../src/core/text-completion';
import { beginTextParameterDraft, confirmTextParameterDraft } from '../src/core/text-parameter-draft';
import { applyTextDocumentEdit, textDocument } from '../src/core/text-document';
import { textCommandAction } from '../src/core/text-script';

const project = createProject('参数待确认');
project.assets = [{ id: 'portrait', name: '立绘', kind: 'image', path: 'portrait.png', width: 300, height: 600 }];
project.characters = [{ id: 'hero', name: '晓岚', color: '#ffffff', expressions: [{ id: 'normal', name: '普通', assetId: 'portrait' }] }];
function begin(raw: string, name: string) {
  const document = textDocument(raw), caret = document.text.indexOf('\n') < 0 ? document.text.length : document.text.indexOf('\n');
  const reference = raw.split('\n')[0];
  const assistance = textAssistance(project, document.text, caret, true, reference)!;
  const item = assistance.parameterEdits!.find(item => item.label === name)!;
  const draft = beginTextParameterDraft(project, document.text, caret, assistance, item, reference)!;
  assert.ok(draft); assert.equal(document.source, raw);
  return { document, draft };
}
const value = (insertText: string) => ({ id: 'value', label: 'value', detail: '', kind: '值', insertText });
test('选择未填写参数只产生本地草案，确认后原子插入并保留隐藏引用', () => {
  const raw = '@显示角色：角色=晓岚【hero】，图层=10\n旁白：未修改。';
  const { document, draft } = begin(raw, '入场秒数');
  assert.equal(document.text.includes('入场秒数'), false);
  const completion = confirmTextParameterDraft(draft, document.text, value('2.5'))!;
  const result = applyTextDocumentEdit(document, { start: completion.replaceStart!, end: completion.replaceEnd!, text: completion.insertText });
  assert.equal(result.source, raw.replace('图层=10', '图层=10，入场秒数=2.5'));
  assert.equal(confirmTextParameterDraft(draft, document.text + '编辑', value('1')), undefined);
});
test('互斥切换直到确认才发生；已存参数与新值作为一个编辑提交', () => {
  const raw = '@文字演出：速度=瞬间显示，颜色=#aabbcc';
  const { document, draft } = begin(raw, '时长');
  assert.equal(document.source, raw);
  const completion = confirmTextParameterDraft(draft, document.text, value('3'))!;
  assert.match(completion.insertText, /速度=按时长/); assert.match(completion.insertText, /时长=3/); assert.match(completion.insertText, /颜色=#aabbcc/);
  assert.doesNotMatch(completion.insertText, /瞬间显示/);
});
test('待确认手动变换保留实际站位且旋转与模式一次写入', () => {
  const raw = '@显示角色：角色=晓岚【hero】，站位预设=右【right】，立绘构图=全身【full】，图层=21';
  const { document, draft } = begin(raw, '变换');
  const transform = draft.assistance.transform!;
  const rotation = transform.fields.find(field => field.name === '旋转')!;
  assert.ok(rotation); assert.equal(rotation.value, 0);
  const completion = confirmTextParameterDraft(draft, document.text, textTransformEdit(transform, rotation, -30))!;
  assert.doesNotMatch(completion.insertText, /站位预设=|立绘构图=/);
  const action = textCommandAction(project, completion.insertText)!;
  assert.ok(action.kind === 'show'); assert.equal(action.rotation, -30); assert.equal(action.layer, 21); assert.equal(action.characterId, 'hero');
  assert.match(raw, /站位预设=/);
});
test('参数名搜索选中后不留下拼音或等号，原地确认时一起替换', () => {
  const source = '@文字演出：颜色=#aabbcc，miaobian';
  const assistance = textAssistance(project, source, source.length, true)!;
  const item = assistance.items.find(item => item.id.startsWith('name:') && item.label === '描边宽度')!;
  const draft = beginTextParameterDraft(project, source, source.length, assistance, item)!;
  assert.ok(draft);
  const completion = confirmTextParameterDraft(draft, source, value('2'))!;
  assert.equal(completion.insertText, '@文字演出：颜色=#aabbcc，描边宽度=2');
});
test('异常范围、换行注入和不可安全切换的参数不产生确认编辑', () => {
  const source = '@文字演出：速度=瞬间显示';
  const { draft, document } = begin(source, '时长');
  assert.equal(confirmTextParameterDraft(draft, document.text, value('2\n@等待：1')), undefined);
  assert.equal(confirmTextParameterDraft(draft, document.text, { ...value('2'), replaceStart: -1 }), undefined);
  const assistance = textAssistance(project, source, source.length, true)!;
  const item = assistance.parameterEdits![0];
  assert.equal(beginTextParameterDraft(project, source, source.length, assistance, { ...item, problem: '不能编辑' }), undefined);
});

test('从手动转回站位保留旋转，预设加旋转不被误认为手动坐标', () => {
  const raw = '@显示角色：角色=晓岚【hero】，变换={"横向位置":0.2,"旋转":-30}';
  const { document, draft } = begin(raw, '站位预设');
  const completion = confirmTextParameterDraft(draft, document.text, value('右【right】'))!;
  const action = textCommandAction(project, completion.insertText)!;
  assert.ok(action.kind === 'show'); assert.equal(action.presetId, 'right'); assert.equal(action.rotation, -30);
  assert.equal(textAssistance(project, completion.insertText, completion.insertText.length, true)!.placement!.mode, 'preset');
});
