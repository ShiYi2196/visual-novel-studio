import assert from 'node:assert/strict';
import { createProject } from '../../src/core/model';
import { applyTextScript } from '../../src/core/text-script';
import { validateProject } from '../../src/core/validate';

export const textCommentsSource = [
  '// 项目备注：这行不在游戏中显示。',
  '# 章节：开篇【comment_chapter_a】',
  '# 小章节：庭院【comment_scene_a】',
  '# 段落：出发【comment_departure】',
  '/* 暂时关闭的片段',
  '# 章节：不会创建的章节【comment_disabled_chapter】',
  '@设置：计数【comment_count】=99',
  '幽灵角色：不该播放这句话。',
  '@跳转：不存在的目标',
  '*/',
  '@设置：计数【comment_count】=1 // 真正执行的设置',
  '旁白：启程前的台词。 // 作者的行尾备注',
  '@跳转：目标="同名【comment_remote】"，切换方式=无，时长=0 // 到后章',
  '# 段落：同名【comment_local】',
  '旁白：庭院中的同名段落。',
  '@返回标题界面',
  '# 章节：后章【comment_chapter_b】',
  '# 小章节：码头【comment_scene_b】',
  '# 段落：同名【comment_remote】',
  '旁白：到达后章的码头。',
  '旁白：网址 https://example.invalid/road 不作为注释。',
  '@返回标题界面',
].join('\n');

export function textCommentsNavigationFixture() {
  const base = createProject('文本注释与跳转');
  base.variables = [{ id: 'comment_count', name: '计数', type: 'number', initial: 0, persistent: false }];
  const parsed = applyTextScript(base, textCommentsSource);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(validateProject(parsed.project).filter(issue => issue.severity === 'error'), []);
  assert.ok(!parsed.project.characters.some(character => character.name === '幽灵角色'));
  return parsed.project;
}
