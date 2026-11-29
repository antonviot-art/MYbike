import { expect, it } from 'vitest';
import { closeCircuitTrace } from '@/features/crew/circuit-trace';
import type { TrackPoint } from '@/features/crew/tracks';

it('closes the gap at the start and removes a short GPS backtrack', () => {
  const start: TrackPoint = [48, 5];
  const corner: TrackPoint = [48.001, 5];
  const detour: TrackPoint = [48.00106, 5];
  const returned: TrackPoint = [48.00101, 5];
  const farCorner: TrackPoint = [48.001, 5.001];
  const finish: TrackPoint = [48.00008, 5];
  expect(closeCircuitTrace([start, corner, detour, returned, farCorner, finish]))
    .toEqual([start, corner, farCorner, finish, start]);
  expect(closeCircuitTrace([start, corner, farCorner, [48.002, 5]])).toHaveLength(4);
});
