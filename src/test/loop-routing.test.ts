import { expect, it } from 'vitest';
import { loopTargetError, repeatedDistance, surfaceDistance } from '@/features/crew/loop-routing';
import type { TrackPoint } from '@/features/crew/tracks';

it('counts backtracking on the same road in either direction', () => {
  const start: TrackPoint = [48, 5];
  const junction: TrackPoint = [48.001, 5];
  const turn: TrackPoint = [48.001, 5.001];
  expect(repeatedDistance([start, junction, turn, start])).toBe(0);
  expect(repeatedDistance([start, junction, turn, junction, start])).toBeCloseTo(0.186, 3);
});

it('finds the return along a road with different geometry points', () => {
  const points: TrackPoint[] = [[48, 5], [48.001, 5], [48.0007, 5.00002], [48.0003, 5.00002], [48, 5]];
  expect(repeatedDistance(points)).toBeGreaterThan(0.1);
});

it('checks distance and duration independently when supplied', () => {
  const route = { km: 56, seconds: 2400 };
  expect(loopTargetError(route, 25).exceeds).toBe(true);
  expect(loopTargetError(route, undefined, 45).exceeds).toBe(false);
  expect(loopTargetError(route)).toEqual({ average: 0, exceeds: false });
});

it('reports kilometers by surface and keeps missing classifications separate', () => {
  const edges = [{ surface: 'gravel', length: 3 }, { surface: 'paved', length: 1 }, { length: 1 }];
  expect(surfaceDistance(edges, 5)).toEqual({ trails: 3, paved: 1, unknown: 1 });
  expect(surfaceDistance(edges, 20)).toBeUndefined();
});
