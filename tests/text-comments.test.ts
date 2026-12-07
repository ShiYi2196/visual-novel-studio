import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, type PassageNode } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { scanTextComments, preserveTextComments, rewriteCommentedRows, textCommentAt } from '../src/core/text-comments';
import { textDocument, applyTextDocumentEdit, refreshTextReferenceNames, patchTextDocument } from '../src/core/text-document';
import { textChapters } from '../src/core/text-chapters';
import { textSections } from '../src/core/text-folding';
import { textAssistance } from '../src/core/text-completion';
import { exportText, previewDialogueRevision, readDialogueRevision } from '../src/core/text-exchange';
import { stageEditedProject } from '../src/core/stage-edit';
import { planEditorPluginEdits } from '../src/core/editor-plugin-edits';

const source = ['// 开场备注', '# 章节：第一章【comment_chapter】', '# 小章节：开场【comment_scene】', '# 段落：第一段【comment_passage】',
  '/* 禁用片段', '# 章节：未使用【comment_unused】', '@对白标记：disabled_line', '虚构人物：不执行', '@等待：999', '*/',
  '@对白标记：comment_line', '旁白：正常台词。 // 行尾说明', '@等待：0.1 // 等待说明', '旁白：下一句。', '@返回标题界面'].join('\n');
const fixture = () => applyTextScript(createProject('注释回归'), source).project;
const words = (project: ReturnType<typeof createProject>) => project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.filter(line => !line.silent).map(line => line.text) : []);

test('注释扫描保留UTF16及CRLF位置，引号和网址可包含斜杠', () => {
  const text = '旁白：🙂 //说明\r\n/* @等待：3\r\n文字 */旁白：后文\n@显示文字："a//b/*c*/"\n旁白：http://a.invalid/x//y 和 https://a.invalid/*path\n旁白：don\'t //末尾';
  const scan = scanTextComments(text);
  assert.equal(scan.masked.length, text.length);
  assert.deepEqual([...scan.masked.matchAll(/\r\n|\n/g)].map(match => match.index), [...text.matchAll(/\r\n|\n/g)].map(match => match.index));
  assert.equal(scan.ranges.length, 3); assert.equal(scan.unterminated, undefined);
  assert.ok(scan.masked.includes('"a//b/*c*/"')); assert.ok(scan.masked.includes('http://a.invalid/x//y'));
  assert.ok(scan.masked.endsWith("旁白：don't     "));
  assert.equal(textCommentAt('/*a*/x', 5), undefined);
  assert.equal(textCommentAt('//a', 3)?.kind, 'line');
});

test('块注释中的目录、身份、演出与人物不会执行，行尾注释不进入台词', () => {
  const result = applyTextScript(createProject(), source);
  assert.deepEqual(result.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(words(result.project), ['正常台词。', '下一句。']);
  assert.ok(!result.project.characters.some(character => character.name === '虚构人物'));
  assert.equal(result.project.chapters.length, 1);
  assert.equal(textChapters(source).filter(chapter => chapter.chapterId).length, 1);
  assert.ok(!textSections(source).some(section => section.name.includes('未使用')));
  assert.equal(result.project.scriptText?.content, source);
});

test('未闭合块注释定位开头，补全在块内及行尾注释中保持关闭', () => {
  const text = '# 段落：开场\n旁白：你好\n/*\n@显示角色：';
  const result = applyTextScript(createProject(), text);
  assert.ok(result.issues.some(issue => issue.sourceLine === 3 && issue.message.includes('*/')));
  assert.equal(textAssistance(result.project, text, text.length, true), undefined);
  assert.equal(textAssistance(result.project, '// @显示角色', 8, true), undefined);
  assert.ok(textAssistance(result.project, '@等待：', 4, true));
});

test('注释中的隐藏引用保持原样，刷新资源名与投影编辑不会破坏注释', () => {
  const project = fixture(), document = textDocument(source, applyTextScript(project, source).sourceMap, { project });
  assert.ok(document.text.includes('@对白标记：disabled_line'));
  assert.ok(document.text.includes('未使用【comment_unused】'));
  assert.ok(!document.text.includes('@对白标记：comment_line'));
  project.chapters[0].name = '改名';
  const refreshed = refreshTextReferenceNames(project, source);
  assert.ok(refreshed.includes('未使用【comment_unused】')); assert.ok(refreshed.includes('改名【comment_chapter】'));
  const at = document.text.indexOf('行尾说明');
  const edited = applyTextDocumentEdit(document, { start: at, end: at + 4, text: '改过备注' });
  assert.ok(edited.source.includes('// 改过备注'));
  const slash = document.text.indexOf('/*');
  assert.equal(patchTextDocument(document, source, { start: slash, end: slash + 2, text: '' }), undefined);
});

test('完整重生成保留注释但不复活禁用正文，重复处理不复制备注', () => {
  const project = fixture(); project.nodes.find(node => node.id === 'comment_passage')!.name = '修改段落';
  const generated = preserveTextComments(source, projectToText(project));
  assert.ok(generated.includes('/* 禁用片段')); assert.ok(generated.includes('// 行尾说明'));
  assert.deepEqual(words(applyTextScript(project, generated).project), words(project));
  assert.equal(preserveTextComments(source, generated), generated);
  const withoutOwner = preserveTextComments(source, '# 段落：另一段【new_passage】\n旁白：新文\n@返回标题界面');
  assert.ok(withoutOwner.includes('/* 禁用片段')); assert.ok(!words(applyTextScript(project, withoutOwner).project).includes('不执行'));
});

test('对白里字面量注释语法生成带引号标记，保存往返保留文字', () => {
  const project = createProject(), node = project.nodes.find(item => item.kind === 'passage')!;
  node.lines[0].text = '解释 // 与 /*注释*/，网址 https://example.invalid/。';
  const text = projectToText(project), parsed = applyTextScript(project, text);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal((parsed.project.nodes.find(item => item.id === node.id) as PassageNode).lines[0].text, node.lines[0].text);
});

test('目录及参数名称包含注释符号时生成安全引用', () => {
  const project = createProject(), node = project.nodes.find(item => item.kind === 'passage')!;
  project.chapters[0].name = '章节 // 备注'; node.name = '开场 /* 特殊 */';
  project.characters.push({ id: 'special_speaker', name: '角色//名字', color: '#ffffff', expressions: [] });
  node.lines[0].speakerId = 'special_speaker';
  node.lines[0].actions.push({ kind: 'sound', assetId: 'special_sound' });
  project.assets.push({ id: 'special_sound', name: '音效//名字', path: 'sound.ogg', kind: 'audio' });
  const parsed = applyTextScript(project, projectToText(project));
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.equal(parsed.project.chapters[0].name, project.chapters[0].name);
  assert.equal(parsed.project.nodes.find(item => item.id === node.id)?.name, node.name);
  assert.equal((parsed.project.nodes.find(item => item.id === node.id) as PassageNode).lines[0].speakerId, 'special_speaker');
});

test('演出修改、插件结构修改、导出及修订保留注释', () => {
  const project = fixture();
  const modified = stageEditedProject(project, draft => {
    const line = (draft.nodes.find(node => node.id === 'comment_passage') as PassageNode).lines[1];
    line.actions = [{ kind: 'pause', seconds: .8 }];
  });
  assert.ok(modified?.source.includes('// 等待说明'));
  assert.ok(modified?.source.includes('@等待：999'));
  assert.ok(modified?.source.includes('/* 禁用片段'));
  const plugin = planEditorPluginEdits(project, { summary: '改名', messages: [], changes: [{ kind: 'renameResource', resource: 'node', id: 'comment_passage', name: '已改名' }] });
  assert.ok(plugin.project.scriptText?.content.includes('// 行尾说明'));
  const exported = exportText(project, 'commands').text;
  assert.ok(exported.includes('/* 禁用片段'));
  const revised = previewDialogueRevision(project, { name: '修订', text: '@对白标记：comment_line\n旁白：改过的台词。' });
  assert.ok(revised.project.scriptText?.content.includes('// 行尾说明'));
  assert.ok(revised.project.scriptText?.content.includes('/* 禁用片段'));
  assert.deepEqual(readDialogueRevision('/*\n旁白：别读\n*/\n旁白：正文 //备注').entries.map(entry => entry.text.trim()), ['正文']);
});

test('局部行改写不改变其他注释的位置或累积空行，跨行块边界不吞新指令', () => {
  const text = '// 开头\n@等待：1 //秒数\n/*\n@等待：999\n*/@等待：2\n旁白：正文';
  assert.equal(rewriteCommentedRows(text, row => [row]), text);
  const changed = rewriteCommentedRows(text, (row, index) => index === 1 ? ['@等待：3'] : [row]);
  assert.equal(changed, text.replace('@等待：1', '@等待：3'));
  const block = rewriteCommentedRows(text, (row, index) => index === 4 ? ['@等待：4'] : [row]);
  assert.ok(block.includes('/*\n@等待：999\n*/'));
  const parsed = applyTextScript(createProject(), block);
  const seconds = parsed.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.flatMap(line => line.actions.flatMap(action => action.kind === 'pause' ? [action.seconds] : [])) : []);
  assert.deepEqual(seconds, [1, 4]);
});
