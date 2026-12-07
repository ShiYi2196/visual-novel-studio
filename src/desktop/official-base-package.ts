import path from 'node:path';
import { readExtensionFolder } from './extension-library';
import { officialBasePackageFolder } from '../core/official-base-contract';
import { officialBaseResources } from '../core/official-base-resources';

export async function readOfficialBasePackage(contentRoot: string) {
  const directory = path.join(contentRoot, 'extensions', officialBasePackageFolder);
  const source = await readExtensionFolder(directory);
  officialBaseResources(source);
  return { source, directory };
}
