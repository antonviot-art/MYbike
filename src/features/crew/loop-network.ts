import { metersBetween, type TrackPoint } from './tracks';

export type NetworkWay = { points: TrackPoint[]; trail: boolean; oneWay?: -1 | 0 | 1 };
type Edge = { to: number; meters: number; trail: boolean; key: string };
type Step = { from: number; edge: Edge };

function shortest(graph: Edge[][], start: number, weight: (edge: Edge) => number, target?: number) {
  const costs = new Map([[start, 0]]);
  const parent = new Map<number, Step>();
  const queue: { node: number; cost: number }[] = [{ node: start, cost: 0 }];
  while (queue.length) {
    const next = queue[0]!;
    const tail = queue.pop()!;
    if (queue.length) {
      let index = 0;
      for (;;) {
        let child = index * 2 + 1;
        if (child >= queue.length) break;
        if (queue[child + 1] && queue[child + 1]!.cost < queue[child]!.cost) child++;
        if (queue[child]!.cost >= tail.cost) break;
        queue[index] = queue[child]!;
        index = child;
      }
      queue[index] = tail;
    }
    if (next.cost !== costs.get(next.node)) continue;
    if (next.node === target) break;
    for (const edge of graph[next.node] ?? []) {
      const cost = next.cost + weight(edge);
      if (cost >= (costs.get(edge.to) ?? Infinity)) continue;
      costs.set(edge.to, cost);
      parent.set(edge.to, { from: next.node, edge });
      const item = { node: edge.to, cost };
      let index = queue.length;
      queue.push(item);
      while (index > 0) {
        const above = (index - 1) >> 1;
        if (queue[above]!.cost <= cost) break;
        queue[index] = queue[above]!;
        index = above;
      }
      queue[index] = item;
    }
  }
  return parent;
}

function trace(parent: Map<number, Step>, from: number, end: number) {
  const edges: Edge[] = [];
  while (end !== from) {
    const step = parent.get(end);
    if (!step) return [];
    edges.push(step.edge);
    end = step.from;
  }
  return edges.reverse();
}

export function findNetworkLoops(ways: NetworkWay[], start: TrackPoint, targetKm: number, preference: 'mixed' | 'trails', bearing?: number) {
  const points: TrackPoint[] = [];
  const graph: Edge[][] = [];
  const index = new Map<string, number>();
  function node(point: TrackPoint) {
    const key = point.join(',');
    const existing = index.get(key);
    if (existing !== undefined) return existing;
    const id = points.push(point) - 1;
    graph.push([]);
    index.set(key, id);
    return id;
  }
  for (const way of ways) for (let i = 1; i < way.points.length; i++) {
    const first = way.points[i - 1]!;
    const last = way.points[i]!;
    const meters = metersBetween(first, last);
    if (meters < 1) continue;
    const a = node(first);
    const b = node(last);
    const key = Math.min(a, b) + ':' + Math.max(a, b);
    if (way.oneWay !== -1) graph[a]!.push({ to: b, meters, trail: way.trail, key });
    if (way.oneWay !== 1) graph[b]!.push({ to: a, meters, trail: way.trail, key });
  }
  let home = -1;
  let nearest = 1200;
  points.forEach((point, id) => {
    const distance = metersBetween(point, start);
    if (distance < nearest) { nearest = distance; home = id; }
  });
  if (home < 0) return [];
  const cost = (edge: Edge) => edge.meters * (edge.trail ? 1 : preference === 'trails' ? 4 : 1.6);
  const outbound = shortest(graph, home, cost);
  const target = targetKm * 1000;
  const sectors = new Map<number, { id: number; edges: Edge[]; score: number }[]>();
  for (let id = 0; id < points.length; id++) {
    if (!outbound.has(id)) continue;
    const point = points[id]!;
    const radius = metersBetween(points[home]!, point);
    if (radius < target * 0.1 || radius > target * 0.55) continue;
    const degrees = Math.atan2((point[1] - start[1]) * Math.cos(start[0] * Math.PI / 180), point[0] - start[0]) * 180 / Math.PI;
    if (bearing !== undefined && Math.abs(((degrees - bearing + 540) % 360) - 180) > 90) continue;
    const edges = trace(outbound, home, id);
    const length = edges.reduce((sum, edge) => sum + edge.meters, 0);
    if (length < target * 0.18 || length > target * 0.75) continue;
    const trail = edges.reduce((sum, edge) => sum + (edge.trail ? edge.meters : 0), 0) / length;
    const score = Math.abs(0.46 - length / target) - trail * (preference === 'trails' ? 0.35 : 0.12);
    const sector = Math.floor(degrees / 45);
    const candidates = sectors.get(sector) ?? [];
    candidates.push({ id, edges, score });
    candidates.sort((a, b) => a.score - b.score);
    sectors.set(sector, candidates.slice(0, 2));
  }
  const candidates = [...sectors.values()].flat().sort((a, b) => a.score - b.score).slice(0, 12);
  const proposals = candidates.flatMap(({ id, edges }) => {
    const used = new Set(edges.map(edge => edge.key));
    const back = trace(shortest(graph, id, edge => cost(edge) * (used.has(edge.key) ? 28 : 1), home), id, home);
    if (!back.length) return [];
    const path = [...edges, ...back];
    const length = path.reduce((sum, edge) => sum + edge.meters, 0);
    const repeated = back.reduce((sum, edge) => sum + (used.has(edge.key) ? edge.meters : 0), 0);
    if (repeated > length * 0.2 || length < target * 0.58 || length > target * 1.5) return [];
    const share = path.reduce((sum, edge) => sum + (edge.trail ? edge.meters : 0), 0) / length;
    const score = Math.abs(length / target - 1) + repeated / length * 4
      + (preference === 'mixed' ? Math.abs(share - 0.5) : Math.max(0, 0.62 - share) * 2 - share * 0.2);
    const via: TrackPoint[] = [];
    let traveled = 0;
    for (const [position, edge] of path.entries()) {
      while (via.length < 7 && traveled + edge.meters >= length * (via.length + 1) / 8) {
        const fraction = (length * (via.length + 1) / 8 - traveled) / edge.meters;
        const previous = points[path[position - 1]?.to ?? home]!;
        const next = points[edge.to]!;
        via.push([previous[0] + (next[0] - previous[0]) * fraction, previous[1] + (next[1] - previous[1]) * fraction]);
      }
      traveled += edge.meters;
    }
    return [{ via, score }];
  });
  const unique = new Set<string>();
  return proposals.sort((a, b) => a.score - b.score).flatMap(({ via }) => {
    const key = JSON.stringify(via.map(point => point.map(value => value.toFixed(3))));
    if (via.length < 3 || unique.has(key)) return [];
    unique.add(key);
    return [via];
  }).slice(0, 4);
}
