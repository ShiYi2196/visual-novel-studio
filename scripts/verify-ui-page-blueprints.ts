import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { acceptance } from './lib/ui-page-blueprints-acceptance';

await runDesktopAcceptance({
  artifactFolder: 'ui-page-blueprints-2026-11-30',
  label: '界面蓝图按页存储验收',
  modules: { 'page-blueprints': acceptance },
});
