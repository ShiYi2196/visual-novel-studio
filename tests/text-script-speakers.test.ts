import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type StoryLine } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';

function fixture(characters: [id: string, name: string][], lines: Pick<StoryLine, 'speakerId' | 'text'>[]) {
  const project = createProject('对白角色往返');
  project.characters = characters.map(([id, name]) => ({ id, name, color: '#ffffff', expressions: [] }));
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines = lines.map((line, index) => ({ ...line, id: `line_${index}`, actions: [] }));
  return { project, passage };
}

test('普通对白维持旧格式，同名角色和旁白别名保留独立身份', () => {
  const { project, passage } = fixture([['same_first', '小林'], ['same_second', '小林'], ['narrating_actor', '旁白'], ['ordinary', '小梅']], [
    { speakerId: 'same_first', text: '一号。' }, { speakerId: 'same_second', text: '二号。' },
    { speakerId: 'narrating_actor', text: '我是角色。' }, { text: '这是真的旁白。' }, { speakerId: 'ordinary', text: '你好。' },
  ]);
  const source = projectToText(project);
  assert.ok(source.includes('小林【same_first】：一号。'));
  assert.ok(source.includes('小林【same_second】：二号。'));
  assert.ok(source.includes('旁白【narrating_actor】：我是角色。'));
  assert.ok(source.includes('旁白：这是真的旁白。'));
  assert.ok(source.includes('小梅：你好。'));
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.nodes.find(node => node.id === passage.id), passage);
  assert.deepEqual(parsed.project.characters, project.characters);
});

test('带中英文冒号、引号和长标识的角色可导入，冒号后正文不改变分隔方式', () => {
  const extendedId = `character_${'x'.repeat(52)}`;
  const { project, passage } = fixture([['colon', '代号：零:「甲」"'], [extendedId, '长名字'.repeat(17)]], [
    { speakerId: 'colon', text: '提示：小林【same_second】：这是正文。' },
    { speakerId: extendedId, text: '时间:10:05。' },
    { speakerId: extendedId, text: '同一位再说一句。' },
  ]);
  const source = projectToText(project);
  assert.ok(source.includes(`${JSON.stringify(project.characters[0].name)}【colon】：`));
  const parsed = applyTextScript(createProject('空白作品'), source);
  assert.deepEqual(parsed.issues, []);
  const restored = parsed.project.nodes.find(node => node.id === passage.id);
  assert.equal(restored?.kind, 'passage');
  assert.deepEqual(restored.lines, passage.lines);
  assert.deepEqual(parsed.project.characters.map(({ id, name }) => [id, name]), project.characters.map(({ id, name }) => [id, name]));
});

test('旧对白正文中的冒号、引号和引用字样仍按字面解析', () => {
  const { project } = fixture([['ordinary', '小梅']], []);
  const parsed = applyTextScript(project, '# 段落：测试\n小梅：小林【same_second】：这仍然只是正文。\n叙述："代号：零"【colon】：不是角色。');
  assert.deepEqual(parsed.issues, []);
  const passage = parsed.project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  assert.deepEqual(passage.lines.map(({ speakerId, text }) => [speakerId, text]), [
    ['ordinary', '小林【same_second】：这仍然只是正文。'], [undefined, '"代号：零"【colon】：不是角色。'],
  ]);
});
