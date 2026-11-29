import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { visiblePage } from '../src/core/extension-pages';
import { parseExtensionManifest, planExtension } from '../src/core/extensions';
import { createProject } from '../src/core/model';
import { uiAnimationPresetProjectFormat } from '../src/core/project-format';
import { resolveUiPageCancellation, type UiPageCancellation } from '../src/core/ui-page-cancellation';
import { adopt, control, expectCandidate, install, sha256 } from './helpers/extension-packages';

const about: ExtensionMetadata = { id: 'author.confirmation-page', name: '确认页扩展', version: '1.0.0', author: '作者', license: '允许使用' };
const selection: ExtensionSelection = { pages: ['messageBox'], blueprints: [] };
const resourceId = 'page_messagebox';

function confirmationWork(cancellation: UiPageCancellation) {
  const project = createProject('确认页作品');
  project.ui.components = [
    control('confirm_prompt', 'messageBox', 'text', { binding: 'confirmation', text: '确定继续？' }),
    control('confirm_button', 'messageBox', 'button', { action: 'confirmYes', text: '确定' }),
  ];
  project.ui.pages = { messageBox: { layout: 'custom', cancellation } };
  return project;
}

function packaged(cancellation: UiPageCancellation) {
  const built = buildExtension(confirmationWork(cancellation), selection, about, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  const manifest = parseExtensionManifest({ ...built.manifest, project: sha256(JSON.stringify(built.project)) });
  return { project: built.project, manifest };
}

function derivedWork() {
  const project = createProject('采用确认页的作品');
  project.ui.instances = [{ id: 'derived', name: '派生方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  return project;
}

test('解除关联时采用前副本保留原本两项取消行为，含旧全局回退', () => {
  for (const legacy of [undefined, { cancelOnEscape: false, cancelOnBackdrop: true }]) {
    const work = derivedWork();
    if (legacy) work.ui.confirmation = legacy;
    const original = resolveUiPageCancellation(work.ui, 'ui:messageBox');
    const opposite = { escape: !original.escape, backdrop: !original.backdrop };
    const installed = expectCandidate(install(work, packaged(opposite)));
    const adopted = adopt(installed, about.id, resourceId);
    assert.deepEqual(resolveUiPageCancellation(adopted.ui, 'ui:messageBox'), opposite);

    const kept = expectCandidate(planExtension(adopted, { kind: 'detach', packageId: about.id }));
    const before = kept.ui.instances?.find(instance => instance.name.startsWith('采用前 ·'));
    assert.ok(before);
    assert.equal(before.baseUiId, 'derived');
    assert.deepEqual(before.pages?.messageBox?.cancellation, original);
    assert.deepEqual(resolveUiPageCancellation({ ...kept.ui, activeInstanceId: before.id }, 'ui:messageBox'), original);
    assert.deepEqual(resolveUiPageCancellation(kept.ui, 'ui:messageBox'), opposite);
  }
});

test('空取消设置不妨碍派生采用，显式关闭仍随扩展保留', () => {
  const empty = packaged({});
  assert.equal(empty.project.ui.pages?.messageBox?.cancellation, undefined);
  const installed = expectCandidate(install(derivedWork(), empty));
  const resource = installed.extensions?.installed[0].resources.find(item => item.kind === 'page');
  assert.ok(resource);
  resource.baseline.settings.cancellation = {};
  const adopted = adopt(installed, about.id, resourceId);
  assert.equal(visiblePage(adopted, 'derived', 'messageBox').settings.cancellation, undefined);
  assert.ok(adopted.schemaVersion < uiAnimationPresetProjectFormat);

  const disabled = { escape: false, backdrop: false };
  const explicit = packaged(disabled);
  assert.deepEqual(explicit.project.ui.pages?.messageBox?.cancellation, disabled);
  const changed = adopt(expectCandidate(install(derivedWork(), explicit)), about.id, resourceId);
  assert.deepEqual(visiblePage(changed, 'derived', 'messageBox').settings.cancellation, disabled);
  assert.equal(changed.schemaVersion, uiAnimationPresetProjectFormat);
});

test('转分享子方案时按取消项判断继承署名，全部覆盖后不再归给父扩展', () => {
  const source = packaged({ escape: false, backdrop: true });
  const project = adopt(expectCandidate(install(derivedWork(), source)), about.id, resourceId);
  const pages = { messageBox: { layout: 'custom' as const, cancellation: { escape: true } as UiPageCancellation } };
  project.ui.instances!.push({ id: 'own_page', name: '自己的确认页', baseUiId: 'derived', pages,
    hiddenComponentIds: visiblePage(project, 'derived', 'messageBox').components.map(component => component.id),
    components: confirmationWork({}).ui.components,
  });
  project.ui.activeInstanceId = 'own_page';
  const pageSources = () => {
    const draft = draftExtension(project, selection, { ...about, id: 'author.confirmation-reuse' });
    assert.deepEqual(draft.problems, []);
    const page = draft.contents?.resources.find(item => item.kind === 'page');
    assert.ok(page);
    return page.sources?.map(origin => origin.id) ?? [];
  };
  assert.deepEqual(pageSources(), [about.id]);
  pages.messageBox.cancellation.backdrop = false;
  assert.deepEqual(pageSources(), []);
});
