import { HouseFloor, HousePoint } from '@homey-dash/api-client';
import { LOW_WALL, PlanFloor, SLAB, STOREY } from './house-plan';

// How the 3D house is seen: from which side, how large, and which floors are there. Apart from the component and from what
// draws it, so it can be tested without a browser. The view is orthographic, so where something is on the screen is a sum.

/** From where the house is seen: turned around its middle, and from how high (0 is level, a quarter turn is from above). */
export interface Angle {
  turn: number;
  tilt: number;
}

/** A place on the screen: x to the right and y down, in metres from the middle of the house until scaled to pixels. */
export interface Spot {
  x: number;
  y: number;
}

export interface FloorView {
  /** How high it is, in metres; its own place unless it is on its way in or out. */
  up: number;
  opacity: number;
  /** Whether a floor is on top of it (1), so its walls are up all around, or it is open to look into (0). */
  closed: number;
}

/** Pixels per metre, how far the house's middle is from the screen's in pixels, and its floors, lowest first. */
export interface HouseView extends Spot {
  scale: number;
  floors: FloorView[];
}

/** How high above the floor a device's diamond floats, clear of the furniture. */
export const PIN_HEIGHT = 1.65;

/** Where a point of the house is on the screen, `height` metres above the lowest floor. */
export function project(point: HousePoint, height: number, middle: HousePoint, { turn, tilt }: Angle): Spot {
  const [x, y] = [point.x - middle.x, point.y - middle.y];
  return {
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: (x * Math.sin(turn) + y * Math.cos(turn)) * Math.sin(tilt) - height * Math.cos(tilt),
  };
}

/** The middle of all floors, around which the house turns. */
export function houseMiddle(floors: HouseFloor[]): HousePoint {
  const [left, top] = [Math.min(...floors.map((f) => f.x)), Math.min(...floors.map((f) => f.y))];
  const [right, bottom] = [Math.max(...floors.map((f) => f.x + f.width)), Math.max(...floors.map((f) => f.y + f.height))];
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** How much of its height an outer wall has, seen from a side: all of it at the back, none at the front. */
export function wallRise(normal: HousePoint, turn: number): number {
  const facing = normal.x * Math.sin(turn) + normal.y * Math.cos(turn);
  const part = Math.min(1, Math.max(0, (-facing - 0.05) / 0.3));
  return part * part * (3 - 2 * part);
}

/**
 * The view from an angle that fits the space: the whole house, its floors on top of each other and the top one open, or only
 * one floor, open, when `only` says which.
 */
export function houseView(plan: PlanFloor[], angle: Angle, space: { width: number; height: number }, only: number | null): HouseView {
  if (!plan.length || space.width <= 0 || space.height <= 0) return { scale: 0, x: 0, y: 0, floors: [] };
  const middle = houseMiddle(plan.map((p) => p.floor));
  const floors = plan.map((p, i): FloorView => {
    if (only === null) return { up: p.base, opacity: 1, closed: i < plan.length - 1 ? 1 : 0 };
    // What is above goes up and away; what is below stays where it is.
    return { up: p.base + (i > only ? STOREY : 0), opacity: i === only ? 1 : 0, closed: i < only ? 1 : 0 };
  });
  let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity];
  const reach = (point: HousePoint, height: number) => {
    const { x, y } = project(point, height, middle, angle);
    [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
  };
  plan.forEach(({ floor, rooms, areas, walls, height }, i) => {
    const { up, opacity, closed } = floors[i];
    if (!opacity) return;
    const corners = rooms.length ? rooms.flatMap((r) => r.points) : [{ x: floor.x, y: floor.y }, { x: floor.x + floor.width, y: floor.y + floor.height }];
    for (const p of [...corners, ...areas.flatMap((a) => a.points)]) {
      reach(p, up - SLAB);
      reach(p, up + LOW_WALL);
    }
    for (const { from, to, normal } of walls) {
      const tall = up + LOW_WALL + Math.max(closed, wallRise(normal, angle.turn)) * (height - LOW_WALL);
      reach(from, tall);
      reach(to, tall);
    }
  });
  const scale = Math.min(space.width / (right - left), space.height / (bottom - top));
  return { scale, x: (-(left + right) / 2) * scale, y: (-(top + bottom) / 2) * scale, floors };
}

/** The side from which the house is largest, never from behind, when the household didn't say. */
export function bestTurn(plan: PlanFloor[], tilt: number, space: { width: number; height: number }): number {
  let [best, largest] = [-0.6, 0];
  for (const turn of [-0.6, 0.6, -0.95, 0.95]) {
    const { scale } = houseView(plan, { turn, tilt }, space, null);
    if (scale > largest * 1.001) [best, largest] = [turn, scale];
  }
  return best;
}

/** The house before it is built: its lowest floor, with the others still to come down on it. */
export function unbuilt(view: HouseView): HouseView {
  return { ...view, floors: view.floors.map((f, i) => (i ? { ...f, up: f.up + 2.5, opacity: 0 } : { ...f, closed: 0 })) };
}

/** A view on its way from one to another. */
export function between(from: HouseView, to: HouseView, part: number): HouseView {
  if (from.floors.length !== to.floors.length) return to;
  const mix = (a: number, b: number) => a + (b - a) * part;
  return {
    scale: mix(from.scale, to.scale),
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    floors: to.floors.map((f, i) => ({ up: mix(from.floors[i].up, f.up), opacity: mix(from.floors[i].opacity, f.opacity), closed: mix(from.floors[i].closed, f.closed) })),
  };
}

/** A room's outline moved outward by `by` metres. */
export function grow(points: HousePoint[], by: number): HousePoint[] {
  const corners = points.filter((p, i) => Math.hypot(p.x - points[(i + 1) % points.length].x, p.y - points[(i + 1) % points.length].y) > 1e-4);
  const area = corners.reduce((sum, p, i) => sum + p.x * corners[(i + 1) % corners.length].y - corners[(i + 1) % corners.length].x * p.y, 0);
  const out = Math.sign(area) * by;
  return corners.map((p, i) => {
    const [before, after] = [corners[(i + corners.length - 1) % corners.length], corners[(i + 1) % corners.length]];
    const normal = (a: HousePoint, b: HousePoint) => {
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.y - a.y) / length, y: (a.x - b.x) / length };
    };
    const [m, n] = [normal(before, p), normal(p, after)];
    // Sharp corners would reach far out, so they are cut short.
    const reach = out / Math.max(0.3, 1 + m.x * n.x + m.y * n.y);
    return { x: p.x + (m.x + n.x) * reach, y: p.y + (m.y + n.y) * reach };
  });
}
