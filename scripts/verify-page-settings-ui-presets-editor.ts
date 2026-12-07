import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { blankSystemPrefabsAcceptance } from './lib/page-presets-blank-creation';
import { pageCancelGlobalAcceptance } from './lib/page-cancel-global-acceptance';
import { pageSettingsAcceptance } from './lib/page-settings-acceptance';
import { pagePresetsNavigationAcceptance } from './lib/page-presets-navigation-acceptance';
import { uiAnimationPresetPreviewAcceptance } from './lib/ui-animation-preset-preview-acceptance';
import { uiAnimationPresetsAcceptance } from './lib/ui-animation-presets-acceptance';
import { uiClickStepsAcceptance } from './lib/ui-click-steps-acceptance';
import { uiInteractionCompositionAcceptance } from './lib/ui-interaction-composition-acceptance';
import { uiPopupResultsAcceptance } from './lib/ui-popup-results-acceptance';
import { uiValueSourcesAcceptance } from './lib/ui-value-sources-acceptance';

await runDesktopAcceptance({
  artifactFolder: 'page-settings-and-ui-presets-2026-11-29',
  label: '页面与界面预设专项',
  fingerprintTemplates: true,
  modules: {
    'page-settings': pageSettingsAcceptance,
    'page-settings-navigation': pagePresetsNavigationAcceptance,
    'page-cancel-global': pageCancelGlobalAcceptance,
    'blank-system-prefabs': blankSystemPrefabsAcceptance,
    'animation-presets': uiAnimationPresetsAcceptance,
    'animation-preset-preview': uiAnimationPresetPreviewAcceptance,
    'popup-results': uiPopupResultsAcceptance,
    'click-steps': uiClickStepsAcceptance,
    'value-sources': uiValueSourcesAcceptance,
    'interaction-composition': uiInteractionCompositionAcceptance,
  },
});
