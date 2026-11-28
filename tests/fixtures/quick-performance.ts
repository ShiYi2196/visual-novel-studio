import { blueprintFromPerformance } from '../../src/core/blueprint-authoring';
import { defaultShowCharacter } from '../../src/core/character-presets';
import { createProject } from '../../src/core/model';
import { applyTextScript } from '../../src/core/text-script';

export function quickPerformanceFixture() {
  const project = createProject('快捷演出验收');
  project.assets.push(
    { id: 'portrait', name: '角色立绘', kind: 'image', path: 'portrait.png' },
    { id: 'missing_kind', name: '非图片素材', kind: 'audio', path: 'wrong.wav' },
  );
  project.characters = [
    { id: 'hero', name: '有立绘', color: '#ffffff', defaultExpressionId: 'normal', expressions: [{ id: 'normal', name: '普通', assetId: 'portrait' }, { id: 'smile', name: '笑', assetId: 'portrait' }] },
    { id: 'child', name: '继承立绘', color: '#ffffff', baseCharacterId: 'hero', expressions: [] },
    { id: 'absent', name: '无立绘', color: '#ffffff', expressions: [] },
    { id: 'invalid', name: '缺失立绘', color: '#ffffff', defaultExpressionId: 'default_expr', expressions: [{ id: 'default_expr', name: '普通', assetId: 'deleted' }, { id: 'spare', name: '备用', assetId: 'portrait' }] },
  ];
  const actor = blueprintFromPerformance(project, [defaultShowCharacter({ expressionId: '笑' })], '已有角色演出');
  const wait = blueprintFromPerformance(project, [{ kind: 'pause', seconds: 0 }], '现有等待演出');
  project.blueprints.push(actor, wait);
  const source = [
    '# 章节：第一章【chapter_one】',
    '# 小章节：场景一【scene_one】',
    '# 段落：开场【first】',
    '@对白标记：free',
    '// 保留手写注释和缩进',
    '  @等待：0.00',
    '  有立绘：  第一行。  ',
    '@续行：继续说。',
    '@对白标记：painted',
    '@显示角色：表情=笑',
    '有立绘：保留表情。',
    '@对白标记：narration',
    '旁白：只做旁白。',
    '@对白标记：absent_line',
    '无立绘：没有资源。',
    '@对白标记：invalid_line',
    '缺失立绘：缺少默认素材。',
    '@对白标记：graph_line',
    `@已有角色演出【${actor.id}】`,
    '有立绘：已有蓝图。',
    '# 段落：会合【second】',
    '@对白标记：derived',
    `@现有等待演出【${wait.id}】`,
    '@开始台词演出',
    '@等待：0.2',
    '继承立绘：也能补上。',
    '# 章节：第二章【chapter_two】',
    '# 小章节：场景二【scene_two】',
    '# 段落：下一章【third】',
    '@对白标记：other',
    '有立绘：另一个章节。',
    '',
  ].join('\n');
  return { source, ...applyTextScript(project, source) };
}
