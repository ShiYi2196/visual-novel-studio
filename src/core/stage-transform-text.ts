export const actorTransformFields = { 横向位置: 'x', 纵向位置: 'y', 缩放: 'scale', 旋转: 'rotation' } as const;
export const videoTransformFields = { 横向位置: 'x', 纵向位置: 'y', 宽度: 'width', 高度: 'height' } as const;

export function parseTransformText<Key extends string>(source: string, fields: Record<string, Key>): Partial<Record<Key, number>> {
  let data: unknown;
  try { data = JSON.parse(source); } catch { throw new Error('变换格式不正确。请从变换子参数选择需要修改的值。'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('变换需要填写一组数值。');
  const result: Partial<Record<Key, number>> = {};
  for (const [name, value] of Object.entries(data)) {
    const key = Object.hasOwn(fields, name) ? fields[name] : Object.values(fields).find(key => key === name);
    if (!key || typeof value !== 'number' || !Number.isFinite(value) || Object.hasOwn(result, key)) throw new Error(`变换子参数“${name}”无效或重复；可用：${Object.keys(fields).join('、')}。`);
    result[key] = value;
  }
  return result;
}
