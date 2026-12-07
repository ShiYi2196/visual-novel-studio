import { createProject } from '../../src/core/model';
import { insertUiObjectRecipe } from '../../src/core/ui-object-recipes';
import { uiImageFixturePng } from './ui-image-fixture';

export function unifiedImageFixture() {
  const project = createProject('图像组件与文本定位验收');
  project.width = 1280; project.height = 720;
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  if (passage.kind !== 'passage') throw new Error('缺少段落');
  passage.lines = ['甲行：灯火照亮门廊。', '乙行：雨水敲着窗棂。', '丙行：天边渐渐泛白。'].map((text, index) => ({ ...passage.lines[0], id: `selection_line_${index}`, text, actions: [] }));
  project.assets.push({ id: 'unified_picture', kind: 'image', category: 'ui', name: '测试图片', path: 'assets/unified.png', width: 64, height: 32 });
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom', background: '#101820' } };
  const owner = insertUiObjectRecipe(project, 'ui:main', 'button', { name: '统一图像按钮', text: '开始游戏', action: 'start', x: .25, y: .25, width: .5, height: .25,
    style: { background: '#28644f', hoverBackground: '#3a8170', pressedBackground: '#a04c40', disabledBackground: '#555555', borderWidth: 4, borderColor: '#f8e7b0', radius: 24 } });
  const image = project.ui.components.find(component => component.objectId === owner.id && component.kind === 'image')!;
  delete image.imageMode;
  const click = project.ui.components.find(component => component.objectId === owner.id && component.kind === 'button')!;
  const caption = project.ui.components.find(component => component.objectId === owner.id && component.kind === 'text')!;
  return { project, owner, image, click, caption, passage, picture: uiImageFixturePng() };
}
