import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { acceptance as motionDesigner } from './lib/ui-motion-designer-acceptance';
import { acceptance as pageBlueprints } from './lib/ui-page-blueprints-acceptance';

await runDesktopAcceptance({
  artifactFolder: 'designer-animation-dock-2026-11-30',
  label: '设计器内动画时间轴验收',
  modules: { 'motion-designer': motionDesigner, 'page-blueprints': pageBlueprints },
});
