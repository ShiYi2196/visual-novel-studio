import type { Project } from '../core/model';
import type { StoryHudScene } from '../core/story-hud';
import type { AssetUrl } from './StageEditor';
import { renderUiComponentRows, UiComponentContent, uiComponentPreviewStyle } from './UiComponentVisual';

interface Props {
  project: Project;
  scene: StoryHudScene;
  assetUrl: AssetUrl;
}

export function StoryHudPreview({ project, scene, assetUrl }: Props) {
  if (!scene.rows.length) return null;
  const { theme, rows } = scene;
  const paint = { project, assetUrl, scale: 1 };
  return <div aria-label="常驻画布预览" inert style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', containerType: 'inline-size', zIndex: 101 }}>
    <div style={{ width: project.width, height: project.height, transformOrigin: '0 0', transform: `scale(calc(100cqw / ${project.width}px))` }}>
      {renderUiComponentRows(rows, paint, ({ component, geometry, state }, deferBadge) => (
        <div key={component.id} data-hud-id={component.id} data-preview-state={state} data-ui-click-decoration
          className={`ui-component ${component.kind}`} style={uiComponentPreviewStyle(project, component, paint.scale, state, component, geometry, theme)}>
          {component.kind === 'progress'
            ? <div className="ui-component-own-surface ui-progress-preview">
              <span data-hud-fill="" style={{ width: `${(component.value ?? 0) * 100}%`, background: component.style?.selectedBackground ?? theme.accent }} />
            </div>
            : <UiComponentContent {...paint} component={component} geometry={geometry} state={state} theme={theme} deferBadge={deferBadge} />}
        </div>
      ))}
    </div>
  </div>;
}
