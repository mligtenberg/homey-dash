import { HouseFloor, HouseModel, HousePoint, HouseRoom, ModelArea, ModelOpening } from '@homey-dash/api-client';
import { RoomKind, roomKindOf } from './flooring';
import { furnish, Piece, Placed, SIZES } from './furnishing';
import { Box, inside } from './map-layout';

// The house to draw: Companion's plan with what the household's house file says about it, and a guess for what neither says.

/** From one floor to the next. */
export const STOREY = 2.6;
export const SLAB = 0.22;
/** The walls of the top floor, and how low walls in the way are cut to look into the house. */
export const WALL_HEIGHT = 2.1;
export const LOW_WALL = 0.3;
export const WALL_THICKNESS = 0.08;
/** How far the lawn goes on around a house of which nothing is known. */
const LAWN = 1.1;

/** A stretch of a room's wall with nothing of the house beyond it. */
export interface OuterWall {
  from: HousePoint;
  to: HousePoint;
  /** Outward. */
  normal: HousePoint;
}

export interface PlanWall extends OuterWall {
  kind: RoomKind;
}

/** One tread: its shape on the plan, and how high its top is above the floor the stairs start on. */
export interface Tread {
  shape: HousePoint[];
  top: number;
}

export interface PlanArea {
  kind: ModelArea['kind'] | 'lawn';
  points: HousePoint[];
  /** Its sides with nothing of the house beyond them. */
  edges: OuterWall[];
}

export interface PlanFloor {
  floor: HouseFloor;
  rooms: HouseRoom[];
  /** How high it is above the lowest floor. */
  base: number;
  /** How high its walls reach: up to the floor above, or cut off to look inside. */
  height: number;
  walls: PlanWall[];
  openings: ModelOpening[];
  furniture: Placed[];
  areas: PlanArea[];
  /** Up to the next floor. */
  treads: Tread[];
  /** Rooms without a floor, as stairs come up through them. */
  wells: Set<string>;
}

const areaOf = (points: HousePoint[]) => points.reduce((sum, p, i) => sum + p.x * points[(i + 1) % points.length].y - points[(i + 1) % points.length].x * p.y, 0);

/** How far beyond a wall another room still counts as behind it, as across a niche. */
const BEYOND = [0.35, 1, 1.8, 2.6];

/** The stretches of a room's walls that can stand full height without hiding another room. */
export function outerWalls(room: HousePoint[], rooms: HousePoint[][], beyond = BEYOND): OuterWall[] {
  const area = areaOf(room);
  const others = rooms.filter((r) => r !== room);
  return room.flatMap((p, i) => {
    const q = room[(i + 1) % room.length];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length < 0.05) return [];
    const [dx, dy] = [(q.x - p.x) / length, (q.y - p.y) / length];
    const normal = { x: dy * Math.sign(area), y: -dx * Math.sign(area) };
    const steps = Math.max(1, Math.round(length / 0.1));
    const at = (step: number) => ({ x: p.x + (q.x - p.x) * (step / steps), y: p.y + (q.y - p.y) * (step / steps) });
    const found: OuterWall[] = [];
    let start = -1;
    for (let step = 0; step <= steps; step++) {
      const { x, y } = at(step + 0.5);
      // Its own room counts too: an L-shaped one may go on behind its inner corner.
      const outer = step < steps && !beyond.some((by) => [room, ...others].some((r) => inside(r, x + normal.x * by, y + normal.y * by)));
      if (outer && start < 0) start = step;
      if (!outer && start >= 0) {
        if ((step - start) * (length / steps) > 0.15) found.push({ from: at(start), to: at(step), normal });
        start = -1;
      }
    }
    return found;
  });
}

/** Where along a wall an opening is, in metres from its start, or null when it is in another wall. */
export function openingIn(wall: { from: HousePoint; to: HousePoint }, opening: ModelOpening): [number, number] | null {
  const length = Math.hypot(wall.to.x - wall.from.x, wall.to.y - wall.from.y);
  if (length < 0.05) return null;
  const [dx, dy] = [(wall.to.x - wall.from.x) / length, (wall.to.y - wall.from.y) / length];
  const along = [opening.from, opening.to].map((p) => (p.x - wall.from.x) * dx + (p.y - wall.from.y) * dy);
  // Two rooms share a wall, each with a side of its own, and an opening may be written down on either or between them.
  if ([opening.from, opening.to].some((p) => Math.abs((p.y - wall.from.y) * dx - (p.x - wall.from.x) * dy) > 0.2)) return null;
  const [start, end] = [Math.max(0, Math.min(...along)), Math.min(length, Math.max(...along))];
  return end - start > 0.2 ? [start, end] : null;
}

/** What is left of a wall beside its openings. */
export function beside(length: number, gaps: [number, number][]): [number, number][] {
  const rest: [number, number][] = [];
  let at = 0;
  for (const [from, to] of [...gaps].sort((a, b) => a[0] - b[0])) {
    if (from > at + 0.01) rest.push([at, from]);
    at = Math.max(at, to);
  }
  if (length > at + 0.01) rest.push([at, length]);
  return rest;
}

const WINDERS = 4;
const GOING = 0.22;

/** The treads of a flight along a line, from its foot up to the next floor, winding around its corners. */
export function treadsAlong(line: HousePoint[], width: number): Tread[] {
  const shapes: HousePoint[][] = [];
  const half = width / 2;
  const legs = line.slice(1).map((to, i) => {
    const length = Math.hypot(to.x - line[i].x, to.y - line[i].y) || 1;
    return { from: line[i], length, x: (to.x - line[i].x) / length, y: (to.y - line[i].y) / length };
  });
  const at = (p: HousePoint, a: { x: number; y: number }, along: number, b: { x: number; y: number }, across: number) => ({
    x: p.x + a.x * along + b.x * across, y: p.y + a.y * along + b.y * across,
  });
  legs.forEach((leg, i) => {
    const [start, end] = [i ? half : 0, leg.length - (i < legs.length - 1 ? half : 0)];
    const count = end - start > 0.05 ? Math.max(1, Math.round((end - start) / GOING)) : 0;
    const side = { x: -leg.y, y: leg.x };
    for (let k = 0; k < count; k++) {
      const [a, b] = [start + ((end - start) * k) / count, start + ((end - start) * (k + 1)) / count];
      shapes.push([at(leg.from, leg, a, side, -half), at(leg.from, leg, b, side, -half), at(leg.from, leg, b, side, half), at(leg.from, leg, a, side, half)]);
    }
    const next = legs[i + 1];
    if (!next) return;
    // Around the inside of the corner, from across the way it came to along the way it goes.
    const pivot = at(next.from, leg, -half, next, half);
    const edge = (k: number) => {
      const [cos, sin] = [Math.cos((k / WINDERS) * (Math.PI / 2)), Math.sin((k / WINDERS) * (Math.PI / 2))];
      const reach = width / Math.max(cos, sin);
      return at(pivot, next, -cos * reach, leg, sin * reach);
    };
    for (let k = 0; k < WINDERS; k++) shapes.push([pivot, edge(k), edge(k + 1)]);
  });
  // The next floor is the last step.
  return shapes.map((shape, i) => ({ shape, top: ((i + 1) * STOREY) / (shapes.length + 1) }));
}

/** The middle of a room for stairs, along its length. */
function lineThrough(points: HousePoint[]): { line: HousePoint[]; width: number } {
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  return right - left > bottom - top ? { line: [{ x: left, y }, { x: right, y }], width: bottom - top } : { line: [{ x, y: bottom }, { x, y: top }], width: right - left };
}

/** A window for every two metres of outer wall or so. */
function guessWindows(walls: PlanWall[]): ModelOpening[] {
  return walls.flatMap(({ from, to }) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const count = length < 1.3 ? 0 : Math.max(1, Math.floor(length / 2.3));
    const at = (metres: number) => ({ x: from.x + ((to.x - from.x) * metres) / length, y: from.y + ((to.y - from.y) * metres) / length });
    return Array.from({ length: count }, (_, i) => {
      const middle = ((i + 0.5) / count) * length;
      return { kind: 'window' as const, from: at(middle - 0.5), to: at(middle + 0.5) };
    });
  });
}

/** Everything there is to draw, lowest floor first. What the house file leaves out of a floor or room is guessed. */
export function planHouse(floors: HouseFloor[], model: HouseModel | null): PlanFloor[] {
  const known = floors.map((f) => model?.floors.find((m) => m.id === f.id));
  const around = known.some((k) => k?.areas.length);
  return floors.map((floor, i) => {
    const own = known[i];
    const rooms = floor.rooms.filter((r) => r.points.length > 2);
    const shapes = rooms.map((r) => r.points);
    const walls = rooms.flatMap((room) => {
      const kind = roomKindOf(room.name);
      return kind === 'garden' || kind === 'terrace' ? [] : outerWalls(room.points, shapes).map((wall) => ({ ...wall, kind }));
    });
    const furniture = (own?.furniture ?? []).map(({ piece, at, faces, size }): Placed => ({
      piece: piece as Piece, ...at, turn: Math.PI + (faces * Math.PI) / 180, ...(size && { size: [size[0], size[1]] as [number, number] }),
    }));
    const guessed = rooms.filter((room) => !furniture.some((p) => inside(room.points, p.x, p.y))).flatMap((room) => furnish(roomKindOf(room.name), room.points));
    const areas = (own?.areas ?? []).map(({ kind, points }): PlanArea => ({ kind, points, edges: outerWalls(points, [points, ...shapes], [0.35]) }));
    if (!i && !around) {
      const [l, r, t, b] = [floor.x - LAWN, floor.x + floor.width + LAWN, floor.y - LAWN, floor.y + floor.height + LAWN];
      areas.push({ kind: 'lawn', points: [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }], edges: [] });
      for (const [x, y] of [[l, t], [r, t], [r, b], [l, b]]) guessed.push({ piece: 'bush', x: x + Math.sign(floor.x - x) * 0.45, y: y + Math.sign(floor.y - y) * 0.45, turn: 0 });
    }
    const stairsIn = (at: number) => floors[at]?.rooms.filter((r) => r.points.length > 2 && roomKindOf(r.name) === 'stairs') ?? [];
    // Stairs are usually drawn on the floor they arrive at, and else on the one they leave.
    const flights = own?.stairs.length
      ? own.stairs.map((s) => ({ line: s.points, width: s.width }))
      : (stairsIn(i + 1).length ? stairsIn(i + 1) : stairsIn(i)).map((r) => lineThrough(r.points));
    return {
      floor, rooms, walls, areas,
      base: i * STOREY,
      height: i < floors.length - 1 ? STOREY - SLAB : WALL_HEIGHT,
      openings: own?.openings.length ? own.openings : guessWindows(walls),
      furniture: [...furniture, ...guessed],
      treads: i < floors.length - 1 ? flights.flatMap((f) => treadsAlong(f.line, f.width)) : [],
      wells: new Set(i ? stairsIn(i).map((r) => r.id) : []),
    };
  });
}

/** The corners of a piece of furniture on the plan. */
export function footprint({ piece, x, y, turn, size }: Placed): HousePoint[] {
  const [w, d] = size ?? SIZES[piece];
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => ({ x: x + (a * cos - b * sin) / 2, y: y + (a * sin + b * cos) / 2 }));
}

/**
 * The places between rooms that are no room, such as a pipe shaft: rectangles of the plan with the house close by on all four
 * sides. Between two rooms that is the wall itself.
 */
export function shafts(floor: HouseFloor): Box[] {
  const step = 0.1;
  const isRoom = (x: number, y: number) => floor.rooms.some((r) => inside(r.points, x, y));
  const near = (x: number, y: number, dx: number, dy: number) => {
    for (let by = step; by <= 1.6; by += step) if (isRoom(x + dx * by, y + dy * by)) return true;
    return false;
  };
  const found: Box[] = [];
  for (let y = floor.y + step / 2; y < floor.y + floor.height; y += step) {
    let run: Box | null = null;
    for (let x = floor.x + step / 2; x < floor.x + floor.width; x += step) {
      const closed = !isRoom(x, y) && near(x, y, -1, 0) && near(x, y, 1, 0) && near(x, y, 0, -1) && near(x, y, 0, 1);
      if (!closed) run = null;
      else if (run) run.width += step;
      else found.push((run = { x: x - step / 2, y: y - step / 2, width: step, height: step }));
    }
  }
  return found;
}
