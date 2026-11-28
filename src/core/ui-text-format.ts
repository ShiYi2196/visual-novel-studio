import { z } from 'zod';

export const uiTextFormatSchema = z.strictObject({
  version: z.literal(1),
  number: z.enum(['decimal', 'percent']).optional(),
  decimals: z.number().int().min(0).max(12).optional(),
  trimZeros: z.boolean().optional(),
  prefix: z.string().max(200).optional(),
  suffix: z.string().max(200).optional(),
  trueText: z.string().max(200).optional(),
  falseText: z.string().max(200).optional(),
  zeroText: z.string().max(200).optional(),
  emptyText: z.string().max(200).optional(),
});

export type UiTextFormat = z.infer<typeof uiTextFormatSchema>;

function roundedDecimal(value: number, decimals: number, percent: boolean): string {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, Math.abs(value));
  const high = bits.getUint32(0), low = bits.getUint32(4), exponent = (high >>> 20) & 2047;
  const mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  let numerator = exponent ? (1n << 52n) | mantissa : mantissa;
  let denominator = 1n;
  const shift = exponent ? exponent - 1075 : -1074;
  if (shift < 0) denominator <<= BigInt(-shift);
  else numerator <<= BigInt(shift);
  numerator *= 10n ** BigInt(decimals + (percent ? 2 : 0));
  const rounded = (numerator * 2n + denominator) / (denominator * 2n);
  const digits = rounded.toString().padStart(decimals + 1, '0');
  const magnitude = decimals ? `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}` : digits;
  return value < 0 && rounded !== 0n ? '-' + magnitude : magnitude;
}

export function formatUiText(value: unknown, format: UiTextFormat = { version: 1 }): string {
  if (value === undefined || value === null || typeof value === 'number' && !Number.isFinite(value)) return format.emptyText ?? '';
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return format.emptyText ?? '';
  if (value === '' && format.emptyText !== undefined) return format.emptyText;
  if (typeof value === 'number' && value === 0 && format.zeroText !== undefined) return format.zeroText;
  let text: string;
  if (typeof value === 'boolean') text = value ? format.trueText ?? '开启' : format.falseText ?? '关闭';
  else if (typeof value === 'number') {
    const decimals = Math.max(0, Math.min(12, Math.trunc(format.decimals ?? 2)));
    text = roundedDecimal(value, decimals, format.number === 'percent');
    if ((format.trimZeros ?? true) && text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
    if (format.number === 'percent') text += '%';
  } else text = value;
  return (format.prefix ?? '') + text + (format.suffix ?? '');
}

export function uiTextFormatProblem(format: unknown): string | undefined {
  const parsed = uiTextFormatSchema.safeParse(format);
  return parsed.success ? undefined : '文字显示格式无效或版本暂不支持，请重新设置显示格式。';
}
