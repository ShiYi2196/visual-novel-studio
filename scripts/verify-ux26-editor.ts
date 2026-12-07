import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { acceptance as unifiedSave } from './lib/ux26-unified-save-acceptance';
import { ux26ClickActions as clickActions } from './lib/ux26-click-actions';
import { acceptance as objectEvents } from './lib/ux26-object-events-acceptance';
import { acceptance as uiTimeline } from './lib/ux26-ui-timeline-acceptance';
import { acceptance as performanceKeys } from './lib/ux26-performance-keys-acceptance';
import { ux26TransformAcceptance as transform } from './lib/ux26-transform';
import { acceptance as imageFrames } from './lib/ux26-image-frames-acceptance';

await runDesktopAcceptance({
  artifactFolder: 'creator-workflow-2026-11-30',
  label: '创作者工作流专项',
  modules: {
    'unified-save': unifiedSave,
    'click-actions': clickActions,
    'object-events': objectEvents,
    'ui-timeline': uiTimeline,
    'performance-keys': performanceKeys,
    transform,
    'image-frames': imageFrames,
  },
});
