import { createProject, effectiveScene, type Project } from '../core/model';
import type { ResolvedSceneEntity } from '../core/scene-world';
import type { StorySample } from './useGodotStoryCanvas';

/** 从参数或触发器进入时没有选中句，沿用场景入场时设置的底图。 */
export function sceneEntryBackground(project: Project, sceneId: string) {
  const actions = effectiveScene(project, sceneId)?.entryActions;
  return actions?.slice().reverse().find(action => action.kind === 'background')?.assetId;
}

/** 用已经合并预制体覆盖的局部坐标交给播放器布置。设计中允许暂时重叠，
 * 碰撞和出生位置提示由编辑器负责，取帧时不执行移动、触发器或剧情。 */
export function sceneWorldSample(source: Project, objects: readonly ResolvedSceneEntity[], backgroundId?: string): StorySample {
  const project = createProject(source.name);
  project.id = source.id;
  project.schemaVersion = source.schemaVersion;
  project.width = source.width;
  project.height = source.height;
  project.resourceSettings = source.resourceSettings;
  const images = new Set<string>();
  if (backgroundId) images.add(backgroundId);
  project.scenes[0].objects = objects.map(object => {
    const { id, name, parentId, x, y, width, height, rotation, scale, color, assetId, layer } = object;
    if (assetId) images.add(assetId);
    return { id, name, parentId, x, y, overrides: { width, height, rotation, scale, color, assetId, layer } };
  });
  project.assets = source.assets.filter(asset => images.has(asset.id));
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const line = passage.lines[0];
  line.silent = true;
  if (backgroundId) line.actions.push({ kind: 'background', assetId: backgroundId, transition: 'none' });
  project.entryId = passage.id;
  return {
    project, targetId: passage.id, lineId: line.id, time: 0, playing: false, routeChoices: {},
    visibility: { interface: false, hud: false },
  };
}
