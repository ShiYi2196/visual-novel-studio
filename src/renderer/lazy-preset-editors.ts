import { lazyWorkspace } from './lazy-workspace';

export const GameCallTargetField = lazyWorkspace('玩法选择', () => import('./GamePresetCallFields').then(module => module.GameCallTargetField));
export const GamePresetCallFields = lazyWorkspace('玩法调用设置', () => import('./GamePresetCallFields').then(module => module.GamePresetCallFields));
export const GamePresetFields = lazyWorkspace('玩法参数', () => import('./GamePresetFields').then(module => module.GamePresetFields));
export const GamePresetHotspotCanvas = lazyWorkspace('底图标点画布', () => import('./GamePresetHotspotCanvas').then(module => module.GamePresetHotspotCanvas));
export const GamePresetLayoutDesigner = lazyWorkspace('填写页设计', () => import('./GamePresetLayoutDesigner').then(module => module.GamePresetLayoutDesigner));
export const GamePresetLibrary = lazyWorkspace('玩法预设', () => import('./GamePresetLibrary').then(module => module.GamePresetLibrary), 'overlay', props => props.onClose());
export const InvestigationSceneEditor = lazyWorkspace('场景交互画布', () => import('./InvestigationSceneEditor').then(module => module.InvestigationSceneEditor));
export const UiPageStagePlay = lazyWorkspace('舞台玩法设置', () => import('./UiPageStagePlay').then(module => module.UiPageStagePlay));
