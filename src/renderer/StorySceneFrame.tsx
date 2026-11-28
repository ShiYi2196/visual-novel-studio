import { memo } from 'react';
import { ChevronDown, ExternalLink, Layers } from 'lucide-react';
import type { Node, NodeProps } from '@xyflow/react';

export type StorySceneFrameNode = Node<{ sceneId: string; name: string; collapse: (id: string) => void; enter: (id: string) => void }, 'storySceneFrame'>;

export const StorySceneFrame = memo(function StorySceneFrame({ data }: NodeProps<StorySceneFrameNode>) {
  return <section className="story-flow-scene-frame" aria-label={`小章节分区：${data.name}`}>
    <header className="story-scene-frame-title"><Layers size={15} /><strong>{data.name}</strong>
      <button className="nodrag nopan" type="button" aria-label={`单独查看小章节：${data.name}`} onClick={event => { event.stopPropagation(); data.enter(data.sceneId); }}><ExternalLink size={13} />单独查看</button>
      <button className="nodrag nopan" type="button" aria-label={`收起小章节：${data.name}`} onClick={event => { event.stopPropagation(); data.collapse(data.sceneId); }}><ChevronDown size={14} />收起</button>
    </header>
  </section>;
});
