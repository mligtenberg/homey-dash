import { HousePoint, ModelOpening } from '@homey-dash/api-client';
import { SIZES } from './furnishing';
import { partsOf, WALLPAPER } from './furniture';
import { beside, footprint, LOW_WALL, openingIn, OuterWall, PlanFloor, shafts, SLAB, WALL_THICKNESS } from './house-plan';
import { box, hex, leaves, Mesh, prism, Rgb } from './mesh';
import { grow } from './model-layout';

// The shapes of a floor, gathered into as few meshes as can move by themselves.

export interface ShapeColors {
  wall: Rgb;
  slab: Rgb;
  /** What everything with a colour of its own is multiplied with. */
  tint: Rgb;
}

export interface FloorShapes {
  /** What is always there. */
  shell: Mesh;
  /** What only shows when the floor is open: nobody looks through walls and a floor on top. */
  inside: Mesh;
  /** Up to the next floor. It also shows with that one, as it comes up through it. */
  stairs: Mesh;
  /** What stands up when it is at the back, or the floor is closed: everything that faces one way together. */
  rising: { normal: HousePoint; mesh: Mesh }[];
  /** What keeps the light off the floor. */
  casters: { points: HousePoint[]; height: number }[];
}

const FRAME = hex('#ffffff');
const GLASS = hex('#a9d8f2');
const DOOR = hex('#3f6f73');
const SILL = hex('#a8744a');
const CONCRETE = hex('#b9bcc0');
const HEDGE = hex('#5aa45c');
const EARTH = hex('#9b7a58');
const TREAD = hex('#c9935f');

const plate = (a: HousePoint, b: HousePoint) => ({ x: (a.x + b.x) / 2, z: (a.y + b.y) / 2, length: Math.hypot(b.x - a.x, b.y - a.y), turn: Math.atan2(b.y - a.y, b.x - a.x) });

export function floorShapes(plan: PlanFloor, colors: ShapeColors): FloorShapes {
  const make = () => new Mesh(colors.tint);
  const [shell, inside, stairs] = [make(), make(), make()];
  const rising: FloorShapes['rising'] = [];
  const casters: FloorShapes['casters'] = [];
  const upFor = (normal: HousePoint) => {
    let found = rising.find((r) => r.normal.x * normal.x + r.normal.y * normal.y > 0.99);
    if (!found) rising.push((found = { normal, mesh: make() }));
    return found.mesh;
  };

  /**
   * A panel along a wall, from one place on it to another and from one height to another. What is above the low walls rises with
   * its side; `thick` counts from the middle of the wall to both sides.
   */
  const panel = (wall: OuterWall, from: number, to: number, low: number, high: number, thick: number, color: Rgb, tinted = true) => {
    const { x, z, length, turn } = plate(wall.from, wall.to);
    const middle = (from + to) / 2 - length / 2;
    const at = { x: x + wall.normal.x * (WALL_THICKNESS / 2), z: z + wall.normal.y * (WALL_THICKNESS / 2), turn };
    if (low < LOW_WALL) shell.add(box(to - from, Math.min(high, LOW_WALL) - low, thick, middle, low, 0, color), at, tinted);
    if (high > LOW_WALL) upFor(wall.normal).add(box(to - from, high - Math.max(low, LOW_WALL), thick, middle, Math.max(low, LOW_WALL), 0, color), at, tinted);
  };

  const open = (wall: OuterWall, kind: ModelOpening['kind'], from: number, to: number) => {
    const wide = to - from;
    const high = Math.min(2.02, plan.height - 0.06);
    if (kind === 'window') {
      panel(wall, from, to, 0.85, 1.85, WALL_THICKNESS + 0.05, FRAME);
      const panes = Math.max(1, Math.round(wide / 0.65));
      for (let i = 0; i < panes; i++) {
        const [a, b] = [from + 0.06 + ((wide - 0.06) * i) / panes, from + ((wide - 0.06) * (i + 1)) / panes];
        panel(wall, a, b, 0.91, 1.79, WALL_THICKNESS + 0.08, GLASS);
      }
    } else if (kind === 'french') {
      panel(wall, from, to, 0, high, WALL_THICKNESS + 0.05, FRAME);
      for (const [a, b] of [[from + 0.07, (from + to) / 2 - 0.04], [(from + to) / 2 + 0.04, to - 0.07]]) panel(wall, a, b, 0.08, high - 0.07, WALL_THICKNESS + 0.08, GLASS);
    } else {
      panel(wall, from, to, 0, high, WALL_THICKNESS + 0.05, FRAME);
      panel(wall, from + 0.06, to - 0.06, 0, high - 0.06, WALL_THICKNESS + 0.08, DOOR);
      if (kind === 'door') panel(wall, from + 0.25, to - 0.25, 1.25, high - 0.25, WALL_THICKNESS + 0.1, GLASS);
    }
  };

  for (const room of plan.rooms) {
    if (!plan.wells.has(room.id)) shell.add(prism(grow(room.points, WALL_THICKNESS), -SLAB, -0.012, colors.slab), {}, false);
    const around = grow(room.points, WALL_THICKNESS / 2);
    // The low walls, cut where there is a door.
    around.forEach((from, i) => {
      const to = around[(i + 1) % around.length];
      const { x, z, length, turn } = plate(from, to);
      const gaps = plan.openings.filter((o) => o.kind !== 'window').map((o) => openingIn({ from, to }, o)).filter((g) => g !== null);
      for (const [a, b] of beside(length, gaps)) {
        const [start, end] = [a ? a : -WALL_THICKNESS / 2, b < length ? b : length + WALL_THICKNESS / 2];
        shell.add(box(end - start, LOW_WALL, WALL_THICKNESS, (start + end) / 2 - length / 2, 0, 0, colors.wall), { x, z, turn }, false);
      }
      for (const [a, b] of gaps) shell.add(box(b - a, 0.018, WALL_THICKNESS + 0.02, (a + b) / 2 - length / 2, -0.004, 0, SILL), { x, z, turn });
      casters.push({ points: [from, to], height: LOW_WALL });
    });
  }

  // What is between rooms and no room, such as a pipe shaft, is filled up to the low walls.
  for (const { x, y, width, height } of shafts(plan.floor)) shell.add(box(width, LOW_WALL - 0.002, height, x + width / 2, 0, y + height / 2, colors.wall), {}, false);

  for (const wall of plan.walls) {
    const { x, z, length, turn } = plate(wall.from, wall.to);
    const inward = { x: -wall.normal.x, y: -wall.normal.y };
    const mesh = upFor(wall.normal);
    const middle = { x: x + wall.normal.x * (WALL_THICKNESS / 2), z: z + wall.normal.y * (WALL_THICKNESS / 2), turn };
    const ends = WALL_THICKNESS * 1.98;
    mesh.add(box(length + ends, plan.height - LOW_WALL, WALL_THICKNESS, 0, LOW_WALL, 0, colors.wall), middle, false);
    // Papered inside, as thin as paper.
    mesh.add(box(length, plan.height - LOW_WALL, 0.01, 0, LOW_WALL, 0, hex(WALLPAPER[wall.kind])), { x: x + inward.x * 0.004, z: z + inward.y * 0.004, turn });
    for (const opening of plan.openings) {
      const at = openingIn(wall, opening);
      if (at) open(wall, opening.kind, ...at);
    }
  }

  for (const piece of plan.furniture) {
    const [w, d] = SIZES[piece.piece];
    const [wide, deep] = piece.size ? [piece.size[0] / w, piece.size[1] / d] : [1, 1];
    const parts = partsOf(piece.piece);
    // What stands outside is there whether or not the house is open.
    const mesh = piece.piece === 'car' || piece.piece === 'tree' || piece.piece === 'bush' || piece.piece === 'lounger' ? shell : inside;
    mesh.add(parts, { x: piece.x, z: piece.y, turn: piece.turn, wide, deep });
    casters.push({ points: footprint(piece), height: Math.min(1.2, new Mesh().add(parts).top) });
  }

  for (const { kind, points, edges } of plan.areas) {
    shell.add(prism(points, -SLAB, -0.02, kind === 'garden' || kind === 'lawn' ? EARTH : colors.slab), {}, kind === 'garden' || kind === 'lawn');
    for (const edge of edges) {
      const { x, z, length, turn } = plate(edge.from, edge.to);
      if (kind === 'garden') {
        const at = { x: x - edge.normal.x * 0.14, z: z - edge.normal.y * 0.14, turn };
        shell.add(box(length, 0.42, 0.26, 0, 0, 0, HEDGE), at);
        for (let i = 0.3; i < length; i += 0.75) shell.add(leaves(0.2, i - length / 2, 0.42, 0, HEDGE), at);
      } else if (kind === 'garage') {
        // Open between its pillars, above a low wall, with a beam to carry what is on top.
        const wall = { ...edge, from: { x: edge.from.x - edge.normal.x * 0.1, y: edge.from.y - edge.normal.y * 0.1 }, to: { x: edge.to.x - edge.normal.x * 0.1, y: edge.to.y - edge.normal.y * 0.1 } };
        panel(wall, 0, length, 0, 0.8, 0.12, CONCRETE);
        panel(wall, 0, length, plan.height - 0.3, plan.height, 0.2, CONCRETE);
        const spans = Math.max(1, Math.round(length / 2.7));
        for (let i = 0; i <= spans; i++) {
          const at = Math.min(length - 0.12, Math.max(0.12, (length * i) / spans));
          panel(wall, at - 0.12, at + 0.12, 0, plan.height, 0.24, CONCRETE);
        }
      }
    }
  }

  plan.treads.forEach(({ shape, top }, i) => stairs.add(prism(shape, Math.max(0, top - 0.2), top, TREAD.map((c) => c * (i % 2 ? 1 : 0.9)) as unknown as Rgb)));
  return { shell, inside, stairs, rising, casters };
}
