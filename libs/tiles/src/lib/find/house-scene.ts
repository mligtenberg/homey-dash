import { HousePoint } from '@homey-dash/api-client';
import { FloorArt, floorArt, Laid } from './floor-art';
import { Flooring, flooringOf } from './flooring';
import { LOW_WALL, PlanFloor } from './house-plan';
import { floorShapes } from './house-shapes';
import { hex, Mesh, Rgb, STRIDE, triangles } from './mesh';
import { Angle, houseMiddle, HouseView, wallRise } from './model-layout';

// Draws the house with WebGL itself. All it needs is triangles with a colour that is already right, and one picture for each
// floor, so there is no library to load and hardly anything for a slow tablet to work out (ADR-0018). Loaded when a map opens.

/** The theme's colours, as CSS colours. */
export interface HouseColors {
  wall: string;
  floors: Record<Flooring, string>;
  picked: string;
  slab: string;
  dark: boolean;
}

/** What furniture and wallpaper are multiplied with in the dark theme. */
const DIM = hex('#8489a0');
/** How far the depth reaches to both sides of the middle, in metres: more than any house. */
const DEPTH = 60;

const VERTEX = `
attribute vec3 place;
attribute vec4 color;
uniform vec4 seen;    // cosine and sine of the turn, then of the tilt
uniform vec4 fit;     // metres to the screen, and where the middle is
uniform vec2 middle;
uniform vec2 lift;    // how high the floor is, and how much of its height this has
uniform vec4 picture; // where on the plan the floor's picture starts, and how large it is
varying vec4 shade;
varying vec2 spot;
void main() {
  float up = (place.y > ${LOW_WALL.toFixed(2)} ? ${LOW_WALL.toFixed(2)} + (place.y - ${LOW_WALL.toFixed(2)}) * lift.y : place.y) + lift.x;
  vec2 at = place.xz - middle;
  float across = at.x * seen.x - at.y * seen.y;
  float near = at.x * seen.y + at.y * seen.x;
  gl_Position = vec4(across * fit.x + fit.z, (up * seen.z - near * seen.w) * fit.y + fit.w, -(near * seen.z + up * seen.w) / ${DEPTH.toFixed(1)}, 1.0);
  shade = color;
  spot = (place.xz - picture.xy) / picture.zw;
}`;
const FRAGMENT = `
precision mediump float;
uniform float opacity;
varying vec4 shade;
void main() { gl_FragColor = vec4(shade.rgb * opacity, opacity); }`;
const PICTURE_FRAGMENT = `
precision mediump float;
uniform float opacity;
uniform sampler2D art;
varying highp vec2 spot;
void main() { gl_FragColor = vec4(texture2D(art, spot).rgb * opacity, opacity); }`;

interface Drawn {
  buffer: WebGLBuffer | null;
  count: number;
}

interface FloorModel {
  shell: Drawn;
  inside: Drawn;
  stairs: Drawn;
  rising: { normal: HousePoint; drawn: Drawn }[];
  ground: Drawn;
  art: FloorArt | null;
  texture: WebGLTexture | null;
}

type Program = { program: WebGLProgram; place: number; color: number; at: Record<string, WebGLUniformLocation | null> };

export class HouseScene {
  private readonly gl: WebGLRenderingContext;
  private readonly plain: Program;
  private readonly pictured: Program;
  private readonly floors: FloorModel[];
  private readonly middle: HousePoint;
  private readonly pickedColor: Rgb;
  private picked: { floor: number; room: string; drawn: Drawn } | null = null;
  private size = { width: 1, height: 1, ratio: 1 };

  constructor(private readonly canvas: HTMLCanvasElement, private readonly plan: PlanFloor[], colors: HouseColors, smooth: boolean) {
    // At its size from the start: making it anew once there is something to draw takes long.
    this.resize(canvas.clientWidth, canvas.clientHeight, Math.min(devicePixelRatio, 1.5));
    const options: WebGLContextAttributes = { alpha: true, antialias: smooth, powerPreference: 'low-power' };
    // The first version has all that is needed, and there are tablets without the second.
    const gl = (canvas.getContext('webgl2', options) ?? canvas.getContext('webgl', options)) as WebGLRenderingContext | null;
    if (!gl) throw new Error('No WebGL');
    this.gl = gl;
    this.plain = this.program(FRAGMENT);
    this.pictured = this.program(PICTURE_FRAGMENT);
    this.middle = houseMiddle(plan.map((p) => p.floor));
    this.pickedColor = rgb(colors.picked);
    const shapeColors = { wall: rgb(colors.wall), slab: rgb(colors.slab), tint: colors.dark ? DIM : ([255, 255, 255] as const) };
    this.floors = plan.map((floor) => {
      const shapes = floorShapes(floor, shapeColors);
      const lawn = (kind: string) => kind === 'garden' || kind === 'lawn';
      const laid: Laid[] = [
        ...floor.areas.map(({ kind, points }): Laid => {
          const flooring = lawn(kind) ? 'grass' : kind === 'garage' ? 'concrete' : kind === 'path' ? 'paving' : 'deck';
          return { points, flooring, color: colors.floors[flooring], covered: kind === 'garage', bays: kind === 'garage' };
        }),
        ...floor.rooms.filter((r) => !floor.wells.has(r.id)).map((r): Laid => ({ points: r.points, flooring: flooringOf(r.name), color: colors.floors[flooringOf(r.name)] })),
      ];
      const art = floorArt(laid, shapes.casters);
      return {
        shell: this.upload(shapes.shell),
        inside: this.upload(shapes.inside),
        stairs: this.upload(shapes.stairs),
        rising: shapes.rising.map(({ normal, mesh }) => ({ normal, drawn: this.upload(mesh) })),
        // Rooms a little above what is around them, as a lawn also goes on under the house.
        ground: this.upload(this.flat(laid.map((l, i) => ({ points: l.points, up: i < floor.areas.length ? -0.006 : 0 })), [255, 255, 255])),
        art,
        texture: art && this.texture(art.canvas),
      };
    });
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
  }

  /** `ratio` is how many pixels are drawn for each of the page's: fewer when the tablet can't keep up. */
  resize(width: number, height: number, ratio: number) {
    this.size = { width, height, ratio };
    const [w, h] = [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** Lights up the room a picked device is in. */
  pickRoom(floor: number, room: string | null) {
    if ((this.picked?.floor ?? -1) === floor && (this.picked?.room ?? null) === room) return;
    if (this.picked) this.gl.deleteBuffer(this.picked.drawn.buffer);
    const points = this.plan[floor]?.rooms.find((r) => r.id === room)?.points;
    this.picked = points && room ? { floor, room, drawn: this.upload(this.flat([{ points, up: 0.012 }], this.pickedColor)) } : null;
  }

  render({ turn, tilt }: Angle, view: HouseView) {
    const { gl } = this;
    const { width, height } = this.size;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (const { program, at } of [this.plain, this.pictured]) {
      gl.useProgram(program);
      gl.uniform4f(at['seen'], Math.cos(turn), Math.sin(turn), Math.cos(tilt), Math.sin(tilt));
      gl.uniform4f(at['fit'], (2 * view.scale) / width, (2 * view.scale) / height, (2 * view.x) / width, (-2 * view.y) / height);
      gl.uniform2f(at['middle'], this.middle.x, this.middle.y);
    }
    // The top first: what it hides is then not worked out at all. What is see-through comes last.
    const order = this.floors.map((_, i) => i).filter((i) => view.floors[i].opacity > 0.01).reverse();
    for (const solid of [true, false]) {
      for (const i of order) {
        const floor = view.floors[i];
        if (floor.opacity > 0.99 !== solid) continue;
        if (solid) gl.disable(gl.BLEND);
        else gl.enable(gl.BLEND);
        this.drawFloor(i, turn, view);
      }
    }
  }

  dispose() {
    // Browsers allow only a few at once, and collect them late.
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private drawFloor(i: number, turn: number, view: HouseView) {
    const { gl, plain, pictured } = this;
    const model = this.floors[i];
    const { up, opacity, closed } = view.floors[i];
    gl.useProgram(plain.program);
    gl.uniform1f(plain.at['opacity'], opacity);
    const draw = (drawn: Drawn, height: number, rise = 1) => {
      gl.uniform2f(plain.at['lift'], height, rise);
      this.draw(plain, drawn);
    };
    if (closed < 0.99) draw(model.inside, up);
    for (const { normal, drawn } of model.rising) {
      const rise = Math.max(closed, wallRise(normal, turn));
      if (rise > 0.01) draw(drawn, up, rise);
    }
    draw(model.shell, up);
    draw(model.stairs, up);
    // The stairs that come up here, when the floor they start on is not there to draw them.
    if (i && view.floors[i - 1].opacity < 0.01) draw(this.floors[i - 1].stairs, up - (this.plan[i].base - this.plan[i - 1].base));
    if (model.art && model.texture) {
      gl.useProgram(pictured.program);
      gl.uniform1f(pictured.at['opacity'], opacity);
      gl.uniform2f(pictured.at['lift'], up, 1);
      gl.uniform4f(pictured.at['picture'], model.art.x, model.art.y, model.art.width, model.art.height);
      gl.bindTexture(gl.TEXTURE_2D, model.texture);
      this.draw(pictured, model.ground);
    }
    if (this.picked?.floor === i) {
      gl.useProgram(plain.program);
      gl.uniform1f(plain.at['opacity'], opacity * 0.6);
      gl.enable(gl.BLEND);
      draw(this.picked.drawn, up);
    }
  }

  private draw({ place, color }: Program, { buffer, count }: Drawn) {
    if (!count) return;
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, 3, gl.FLOAT, false, STRIDE, 0);
    if (color >= 0) {
      gl.enableVertexAttribArray(color);
      gl.vertexAttribPointer(color, 4, gl.UNSIGNED_BYTE, true, STRIDE, 12);
    }
    gl.drawArrays(gl.TRIANGLES, 0, count);
  }

  /** Shapes lying on the floor, in one colour. */
  private flat(shapes: { points: HousePoint[]; up: number }[], color: Rgb): Mesh {
    const mesh = new Mesh();
    for (const { points, up } of shapes) mesh.add({ corners: triangles(points).flatMap((p) => [p.x, up, p.y]), color });
    return mesh;
  }

  private upload(mesh: Mesh): Drawn {
    const { gl } = this;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.data(), gl.STATIC_DRAW);
    return { buffer, count: mesh.count };
  }

  private texture(canvas: HTMLCanvasElement): WebGLTexture | null {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private program(fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('No WebGL');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    // The place is always there, and some chips are slow when the first attribute is not used.
    gl.bindAttribLocation(program, 0, 'place');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'No WebGL');
    const at = Object.fromEntries(['seen', 'fit', 'middle', 'lift', 'picture', 'opacity'].map((name) => [name, gl.getUniformLocation(program, name)]));
    return { program, place: 0, color: gl.getAttribLocation(program, 'color'), at };
  }
}

/** Any CSS colour, also `oklab()`. */
function rgb(color: string): Rgb {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  if (!context) return [128, 128, 128];
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}
