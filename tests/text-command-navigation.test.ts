import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { textDocument } from '../src/core/text-document';
import { foldTextDocument, textSections } from '../src/core/text-folding';
import { textChapters } from '../src/core/text-chapters';
import { textCommandLinks } from '../src/core/text-command-navigation';

const sample = (destination: string) => [
  '# 章节：开篇【chapter_alpha】',
  '# 小章节：庭院【scene_alpha】',
  '# 段落：出发【departure】',
  '旁白：准备出发。',
  `@跳转：${destination}`,
  '# 段落：同名【local_target】',
  '旁白：庭院内的同名段落。',
  '@跳转：无',
  '# 章节：后章【chapter_beta】',
  '# 小章节：码头【scene_beta】',
  '# 段落：同名【remote_target】',
  '旁白：码头内的同名段落。',
  '@返回标题界面',
].join('\n');
const prepare = (source: string) => {
  const parsed = applyTextScript(createProject('文本定位回归'), source);
  return { parsed, document: textDocument(source, parsed.sourceMap, { project: parsed.project }) };
};

test('Ctrl定位使用解析器真实目标，显式身份优先且高亮不包含隐藏ID', () => {
  const { parsed, document } = prepare(sample('同名【remote_target】'));
  const links = textCommandLinks(document, parsed);
  assert.equal(links.length, 1);
  assert.equal(links[0].targetLine, 11);
  assert.equal(document.text.slice(links[0].start, links[0].end), '同名');
  const local = prepare(sample('同名'));
  assert.equal(textCommandLinks(local.document, local.parsed)[0].targetLine, 6);
});

test('无冒号跳转别名沿用解析器结果', () => {
  const fixture = prepare(sample('同名').replace('@跳转：同名', '@jump 同名'));
  assert.equal(textCommandLinks(fixture.document, fixture.parsed)[0]?.targetLine, 6);
});

test('跳转参数具名、引号、零秒转场及旧式写法只高亮目标字段', () => {
  for (const destination of ['目标="同名【remote_target】"，时长=0，切换方式=无', '"同名【remote_target】"，无，0', '同名【remote_target】-切换方式:无']) {
    const { parsed, document } = prepare(sample(destination));
    const links = textCommandLinks(document, parsed);
    assert.equal(links.length, 1, JSON.stringify(parsed.issues));
    assert.equal(links[0].targetLine, 11);
    assert.ok(document.text.slice(links[0].start, links[0].end).startsWith('同名'));
    assert.ok(!document.text.slice(links[0].start, links[0].end).includes('时长'));
  }
});

test('章节引用导航到目录声明，章节范围和CRLF不改变目标行', () => {
  const source = sample('后章【chapter_beta】').replaceAll('\n', '\r\n');
  const { parsed } = prepare(source);
  const range = textChapters(source, parsed.project.chapters)[0];
  const document = textDocument(source, parsed.sourceMap, { project: parsed.project, range });
  const link = textCommandLinks(document, parsed)[0];
  assert.equal(link.targetLine, 9);
  assert.equal(document.text.slice(link.start, link.end), '后章');
});

test('注释里的跳转、缺失目标、无出口不产生可点击链接，折叠不伪造定位', () => {
  const source = sample('同名【remote_target】').replace('旁白：准备出发。', '// @跳转：同名【remote_target】\n/*\n@跳转：同名【remote_target】\n*/\n旁白：准备出发。');
  const { parsed, document } = prepare(source);
  assert.equal(textCommandLinks(document, parsed).length, 1);
  const section = textSections(document.text).find(item => item.name === '出发')!;
  assert.ok(section);
  assert.equal(textCommandLinks(foldTextDocument(document, new Set([section.key])), parsed).length, 0);
  for (const destination of ['不存在', '同名【missing_target】', '无']) {
    const fixture = prepare(sample(destination));
    assert.deepEqual(textCommandLinks(fixture.document, fixture.parsed), []);
  }
});
