import { gameRuntimeEventNames, isGameRuntimeDefinition } from '../core/game-runtime';
import type { Project } from '../core/model';
import { uiContentMatches } from '../core/project-format';

export const storyEventNames: typeof gameRuntimeEventNames = {
  ...gameRuntimeEventNames, show: '对象进入', hide: '对象离开',
};

const runtimeEvents = {
  names: gameRuntimeEventNames,
  lifecycleTitle: false,
  hint: '常驻对象的游戏启动和退出事件，复用到页面时对应页面显示和关闭。',
};
const storyEvents = {
  names: storyEventNames,
  lifecycleTitle: true,
  hint: '进入场景或角色、道具出现时启动，离开场景或对象退场时停止。',
};
const sharedEvents = {
  names: { ...gameRuntimeEventNames, show: '组件启动', hide: '组件停止' },
  lifecycleTitle: true,
  hint: '在场组件随对象进入和离开，常驻组件随游戏启动和退出，页面组件随页面显示和关闭。',
};

export function componentEventLabels(project: Project, graphId: string) {
  const runtime = isGameRuntimeDefinition(project, graphId);
  const story = project.storyObjects?.some(object => object.components.some(component => component.graphId === graphId));
  if (!story) return runtime ? runtimeEvents : undefined;
  const shared = runtime || uiContentMatches(project, host => !!host.scriptBehaviors?.some(behavior => behavior.definition && behavior.graphId === graphId))
    || project.minigames.some(game => game.stageObjects?.some(object => object.components.some(component => component.graphId === graphId)));
  return shared ? sharedEvents : storyEvents;
}
