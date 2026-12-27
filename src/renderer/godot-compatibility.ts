import { uniqueDiagnostics } from '../core/diagnostic-location';
import { errorMessage } from '../core/error-message';
import type { Diagnostic, Project } from '../core/model';
import { prepareStoryForPlayback } from '../core/text-script';
import { compileGodotStory } from '../runtime/godot-story';

export type GodotCompatibilityResult =
  | { kind: 'completed' | 'invalidText'; issues: Diagnostic[] }
  | { kind: 'failed'; error: string };

export function checkGodotCompatibility(project: Project): GodotCompatibilityResult {
  try {
    const prepared = prepareStoryForPlayback(project);
    if (prepared.issues.some(issue => issue.severity === 'error')) {
      return { kind: 'invalidText', issues: uniqueDiagnostics(prepared.issues) };
    }
    const story = compileGodotStory(prepared.project, { flowStart: 'launch', blueprintDebug: false }, 'compatibility');
    const instanceId = prepared.project.ui.activeInstanceId;
    const warnings = story.warnings.map(issue => {
      if (!instanceId || !issue.ui || issue.ui.page === 'custom' || issue.ui.instanceId) return issue;
      return { ...issue, ui: { ...issue.ui, instanceId } };
    });
    return { kind: 'completed', issues: uniqueDiagnostics([...prepared.issues, ...story.diagnostics, ...warnings]) };
  } catch (error) {
    return { kind: 'failed', error: errorMessage(error) || '无法编译当前作品。' };
  }
}
