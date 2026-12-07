import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { maintenanceClipboardAcceptance, maintenanceMenuAcceptance } from './lib/maintenance-clipboard-acceptance';
import { maintenanceSecurityAcceptance } from './lib/maintenance-security-acceptance';

await runDesktopAcceptance({ label: '安全与维护回归', artifactFolder: 'maintainability-security-2026-12-05', modules: {
  security: maintenanceSecurityAcceptance, clipboard: maintenanceClipboardAcceptance, menus: maintenanceMenuAcceptance,
} });
