import { z } from 'zod';

export const maxBlueprintInputs = 128;
const id = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
export const blueprintInputBindingsSchema = z.record(id, id).refine(bindings => Object.keys(bindings).length <= maxBlueprintInputs, '蓝图绑定的输入数量超过上限。');
