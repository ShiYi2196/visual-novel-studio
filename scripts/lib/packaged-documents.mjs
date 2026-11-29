import assert from 'node:assert/strict';
import path from 'node:path';

const internalMaterial = /启动开发版\.cmd|运行开发版本\.cmd|LiuXiangdong|(?:^|\W)[a-z]:[\\/]|(?:^|\W)\/Users\/[^/]+\/|\b(?:docs\/)?handoff-[\w-]+\.md|\bartifacts[\\/][\w-]+[\\/]/im;
const explicitName = /^[\p{L}\p{N}][\p{L}\p{N}_.-]*$/u;

export function bundledDocumentMappings(metadata, portable = false) {
  const resources = metadata.build.extraResources;
  const docFolder = resources.find(item => item.from === 'docs' && item.to === 'docs');
  assert.ok(docFolder?.filter?.length && docFolder.filter.every(file => explicitName.test(file) && file.endsWith('.md')),
    'The user documentation filter must explicitly name Markdown files.');
  assert.equal(new Set(docFolder.filter).size, docFolder.filter.length, 'Duplicate user documentation filter entry.');
  assert.ok(resources.some(item => item.from === 'docs/README.md' && item.to === 'README.md'), 'The packaged README is missing.');
  const mappings = new Map([['resources/README.md', 'docs/README.md'], ...docFolder.filter.map(name => [`resources/docs/${name}`, `docs/${name}`])]);
  const content = resources.find(item => item.from === 'resources' && item.to === 'resources');
  for (const name of ['CONTENT-NOTICES.md', 'THIRD-PARTY-NOTICES.txt']) {
    assert.ok(content?.filter?.includes(name), `The packaged notice is missing: ${name}`);
    mappings.set(`resources/resources/${name}`, `resources/${name}`);
  }
  if (portable) {
    assert.ok(docFolder.filter.includes('portable.md'), 'The portable instructions are missing from the guide list.');
    mappings.set('使用说明.md', 'docs/portable.md');
  }
  return mappings;
}

function markdownLines(text) {
  const lines = [];
  let fence;
  for (const line of text.replace(/<!--[^]*?-->/g, '').split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
    } else if (marker) fence = marker[1];
    else if (!/^(?: {4}|\t)/.test(line)) lines.push(line);
  }
  return lines;
}

function headingAnchors(lines) {
  const anchors = new Set();
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(/<(?:a|h[1-6])\b[^>]*\b(?:id|name)=["']([^"']+)["']/gi)) anchors.add(match[1]);
    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)(?:\s+#+)?\s*$/)?.[1] ??
      (/^ {0,3}(?:=+|-+)\s*$/.test(lines[index + 1] ?? '') ? line.trim() : '');
    if (!heading) continue;
    const base = heading.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, '').toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
    let slug = base;
    for (let suffix = 1; anchors.has(slug); suffix++) slug = `${base}-${suffix}`;
    anchors.add(slug);
  }
  return anchors;
}

function markdownDestinations(lines) {
  const text = lines.join('\n').replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, '');
  const destination = String.raw`(?:<([^>\n]+)>|((?:\\[()]|\([^()\n]*\)|[^\s()])+))`;
  const title = String.raw`(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?`;
  const inline = new RegExp(String.raw`(?<!\\)\]\(\s*${destination}${title}\s*\)`, 'g');
  const reference = new RegExp(String.raw`^ {0,3}\[[^\]\n]+\]:[ \t]*${destination}`, 'gm');
  const html = /<(?:a|img)\b[^>]*\b(?:href|src)=["']([^"']+)["']/gi;
  return [...[...text.matchAll(inline), ...text.matchAll(reference)].map(match => match[1] ?? match[2]),
    ...Array.from(text.matchAll(html), match => match[1])];
}

export function verifyBundledDocumentLinks(documents, packagedFiles) {
  const lines = new Map(Array.from(documents, ([file, text]) => [file, markdownLines(text)]));
  const anchors = new Map(Array.from(lines, ([file, content]) => [file, headingAnchors(content)]));
  let localLinks = 0;
  for (const [file, text] of documents) {
    assert.ok(!internalMaterial.test(text), `User documentation contains local/internal content: ${file}`);
    if (!file.endsWith('.md')) continue;
    for (const destination of markdownDestinations(lines.get(file))) {
      if (/^(?:https?:|mailto:)/i.test(destination)) continue;
      const [targetPath, fragment] = destination.split('#', 2);
      const decoded = decodeURIComponent(targetPath.split('?')[0]).replace(/\\([()])/g, '$1');
      assert.ok(!/^(?:[a-z][a-z\d+.-]*:|\/)|[\\\x00-\x1f]/i.test(decoded), `Documentation link must be package-relative: ${file} → ${destination}`);
      const target = decoded ? path.posix.normalize(path.posix.join(path.posix.dirname(file), decoded)) : file;
      assert.ok(target !== '..' && !target.startsWith('../'), `Documentation link escapes the package: ${file} → ${destination}`);
      assert.ok(packagedFiles.has(target), `Bundled documentation link is missing: ${file} → ${destination}`);
      if (fragment && anchors.has(target) && target.endsWith('.md')) {
        assert.ok(anchors.get(target).has(decodeURIComponent(fragment)), `Bundled documentation section is missing: ${file} → ${destination}`);
      }
      localLinks++;
    }
  }
  return { localLinksVerified: true, localLinks };
}
