import { createContext } from 'react';
import type { UiPageContentView } from '../core/content-browser';
import type { BlueprintFocus } from './BlueprintGraphEditor';
import type { UiAnimationFocus } from './ui-animation-editor-focus';

export type GameRuntimeTarget = { objectId?: string; componentId?: string; uiComponentId?: string; pageView?: UiPageContentView; blueprintFocus?: BlueprintFocus; animationFocus?: UiAnimationFocus };
export type OpenGameRuntime = (target?: GameRuntimeTarget) => void;
export const GameRuntimeNavigation = createContext<OpenGameRuntime | undefined>(undefined);
