import { expect, it } from 'vitest';
import { unmappedTrails, type TrailBounds } from '@/features/crew/community-trails';
import { metersFromRoute, type TrackPoint } from '@/features/crew/tracks';

it('excludes mapped roads and merges repeated passages within three meters', () => {
  const bounds: TrailBounds = [47.99, 4.99, 48.01, 5.01];
  const mapped: TrackPoint[][] = [[[48, 4.999], [48, 5.001]]];
  const trail: TrackPoint[] = [[48, 5], [48.0005, 5], [48.0008, 5]];
  const repeat = trail.slice().reverse().map(([lat, lng]): TrackPoint => [lat, lng + 0.00002]);
  const result = unmappedTrails([{ segments: [...mapped, trail, repeat] }], mapped, bounds);
  expect(result[0]?.segments).toHaveLength(1);
  expect(result[0]?.segments.flat().every(point => metersFromRoute(point, mapped) > 14)).toBe(true);
});
