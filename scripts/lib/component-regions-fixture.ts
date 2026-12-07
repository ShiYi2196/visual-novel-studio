import { createAuthoringProject } from '../../src/core/model';
import { insertUiObject, addUiObjectComponent } from '../../src/core/ui-objects';
import { pageAndBindingFormat } from '../../src/core/project-format';

export function componentRegionsFixture(name: string, custom = false) {
  const project = createAuthoringProject(name);
  project.width = 1280; project.height = 720;
  project.playerDefaults = { fullscreen: false, windowSize: '1280x720', textSpeed: 0 };
  project.ui.components = project.ui.components.filter(component => component.page !== 'main');
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom', background: '#182129' } };
  project.assets.push({ id: 'region_image', name: '四色图', kind: 'image', path: 'assets/region.png', width: 64, height: 32 });
  project.assets.push({ id: 'region_hover', name: '悬停图', kind: 'image', path: 'assets/hover.png', width: 64, height: 32 });
  const owner = insertUiObject(project, 'ui:main', undefined, { name: '范围示例', x: .1, y: .2, width: .5, height: .5 });
  const image = addUiObjectComponent(project, 'ui:main', owner.id, 'image', { name: '示例图像', assetId: 'region_image', skin: { hover: 'region_hover' }, style: { imageFit: 'stretch' } });
  const click = addUiObjectComponent(project, 'ui:main', owner.id, 'button', { name: '打开设置', action: 'preferences' });
  if (custom) {
    click.region = { mode: 'custom', x: .25, y: .25, width: .5, height: .5 };
    image.imageEffects = { cropX: .25, cropY: .25, cropWidth: .5, cropHeight: .5, tint: '#bfffffff' };
  }
  project.schemaVersion = pageAndBindingFormat(project);
  return { project, owner, image, click };
}
