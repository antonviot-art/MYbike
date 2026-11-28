import { expect, it } from 'vitest';
import { connectCommunityTrails, unmappedTrails, type TrailBounds } from '@/features/crew/community-trails';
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

it('joins nearby dashed fragments in both directions and snaps the ends to mapped ways', () => {
  const mapped: TrackPoint[][] = [
    [[48, 4.99], [48, 5.01]], [[48.001, 4.99], [48.001, 5.01]],
  ];
  const fragments: TrackPoint[][] = [
    [[48.00014, 5], [48.00042, 5]],
    [[48.00086, 5], [48.00054, 5]],
    [[48.004, 5.004], [48.005, 5.004]],
  ];
  const [path] = connectCommunityTrails([{ segments: fragments }], mapped);
  const line = path?.segments[0];
  expect(line).toHaveLength(6);
  expect([line?.[0]?.[0], line?.at(-1)?.[0]].sort()).toEqual([48, 48.001]);
  expect(connectCommunityTrails([{ segments: [fragments[2]!] }], mapped)).toEqual([]);
});

it('favors the next dashed fragment when the mapped way is almost as close', () => {
  const mapped: TrackPoint[][] = [48, 48.000405, 48.00084].map(lat => [[lat, 4.99], [lat, 5.01]]);
  const segments: TrackPoint[][] = [
    [[48.00014, 5], [48.00038, 5]],
    [[48.00043, 5], [48.00070, 5]],
  ];
  const paths = connectCommunityTrails([{ segments }], mapped);
  expect(paths).toHaveLength(1);
  expect(paths[0]?.segments[0]).toHaveLength(6);
});
