import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { workbenchShellAcceptance } from './lib/workbench-unification-shell';
import { workbenchResourcesAcceptance } from './lib/workbench-unification-resources';
import { workbenchPreviewsAcceptance } from './lib/workbench-unification-previews';
import { workbenchColorsAcceptance } from './lib/workbench-unification-colors';
import { workbenchPagesAcceptance } from './lib/workbench-unification-pages';
import { workbenchPersistentAcceptance } from './lib/workbench-unification-persistent';

await runDesktopAcceptance({
  artifactFolder: 'workbench-unification-2026-12-04',
  label: '常驻对象与统一编辑器工作区',
  modules: {
    shell: workbenchShellAcceptance,
    pages: workbenchPagesAcceptance,
    resources: workbenchResourcesAcceptance,
    previews: workbenchPreviewsAcceptance,
    colors: workbenchColorsAcceptance,
    persistent: workbenchPersistentAcceptance,
  },
});
