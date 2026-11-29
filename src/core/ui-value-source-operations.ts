import type { ComponentValue } from './component-v2-schema';
import { formatUiText } from './ui-text-format';
import { flatUiTransform } from './ui-value-source-data';
import type { UiValueModifier } from './ui-value-stack-schema';
import { uiTransformFields } from './ui-transform-value';

const finiteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function rgba(value: unknown): number[] {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value)) throw new Error('颜色必须使用 #RRGGBB 或 #RRGGBBAA。');
  const hex = value.slice(1).padEnd(8, 'f');
  return [0, 2, 4, 6].map(index => parseInt(hex.slice(index, index + 2), 16));
}
const hexColor = (channels: number[]) => '#' + channels.map(channel => Math.floor(channel + .5).toString(16).padStart(2, '0')).join('');

export function applyUiValueModifier(value: ComponentValue, row: UiValueModifier): ComponentValue {
  if (row.enabled === false) return value;
  switch (row.kind) {
    case 'number': {
      if (!finiteNumber(value) || !finiteNumber(row.value)) throw new Error('数值修改器需要有限数值。');
      if (row.operation === 'divide' && row.value === 0) throw new Error('除数不能为零。');
      const result = row.operation === 'add' ? value + row.value : row.operation === 'subtract' ? value - row.value : row.operation === 'multiply' ? value * row.value : value / row.value;
      if (!Number.isFinite(result)) throw new Error('数值修改结果超出有限数值范围。');
      return result;
    }
    case 'clamp': {
      if (!finiteNumber(value) || !finiteNumber(row.min) || !finiteNumber(row.max) || row.min > row.max) throw new Error('数值限幅需要有限数值和有效的上下限。');
      return Math.min(row.max, Math.max(row.min, value));
    }
    case 'transform': {
      if (!flatUiTransform(value) || !flatUiTransform(row.value)) throw new Error('界面变换修改器需要由有限字段组成的变换。');
      const result = { ...value };
      for (const field of uiTransformFields) {
        const delta = row.value[field];
        if (delta === undefined) continue;
        const number = row.operation === 'override' ? delta : row.operation === 'offset' ? (value[field] ?? 0) + delta : (value[field] ?? 1) * delta;
        if (!Number.isFinite(number)) throw new Error('界面变换修改结果超出有限数值范围：' + field);
        result[field] = number;
      }
      return result;
    }
    case 'affix':
      if (typeof value !== 'string') throw new Error('前后缀修改器需要文字。');
      return (row.prefix ?? '') + value + (row.suffix ?? '');
    case 'format':
      if (typeof value === 'object') throw new Error('文字格式修改器只接受文字、数值或开关。');
      return formatUiText(value, row.format);
    case 'color': {
      const left = rgba(value), right = rgba(row.color);
      return hexColor(left.map((start, index) => start + (right[index] - start) * row.amount));
    }
    case 'opacity': {
      if (finiteNumber(value)) return Math.max(0, Math.min(1, value * row.factor));
      const channels = rgba(value);
      channels[3] *= row.factor;
      return hexColor(channels);
    }
  }
}
