import {
  ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { EspresenseAccountApi, HouseFloor, HouseModel as HouseLook, HousePoint } from '@homey-dash/api-client';
import { TranslatePipe } from '@homey-dash/i18n';
import { LucideDynamicIcon } from '@lucide/angular';
import { FoundDevice } from './find-data';
import { HouseMap } from './house-map';
import type { HouseColors, HouseScene } from './house-scene';
import { planHouse } from './house-plan';
import { Box, LABEL_HEIGHT, placeLabels, roomNameSpot } from './map-layout';
import { Angle, bestTurn, between, houseMiddle, houseView, HouseView, PIN_HEIGHT, project, unbuilt } from './model-layout';

/** How far around its spot a device may be that too few receivers hear to place, in metres. */
const NEAR = 1.2;
const TILT = 0.8;
const [LOWEST, HIGHEST] = [0.35, 1.5];
/** Radians per pixel dragged, and per press of an arrow key. */
const DRAG = 0.008;
const KEY = 0.2;
/** Pixels a finger may move and still tap. */
const TAP = 6;
const OPENING_MS = 1100;
const MOVE_MS = 650;
/** Kept free around the house: for names that stick out. */
const SIDES = 28;
/** About how wide a letter of a name is, in pixels, and what comes beside it on a label. */
const LETTER = 8;
const LABEL_SIDES = 46;
const LABEL_MAX = 220;
/** A frame that takes longer than this, in milliseconds, is too slow to follow a finger. */
const SLOW_FRAME = 45;
/** And one that takes longer to make the model than this gets it without the opening. */
const SLOW_START = 350;
/** Pixels drawn for each of the page's while the house moves, on ever slower tablets; at rest it is sharp again. */
const MOVING = [1.5, 0.75, 0.5];
/** How slow this tablet turned out to be, kept for the next time a map opens. */
let slowness = 0;

const ease = (t: number) => 1 - (1 - t) ** 3;
const covers = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where a floor's name goes: left of the house, or null when there is no room. */
const beside = (corners: { x: number; y: number }[], width: number) => {
  const leftmost = corners.reduce((a, b) => (b.x < a.x ? b : a));
  return leftmost.x > width + 14 ? { x: leftmost.x - width - 14, y: leftmost.y - 9 } : null;
};

/**
 * The house as a 3D model (ADR-0018), its floors on top of each other and the top one open, with the walls in front cut low, to
 * turn by dragging. How it looks comes from the household's house file, or else from what its rooms are called. Each device is a
 * diamond above where it is, with its name; a dashed ring says it is only known to be near there. Picking a device opens its
 * floor and lights its room, and the buttons below open one floor or show the whole house.
 *
 * WebGL draws the house, and only when it moves; diamonds, names and buttons are ordinary elements above it. Where there is no
 * WebGL, the flat map stands in.
 */
@Component({
  selector: 'hd-house-model',
  imports: [HouseMap, LucideDynamicIcon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hd-model', '[class.is-turning]': 'turning() || !!motion()', '[class.has-picked]': '!!pickedId()' },
  template: `
    @if (flat() || !floors().length) {
      <hd-house-map [floors]="floors()" [devices]="devices()" [pickedId]="pickedId()" (picked)="picked.emit($event)" />
    } @else {
      <div
        class="hd-model__stage"
        tabindex="0"
        role="group"
        [attr.aria-label]="'Model of the house. Turn it with the arrow keys.' | t"
        (pointerdown)="grab($event)"
        (pointermove)="drag($event)"
        (pointerup)="release($event)"
        (pointercancel)="release($event)"
        (keydown)="turnByKey($event)"
      >
        <canvas #canvas class="hd-model__canvas" aria-hidden="true"></canvas>
        @if (ready()) {
          @for (name of names(); track name.id) {
            <span class="hd-model__name" [class.is-floor]="name.floor" [style.transform]="name.transform" [style.opacity]="name.opacity" data-no-translate>{{ name.text }}</span>
          }
          @for (device of shown(); track device.id) {
            @if (device.approximate || device.picked) {
              <span
                class="hd-model__ring"
                [class.is-near]="device.approximate"
                [class.is-dimmed]="device.dimmed"
                [style.transform]="device.ring"
                [style.width.px]="device.ringSize"
                [style.height.px]="device.ringSize"
              ><span></span></span>
            }
          }
          <svg class="hd-model__lines" aria-hidden="true">
            @for (device of shown(); track device.id) {
              <line class="is-stick" [class.is-picked]="device.picked" [class.is-dimmed]="device.dimmed || device.under" [attr.x1]="device.x" [attr.y1]="device.y" [attr.x2]="device.x" [attr.y2]="device.foot" />
              @if (device.leader; as line) {
                <line [class.is-dimmed]="device.dimmed" [attr.x1]="device.x" [attr.y1]="device.y" [attr.x2]="line.x" [attr.y2]="line.y" />
              }
            }
          </svg>
          @for (device of shown(); track device.id) {
            <span class="hd-model__pin" [class.is-picked]="device.picked" [class.is-gone]="!device.present" [class.is-dimmed]="device.dimmed" [class.is-under]="device.under" [style.transform]="device.pin"><i></i></span>
          }
          @for (device of shown(); track device.id) {
            <button
              type="button"
              class="hd-house__device"
              [class.is-picked]="device.picked"
              [class.is-gone]="!device.present"
              [class.is-dimmed]="device.dimmed"
              [style.transform]="device.moved"
              [style.width.px]="device.box.width"
              [attr.aria-pressed]="device.picked"
              [attr.aria-label]="device.label + ', ' + device.place"
              data-no-translate
              (click)="picked.emit(device.id)"
            >
              <svg [lucideIcon]="device.icon" aria-hidden="true" />
              <span>{{ device.text }}</span>
            </button>
          }
        }
      </div>
      @if (floors().length > 1) {
        <div class="hd-model__floors" role="group" [attr.aria-label]="'Floors' | t">
          <button type="button" [attr.aria-pressed]="only() === null" (click)="show(null)">{{ 'Whole house' | t }}</button>
          @for (floor of floors(); track floor.id; let i = $index) {
            <button type="button" [attr.aria-pressed]="only() === i" data-no-translate (click)="show(i)">{{ floor.name }}</button>
          }
        </div>
      }
    }
  `,
})
export class HouseModel {
  readonly floors = input.required<HouseFloor[]>();
  readonly devices = input.required<FoundDevice[]>();
  /** The ESPresense account whose house this is, to ask how it looks. */
  readonly account = input<number | null>(null);
  readonly pickedId = input<string | null>(null);
  readonly picked = output<string>();

  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  // Absent in tests, which can't draw either.
  protected readonly flat = signal(typeof WebGLRenderingContext === 'undefined' || typeof ResizeObserver === 'undefined');
  protected readonly ready = signal(false);
  protected readonly turning = signal(false);

  private readonly space = signal({ width: 0, height: 0 });
  private readonly angle = signal<Angle>({ turn: 0, tilt: TILT });
  /** The floor chosen with the buttons; a picked device's floor goes first. */
  private readonly chosen = signal<number | null>(null);
  /** The house from where it is on its way, and how far it is; null while it stands still. */
  protected readonly motion = signal<{ from: HouseView; part: number } | null>(null);
  /** Where each device is drawn, which follows where it is. */
  private readonly places = signal<ReadonlyMap<string, HousePoint>>(new Map());

  /** What the house file says; undefined until that is known. */
  private readonly look = signal<HouseLook | null | undefined>(undefined);
  // Companion's plan hardly changes, but every push brings another copy of it.
  private readonly planned = computed(() => JSON.stringify([this.floors(), this.look() ?? null]));
  private readonly plan = computed(() => planHouse(...(JSON.parse(this.planned()) as [HouseFloor[], HouseLook | null])));
  private readonly middle = computed(() => houseMiddle(this.floors()));
  private readonly pickedDevice = computed(() => this.devices().find((d) => d.id === this.pickedId()));
  /** The one floor that is shown, or null for all. */
  protected readonly only = computed(() => {
    if (this.floors().length < 2) return null;
    const floor = this.floors().findIndex((f) => f.id === this.pickedDevice()?.floorId);
    return floor >= 0 ? floor : this.chosen();
  });

  private readonly target = computed(() => {
    const { width, height } = this.space();
    return houseView(this.plan(), this.angle(), { width: width - SIDES * 2, height: height - SIDES * 2 - LABEL_HEIGHT }, this.only());
  });
  private readonly view = computed(() => {
    const motion = this.motion();
    return motion ? between(motion.from, this.target(), ease(motion.part)) : this.target();
  });

  /** Where a point of the house is on the stage, in pixels. */
  private at(point: HousePoint, floor: number, height: number) {
    const { scale, x, y, floors } = this.view();
    const { width, height: tall } = this.space();
    const spot = project(point, floors[floor].up + height, this.middle(), this.angle());
    return { x: width / 2 + x + spot.x * scale, y: (tall + LABEL_HEIGHT) / 2 + y + spot.y * scale };
  }

  private readonly rooms = computed(() => this.floors().map((f) => f.rooms.map((room) => ({ id: room.id, name: room.name, spot: roomNameSpot(room.points) }))));

  /** Devices with a place, on the floors in view; one out of sight only when picked. */
  private readonly placed = computed(() =>
    this.devices()
      .map((d) => ({ ...d, floor: this.floors().findIndex((f) => f.id === d.floorId), picked: d.id === this.pickedId() }))
      .filter((d) => d.at && d.floor >= 0 && (d.present || d.picked)),
  );

  /** Where the names go beside their devices, kept while the house moves so they don't jump about. */
  private readonly offsets = signal<ReadonlyMap<string, { x: number; y: number }>>(new Map());

  protected readonly shown = computed(() => {
    const view = this.view();
    if (!view.scale) return [];
    const picking = !!this.pickedDevice()?.at;
    const { width, height } = this.space();
    return this.placed()
      .filter((d) => view.floors[d.floor]?.opacity > 0.6)
      .map((d) => {
        const at = this.places().get(d.id) ?? (d.at as HousePoint);
        const [top, foot] = [this.at(at, d.floor, PIN_HEIGHT), this.at(at, d.floor, 0)];
        // Seen through the floor above it, so its name says which floor it is on.
        const under = view.floors[d.floor].closed > 0.5;
        const text = under ? `${d.label} · ${this.floors()[d.floor].name}` : d.label;
        const wide = Math.min(LABEL_MAX, width, text.length * LETTER + LABEL_SIDES);
        const offset = this.offsets().get(d.id) ?? { x: -wide / 2, y: -14 - LABEL_HEIGHT };
        const box = {
          x: Math.min(Math.max(top.x + offset.x, 0), width - wide),
          y: Math.min(Math.max(top.y + offset.y, 0), height - LABEL_HEIGHT),
          width: wide,
          height: LABEL_HEIGHT,
        };
        const end = { x: Math.min(Math.max(top.x, box.x), box.x + wide), y: Math.min(Math.max(top.y, box.y), box.y + LABEL_HEIGHT) };
        return {
          ...d,
          ...top,
          foot: foot.y,
          box,
          text,
          under,
          pin: `translate(${top.x}px, ${top.y}px)`,
          moved: `translate(${box.x}px, ${box.y}px)`,
          dimmed: picking && !d.picked,
          leader: Math.hypot(end.x - top.x, end.y - top.y) > 20 ? end : null,
          ringSize: NEAR * 2 * view.scale,
          // A circle on the floor, seen from this high.
          ring: `translate(${foot.x}px, ${foot.y}px) translate(-50%, -50%) scaleY(${Math.sin(this.angle().tilt)})`,
        };
      });
  });

  protected readonly names = computed(() => {
    const view = this.view();
    if (!view.scale) return [];
    // Not while the house moves: nobody reads them then, and moving them all is a lot of work.
    if (this.turning() || this.motion()) return [];
    const taken: Box[] = this.shown().flatMap((d) => [d.box, { x: d.x - 8, y: d.y - 8, width: 16, height: d.foot - d.y + 14 }]);
    const several = this.floors().length > 1 && this.only() === null;
    return this.floors().flatMap((floor, i) => {
      const { opacity, closed } = view.floors[i];
      if (opacity < 0.05) return [];
      const corners = floor.rooms.flatMap((r) => r.points).map((p) => this.at(p, i, 1));
      const spot = several && corners.length ? beside(corners, floor.name.length * 8.5) : null;
      const list = spot ? [{ id: floor.id, text: floor.name, floor: true, opacity, ...spot }] : [];
      if (list.some((n) => taken.some((t) => covers(t, { x: n.x, y: n.y, width: n.text.length * 8.5, height: 18 })))) list.length = 0;
      return [
        ...list,
        ...(closed > 0.5 ? [] : this.rooms()[i]).flatMap((room) => {
          const width = room.name.length * 7;
          if (width > room.spot.width * view.scale + 6) return [];
          // Beside a device's name or diamond when that is in the way, or else not at all: the list says where a device is, too.
          const { x, y: middle } = this.at(room.spot, i, 0);
          const y = [0, 18, -18, 32, -32].map((by) => middle + by).find((at) => !taken.some((t) => covers(t, { x: x - width / 2, y: at - 9, width, height: 18 })));
          if (y === undefined) return [];
          taken.push({ x: x - width / 2, y: y - 9, width, height: 18 });
          return [{ id: `${floor.id}/${room.id}`, text: room.name, floor: false, opacity, x, y }];
        }),
      ].map((name) => ({ ...name, transform: `translate(${name.x}px, ${name.y}px)${name.floor ? '' : ' translate(-50%, -50%)'}` }));
    });
  });

  private scene?: HouseScene;
  private frame = 0;
  private held: { id: number; x: number; y: number; angle: Angle; moved: boolean } | null = null;
  private readonly calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() {
    const destroy = inject(DestroyRef);
    let gone = false;
    destroy.onDestroy(() => {
      gone = true;
      cancelAnimationFrame(this.frame);
      this.scene?.dispose();
    });
    if (this.flat()) return;

    const observer = new ResizeObserver(() => this.measure());
    destroy.onDestroy(() => observer.disconnect());

    // Asked for each time a map opens, so a change to the house file shows. Without an answer, the look is guessed.
    const api = inject(EspresenseAccountApi);
    effect((onCleanup) => {
      const account = this.account();
      if (account === null) return this.look.set(null);
      const asked = api.house(account).subscribe({ next: (look) => this.look.set(look), error: () => this.look.set(null) });
      onCleanup(() => asked.unsubscribe());
    });

    // A new plan, look, theme or canvas is a new model.
    const theme = signal(0);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const retheme = () => theme.update((n) => n + 1);
    dark.addEventListener('change', retheme);
    const themed = new MutationObserver(retheme);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    destroy.onDestroy(() => {
      dark.removeEventListener('change', retheme);
      themed.disconnect();
    });
    effect(async () => {
      const canvas = this.canvas()?.nativeElement;
      const plan = this.plan();
      theme();
      if (!canvas || this.look() === undefined) return;
      try {
        const { HouseScene } = await import('./house-scene');
        if (gone || this.canvas()?.nativeElement !== canvas || this.plan() !== plan) return;
        untracked(() => {
          const first = !this.scene;
          const started = performance.now();
          this.scene?.dispose();
          this.scene = undefined;
          this.scene = new HouseScene(canvas, plan, this.colors(), slowness === 0);
          if (first) {
            canvas.addEventListener('webglcontextlost', () => !gone && this.flat.set(true));
            observer.observe(canvas);
          }
          this.measure();
          this.dress();
          this.ready.set(true);
          // A tablet that takes this long to get here has no frames to spare for a show.
          const slow = performance.now() - started > SLOW_START;
          if (slow) slowness = Math.max(slowness, 1);
          if (first && !slow) this.open();
          else {
            this.follow();
            this.draw();
          }
        });
      } catch {
        // No WebGL after all, or what draws it did not load.
        if (!gone) this.flat.set(true);
      }
    });

    // Follows the devices, and brings up the floor of the picked one.
    effect(() => {
      this.placed();
      if (this.ready()) untracked(() => this.follow());
    });
    let shownFloor: number | null = null;
    effect(() => {
      const only = this.only();
      if (only === shownFloor) return;
      shownFloor = only;
      if (this.ready()) untracked(() => this.move(this.lastView, MOVE_MS));
    });
    effect(() => {
      this.view();
      this.angle();
      if (this.ready()) untracked(() => this.draw());
    });
  }

  /** What was last drawn, from where the next move starts. */
  private lastView: HouseView = { scale: 0, x: 0, y: 0, floors: [] };

  private draw() {
    const view = this.view();
    if (!this.scene || !view.scale) return;
    // Several things that change at once ask for it one after another; once is enough.
    const moving = this.turning() || !!this.motion();
    const now = [this.scene, view, this.angle(), this.space(), moving, this.pickedId(), this.pickedDevice()?.roomId];
    if (now.every((part, i) => part === this.drawn[i])) return;
    this.drawn = now;
    // Sharp when it stands still; while it moves, no sharper than this tablet can keep up with.
    const { width, height } = this.space();
    this.scene.resize(width, height, Math.min(devicePixelRatio, moving ? MOVING[slowness] : 2));
    this.pace(moving);
    this.scene.render(this.angle(), { ...view, y: view.y + LABEL_HEIGHT / 2 });
    this.lastView = view;
  }

  private drawn: unknown[] = [];
  private lastFrame = 0;
  private slowFrames = 0;

  /** Notices when frames come too slowly while the house moves, and has the next ones drawn with fewer pixels. */
  private pace(moving: boolean) {
    const now = performance.now();
    const took = now - this.lastFrame;
    this.lastFrame = moving ? now : 0;
    // A finger that waits also makes for a long frame.
    if (!moving || took > 600) return;
    this.slowFrames = took > SLOW_FRAME ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 0.5);
    if (this.slowFrames < 3 || slowness === MOVING.length - 1) return;
    slowness++;
    this.slowFrames = 0;
  }

  private measure() {
    const canvas = this.canvas()?.nativeElement;
    if (!canvas?.clientWidth || !canvas.clientHeight) return;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const before = this.space();
    if (before.width === width && before.height === height && !this.scene) return;
    if (before.width !== width || before.height !== height) {
      this.space.set({ width, height });
      // Someone who turned the house keeps it that way.
      const own = this.look()?.turn;
      const turn = () => bestTurn(this.plan(), TILT, { width: width - SIDES * 2, height: height - SIDES * 2 - LABEL_HEIGHT });
      if (!this.touched) this.angle.set({ turn: own == null ? turn() : (own * Math.PI) / 180, tilt: TILT });
    }
    this.arrange();
    this.draw();
  }

  private touched = false;

  /** The house turns into view while its floors come down on each other. */
  private open() {
    this.follow();
    if (this.calm) return;
    const turn = this.angle().turn;
    this.move(unbuilt(this.target()), OPENING_MS, (part) => this.angle.set({ turn: turn + (1 - ease(part)) * 0.9, tilt: TILT }));
  }

  /** Moves the house from a view to where it belongs, and gives the names their places once it is there. */
  private move(from: HouseView, ms: number, step?: (part: number) => void) {
    cancelAnimationFrame(this.frame);
    if (this.calm || !from.scale) {
      this.motion.set(null);
      this.arrange();
      return;
    }
    this.motion.set({ from, part: 0 });
    this.animate(ms, (part) => {
      step?.(part);
      this.motion.set(part < 1 ? { from, part } : null);
      if (part === 1) {
        this.settlePlaces();
        this.arrange();
      }
    });
  }

  private animate(ms: number, step: (part: number) => void) {
    // From the first frame, as drawing the house for the first time takes a while.
    let start = -1;
    const tick = (now: number) => {
      if (start < 0) start = now;
      const part = Math.min(1, Math.max(0, now - start) / ms);
      step(part);
      if (part < 1) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private settlePlaces() {
    this.places.set(new Map(this.placed().map((d) => [d.id, d.at as HousePoint])));
    this.dress();
  }

  /** Lets the devices glide to where they are now. */
  private follow() {
    const from = this.places();
    const to = this.placed();
    const still = to.every((d) => {
      const old = from.get(d.id);
      return !old || (old.x === d.at?.x && old.y === d.at?.y);
    });
    // While the house itself moves, the devices are set right when it is there.
    if (still || this.calm || this.motion()) {
      if (!this.motion()) this.settlePlaces();
      else this.dress();
      this.arrange();
      this.draw();
      return;
    }
    cancelAnimationFrame(this.frame);
    this.animate(MOVE_MS, (part) => {
      const near = ease(part);
      this.places.set(
        new Map(
          to.map((d) => {
            const at = d.at as HousePoint;
            const old = from.get(d.id) ?? at;
            return [d.id, { x: old.x + (at.x - old.x) * near, y: old.y + (at.y - old.y) * near }];
          }),
        ),
      );
      this.dress();
      if (part === 1) this.arrange();
      this.draw();
    });
  }

  /** Lights the picked device's room. */
  private dress() {
    const picked = this.pickedDevice();
    this.scene?.pickRoom(this.floors().findIndex((f) => f.id === picked?.floorId), picked?.roomId ?? null);
  }

  /** Gives every name a place that covers no other. */
  private arrange() {
    const { width, height } = this.space();
    if (!width || !this.target().scale) return;
    this.offsets.set(new Map());
    const shown = this.shown();
    const rooms = this.names().map((n) => (n.floor ? { x: n.x, y: n.y, width: n.text.length * 8.5, height: 18 } : { x: n.x - n.text.length * 3.5, y: n.y - 9, width: n.text.length * 7, height: 18 }));
    const boxes = placeLabels(shown.map((d) => ({ x: d.x, y: d.y, foot: d.foot, width: d.box.width })), { width, height }, rooms);
    this.offsets.set(new Map(shown.map((d, i) => [d.id, { x: boxes[i].x - d.x, y: boxes[i].y - d.y }])));
  }

  protected show(floor: number | null) {
    this.chosen.set(floor);
    // The buttons go before the picked device, so it is let go when it is on another floor.
    const id = this.pickedId();
    if (id && this.only() !== floor) this.picked.emit(id);
  }

  protected grab(event: PointerEvent) {
    if (event.isPrimary && event.button === 0) this.held = { id: event.pointerId, x: event.clientX, y: event.clientY, angle: this.angle(), moved: false };
  }

  protected drag(event: PointerEvent) {
    const held = this.held;
    if (!held || held.id !== event.pointerId) return;
    const [x, y] = [event.clientX - held.x, event.clientY - held.y];
    if (!held.moved) {
      if (Math.hypot(x, y) < TAP) return;
      held.moved = true;
      // From here on it is a turn, so the button it began on gets no click.
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      this.startTurning();
    }
    this.turnTo(held.angle.turn + x * DRAG, held.angle.tilt + y * DRAG);
  }

  protected release(event: PointerEvent) {
    if (this.held?.id !== event.pointerId) return;
    if (this.held.moved) this.stopTurning();
    this.held = null;
  }

  protected turnByKey(event: KeyboardEvent) {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? [0, 0];
    if (!x && !y) return;
    event.preventDefault();
    this.startTurning();
    this.turnTo(this.angle().turn + x * KEY, this.angle().tilt + y * KEY);
    this.stopTurning();
  }

  private startTurning() {
    this.touched = true;
    if (this.motion()) {
      cancelAnimationFrame(this.frame);
      this.motion.set(null);
      this.settlePlaces();
      if (this.held) this.held.angle = this.angle();
    }
    this.turning.set(true);
  }

  private turnTo(turn: number, tilt: number) {
    this.angle.set({ turn, tilt: Math.min(HIGHEST, Math.max(LOWEST, tilt)) });
  }

  private stopTurning() {
    this.turning.set(false);
    this.arrange();
  }

  private colors(): HouseColors {
    // Custom properties come back as they were written, so a probe has the browser work them out.
    const probe = document.createElement('i');
    this.host.append(probe);
    const read = (color: string) => {
      probe.style.color = color;
      return getComputedStyle(probe).color;
    };
    const dark = getComputedStyle(this.host).colorScheme === 'dark';
    const colors = {
      wall: read('var(--model-wall)'),
      floors: {
        boards: read('var(--floor-boards)'),
        herringbone: read('var(--floor-herringbone)'),
        tiles: read('var(--floor-tiles)'),
        stone: read('var(--floor-stone)'),
        checkered: read('var(--floor-checkered)'),
        carpet: read('var(--floor-carpet)'),
        concrete: read('var(--floor-concrete)'),
        deck: read('var(--floor-deck)'),
        grass: read('var(--floor-grass)'),
        paving: read('var(--floor-paving)'),
      },
      picked: read('var(--model-picked)'),
      slab: read('var(--model-slab)'),
      dark,
    };
    probe.remove();
    return colors;
  }
}
