import type { FlowStyle, Project } from '../core/model';

export function ExtensionFlowStyleDetails({ project, preset }: { project: Project; preset: FlowStyle }) {
  const appearance = preset.style;
  const font = appearance?.fontAssetId ? project.assets.find(asset => asset.id === appearance.fontAssetId)?.name ?? '字体素材缺失' : undefined;
  const fields = [appearance?.fontSize !== undefined && `${appearance.fontSize} px`, font, appearance?.textColor,
    appearance?.captionParts?.length && `${appearance.captionParts.length} 段文字样式`, preset.skin && '独立底图设置'];
  return <p className="extension-carried" data-extension-flow-style-preview={preset.id}><strong>节点外观预设 · {preset.name}</strong>：{fields.filter(Boolean).join(' · ') || '沿用剧情图的基础外观'}</p>;
}

export const flowStyleScope = '预设加入作品的节点外观预设库，不会自动更改剧情节点。在「界面 → 剧情图」选择节点，再指定它使用的外观预设；未设置的外观沿用所在剧情图。';
