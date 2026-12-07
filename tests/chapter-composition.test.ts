import { addProjectGraphs, projectGraphs } from '../src/core/project-resources';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema, type VisualObject } from '../src/core/model';
import { chapterComposition } from '../src/core/chapter-composition';
import { chapterFrame, chapterPresentation } from '../src/core/chapter';
import { visualDissolve, visualPose } from '../src/core/visual-object';
import { chapterCompositionBlueprint } from '../src/core/chapter-composition-blueprint';
import { parseProject } from '../src/desktop/project-store';
import { compileProject } from '../src/runtime/compiler';

test('chapter particle color survives project loading and conversion without changing opacity', () => {
  for (const color of [undefined, '#bcbcbc', '#d96231']) {
    const source = createProject(); source.ui.chapterTransition = { particleColor: color };
    const project = projectSchema.parse(JSON.parse(JSON.stringify(source)));
    const chapter = { title: '标题', subtitle: '', duration: 7, effect: 'ink' as const, titleImageId: 'title' };
    const root = chapterComposition(project, chapter).actions.at(-1) as VisualObject;
    const particle = root.children![1].children!.find(child => child.glyphParticles)!;
    assert.equal(chapterPresentation(project, chapter).particleColor, color ?? '#ffffff');
    assert.equal(particle.color, color ?? '#ffffff');
    assert.equal(visualPose(particle, 3).opacity, 1);
  }
});

test('chapter composition preserves surface, title motion and dissolve at arbitrary durations', () => {
  for (const effect of ['ink', 'fade', 'none'] as const) for (const duration of [3.5, 7, 10]) {
    const project = createProject(), original = JSON.stringify(project);
    const result = chapterComposition(project, { title: '第一章', subtitle: '', duration, effect, titleImageId: 'title', backgroundId: 'background' });
    assert.equal(JSON.stringify(project), original);
    const root = result.actions.at(-1) as VisualObject, presence = root.children![1];
    const title = presence.children!.find(child => child.name === '章节标题')!;
    for (let i = 0; i <= 100; i++) {
      const time = duration * i / 100, expected = chapterFrame(i / 100, effect);
      assert.ok(Math.abs(visualPose(root, time).opacity - expected.surface) < 1e-9, `${effect} ${time} surface`);
      assert.equal(visualPose(presence, time).opacity, 1);
      assert.ok(Math.abs(visualPose(title, time).x - (title.keyframes[0].x + expected.shift * .5)) < 1e-9, `${effect} ${time} x`);
      assert.ok(Math.abs(visualPose(title, time).opacity - expected.alpha) < 1e-9, `${effect} ${time} alpha`);
      assert.ok(Math.abs(visualDissolve(title, time) - expected.strength) < 1e-9, `${effect} ${time} dissolve`);
    }
    const passage = project.nodes.find(node => node.kind === 'passage')!;
    assert.ok(passage.kind === 'passage'); passage.lines[0].actions = result.actions;
    assert.ok(projectSchema.safeParse(project).success);
  }
});
