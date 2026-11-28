import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { refreshUnifiedImageContent } from './lib/unified-image-content';

const directories = [
  'resources/templates/aihong', 'resources/templates/studio-martial-growth',
  'resources/extensions/studio.attribute-check', 'resources/extensions/studio.martial-growth',
  'resources/extensions/studio.martial-growth-1.1.2', 'resources/extensions/studio.tide-archive', 'resources/extensions/studio.tide-archive-1.1.0',
];
const records: unknown[] = [];
for (const directory of directories) {
  const file = path.resolve(directory, 'project.vns.json'), original = await fs.readFile(file, 'utf8'), project: unknown = JSON.parse(original);
  const changed = refreshUnifiedImageContent(project).length;
  if (changed && process.argv.includes('--write')) {
    const content = JSON.stringify(project, null, 2) + '\n';
    await fs.writeFile(file, content);
    if (directory.startsWith('resources/extensions/')) {
      const manifestFile = path.resolve(directory, 'extension.vns.json'), manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
      manifest.project = createHash('sha256').update(content).digest('hex');
      await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    }
  }
  records.push({ file, changed, written: changed > 0 && process.argv.includes('--write') });
}
console.log(JSON.stringify(records, null, 2));
