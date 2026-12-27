import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { storageIds, storageImageSize, storageMetadata, storageNames } from '../../scripts/lib/extension-storage-fixture';
import { createBlueprintGraph } from '../../src/core/blueprint';
import { createProject, type Project } from '../../src/core/model';
import { exportExtension } from '../../src/desktop/extension-export';
import { readExtensionFolder } from '../../src/desktop/extension-library';
import { PROJECT_FILENAME, saveProject } from '../../src/desktop/project-store';
import { control, objectPageProject } from './extension-packages';

function storagePage() {
  const project = objectPageProject([
    control(storageIds.image, 'say', 'image', { name: storageNames.image, assetId: storageIds.asset, x: .1, y: .68, width: .1, height: .1 }),
    control(storageIds.text, 'say', 'text', { name: storageNames.text, text: '共享包中的固定文字', x: .24, y: .68, width: .6, height: .1, style: { fontSize: 30, textColor: '#ffffff' } }),
    control('storage_dialogue', 'say', 'text', { name: '当前对白', binding: 'dialogue', x: .1, y: .82, width: .8, height: .15, style: { fontSize: 28, textColor: '#ffffff' } }),
  ]);
  project.ui.pages!.say!.showQuickMenu = false;
  return project;
}

async function saveWithImage(directory: string, project: Project, color: number) {
  const image = new PNG(storageImageSize);
  image.data.fill(color);
  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  await fs.writeFile(path.join(directory, project.assets[0].path), PNG.sync.write(image), { flag: 'wx' });
  return (await saveProject(path.join(directory, PROJECT_FILENAME), project)).project;
}

export async function createStorageFixture(directory: string, author = storagePage()) {
  assert.equal(await fs.realpath(directory), path.resolve(directory));
  const authorDirectory = path.join(directory, 'author'), packages = path.join(directory, 'packages');
  await fs.mkdir(packages);
  author.id = 'qa_extension_storage_author';
  author.assets.push({ id: storageIds.asset, name: storageNames.asset, kind: 'image', category: 'ui', path: 'assets/package-picture.png', ...storageImageSize });
  author.blueprints.push({ ...createBlueprintGraph('function', storageNames.graph), id: storageIds.graph });
  const saved = await saveWithImage(authorDirectory, author, 165);
  const folder = await exportExtension(saved, authorDirectory, packages, { pages: ['say'], blueprints: [storageIds.graph] }, storageMetadata);
  const source = await readExtensionFolder(folder);
  assert.equal(source.manifest.files.length, 1);
  assert.equal(source.project.assets.length, 1);
  assert.deepEqual(source.manifest.provides.map(resource => resource.kind).sort(), ['blueprint', 'page']);

  const recipient = createProject('外置扩展包的独立接收工程');
  recipient.id = 'qa_extension_storage_recipient';
  recipient.playerDefaults = { fullscreen: false, windowSize: '1280x720' };
  recipient.ui.pages = { say: { layout: 'native', showQuickMenu: false } };
  recipient.assets.push({ id: 'storage_project_picture', name: storageNames.projectAsset, kind: 'image', category: 'scene', path: 'assets/project-picture.png', ...storageImageSize });
  recipient.contentBrowser = { folders: [{ id: storageIds.folder, name: storageNames.folder }, { id: storageIds.child, name: storageNames.child, parentId: storageIds.folder }], assignments: {}, favorites: [] };
  const passage = recipient.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '作品自己的故事不会被扩展安装和编辑改变。';
  const recipientDirectory = path.join(directory, 'recipient');
  return { folder, source, recipientFile: path.join(recipientDirectory, PROJECT_FILENAME), recipient: await saveWithImage(recipientDirectory, recipient, 118) };
}
