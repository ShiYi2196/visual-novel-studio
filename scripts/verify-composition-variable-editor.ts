import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { acceptance } from './lib/ux26-performance-keys-acceptance';

await runDesktopAcceptance({
  label: '变量与属性关键帧',
  artifactFolder: 'character-and-line-authoring-2026-12-01',
  modules: { 'variable-keys': acceptance },
});
