import { expect, it } from 'vitest';
import { isSuggestedLoop, loopTargetError, matchesLoopSurface, rankLoop, repeatedDistance, surfaceDistance, trailLoopPassages, trailReturnPassages } from '@/features/crew/loop-routing';
import type { TrackPoint } from '@/features/crew/tracks';

it('counts backtracking on the same road in either direction', () => {
  const start: TrackPoint = [48, 5];
  const junction: TrackPoint = [48.001, 5];
  const turn: TrackPoint = [48.001, 5.001];
  expect(repeatedDistance([start, junction, turn, start])).toBe(0);
  expect(repeatedDistance([start, junction, turn, junction, start])).toBeCloseTo(0.186, 3);
});

it('rejects a mostly paved loop in trails and requires a balanced mix', () => {
  expect(matchesLoopSurface({ trails: 0.2, paved: 29.8, unknown: 0 }, 'trails')).toBe(false);
  expect(matchesLoopSurface({ trails: 15, paved: 15, unknown: 0 }, 'trails')).toBe(false);
  expect(matchesLoopSurface({ trails: 16, paved: 14, unknown: 0 }, 'trails')).toBe(true);
  expect(matchesLoopSurface({ trails: 14, paved: 16, unknown: 0 }, 'mixed')).toBe(true);
  expect(matchesLoopSurface({ trails: 20, paved: 10, unknown: 0 }, 'mixed')).toBe(false);
  expect(matchesLoopSurface({ trails: 12, paved: 10, unknown: 8 }, 'mixed')).toBe(false);
});

it('places passages at both ends of distinct mapped trails', () => {
  const first = { first: [48.01, 4.99], last: [48.02, 4.99], meters: 1100 } as const;
  const second = { first: [48.02, 5.01], last: [48.01, 5.01], meters: 1100 } as const;
  expect(trailLoopPassages([48, 5], [[48.015, 4.99], [48.015, 5.01]], [
    { first: [...first.first], last: [...first.last], meters: first.meters },
    { first: [...second.first], last: [...second.last], meters: second.meters },
  ], 0)).toEqual([first.first, first.last, second.first, second.last]);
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

it('keeps short trips and out-and-backs out of the main loop result', () => {
  expect(isSuggestedLoop({ km: 8, seconds: 1500 }, 3.9, 30)).toBe(false);
  expect(isSuggestedLoop({ km: 28, seconds: 3200 }, 13.9, 30)).toBe(false);
  expect(isSuggestedLoop({ km: 27, seconds: 3200 }, 1.8, 30)).toBe(true);
});

it('keeps viable fallback loops and ranks a clean new loop first', () => {
  const route = { km: 25, seconds: 3000, surface: { paved: 10, trails: 15, unknown: 0 } };
  const options = { km: 25, minutes: 50, favorTrails: true, sameAsLast: false };
  expect(rankLoop(route, 12.5, options)).toBeUndefined();
  const fallback = rankLoop(route, 0.6, options)!;
  expect(fallback.repeatedKm).toBe(0.6);
  expect(rankLoop(route, 0, options)!.score).toBeLessThan(fallback.score);
  expect(rankLoop(route, 0, { ...options, sameAsLast: true })).toBeDefined();
  expect(rankLoop({ ...route, km: 40 }, 0, options)?.targetExceeded).toBe(true);
  expect(rankLoop(route, 12.5, { ...options, allowRepeated: true })?.repeatedKm).toBe(12.5);
});

it('uses a long trail close to the start for a shorter off-road return option', () => {
  const start: TrackPoint = [48, 5];
  const first: TrackPoint = [48.001, 5];
  const last: TrackPoint = [48.03, 5];
  expect(trailReturnPassages(start, [
    { first: [48.04, 5], last: [48.05, 5], meters: 1100 },
    { first, last, meters: 4200 },
  ], 30, 0)).toEqual([first, last, first]);
  expect(trailReturnPassages(first, [{ first, last, meters: 4200 }], 30, 0)).toEqual([last]);
});

it('reports kilometers by surface and keeps missing classifications separate', () => {
  const edges = [{ surface: 'gravel', length: 3 }, { surface: 'paved', length: 1 }, { length: 1 }];
  expect(surfaceDistance(edges, 5)).toEqual({ trails: 3, paved: 1, unknown: 1 });
  expect(surfaceDistance(edges, 20)).toBeUndefined();
});
