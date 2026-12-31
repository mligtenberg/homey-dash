import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { EspresenseHouse, HouseModel as HouseLook, ModelFloor, Realtime, TrackedDevice } from '@homey-dash/api-client';
import { FakeRealtime } from '@homey-dash/api-client/testing';
import { TileSize } from '@homey-dash/layout';
import { RealtimeTileData } from '../realtime-tile-data';
import { TileData } from '../tile-data';
import { FindData, FindTileSettings } from './find-data';
import { FindTileSettingsEditor } from './find-settings';
import { FindTile } from './find-tile';
import { flooringOf } from './flooring';
import { apart, furnish, SIZES } from './furnishing';
import { fitFloors, LABEL_HEIGHT, placeLabels, roomNameSpot } from './map-layout';
import { beside, LOW_WALL, openingIn, outerWalls, planHouse, shafts, SLAB, STOREY, treadsAlong } from './house-plan';
import { floorShapes } from './house-shapes';
import { box, hex, Mesh, prism, STRIDE, triangles } from './mesh';
import { bestTurn, grow, houseMiddle, houseView, project, wallRise } from './model-layout';

const device = (id: string, change: Partial<TrackedDevice> = {}): TrackedDevice => ({
  id, name: id, present: true, approximate: false, floorId: 'down', roomId: 'kitchen', at: { x: 1, y: 1 }, lastSeen: null, ...change,
});

const square = (size: number) => [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }];

const house = (devices: TrackedDevice[], change: Partial<EspresenseHouse> = {}): EspresenseHouse => ({
  accountId: 1,
  accountName: 'Home',
  status: 'connected',
  error: null,
  floors: [{ id: 'down', name: 'Ground floor', x: 0, y: 0, width: 5, height: 5, rooms: [{ id: 'kitchen', name: 'Kitchen', points: square(5) }] }],
  devices,
  ...change,
});

describe('Find devices tile', () => {
  let realtime: FakeRealtime;

  beforeEach(() => {
    realtime = new FakeRealtime();
    TestBed.configureTestingModule({
      providers: [{ provide: Realtime, useValue: realtime }, { provide: TileData, useExisting: RealtimeTileData }, provideHttpClient(), provideHttpClientTesting()],
    });
  });

  const settle = () => TestBed.inject(ApplicationRef).whenStable();

  async function render(size: TileSize = 'large', settings: Partial<FindTileSettings> = {}) {
    TestBed.inject(FindData); // Connects, so pushes reach it.
    await settle();
    const fixture = TestBed.createComponent(FindTile);
    fixture.componentRef.setInput('settings', { target: null, ...settings });
    fixture.componentRef.setInput('size', size);
    await settle();
    return fixture.nativeElement as HTMLElement;
  }

  const rows = (tile: HTMLElement) => [...tile.querySelectorAll('.hd-find__row')].map((r) => [...r.children].map((c) => c.textContent));

  it('lists the named devices with their rooms, those out of sight last', async () => {
    realtime.espresenseList = [
      house([
        device('Tablet', { present: false, floorId: null, roomId: null, at: null }),
        device('Keys', { present: false }),
        device('Phone'),
        device('Bike', { approximate: true }),
        device('iBeacon:1', { name: null }),
      ]),
    ];

    const tile = await render();

    expect(rows(tile)).toEqual([['Phone', 'Kitchen'], ['Bike', 'Near Kitchen'], ['Tablet', 'Not seen'], ['Keys', 'Last in Kitchen']]);
    expect(tile.querySelector('.hd-tile__detail')?.textContent).toBe('2 of 4 at home');
  });

  it('shows the chosen devices under their own names', async () => {
    realtime.espresenseList = [house([device('Phone'), device('iBeacon:1', { name: null })])];

    const tile = await render('large', { devices: [{ id: 'iBeacon:1', name: 'Cat' }, { id: 'gone' }] });

    expect(rows(tile)).toEqual([['Cat', 'Kitchen'], ['gone', 'Not seen']]);
  });

  it('makes the map of the house only once it is opened', async () => {
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    realtime.espresenseList = [house([device('Phone')])];
    const tile = await render();
    expect(tile.querySelector('hd-house-model')).toBeNull();

    tile.click();
    await settle();

    // Without WebGL, as here, the flat map stands in.
    expect(tile.querySelector('hd-house-model hd-house-map')).not.toBeNull();
  });

  it('is about its device when it has one', async () => {
    realtime.espresenseList = [house([device('Phone')])];

    const tile = await render('small');

    expect(tile.querySelector('.hd-tile__name')?.textContent).toBe('Phone');
    expect(tile.querySelector('.hd-tile__detail')?.textContent).toBe('Kitchen');
  });

  it('follows a device to another place', async () => {
    realtime.espresenseList = [house([device('Phone')])];
    const tile = await render();

    realtime.push('Espresense', [house([device('Phone', { present: false })])]);
    await settle();

    expect(rows(tile)).toEqual([['Phone', 'Last in Kitchen']]);
  });

  it('says ESPresense is not set up, or cannot be reached', async () => {
    expect((await render('small')).querySelector('.hd-tile__detail')?.textContent).toBe('Set up ESPresense in Management');

    realtime.push('Espresense', [house([device('Phone')], { status: 'disconnected', error: 'Cannot reach ESPresense Companion.' })]);
    await settle();
    const tile = await render('large');
    expect(tile.classList).toContain('is-unavailable');
    expect(rows(tile)).toEqual([['Phone', 'Kitchen']]);
  });

  it('is chosen from every device, starting from the named ones', async () => {
    realtime.espresenseList = [house([device('iBeacon:1', { name: null }), device('Phone')])];
    TestBed.inject(FindData);
    await settle();
    const fixture = TestBed.createComponent(FindTileSettingsEditor);
    fixture.componentRef.setInput('settings', { target: null });
    const emitted: unknown[] = [];
    fixture.componentInstance.changed.subscribe((c) => emitted.push(c));
    await settle();
    const boxes = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[type=checkbox]')];

    expect(boxes.map((b) => b.checked)).toEqual([true, false]);
    boxes[1].click();
    expect(emitted).toEqual([{ devices: [{ id: 'Phone' }, { id: 'iBeacon:1' }] }]);
  });
});

describe('House map layout', () => {
  const floor = (width: number, height: number, y = 0) => ({ id: 'f', name: 'F', x: 0, y, width, height, rooms: [] });

  it('puts deep floors beside each other on a wide screen, and wide ones above each other on a tall one', () => {
    expect(fitFloors([floor(6, 12), floor(6, 12)], 1000, 630)).toEqual({ scale: 50, stacked: false });
    expect(fitFloors([floor(12, 6), floor(12, 6)], 400, 900).stacked).toBe(true);
    expect(fitFloors([], 100, 100).scale).toBe(0);
  });

  it('names an L-shaped room inside it', () => {
    // A narrow strip along the left, and a wide one along the bottom.
    const spot = roomNameSpot([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 7 }, { x: 8, y: 7 }, { x: 8, y: 10 }, { x: 0, y: 10 }]);

    expect(spot.y).toBeGreaterThan(7);
    expect(spot.width).toBeCloseTo(8, 0);
  });

  it('keeps the names of devices in one spot apart, and on the floor', () => {
    const spot = { x: 290, y: 5, width: 120 };
    const boxes = placeLabels([spot, spot, spot, spot], { width: 300, height: 400 }, []);

    boxes.forEach((a, i) => {
      expect(a.x + a.width).toBeLessThanOrEqual(300);
      expect(a.y).toBeGreaterThanOrEqual(0);
      boxes.slice(i + 1).forEach((b) => {
        const apart = Math.abs(a.x - b.x) >= 120 || Math.abs(a.y - b.y) >= LABEL_HEIGHT;
        expect(apart).toBe(true);
      });
    });
  });
});

describe('House model layout', () => {
  const corners = (width: number, height: number) => [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const floor = (id: string, width: number, height: number) => ({ id, name: id, x: 0, y: 0, width, height, rooms: [{ id: 'r', name: 'R', points: corners(width, height) }] });
  const floors = [floor('down', 6, 7), floor('up', 6, 12)];
  const space = { width: 800, height: 600 };

  const plan = planHouse(floors, null);

  it('keeps every floor on the screen, whichever side it is seen from', () => {
    for (const turn of [-2, -0.6, 0, 1, 3]) {
      const angle = { turn, tilt: 0.8 };
      const view = houseView(plan, angle, space, null);
      for (const [i, f] of floors.entries()) {
        for (const point of f.rooms[0].points) {
          for (const height of [-SLAB, LOW_WALL]) {
            const spot = project(point, view.floors[i].up + height, houseMiddle(floors), angle);
            expect(Math.abs(spot.x * view.scale + view.x)).toBeLessThanOrEqual(400.01);
            expect(Math.abs(spot.y * view.scale + view.y)).toBeLessThanOrEqual(300.01);
          }
        }
      }
    }
  });

  it('puts the floors straight on top of each other, only the top one open', () => {
    const { floors: seen } = houseView(plan, { turn: 0.6, tilt: 0.8 }, space, null);

    expect(seen).toEqual([{ up: 0, opacity: 1, closed: 1 }, { up: STOREY, opacity: 1, closed: 0 }]);
  });

  it('shows one floor larger and open, with the other out of the way', () => {
    const angle = { turn: bestTurn(plan, 0.8, space), tilt: 0.8 };
    const one = houseView(plan, angle, space, 0);

    expect(one.scale).toBeGreaterThan(houseView(plan, angle, space, null).scale);
    expect(one.floors.map((f) => f.opacity)).toEqual([1, 0]);
    expect(one.floors[0].closed).toBe(0);
  });

  it('puts walls outside a room, whichever way around it is drawn', () => {
    const around = [{ x: -1, y: -1 }, { x: 3, y: -1 }, { x: 3, y: 3 }, { x: -1, y: 3 }];
    for (const points of [corners(2, 2), corners(2, 2).reverse()]) {
      const grown = grow(points, 1);
      for (const corner of around) expect(grown.some((p) => Math.hypot(p.x - corner.x, p.y - corner.y) < 1e-6)).toBe(true);
    }
  });
});

describe('Flooring', () => {
  it.each([
    ['Woonkamer', 'herringbone'], ['Living room', 'herringbone'], ['Badkamer', 'tiles'], ['Toilet', 'tiles'], ['WC', 'tiles'],
    ['Keuken', 'stone'], ['Slaapkamer', 'carpet'], ["Kids' room", 'carpet'], ['Overloop', 'carpet'], ['Trap', 'boards'],
    ['Entree', 'checkered'], ['Hall', 'checkered'], ['Berging', 'concrete'], ['Trapkast', 'concrete'], ['Balkon', 'deck'],
    ['Achtertuin', 'grass'], ['Tuinkamer', 'boards'], ['Slaapkamer tuin', 'carpet'], ['Werkkamer', 'boards'], ['Room 4', 'boards'],
  ])('lays %s with %s', (name, flooring) => {
    expect(flooringOf(name)).toBe(flooring);
  });
});

describe('Walls', () => {
  const block = (x: number, y: number, width: number, height: number) => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];

  it('stand full height only where no other room is behind them', () => {
    const [left, right] = [block(0, 0, 3, 4), block(3.1, 0, 3, 2)];

    const walls = outerWalls(left, [left, right]);

    // Up, down and left are outside; to the right only below the other room.
    expect(walls.map((w) => [Math.round(w.normal.x) + 0, Math.round(w.normal.y) + 0])).toEqual([[0, -1], [1, 0], [0, 1], [-1, 0]]);
    expect(walls[1].from.y).toBeCloseTo(2, 0);
  });

  it('are down in front and up at the back, whichever side is seen', () => {
    const north = { x: 0, y: -1 };
    expect(wallRise(north, 0)).toBe(1);
    expect(wallRise(north, Math.PI)).toBe(0);
  });

  it('close a shaft between rooms, but not a niche outside', () => {
    const rooms = [block(0, 0, 1, 3), block(1, 0, 1, 1), block(2, 0, 1, 3), block(1, 2, 1, 1), block(0, 4, 1, 1)];
    const found = shafts({ id: 'f', name: 'F', x: 0, y: 0, width: 3, height: 5, rooms: rooms.map((points, i) => ({ id: `${i}`, name: '', points })) });

    expect(found.reduce((sum, b) => sum + b.width * b.height, 0)).toBeCloseTo(1, 0);
  });
});

describe('Furnishing', () => {
  const room = (width: number, height: number) => [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  const corners = ({ piece, x, y, turn }: ReturnType<typeof furnish>[number]) => {
    const [w, d] = SIZES[piece];
    return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => ({ x: x + (a * Math.cos(turn) - b * Math.sin(turn)) / 2, y: y + (a * Math.sin(turn) + b * Math.cos(turn)) / 2 }));
  };

  it.each([['living', 6, 5], ['bedroom', 3.3, 4], ['kitchen', 4, 6], ['bathroom', 2.2, 2.5]] as const)('furnishes a %s inside its walls, nothing through each other', (kind, width, height) => {
    for (const points of [room(width, height), room(width, height).reverse()]) {
      const shapes = furnish(kind, points).map(corners);

      expect(shapes.length).toBeGreaterThan(2);
      for (const p of shapes.flat()) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(width);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(height);
      }
      shapes.forEach((a, i) => shapes.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
    }
  });

  it('puts backs to the wall, and leaves out what does not fit', () => {
    const [toilet] = furnish('toilet', room(0.9, 1.5));
    const back = { x: toilet.x + Math.sin(toilet.turn) * 0.31, y: toilet.y - Math.cos(toilet.turn) * 0.31 };
    expect(Math.min(back.x, back.y, 0.9 - back.x, 1.5 - back.y)).toBeCloseTo(0.06, 2);
    expect(furnish('bedroom', room(0.5, 0.5)).map((p) => p.piece)).not.toContain('bed');
  });
});

describe('House plan', () => {
  const block = (x: number, y: number, width: number, height: number) => [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
  const room = (id: string, name: string, points: ReturnType<typeof block>) => ({ id, name, points });
  const floors = [
    { id: 'down', name: 'Down', x: 0, y: 0, width: 6, height: 5, rooms: [room('k', 'Kitchen', block(0, 0, 6, 5))] },
    { id: 'up', name: 'Up', x: 0, y: 0, width: 6, height: 8, rooms: [room('l', 'Living room', block(0, 0, 5, 8)), room('s', 'Stairs', block(5.1, 0, 0.9, 4))] },
  ];
  const own = (id: string, change: Partial<ModelFloor>): HouseLook => ({ turn: null, floors: [{ id, openings: [], stairs: [], furniture: [], areas: [], ...change }] });

  it('climbs from the floor below through the room for stairs, which has no floor', () => {
    const [down, up] = planHouse(floors, null);

    expect(up.wells).toEqual(new Set(['s']));
    expect(up.treads).toEqual([]);
    const tops = down.treads.map((t) => t.top);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(STOREY - tops[tops.length - 1]).toBeCloseTo(tops[0], 5);
  });

  it('winds stairs around a corner without a gap or overlap', () => {
    const treads = treadsAlong([{ x: 0.5, y: 0 }, { x: 0.5, y: 3.5 }, { x: -1, y: 3.5 }], 1);
    const area = treads.reduce((sum, { shape }) => {
      const t = triangles(shape);
      for (let i = 0; i < t.length; i += 3) sum += Math.abs((t[i + 1].x - t[i].x) * (t[i + 2].y - t[i].y) - (t[i + 1].y - t[i].y) * (t[i + 2].x - t[i].x)) / 2;
      return sum;
    }, 0);

    // Three metres, the corner, and one more.
    expect(area).toBeCloseTo(3 + 1 + 1, 1);
  });

  it('takes furniture from the house file, and only guesses for rooms it says nothing about', () => {
    const [down, up] = planHouse(floors, own('down', { furniture: [{ piece: 'sofa', at: { x: 2, y: 2 }, faces: 180, size: null }] }));

    // The bushes are the lawn's.
    expect(down.furniture.map((p) => p.piece).filter((p) => p !== 'bush')).toEqual(['sofa']);
    // Facing down the map is a piece as it is made: its back up.
    expect(Math.cos(down.furniture[0].turn)).toBeCloseTo(1);
    expect(up.furniture.length).toBeGreaterThan(2);
  });

  it('leaves the lawn out when the house file says what is around the house', () => {
    const path = { kind: 'path' as const, name: null, points: block(0, -2, 6, 1.9) };

    expect(planHouse(floors, null)[0].areas.map((a) => a.kind)).toEqual(['lawn']);
    const [area] = planHouse(floors, own('down', { areas: [path] }))[0].areas;
    // Open on three sides; the fourth is the house.
    expect(area.edges).toHaveLength(3);
  });

  it('finds an opening in its own wall only', () => {
    const door = { kind: 'door' as const, from: { x: 3, y: 0.05 }, to: { x: 2, y: 0.05 } };

    expect(openingIn({ from: { x: 0, y: 0 }, to: { x: 6, y: 0 } }, door)).toEqual([2, 3]);
    expect(openingIn({ from: { x: 0, y: 5 }, to: { x: 6, y: 5 } }, door)).toBeNull();
    expect(openingIn({ from: { x: 2.5, y: 0 }, to: { x: 2.5, y: 5 } }, door)).toBeNull();
    expect(beside(6, [[2, 3]])).toEqual([[0, 2], [3, 6]]);
  });

  it('keeps a floor small enough for a slow tablet: a few things to draw, of few triangles', () => {
    for (const floor of planHouse(floors, null)) {
      const { shell, inside, stairs, rising } = floorShapes(floor, { wall: [255, 255, 255], slab: [90, 90, 90], tint: [255, 255, 255] });

      expect(rising.length).toBeLessThanOrEqual(4);
      expect([shell, inside, stairs, ...rising.map((r) => r.mesh)].reduce((sum, m) => sum + m.count / 3, 0)).toBeLessThan(6000);
    }
  });
});

describe('Shapes', () => {
  const facing = (corners: number[]) => {
    const out: number[][] = [];
    for (let i = 0; i < corners.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((at) => corners.slice(i + at, i + at + 3));
      const [u, v] = [b.map((n, k) => n - a[k]), c.map((n, k) => n - a[k])];
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const middle = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
      out.push([normal.reduce((sum, n, k) => sum + n * (middle[k] - [0, 0.5, 0][k]), 0)]);
    }
    return out.flat();
  };

  it('have every side looking outward, or it would not be drawn', () => {
    const square = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];

    for (const part of [box(1, 1, 1, 0, 0, 0, hex('#ffffff')), prism(square, 0, 1, hex('#ffffff')), prism([...square].reverse(), 0, 1, hex('#ffffff'))]) {
      for (const out of facing(part.corners)) expect(out).toBeGreaterThan(0);
    }
  });

  it('cut an L-shaped room into triangles inside it', () => {
    const room = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 3 }, { x: 4, y: 3 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
    const cut = triangles(room);
    let area = 0;
    for (let i = 0; i < cut.length; i += 3) area += ((cut[i + 1].x - cut[i].x) * (cut[i + 2].y - cut[i].y) - (cut[i + 1].y - cut[i].y) * (cut[i + 2].x - cut[i].x)) / -2;

    expect(area).toBeCloseTo(7);
  });

  it('are packed as a place and a colour for each corner', () => {
    const mesh = new Mesh().add(box(1, 1, 1, 0, 0, 0, hex('#808080')));

    expect(mesh.data().byteLength).toBe(mesh.count * STRIDE);
    expect(mesh.top).toBe(1);
  });
});
