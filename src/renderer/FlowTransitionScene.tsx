import { useMemo, useRef, useState } from 'react';
import { flowTransitionPreview } from '../core/flow-transition-preview';
import type { Project } from '../core/model';
import { sameScriptRowContext } from '../core/script-row-context';
import { browserBridge } from './browserBridge';
import { CompositionEditingContext } from './CompositionEditingContext';
import type { AssetUrl } from './StageEditor';
import { PlaybackStage } from './UiStagePreview';

const unavailable = { kind: 'sample', reason: '作品图片加载失败，请检查素材。' } as const;

function sameFrameInputs(previous: Project, project: Project, sourceId: string) {
  const index = project.nodes.findIndex(node => node.id === sourceId);
  const source = project.nodes[index], original = previous.nodes[index];
  if (source?.kind !== 'passage' || original?.kind !== 'passage' || original.id !== sourceId) return false;
  if (source === original) return sameScriptRowContext(previous, project);
  const nodes = project.nodes.slice();
  const { transitions: _settings, ...content } = source;
  nodes[index] = original.transitions ? { ...content, transitions: original.transitions } : content;
  return sameScriptRowContext(previous, { ...project, nodes });
}

export function useFlowTransitionScene(project: Project, sourceId?: string, port?: string, assetUrl?: AssetUrl) {
  const inputs = useRef(project);
  if (inputs.current !== project && (!sourceId || !sameFrameInputs(inputs.current, project, sourceId))) inputs.current = project;
  const stageProject = inputs.current;
  const preview = useMemo(() => sourceId && port ? flowTransitionPreview(stageProject, sourceId, port) : undefined, [stageProject, sourceId, port]);
  const [failed, setFailed] = useState<typeof preview>();
  return useMemo(() => {
    if (!preview || preview.kind === 'sample') return preview;
    if (failed === preview) return unavailable;
    const urls = new Map<string, string>();
    try {
      for (const asset of preview.assets) {
        const url = assetUrl ? assetUrl(asset.id) : (window.studio ?? browserBridge).assetUrl(asset.path);
        if (!url || !/^(?:studio-asset:\/\/project\/|data:image\/(?:png|jpe?g|webp|avif|bmp)[;,])/i.test(url)) return unavailable;
        urls.set(asset.id, !assetUrl && url.startsWith('studio-asset:') ? `${url}?project=${encodeURIComponent(stageProject.id)}` : url);
      }
    } catch {
      return unavailable;
    }
    const resolve: AssetUrl = id => id ? urls.get(id) : undefined;
    const frame = (side: 'before' | 'after') => {
      const { nodeId, lineId, sample } = preview[side];
      return <div className="flow-transition-frame" data-flow-transition-frame={side} data-node-id={nodeId} data-line-id={lineId}
        onErrorCapture={() => setFailed(preview)} aria-hidden="true">
        <CompositionEditingContext.Provider value={undefined}>
          <PlaybackStage project={stageProject} sample={sample} assetUrl={resolve} />
        </CompositionEditingContext.Provider>
      </div>;
    };
    return { kind: 'reference' as const, before: frame('before'), after: frame('after'), aspect: stageProject.width / stageProject.height };
  }, [preview, failed, stageProject, assetUrl]);
}
