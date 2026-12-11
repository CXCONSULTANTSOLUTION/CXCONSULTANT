import { STAGES } from '@/server/domain/stages';

export const STAGE_OPTIONS: [number, string][] = STAGES.map((s, i) => [i, `${String(i + 1).padStart(2, '0')} ${s}`]);
