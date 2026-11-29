import { expect, it } from 'vitest';
import { findNetworkLoops, type NetworkWay } from '@/features/crew/loop-network';
import type { TrackPoint } from '@/features/crew/tracks';

it('finds a different return on a ring and discards the same roads on a dead end', () => {
  const start: TrackPoint = [48, 5];
  const ring: TrackPoint[] = [start, [48.03, 5], [48.06, 5], [48.06, 5.035], [48.06, 5.07],
    [48.03, 5.07], [48, 5.07], [48, 5.035], start];
  const ways: NetworkWay[] = [{ points: ring, trail: true }];
  const loops = findNetworkLoops(ways, start, 24, 'trails');
  expect(loops[0]).toHaveLength(7);
  expect(loops[0]?.some(point => point[1] > 5.06)).toBe(true);
  expect(findNetworkLoops([{ points: ring.slice(0, 5), trail: true }], start, 24, 'trails')).toEqual([]);
});
