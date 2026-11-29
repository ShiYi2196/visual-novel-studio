import { z } from 'zod';

export const uiPageCancellationSchema = z.strictObject({ escape: z.boolean().optional(), backdrop: z.boolean().optional() });
export type UiPageCancellation = z.infer<typeof uiPageCancellationSchema>;

export function mergeUiPageCancellation(base?: UiPageCancellation, override?: UiPageCancellation): UiPageCancellation | undefined {
  const escape = override?.escape ?? base?.escape, backdrop = override?.backdrop ?? base?.backdrop;
  if (escape === undefined && backdrop === undefined) return;
  return { ...(escape === undefined ? {} : { escape }), ...(backdrop === undefined ? {} : { backdrop }) };
}
