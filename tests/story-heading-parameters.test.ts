import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { textAssistance } from '../src/core/text-completion';
import { beginTextParameterDraft, confirmTextParameterDraft } from '../src/core/text-parameter-draft';
import { applyTextDocumentEdit, refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { headingParametersSchema, readHeadingParameters, storyHeadingParameterHints } from '../src/core/story-heading-parameters';
import { pageAndBindingFormat, withStoredTextFormat } from '../src/core/project-format';
import { compileProject } from '../src/runtime/compiler';
import { splitResourceAssetDocuments, joinResourceAssetDocuments } from '../src/core/resource-asset-document';

const source = '#章节(类型="主线",等级=3,隐藏=否,编号="003",空值="")：甲【chapter_one】\n#小章节(类型="回忆",地点="港口")：潮声【scene_one】\n#段落(类型="开场",权重=0)：见面【passage_one】\n旁白：夜潮。\n#章节：乙【chapter_two】\n#小章节：夜色【scene_two】\n#段落：未填写【passage_two】\n旁白：远方的灯。';
function fixture() {
  const result = applyTextScript(createProject('目录参数'), source);
  assert.deepEqual(result.issues, []);
  return result.project;
}
function begin(raw: string, name: string, project = fixture()) {
  const document = textDocument(raw), caret = document.text.length;
  const assistance = textAssistance(project, document.text, caret, true, raw)!;
  assert.equal(assistance.syntax, 'heading');
  const item = assistance.parameterEdits!.find(item => item.label === name)!;
  const draft = beginTextParameterDraft(project, document.text, caret, assistance, item, raw)!;
  assert.ok(draft);
  return { document, draft, assistance };
}
test('普通参数独立存储并在三类目录往返，保留文字/数值/开关及身份', () => {
  const project = fixture();
  assert.equal(project.schemaVersion, 37);
  assert.deepEqual(project.chapters[0].headingParameters, { 类型: '主线', 等级: 3, 隐藏: false, 编号: '003', 空值: '' });
  assert.equal(project.chapters[0].flowchart, undefined);
  assert.equal(project.scenes[0].parameters, undefined);
  assert.equal(project.nodes.find(node => node.id === 'passage_one')?.headingParameters?.权重, 0);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const serialized = projectToText({ ...reopened, scriptText: undefined });
  const parsed = applyTextScript(reopened, serialized);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.chapters, reopened.chapters);
  assert.deepEqual(parsed.project.scenes, reopened.scenes);
  assert.deepEqual(parsed.project.nodes.map(node => [node.id, node.headingParameters]), reopened.nodes.map(node => [node.id, node.headingParameters]));
  assert.match(serialized, /编号="003"/);
});
test('未使用时不升格式；较旧读者在正文和恢复稿入口均拒绝新参数', () => {
  const blank = createProject(), parsed = applyTextScript(blank, '#章节：甲\n旁白：正文。');
  assert.equal(parsed.project.schemaVersion, blank.schemaVersion);
  const project = fixture();
  assert.equal(pageAndBindingFormat(project), 37);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 36 }).success, false);
  assert.equal(projectDraftSchema.safeParse({ ...project, schemaVersion: 36 }).success, false);
  assert.equal(withStoredTextFormat({ ...blank, scriptText: { format: 'vns-text-1' as const, content: source } }).schemaVersion, 37);
  assert.equal(withStoredTextFormat({ ...blank, scriptText: { format: 'vns-text-1' as const, content: '// #章节(类型=主线)：备注' } }).schemaVersion, blank.schemaVersion);
});
test('同类目录优先记住值，跨目录复用参数，同名异型和零/否/空文字不丢失', () => {
  const project = fixture();
  const chapters = storyHeadingParameterHints(project, '章节');
  assert.deepEqual(chapters.find(field => field.name === '类型')?.values, ['主线', '回忆', '开场']);
  assert.deepEqual(storyHeadingParameterHints(project, '段落').find(field => field.name === '类型')?.values, ['开场', '主线', '回忆']);
  assert.deepEqual(chapters.find(field => field.name === '空值')?.values, ['']);
  assert.deepEqual(chapters.find(field => field.name === '隐藏')?.values, [false]);
  assert.equal(storyHeadingParameterHints(project, '章节'), chapters);
  const changed = { ...project, chapters: project.chapters.map(chapter => ({ ...chapter, headingParameters: chapter.id === 'chapter_one' ? { 类型: '支线' } : undefined })) };
  assert.deepEqual(storyHeadingParameterHints(changed, '章节').find(field => field.name === '类型')?.values, ['支线', '回忆', '开场']);
  assert.equal(storyHeadingParameterHints(createProject(), '章节').length, 0);
});
test('无括号或只有#章节也能准备填写；确认前不写，保留隐藏标题编号', () => {
  for (const raw of ['#章节：乙【chapter_two】', '# 小章节 ：夜色【scene_two】', '#段落：未填写【passage_two】', '#章节']) {
    const { document, draft } = begin(raw, '类型');
    assert.equal(document.source, raw);
    const suggestion = draft.assistance.items.find(item => item.label === '主线')!;
    assert.equal(suggestion.insertText, '"主线"');
    const edit = confirmTextParameterDraft(draft, document.text, suggestion)!;
    const result = applyTextDocumentEdit(document, { start: edit.replaceStart!, end: edit.replaceEnd!, text: edit.insertText });
    assert.match(result.source, /\(类型="主线"\)/);
    const identity = raw.match(/【[^】]+】/)?.[0];
    if (identity) assert.ok(result.source.endsWith(identity));
    assert.equal(confirmTextParameterDraft(draft, document.text + 'changed', suggestion), undefined);
  }
});
test('自定义参数名拼音搜索复用原地草案，不保留搜索词或重复追加参数', () => {
  const project = fixture(), raw = '#章节(隐藏=否，lx)：乙【chapter_two】', document = textDocument(raw), caret = document.text.indexOf('lx') + 2;
  const assistance = textAssistance(project, document.text, caret, true)!;
  const item = assistance.items.find(item => item.label === '类型')!;
  const draft = beginTextParameterDraft(project, document.text, caret, assistance, item, raw)!;
  const edit = confirmTextParameterDraft(draft, document.text, draft.assistance.items.find(item => item.label === '主线')!)!;
  assert.equal(applyTextDocumentEdit(document, { start: edit.replaceStart!, end: edit.replaceEnd!, text: edit.insertText }).source, '#章节(隐藏=否，类型="主线")：乙【chapter_two】');
  const existing = begin('#章节(类型="支线",等级=0)：乙【chapter_two】', '类型');
  assert.equal(existing.assistance.parameterValues?.等级, '0');
  assert.equal(existing.draft.virtualSource.match(/类型=/g)?.length, 1);
});
test('注释及不完整参数不污染提示，移除最后使用处后提示同步移除', () => {
  const project = fixture();
  const result = applyTextScript(project, source + '\n// #章节(注释字段="不可学")：伪目录\n#章节(半成品=)：不完整');
  assert.ok(result.issues.length);
  const names = storyHeadingParameterHints(result.project, '章节').map(field => field.name);
  assert.ok(!names.includes('注释字段')); assert.ok(!names.includes('半成品'));
  const removed = applyTextScript(project, source.replace('地点="港口"', '备注="有效"'));
  assert.ok(!storyHeadingParameterHints(removed.project, '章节').some(field => field.name === '地点'));
});
test('文本不把目录普通值中的方括号、URL、注释标记或分隔符当成资源引用', () => {
  const project = fixture(), literal = '主线【chapter_two】, ) A: B // /* "C"';
  const raw = '#章节(类型=' + JSON.stringify(literal) + ')：甲【chapter_one】\n旁白：正文。';
  const parsed = applyTextScript(project, raw);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.project.chapters[0].headingParameters?.类型, literal);
  assert.ok(textDocument(raw).text.includes(JSON.stringify(literal)));
  assert.ok(refreshTextReferenceNames(parsed.project, raw).includes(JSON.stringify(literal)));
});
test('普通参数允许新名称、新值，不强制选择已有值', () => {
  const project = fixture(), raw = '#章节(新参数=)：新标题';
  const result = textAssistance(project, raw, raw.indexOf('=') + 1, true)!;
  assert.equal(result.signature?.parameters[result.parameterIndex!].name, '新参数');
  assert.deepEqual(result.items, []);
  const parsed = applyTextScript(project, raw.replace('=)', '="新值")') + '\n旁白：正文。');
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.project.chapters[0].headingParameters?.新参数, '新值');
});
test('参数值校验保留旧冒号/JSON写法；拒绝重复、无效类型与原型键', () => {
  assert.deepEqual(readHeadingParameters('类型:主线,等级＝3,开关:否'), { 类型: '主线', 等级: 3, 开关: false });
  assert.deepEqual(readHeadingParameters('{"类型":"主线","等级":3}'), { 类型: '主线', 等级: 3 });
  for (const raw of ['类型=主线,类型=支线', '类型=', '{"类型":{}}', '{"类型":[]}', '类型="未闭合', '__proto__="x"', 'constructor="x"', 'prototype="x"']) assert.throws(() => readHeadingParameters(raw), raw);
  assert.equal(headingParametersSchema.safeParse(JSON.parse('{"__proto__":"x"}')).success, false);
});
test('旧流程图参数和样式身份保持兼容，普通参数不改变执行编译结果', () => {
  const project = createProject(); project.ui.flowStyles = [{ id: 'main_style', name: '主线框' }];
  const parsed = applyTextScript(project, '#章节(流程图=是,样式="主线框【main_style】",类型="主线")：甲\n旁白：正文。');
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.project.chapters[0].flowchart?.styleId, 'main_style');
  const plain = structuredClone(parsed.project);
  delete plain.chapters[0].headingParameters;
  assert.deepEqual(compileProject(parsed.project), compileProject(plain));
});
test('段落首行是结束操作时，通用目录参数仍跟随其实际节点', () => {
  const parsed = applyTextScript(createProject(), '#章节：甲\n#段落(类型="收尾")：结尾【ending】\n@返回标题界面');
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.nodes.find(node => node.id === 'ending')?.headingParameters, { 类型: '收尾' });
  const again = applyTextScript(parsed.project, projectToText({ ...parsed.project, scriptText: undefined }));
  assert.deepEqual(again.issues, []);
  assert.deepEqual(again.project.nodes.find(node => node.id === 'ending')?.headingParameters, { 类型: '收尾' });
});
test('保存拆分及重新组装资源时保留全部目录参数', () => {
  const project = fixture(), split = splitResourceAssetDocuments(project);
  const restored = joinResourceAssetDocuments({ project: split.project, documents: [...split.entries.values()].map(entry => entry.document), order: split.order, pageOrder: split.pageOrder });
  assert.deepEqual(restored.chapters, project.chapters);
  assert.deepEqual(restored.scenes, project.scenes);
  assert.deepEqual(restored.nodes, project.nodes);
});
