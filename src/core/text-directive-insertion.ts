export function insertTextDirectives(source: string, targets: ReadonlySet<number>, directives: readonly string[]) {
  const rows = source.split(/(\r\n?|\n)/);
  const inserts = new Map<number, string>();
  let offset = 0;
  for (let index = 0; index < rows.length; index += 2) {
    if (targets.has(index / 2)) {
      const bom = index === 0 && rows[0].startsWith('\uFEFF') ? 1 : 0;
      const ending = rows[index + 1] ?? rows[index - 1] ?? '\n';
      inserts.set(offset + bom, directives.join(ending) + ending);
    }
    offset += rows[index].length + (rows[index + 1]?.length ?? 0);
  }
  if (inserts.size !== targets.size) throw new Error('无法准确定位要添加演出的台词，请重新选择。');
  const pieces: string[] = [];
  let previous = 0;
  for (const [insertAt, text] of inserts) {
    pieces.push(source.slice(previous, insertAt), text);
    previous = insertAt;
  }
  pieces.push(source.slice(previous));
  return { source: pieces.join(''), mapOffset: (position: number) => position + [...inserts].reduce((extra, [at, text]) => extra + (at <= position ? text.length : 0), 0) };
}
