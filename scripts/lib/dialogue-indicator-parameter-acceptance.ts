import { PNG } from 'pngjs';
import { type Project, type UiComponent } from '../../src/core/model';
import { gameRuntimeProjectFormat, requireProjectFormat } from '../../src/core/project-format';

export const indicatorDialogueLine = '对白提示图标可随参数实时切换。';
export const indicatorFirstAsset = 'qa_cue_a';
export const indicatorSecondAsset = 'qa_cue_b';
export const indicatorParameterId = 'qa_cue_parameter';

export function configureDialogueIndicatorParameter(project: Project, member: UiComponent, target: UiComponent) {
  const assets = [
    { id: indicatorFirstAsset, name: '提示图甲', path: 'assets/indicator-a.png', width: 48, height: 24, color: [250, 110, 30] },
    { id: indicatorSecondAsset, name: '提示图乙', path: 'assets/indicator-b.png', width: 24, height: 48, color: [55, 220, 180] },
  ];
  for (const { color, ...asset } of assets) project.assets.push({ ...asset, kind: 'image' });
  (project.parameterSets ??= []).push({ id: 'qa_cue_assets', name: '对白测试素材', kind: 'story' });
  project.variables.push({ id: indicatorParameterId, name: '句末提示图标', parameterSetId: 'qa_cue_assets', type: 'asset', assetKind: 'image', initial: indicatorFirstAsset, persistent: false });
  member.dialogueIndicator = { version: 1, targetId: target.id, parameterId: indicatorParameterId, width: 48 };
  requireProjectFormat(project, gameRuntimeProjectFormat);
  return assets.map(asset => {
    const png = new PNG({ width: asset.width, height: asset.height });
    for (let offset = 0; offset < png.data.length; offset += 4) {
      png.data[offset] = asset.color[0];
      png.data[offset + 1] = asset.color[1];
      png.data[offset + 2] = asset.color[2];
      png.data[offset + 3] = 255;
    }
    return { path: asset.path, bytes: PNG.sync.write(png) };
  });
}
