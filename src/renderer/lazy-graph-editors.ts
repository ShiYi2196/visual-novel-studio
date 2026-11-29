import { lazyWorkspace } from './lazy-workspace';

export const BlueprintGraphEditor = lazyWorkspace('蓝图画布', () => import('./BlueprintGraphEditor').then(module => module.BlueprintGraphEditor));
export const PerformanceTimeline = lazyWorkspace('时间轴', () => import('./PerformanceTimeline').then(module => module.PerformanceTimeline));
