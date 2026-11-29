import { metersBetween, type TrackPoint } from './tracks';

export function closeCircuitTrace(points: TrackPoint[]) {
  const start = points[0];
  const end = points.at(-1);
  if (!start || !end || points.length < 4 || metersBetween(start, end) > 15) return points;
  const cleaned: TrackPoint[] = [start];
  for (const point of points.slice(1, -1)) {
    const latest = cleaned.at(-1)!;
    if (metersBetween(latest, point) <= 4) continue;
    let walked = 0;
    let index = cleaned.length - 1;
    for (; index > 0; index--) {
      walked += metersBetween(cleaned[index]!, cleaned[index - 1]!);
      if (walked > 16) break;
      if (metersBetween(cleaned[index - 1]!, point) <= 4) {
        cleaned.length = index;
        break;
      }
    }
    if (cleaned.at(-1) === latest) cleaned.push(point);
  }
  if (cleaned.length > 1 && metersBetween(cleaned.at(-1)!, start) <= 4) cleaned.pop();
  if (metersBetween(end, start) > 4 && metersBetween(cleaned.at(-1)!, end) > 4) cleaned.push(end);
  return cleaned.length >= 3 ? [...cleaned, start] : [...points, start];
}
