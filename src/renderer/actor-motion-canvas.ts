import { useMemo } from 'react';
import type { ShowActor } from '../core/actor-instance';
import { createProject, type Project, type StageAction } from '../core/model';
import { withAuthorWorkflowFormat } from '../core/project-format';
import { useGodotStoryCanvas } from './useGodotStoryCanvas';

const targetId = 'actor_motion_preview';
const lineId = 'actor_motion_line';

/** 预览从选定的站位直接起步，角色的默认入退场不能覆盖第零帧。 */
export function previewPortrait(characterId: string, expressionId: string, { x, y, scale }: Pick<ShowActor, 'x' | 'y' | 'scale'>): ShowActor {
  return {
    kind: 'show', characterId, expressionId, x, y, scale, layer: 10, lifetime: 'persistent', wait: false,
    transition: 'none', actorTransitions: { enter: { mode: 'none', duration: 0 } }, actorMotion: false, actorExitMotion: false,
  };
}

/** 保留素材所属工程和动画依赖，单独建立空场景，避免触发剧情入场动作和对白页的演出区域。 */
export function actorMotionCanvasProject(source: Project, actions: StageAction[]): Project {
  const seed = createProject(source.name);
  return withAuthorWorkflowFormat<Project>({
    ...seed, id: source.id, schemaVersion: source.schemaVersion, width: source.width, height: source.height,
    assets: source.assets, characters: source.characters, blueprints: source.blueprints, timelinePresets: source.timelinePresets,
    playerDefaults: source.playerDefaults, entryId: targetId,
    nodes: [{
      id: targetId, kind: 'passage', name: '角色动画预览', sceneId: seed.scenes[0].id, x: 0, y: 0,
      lines: [{ id: lineId, text: '', silent: true, actions }],
    }],
  });
}

export function useActorMotionCanvas(source: Project, actions: StageAction[] | undefined, time: number, playing: boolean) {
  const project = useMemo(() => actions && actorMotionCanvasProject(source, actions), [source, actions]);
  return useGodotStoryCanvas(project && {
    project, targetId, lineId, time, playing, routeChoices: {}, visibility: { background: false, hud: false, interface: false },
  });
}
