import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, output, signal } from '@angular/core';
import { HouseFloor } from '@homey-dash/api-client';
import { TranslatePipe } from '@homey-dash/i18n';
import { LucideDynamicIcon } from '@lucide/angular';
import { FoundDevice } from './find-data';
import { fitFloors, LABEL_HEIGHT, placeLabels, roomNameSpot } from './map-layout';

/** How far around a dot a device may be that too few receivers hear to place, in metres. */
const NEAR = 1.2;
/** About how wide a letter of a name is, in pixels, and what comes beside it on a label. */
const LETTER = 8;
const LABEL_SIDES = 46;
const LABEL_MAX = 180;

/**
 * The house from above (ADR-0018): every floor at one scale with its rooms, and each device as a dot where it is with its name
 * beside it. A dashed ring says a device is only known to be near there. The picked device stands out, with its room; one
 * that is out of sight shows only when picked, where it was last.
 */
@Component({
  selector: 'hd-house-map',
  imports: [LucideDynamicIcon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hd-house', '[class.is-stacked]': 'fit().stacked', '[class.has-picked]': '!!pickedId()' },
  template: `
    @for (floor of drawn(); track floor.id) {
      <section class="hd-house__floor" [style.width.px]="floor.width" [style.margin-top.px]="floor.top" [attr.aria-label]="floor.name">
        <h3 class="hd-house__floor-name" data-no-translate>{{ floor.name }}</h3>
        <div class="hd-house__plan" [style.height.px]="floor.height">
          <svg class="hd-house__rooms" [attr.viewBox]="floor.viewBox" aria-hidden="true">
            @for (room of floor.rooms; track room.id) {
              <polygon class="hd-house__wall" [attr.points]="room.points" />
            }
            @for (room of floor.rooms; track room.id) {
              <polygon class="hd-house__room" [class.is-picked]="room.picked" [attr.points]="room.points" />
            }
          </svg>
          @for (room of floor.rooms; track room.id) {
            @if (room.named) {
              <span class="hd-house__room-name" [style.left.px]="room.nameX" [style.top.px]="room.nameY" data-no-translate>{{ room.name }}</span>
            }
          }
          <svg class="hd-house__lines" aria-hidden="true">
            @for (device of floor.devices; track device.id) {
              @if (device.leader; as line) {
                <line [class.is-picked]="device.id === pickedId()" [attr.x1]="device.x" [attr.y1]="device.y" [attr.x2]="line.x" [attr.y2]="line.y" />
              }
            }
          </svg>
          @for (device of floor.devices; track device.id) {
            @if (device.approximate) {
              <span class="hd-house__near" [class.is-picked]="device.id === pickedId()" [style.left.px]="device.x" [style.top.px]="device.y" [style.width.px]="near()" [style.height.px]="near()"></span>
            }
            <span class="hd-house__dot" [class.is-picked]="device.id === pickedId()" [class.is-gone]="!device.present" [style.left.px]="device.x" [style.top.px]="device.y"></span>
          }
          @for (device of floor.devices; track device.id) {
            <button
              type="button"
              class="hd-house__device"
              [class.is-picked]="device.id === pickedId()"
              [class.is-gone]="!device.present"
              [style.left.px]="device.box.x"
              [style.top.px]="device.box.y"
              [style.width.px]="device.box.width"
              [attr.aria-pressed]="device.id === pickedId()"
              [attr.aria-label]="device.label + ', ' + device.place"
              data-no-translate
              (click)="picked.emit(device.id)"
            >
              <svg [lucideIcon]="device.icon" aria-hidden="true" />
              <span>{{ device.label }}</span>
            </button>
          }
        </div>
      </section>
    } @empty {
      <p class="hd-house__empty">{{ 'No floor plan yet. Draw your floors and rooms in ESPresense Companion.' | t }}</p>
    }
  `,
})
export class HouseMap {
  readonly floors = input.required<HouseFloor[]>();
  readonly devices = input.required<FoundDevice[]>();
  readonly pickedId = input<string | null>(null);
  readonly picked = output<string>();

  private readonly room = signal({ width: 0, height: 0 });
  protected readonly fit = computed(() => fitFloors(this.floors(), this.room().width, this.room().height));
  protected readonly near = computed(() => NEAR * 2 * this.fit().scale);

  // Names and walls don't move, so only a new size or plan works them out again.
  private readonly plans = computed(() => {
    const { scale, stacked } = this.fit();
    if (!scale) return [];
    const top = Math.min(...this.floors().map((f) => f.y));
    return this.floors().map((floor) => ({
      floor,
      width: floor.width * scale,
      height: floor.height * scale,
      top: stacked ? 0 : (floor.y - top) * scale,
      rooms: floor.rooms.map((room) => {
        const spot = roomNameSpot(room.points);
        return {
          id: room.id,
          name: room.name,
          points: room.points.map((p) => `${p.x},${p.y}`).join(' '),
          nameX: (spot.x - floor.x) * scale,
          nameY: (spot.y - floor.y) * scale,
          nameWidth: room.name.length * 7,
          named: room.name.length * 7 <= spot.width * scale + 4,
        };
      }),
    }));
  });

  protected readonly drawn = computed(() => {
    const { scale } = this.fit();
    const picked = this.devices().find((d) => d.id === this.pickedId());
    return this.plans().map(({ floor, width, height, top, rooms }) => {
      const here = this.devices()
        .filter((d) => d.at && d.floorId === floor.id && (d.present || d === picked))
        .map((d) => ({
          ...d,
          x: ((d.at?.x ?? 0) - floor.x) * scale,
          y: ((d.at?.y ?? 0) - floor.y) * scale,
          width: Math.min(LABEL_MAX, width, d.label.length * LETTER + LABEL_SIDES),
        }));
      const boxes = placeLabels(here, { width, height }, rooms.filter((r) => r.named).map((r) => ({ x: r.nameX - r.nameWidth / 2, y: r.nameY - 9, width: r.nameWidth, height: 18 })));
      return {
        id: floor.id,
        name: floor.name,
        width,
        height,
        top,
        viewBox: `${floor.x} ${floor.y} ${floor.width} ${floor.height}`,
        rooms: rooms.map((r) => ({ ...r, picked: picked?.floorId === floor.id && picked.roomId === r.id })),
        devices: here.map((d, i) => {
          const box = boxes[i];
          const end = { x: Math.min(Math.max(d.x, box.x), box.x + box.width), y: Math.min(Math.max(d.y, box.y), box.y + LABEL_HEIGHT) };
          return { ...d, box, leader: Math.hypot(end.x - d.x, end.y - d.y) > 18 ? end : null };
        }),
      };
    });
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    // Absent in tests, which have no layout either.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => this.room.set({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(host);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}
