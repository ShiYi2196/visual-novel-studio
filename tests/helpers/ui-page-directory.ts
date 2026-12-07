import { createProject } from '../../src/core/model';
import { adopt, expectCandidate, install, packageSource, pageProject, sayControls, sayPage } from './extension-packages';

export const directoryPackageId = 'example.page-directory';
export const directorySchemeId = 'tide_scheme';
export const directoryEmptyPageId = 'personal_empty';

export function pageDirectoryFixture(name: string) {
  const project = createProject(name);
  project.ui.instances = [{ id: directorySchemeId, name: '潮声方案', components: [] }];
  project.ui.activeInstanceId = directorySchemeId;
  project.ui.customPages.push({ id: directoryEmptyPageId, name: '潮声扩展手记', modal: true, components: [] });
  const source = packageSource(directoryPackageId, '1.0.0', pageProject(sayControls()), [sayPage()], { name: '潮声' });
  const adopted = adopt(expectCandidate(install(project, source)), directoryPackageId, 'say_page');
  adopted.ui.instances!.push({ id: 'derived_tide', name: '潮声派生方案', baseUiId: directorySchemeId, components: [] });
  return adopted;
}
