import type { GameDataKey, Project, StoryLine, VariableValue } from './model';
import type { GlobalGameDataKey } from './game-data-keys';

export interface UiPreviewStoryData {
  nodeId?: string;
  speaker?: string;
  dialogue?: string;
}

export function uiPreviewGameValues(project: Project, story: UiPreviewStoryData): Record<string, VariableValue> {
  const data = uiPreviewGameData(project, story);
  return Object.fromEntries(project.variables.flatMap(variable => variable.source && Object.hasOwn(data, variable.source) ? [[variable.id, data[variable.source]!] as const] : []));
}

export function uiPreviewGameData(project: Project, story: UiPreviewStoryData): Partial<Record<GameDataKey, VariableValue>> {
  const node = project.nodes.find(node => node.id === story.nodeId);
  const scene = project.scenes.find(scene => scene.id === node?.sceneId);
  const data: Partial<Record<GameDataKey, VariableValue>> = {
    speaker: story.speaker ?? '', hasSpeaker: !!story.speaker, dialogue: story.dialogue ?? '', scene: scene?.name ?? '',
    chapter: project.chapters.find(chapter => chapter.id === scene?.chapterId)?.name ?? '', skipping: false, autoForward: false,
  };
  return data;
}

export function uiPreviewStoryLine(project: Project) {
  for (const node of project.nodes) if (node.kind === 'passage') {
    const line = node.lines.find(line => !line.silent && line.text.trim());
    if (line) return { nodeId: node.id, line };
  }
}

/** Actions read the last displayed line. A new node updates location first;
 * displaying words or starting a silent performance changes the dialogue.
 * Each route branch captures its own immutable values. */
export function updatePreviewGameData(project: Project, context: { variables: Record<string, VariableValue>; gameData?: (key: GlobalGameDataKey) => VariableValue | undefined }, nodeId: string, line?: StoryLine) {
  const previous = (key: 'speaker' | 'dialogue') => {
    const value = context.gameData?.(key);
    return typeof value === 'string' ? value : '';
  };
  const story: UiPreviewStoryData = { nodeId,
    speaker: line ? line.silent ? '' : project.characters.find(character => character.id === line.speakerId)?.name ?? '' : previous('speaker'),
    dialogue: line ? line.silent ? '' : line.text : previous('dialogue'),
  };
  const data = uiPreviewGameData(project, story);
  context.gameData = key => data[key];
  Object.assign(context.variables, uiPreviewGameValues(project, story));
}

export function savePreviewStory(project: Project) {
  const firstNode = project.nodes.find(node => node.kind === 'passage');
  const scene = project.scenes.find(scene => scene.id === firstNode?.sceneId);
  const lines: string[] = [];
  for (const node of project.nodes) {
    if (node.kind !== 'passage') continue;
    for (const line of node.lines) {
      if (!line.silent) lines.push(line.text);
      if (lines.length === 5) break;
    }
    if (lines.length === 5) break;
  }
  return { image: project.assets.find(asset => asset.kind === 'image'), heading: project.chapters.find(chapter => chapter.id === scene?.chapterId)?.name ?? scene?.name ?? '', text: lines.join('\n\n') };
}

export function uiPreviewStorySample(project: Project): UiPreviewStoryData {
  const sample = uiPreviewStoryLine(project);
  if (sample) return { nodeId: sample.nodeId, speaker: project.characters.find(character => character.id === sample.line.speakerId)?.name, dialogue: sample.line.text };
  return { speaker: '角色名', dialogue: '此刻，故事即将展开。' };
}
