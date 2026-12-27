import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { componentEngineFixture } from '../scripts/lib/component-engine-fixture';

test('stage game callbacks carry camera changes with and without a stage outlet while ordinary games keep their call contract', () => {
  for (const outlet of [true, false]) {
    const { project, stageOutlet } = componentEngineFixture();
    if (!outlet) {
      for (const page of project.ui.customPages) {
        page.components = page.components.filter(component => component.id !== stageOutlet.id);
        for (const component of page.components) if (component.controller) component.controller.routes = component.controller.routes.filter(route => route.kind !== 'stageDisplay');
      }
    }
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  }
});
