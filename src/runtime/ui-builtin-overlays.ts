import type { Project, UiComponent } from '../core/model';
import { uiCornerBadgeForHost, uiCornerBadgeStyle } from '../core/ui-builtin-components';
import { pythonLiteral, renpyText } from './literals';
import { renderUiScrollbar } from './ui-scrollbar-runtime';

export function renderUiBuiltinOverlays(project: Project, component: UiComponent, width: string, height: string): string[] {
  const lines = renderUiScrollbar(project, component, width, height);
  const badge = uiCornerBadgeForHost(project, component, 'player');
  if (!badge) return lines;
  const { asset, label, ratio, top, right } = badge, look = uiCornerBadgeStyle;
  const size = `max(1, int(min(${width}, ${height}) * ${pythonLiteral(ratio)}))`;
  lines.push(
    '        fixed:', `            xysize (${width}, ${height})`, '            frame:',
    `                id ${pythonLiteral('vn_builtin_' + badge.mountId)}`,
    `                xanchor ${right ? '1.0' : '0'}`, `                yanchor ${top ? '0' : '1.0'}`,
    `                xpos ${right ? width : '0'}`, `                ypos ${top ? '0' : height}`,
    `                xmaximum ${width}`, `                ymaximum ${height}`,
    `                padding ${label ? `(${look.paddingX}, ${look.paddingY})` : '(0, 0)'}`,
    `                background ${label ? `Solid(${pythonLiteral(look.background)})` : 'None'}`,
    '                hbox:', `                    spacing ${asset && label ? look.gap : 0}`,
  );
  if (asset) lines.push(`                    add Transform(${pythonLiteral(asset.path.replaceAll('\\', '/'))}, xysize=(${size}, ${size}), fit="contain") yalign 0.5`);
  if (label) lines.push(`                    text ${renpyText(label)} substitute False size max(${look.minimumFontSize}, int(${size} * ${look.labelRatio})) color ${pythonLiteral(look.color)} bold True yalign 0.5 layout "nobreak"`);
  return lines;
}
