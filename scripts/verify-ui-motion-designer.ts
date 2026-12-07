import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { acceptance } from './lib/ui-motion-designer-acceptance';

await runDesktopAcceptance({
  artifactFolder: 'ui-motion-designer-2026-11-30',
  label: '界面动画设计器',
  modules: { 'motion-designer': acceptance },
});
