import { createProject, type PassageNode, type Project, type StoryLine } from '../../src/core/model';
import { storyFlowVoiceWav } from './story-flow-editor';

export interface LargeProjectOptions {
  chapters?: number;
  scenesPerChapter?: number;
  passagesPerScene?: number;
  linesPerPassage?: number;
}

export const largeProjectDefaults = { chapters: 100, scenesPerChapter: 2, passagesPerScene: 10, linesPerPassage: 8 };
export const largeProjectVoicePath = 'assets/voice/large-project.wav';
export const largeProjectVoiceWav = storyFlowVoiceWav;
const number = (value: number, width: number) => String(value + 1).padStart(width, '0');

export const largeProjectIds = {
  chapter: (chapter: number) => `large_chapter_${number(chapter, 3)}`,
  scene: (chapter: number, scene: number) => `large_scene_${number(chapter, 3)}_${number(scene, 2)}`,
  passage: (chapter: number, scene: number, passage: number) => `large_passage_${number(chapter, 3)}_${number(scene, 2)}_${number(passage, 3)}`,
  line: (chapter: number, scene: number, passage: number, line: number) => `large_line_${number(chapter, 3)}_${number(scene, 2)}_${number(passage, 3)}_${number(line, 3)}`,
};

export function largeProjectOptions(options: LargeProjectOptions = {}) {
  const resolved = { ...largeProjectDefaults, ...options };
  for (const [key, value] of Object.entries(resolved)) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${key} 必须为正整数。`);
  }
  const passages = resolved.chapters * resolved.scenesPerChapter * resolved.passagesPerScene;
  if (resolved.chapters < 2 || resolved.passagesPerScene < 3 || resolved.linesPerPassage < 3) throw new Error('夹具至少需要两章、每小节三段、每段三句。');
  if (resolved.chapters > 200 || passages > 10_000 || passages * resolved.linesPerPassage > 100_000) throw new Error('夹具上限为200章、10000段和100000句。');
  return resolved;
}

export function largeProjectFixture(options: LargeProjectOptions = {}): Project {
  const size = largeProjectOptions(options);
  const project = createProject('百章长篇编辑验收');
  project.id = `large_project_${size.chapters}_${size.scenesPerChapter}_${size.passagesPerScene}_${size.linesPerPassage}`;
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.playerDefaults = { masterVolume: 0 };
  project.chapters = [];
  project.scenes = [];
  project.nodes = [];
  project.characters = Array.from({ length: 6 }, (_, index) => ({ id: `large_actor_${index}`, name: `行旅者${index + 1}`, color: '#9ac5dd', expressions: [] }));
  project.variables = [
    { id: 'large_visits', name: '经过驿站次数', type: 'number', initial: 0, persistent: false },
    { id: 'large_route', name: '路线编号', type: 'number', initial: 1, persistent: false },
    { id: 'large_note', name: '旅途记录', type: 'string', initial: '尚未启程', persistent: false },
  ];
  project.assets = [{ id: 'large_voice', name: '长篇验收配音', kind: 'audio', category: 'voice', path: largeProjectVoicePath }];
  const passages: PassageNode[] = [];
  for (let chapter = 0; chapter < size.chapters; chapter++) {
    const chapterId = largeProjectIds.chapter(chapter);
    project.chapters.push({ id: chapterId, name: `长篇第${number(chapter, 3)}章` });
    for (let scene = 0; scene < size.scenesPerChapter; scene++) {
      const sceneId = largeProjectIds.scene(chapter, scene);
      project.scenes.push({ id: sceneId, chapterId, name: `驿路${number(chapter, 3)}·${number(scene, 2)}` });
      for (let passage = 0; passage < size.passagesPerScene; passage++) {
        const name = `第${number(chapter, 3)}章·第${number(scene, 2)}节·段${number(passage, 3)}`;
        const lines: StoryLine[] = Array.from({ length: size.linesPerPassage }, (_, line) => ({
          id: largeProjectIds.line(chapter, scene, passage, line),
          text: `${name}·句${number(line, 3)}。山风吹过驿道，旅人整理行囊，继续向城门走去。${line === 2 ? '中文标点「春雨」、emoji 🌿 与 English 保持原样。' : '这一句保留自己的台词标识。'}`,
          ...(line % 3 ? { speakerId: project.characters[(chapter + passage + line) % project.characters.length].id } : {}),
          ...(passage === 0 && line === 1 ? { voiceId: 'large_voice' } : {}),
          actions: passage === 0 && line === 1 ? [{ kind: 'pause' as const, seconds: .05 }] : [],
          textPresentation: { speed: 'instant' },
        }));
        passages.push({ id: largeProjectIds.passage(chapter, scene, passage), kind: 'passage', name, sceneId,
          x: 40 + passage % 5 * 440, y: 80 + Math.floor(passage / 5) * 380, lines });
      }
    }
  }
  passages.forEach((passage, index) => { passage.next = passages[index + 1]?.id ?? 'large_return'; });
  passages.at(-2)!.next = 'large_end';
  project.entryId = passages[0].id;
  const firstScene = passages[0].sceneId, lastScene = passages.at(-1)!.sceneId;
  const middle = passages[Math.floor(passages.length / 2)];
  const nextAfterMiddle = middle.next;
  passages[0].next = 'large_choice';
  passages[1].next = 'large_increment';
  middle.next = 'large_condition';
  project.nodes = [...passages,
    { id: 'large_choice', name: '直行或寄信', sceneId: firstScene, kind: 'choice', x: 40, y: 1200, prompt: '继续前行，还是先托人寄信？', choices: [
      { id: 'large_continue', text: '继续前行', target: passages[1].id },
      { id: 'large_deliver', text: '先寄信，再继续', target: 'large_call' },
    ] },
    { id: 'large_call', name: '调用末章寄信片段', sceneId: firstScene, kind: 'call', x: 480, y: 1200, target: passages.at(-1)!.id, next: passages[1].id },
    { id: 'large_increment', name: '记录经过驿站', sceneId: firstScene, kind: 'set', x: 920, y: 1200, variableId: 'large_visits', operation: 'add', value: 1, next: passages[2].id },
    { id: 'large_condition', name: '路线条件与回望', sceneId: middle.sceneId, kind: 'condition', x: 40, y: 1200,
      condition: { kind: 'compare', variableId: 'large_route', operator: 'gte', value: 0 }, yes: nextAfterMiddle, no: project.entryId },
    { id: 'large_return', name: '寄信后返回调用处', sceneId: lastScene, kind: 'return', x: 40, y: 1200 },
    { id: 'large_end', name: '长篇旅途结束', sceneId: lastScene, kind: 'end', x: 480, y: 1200 },
  ];
  return project;
}

export function largeProjectSize(project: Project) {
  const passages = project.nodes.filter(node => node.kind === 'passage');
  return { chapters: project.chapters.length, scenes: project.scenes.length, nodes: project.nodes.length, passages: passages.length,
    lines: passages.reduce((total, passage) => total + passage.lines.length, 0), characters: project.characters.length, assets: project.assets.length };
}
