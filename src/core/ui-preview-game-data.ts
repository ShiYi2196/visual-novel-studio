import type { GameDataKey, Project, VariableValue } from './model';

export interface UiPreviewStoryData {
  nodeId?: string;
  speaker?: string;
  dialogue?: string;
}

export function uiPreviewGameValues(project: Project, story: UiPreviewStoryData): Record<string, VariableValue> {
  const node = project.nodes.find(node => node.id === story.nodeId);
  const scene = project.scenes.find(scene => scene.id === node?.sceneId);
  const data: Partial<Record<GameDataKey, VariableValue>> = {
    speaker: story.speaker ?? '', hasSpeaker: !!story.speaker, dialogue: story.dialogue ?? '', scene: scene?.name ?? '',
    chapter: project.chapters.find(chapter => chapter.id === scene?.chapterId)?.name ?? '', skipping: false, autoForward: false,
  };
  return Object.fromEntries(project.variables.flatMap(variable => variable.source && Object.hasOwn(data, variable.source) ? [[variable.id, data[variable.source]!] as const] : []));
}

export function uiPreviewStoryLine(project: Project) {
  for (const node of project.nodes) if (node.kind === 'passage') {
    const line = node.lines.find(line => !line.silent && line.text.trim());
    if (line) return { nodeId: node.id, line };
  }
}

export function uiPreviewStorySample(project: Project): UiPreviewStoryData {
  const sample = uiPreviewStoryLine(project);
  if (sample) return { nodeId: sample.nodeId, speaker: project.characters.find(character => character.id === sample.line.speakerId)?.name, dialogue: sample.line.text };
  return { speaker: '角色名', dialogue: '此刻，故事即将展开。' };
}
