import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { listTemplateDesktopModule } from './lib/list-template-desktop-acceptance';

await runDesktopAcceptance({ label: '实际本机模板', artifactFolder: 'list-components-and-templates-2026-12-02', fingerprintTemplates: true,
  modules: { aihong: listTemplateDesktopModule('aihong'), hungry: listTemplateDesktopModule('hungry') },
});
