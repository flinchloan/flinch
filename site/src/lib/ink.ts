import { still } from './util'
const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
const FRAG = `precision highp float;uniform vec2 r,c;uniform float g,k,t,s;uniform vec3 col;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}
void main(){vec2 u=(gl_FragCoord.xy-c)/min(r.x,r.y);float d=length(u);vec2 dir=u/max(d,.001);
vec2 q=u*1.9+s;float w=fbm(q+1.5*fbm(q*1.3+t*.10));float arms=fbm(dir*1.7+s*2.+vec2(d*.9-t*.12));
float far=length(r/min(r.x,r.y))+.75;float reach=g*far-(.55*w+.75*arms)*smoothstep(0.,.25,g)*(1.05-.35*g);
float a=smoothstep(0.,.007,reach-d);float hole=fbm(u*2.4+s+9.+t*.05);a*=smoothstep(k*1.25-.006,k*1.25+.006,hole+.18);
gl_FragColor=vec4(col*a,a);}`
/** A cloud of ink on a canvas. grow 0..1 spreads it, thin 0..1 tears it apart. */
export class Ink {
  grow = 0; thin = 0; x = 0.5; y = 0.5
  private gl: WebGLRenderingContext | null
  private u: Record<string, WebGLUniformLocation | null> = {}
  private seed = 3 + Math.random() * 40
  private live = false
  private cv: HTMLCanvasElement
  constructor(cv: HTMLCanvasElement) {
    this.cv = cv
    const gl = (this.gl = cv.getContext('webgl', { premultipliedAlpha: true, antialias: false }))
    if (!gl) return
    const pr = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(pr, s) }
    gl.linkProgram(pr); gl.useProgram(pr)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'p'), 2, gl.FLOAT, false, 0, 0)
    for (const k of ['r', 'c', 'g', 'k', 't', 's', 'col']) this.u[k] = gl.getUniformLocation(pr, k)
  }
  reseed() { this.seed = 3 + Math.random() * 40 }
  /** Draw once, and keep drifting while any ink is visible. */
  draw = () => { if (this.live) return; this.live = true; requestAnimationFrame(this.frame) }
  private frame = (t: number) => {
    this.live = false
    const { gl, cv } = this, on = this.grow > 0.001 && this.thin < 0.999
    if (!gl) { cv.style.background = on ? `radial-gradient(circle at ${this.x * 100}% ${this.y * 100}%,#160a22 ${this.grow * 120}%,transparent 0)` : 'none'; return }
    const dpr = Math.min(devicePixelRatio || 1, 1.5), w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr)
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h }
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    if (!on || !w) return
    gl.uniform2f(this.u.r, w, h); gl.uniform2f(this.u.c, this.x * w, (1 - this.y) * h)
    gl.uniform1f(this.u.g, this.grow); gl.uniform1f(this.u.k, this.thin); gl.uniform1f(this.u.t, still ? 0 : t / 1000); gl.uniform1f(this.u.s, this.seed)
    gl.uniform3f(this.u.col, 22 / 255, 10 / 255, 34 / 255); gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (!still && this.grow < 0.98) this.draw()
  }
}
/** Full-page burst from a point: spread, hold, then tear away. */
let busy = false
export function burst(cx: number, cy: number, onCover?: () => void, onDone?: () => void) {
  if (busy) return false
  busy = true
  const cv = document.createElement('canvas'); cv.className = 'burst'; document.body.append(cv)
  const ink = new Ink(cv); ink.x = cx / innerWidth; ink.y = cy / innerHeight
  const end = () => { cv.remove(); busy = false; onDone?.() }
  if (still) { cv.style.background = 'var(--ink)'; onCover?.(); setTimeout(end, 700); return true }
  const t0 = performance.now(), IN = 620, HOLD = 1150, OUT = 900
  let covered = false
  const step = (now: number) => {
    const t = now - t0
    ink.grow = 1 - Math.pow(1 - Math.min(1, t / IN), 3)
    if (t > IN && !covered) { covered = true; onCover?.() }
    ink.thin = t > IN + HOLD ? Math.min(1, (t - IN - HOLD) / OUT) : 0
    ink.draw()
    if (t < IN + HOLD + OUT) requestAnimationFrame(step); else end()
  }
  requestAnimationFrame(step)
  return true
}
