import { saveEditorPage } from '../../src/core/editor-pages';
import { investigationSceneAuthor, sceneInvestigationPackage, sceneInvestigationPresetId } from './investigation-scene-sample';

export const investigationEditorPageId = 'tide_investigation_editor';
export const investigationEditorPackage = { ...sceneInvestigationPackage, name: '潮痕档案 · 场景交互玩法', version: '1.3.0',
  description: '随扩展附带「场景交互」编辑页。安装后在主编辑器顶部点 ＋ 添加页面，即可选择底图、布置互动点、填写互动结果并在剧本调用。适合场景探索、找物和点击互动，含可复制的原创场景和旧版表单。' };

export function investigationEditorAuthor() {
  const project = investigationSceneAuthor();
  saveEditorPage(project, { id: investigationEditorPageId, name: '场景交互', description: '布置场景与互动点，在剧本中调用。', kind: 'gamePresets', presetIds: [sceneInvestigationPresetId] });
  return project;
}
