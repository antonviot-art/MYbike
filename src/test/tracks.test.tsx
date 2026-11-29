import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useTrackRecorder } from '@/features/crew/use-track-recorder';
import { createRideSpeed } from '@/features/crew/ride-speed';
import { metersFromRoute, readStops } from '@/features/crew/tracks';
import { livePilots } from '@/features/crew/live-location';
import { accelerationG, accumulateG, readAccelerationStats } from '@/features/crew/ride-telemetry';

it('summarizes GPS acceleration and braking by magnitude, ignoring long gaps', () => {
  const accelerating = accelerationG(0, 36, 2000)!;
  const braking = accelerationG(36, 0, 1000)!;
  expect(accelerating).toBeGreaterThan(0);
  expect(braking).toBeLessThan(0);
  expect(accelerationG(36, 0, 5000)).toBeUndefined();
  const stats = accumulateG(accumulateG(undefined, accelerating, 2000), braking, 1000);
  expect(readAccelerationStats(stats)).toEqual(stats);
  expect(stats.max).toBeCloseTo(Math.abs(braking));
  expect(stats.weightedSum / stats.milliseconds).toBeCloseTo(20 / 3 / 9.81);
});

it('shows only current positions and deduplicates a pilot sharing from two devices', () => {
  const position = (id: string, pilot: string, expires: number) => ({
    id, author_id: pilot, kind: 'live-position', payload: { lat: 48, lng: 4.5, label: pilot, expires },
  });
  expect(livePilots([
    position('a', 'Anton', 5000),
    position('b', 'Maxime', 2000),
    position('c', 'Lucas', 6000),
    position('d', 'Lucas', 7000),
  ], 3000, 'Anton')).toEqual([{ lat: 48, lng: 4.5, label: 'Lucas', live: true, expires: 7000 }]);
});

it('measures the nearest point on the trace without connecting a gap', () => {
  const segments: [number, number][][] = [[[0, 0], [0, 0.001]], [[0, 0.003], [0, 0.004]]];
  expect(metersFromRoute([0, 0.0005], segments)).toBeCloseTo(0);
  expect(metersFromRoute([0, 0.002], segments)).toBeCloseTo(111.195, 1);
});

it('only keeps named markers with valid coordinates', () => {
  expect(readStops([{ point: [48, 4.5], label: 'Pause' }, { point: [97, 0], label: 'Hors carte' }]))
    .toEqual([{ point: [48, 4.5], label: 'Pause' }]);
});

it('uses the device speed and shows zero immediately when it reports a stop', () => {
  const estimate = createRideSpeed();
  const fix = { point: [48, 4.5] as [number, number], accuracy: 9 };
  expect(estimate({ ...fix, timestamp: 1000, reported: 10 })).toEqual({ kmh: 36, source: 'gps' });
  expect(estimate({ ...fix, timestamp: 2000, reported: 0 })).toEqual({ kmh: 0, source: 'gps' });
});

it('avoids displaying a speed from GPS drift and estimates sustained displacement', () => {
  const estimate = createRideSpeed();
  const fix = (timestamp: number, latitude: number) => estimate({
    point: [latitude, 4.5], timestamp, accuracy: 9, reported: null,
  });
  expect(fix(1000, 48)).toBeUndefined();
  expect(fix(3000, 48.00002)).toBeUndefined();
  expect(fix(6000, 48.00004)).toBeUndefined();
  const moving = fix(18000, 48.001);
  expect(moving).toBeUndefined();
  const steady = fix(24000, 48.00175);
  expect(steady?.source).toBe('estimate');
  expect(steady?.kmh).toBeCloseTo(50.04, 1);
});

it('ignores an isolated spike in the speed reported by the phone', () => {
  const estimate = createRideSpeed();
  const fix = { point: [48, 4.5] as [number, number], accuracy: 8 };
  estimate({ ...fix, timestamp: 1000, reported: 10 });
  expect(estimate({ ...fix, timestamp: 2000, reported: 48 })?.kmh).toBe(36);
  expect(estimate({ ...fix, timestamp: 3000, reported: 10 })?.kmh).toBe(36);
});

it('uses the recent GPS trend even when one position drifts', () => {
  const estimate = createRideSpeed();
  let sample;
  for (let second = 0; second <= 10; second++) {
    sample = estimate({
      point: [48 + second * 0.0001 + (second === 6 ? 0.002 : 0), 4.5],
      timestamp: 1000 + second * 1000,
      accuracy: 8,
      reported: null,
    });
  }
  expect(sample?.kmh).toBeCloseTo(40.03, 1);
});

it('keeps a GPS draft, rejects weak fixes and does not connect gaps in reception', () => {
  let onPosition: PositionCallback = () => {};
  const clearWatch = vi.fn();
  const geolocation = {
    watchPosition: (callback: PositionCallback) => { onPosition = callback; return 8; },
    clearWatch,
  };
  const navigatorSpy = vi.spyOn(window, 'navigator', 'get').mockReturnValue({ geolocation } as unknown as Navigator);
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const key = 'mybike:test-track';
  try {
    const first = renderHook(() => useTrackRecorder(key));
    act(() => first.result.current.start());
    const fix = (time: number, lat: number, accuracy: number, speed: number | null = null) => act(() => onPosition({
      timestamp: time, coords: { latitude: lat, longitude: 4.5, accuracy, speed },
    } as GeolocationPosition));
    fix(10000, 48, 8, 10);
    expect(first.result.current.speed).toBe(36);
    expect(first.result.current.position).toEqual({ point: [48, 4.5], accuracy: 8 });
    fix(15000, 49, 120);
    expect(first.result.current.speed).toBeUndefined();
    fix(20000, 48.001, 8);
    expect(first.result.current.speed).toBeCloseTo(40.03, 1);
    fix(65000, 48.005, 8);
    act(() => first.result.current.stop());
    expect(clearWatch).toHaveBeenCalledWith(8);
    expect(first.result.current.segments).toEqual([[[48, 4.5], [48.001, 4.5]], [[48.005, 4.5]]]);
    expect(first.result.current.distance).toBeCloseTo(111.195, 1);
    first.unmount();

    const resumed = renderHook(() => useTrackRecorder(key));
    expect(resumed.result.current.segments).toHaveLength(2);
    expect(resumed.result.current.recording).toBe(false);
    resumed.unmount();
  } finally {
    navigatorSpy.mockRestore();
    vi.unstubAllGlobals();
  }
});
