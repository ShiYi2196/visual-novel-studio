import assert from 'node:assert/strict';
import type { Project } from '../../src/core/model';
import { prepareStoryForPlayback } from '../../src/core/text-script';
import { parseProject } from '../../src/desktop/project-store';

export function authorPlaybackProject(snapshot: Project) {
  const prepared = prepareStoryForPlayback(snapshot);
  assert.deepEqual(prepared.issues.filter(issue => issue.severity === 'error'), []);
  return parseProject(prepared.project).project;
}
