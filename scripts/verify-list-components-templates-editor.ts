import { runDesktopAcceptance } from './lib/modular-desktop-runner';
import { managedListsAcceptance } from './lib/managed-lists-acceptance';
import { listTemplateImageAcceptance } from './lib/list-template-image-acceptance';
import { listTemplateChoiceAcceptance } from './lib/list-template-choice-acceptance';
import { listTemplatePagesAcceptance } from './lib/list-template-pages-acceptance';
import { listTemplateDesktopModule } from './lib/list-template-desktop-acceptance';

await runDesktopAcceptance({
  label: '名单组件、图像与模板界面',
  artifactFolder: 'list-components-and-templates-2026-12-02',
  modules: {
    lists: managedListsAcceptance,
    images: listTemplateImageAcceptance,
    choices: listTemplateChoiceAcceptance,
    pages: listTemplatePagesAcceptance,
    aihong: listTemplateDesktopModule('aihong'),
    hungry: listTemplateDesktopModule('hungry'),
  },
});
