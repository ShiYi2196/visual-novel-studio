import { createContext } from 'react';
import type { TimelineRange } from '../core/timeline-review-range';

export const TimelineRangeContext = createContext<(range?: TimelineRange) => void>(() => {});
