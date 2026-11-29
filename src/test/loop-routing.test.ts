import { expect, it } from 'vitest';
import { isSuggestedLoop, loopSignature, loopTargetError, rankLoop, repeatedDistance, surfaceDistance } from '@/features/crew/loop-routing';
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
  const pavedLoop = { ...route, surface: { paved: 25, trails: 0, unknown: 0 } };
  expect(rankLoop(pavedLoop, 0, options)).toBeDefined();
  expect(rankLoop(route, 0, options)!.score).toBeLessThan(rankLoop(pavedLoop, 0, options)!.score);
  expect(rankLoop(pavedLoop, 0, options)!.score).toBeLessThan(rankLoop(route, 0, { ...options, sameAsLast: true })!.score);
});

it('recognizes a previously suggested loop ridden in reverse', () => {
  const points: TrackPoint[] = [[48, 5], [48, 5.04], [48.04, 5.04], [48, 5]];
  expect(loopSignature(points)).toBe(loopSignature(points.slice().reverse()));
});

it('reports kilometers by surface and keeps missing classifications separate', () => {
  const edges = [{ surface: 'gravel', length: 3 }, { surface: 'paved', length: 1 }, { length: 1 }];
  expect(surfaceDistance(edges, 5)).toEqual({ trails: 3, paved: 1, unknown: 1 });
  expect(surfaceDistance(edges, 20)).toBeUndefined();
});
