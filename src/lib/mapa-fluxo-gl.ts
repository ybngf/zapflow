// Camada WebGL própria do mapa (MapLibre CustomLayerInterface).
//
// Desenha, numa chamada de desenho para cada tipo:
//  • arcos 3D (parábola no espaço Mercator, altura proporcional à distância) de
//    cada região de clientes até a unidade, com partículas que correm do cliente
//    para a sede — o dinheiro chegando;
//  • ondas de pulso no chão (venda nova, contato novo, farol da sede).
//
// A largura das linhas é feita no próprio shader, em pixels de tela (cada vértice
// sabe a direção da curva projetando o vizinho), então o arco tem a mesma
// espessura em qualquer zoom e inclinação. O tempo é um uniform: animar não
// mexe em buffer nenhum, só redesenha.
import type * as maplibregl from 'maplibre-gl';

export type Arco = {
  /** [lng, lat] da região dos clientes. */
  de: [number, number];
  /** [lng, lat] da unidade. */
  para: [number, number];
  /** Cor em RGB 0..1. */
  cor: [number, number, number];
  /** Importância 0..1 (mais clientes = arco mais grosso e partículas mais rápidas). */
  peso: number;
};

export type Pulso = {
  lng: number;
  lat: number;
  cor: [number, number, number];
  /** Segundos no relógio da camada (ver `agora()`). */
  inicio: number;
  duracao: number;
  /** Raio final em pixels (pulso na tela). */
  raioPx: number;
  /** Raio final em km no chão: o pulso deita no mapa e acompanha zoom e inclinação. */
  raioKm?: number;
  /** Repete para sempre (farol da sede). */
  loop?: boolean;
};

const SEG = 64;

const VS_ARCO = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform vec2 u_tela;
uniform float u_largura;
in vec2 a_de;
in vec2 a_para;
in float a_t;
in float a_lado;
in vec3 a_cor;
in float a_peso;
in float a_semente;
in float a_altura;
out float v_t;
out float v_lado;
out vec3 v_cor;
out float v_peso;
out float v_semente;

vec4 ponto(float t) {
  vec2 xy = mix(a_de, a_para, t);
  float z = a_altura * 4.0 * t * (1.0 - t);
  return u_matrix * vec4(xy, z, 1.0);
}

void main() {
  vec4 p = ponto(a_t);
  vec4 frente = ponto(min(a_t + 0.01, 1.0));
  vec4 tras = ponto(max(a_t - 0.01, 0.0));
  vec2 dir = (frente.xy / frente.w - tras.xy / tras.w) * u_tela;
  dir = length(dir) > 1e-5 ? normalize(dir) : vec2(1.0, 0.0);
  vec2 normal = vec2(-dir.y, dir.x);
  float largura = u_largura * (0.7 + a_peso * 1.6);
  p.xy += normal * a_lado * largura / u_tela * p.w;
  gl_Position = p;
  v_t = a_t;
  v_lado = a_lado;
  v_cor = a_cor;
  v_peso = a_peso;
  v_semente = a_semente;
}`;

const FS_ARCO = `#version 300 es
precision highp float;
uniform float u_tempo;
uniform float u_revelar;
uniform float u_base;
uniform float u_animar;
in float v_t;
in float v_lado;
in vec3 v_cor;
in float v_peso;
in float v_semente;
out vec4 cor;

void main() {
  if (v_t > u_revelar) discard;
  float miolo = 1.0 - abs(v_lado);
  float suave = smoothstep(0.0, 1.0, miolo);
  float brilho = 0.0;
  if (u_animar > 0.5) {
    float vel = 0.16 + 0.22 * v_peso + 0.06 * v_semente;
    for (int i = 0; i < 3; i++) {
      float fase = fract(u_tempo * vel + v_semente * 7.31 + float(i) / 3.0);
      float d = v_t - fase;
      // cabeça afiada na frente, cauda longa atrás
      brilho += d < 0.0 ? exp(d * 26.0) : exp(-d * 260.0);
    }
  } else {
    brilho = 0.35;
  }
  float pontas = smoothstep(0.0, 0.03, v_t) * smoothstep(1.0, 0.97, v_t);
  // frente da revelação acende enquanto o arco se desenha
  float frente = u_revelar < 1.0 ? exp(-(u_revelar - v_t) * 40.0) : 0.0;
  float a = (u_base * suave + (brilho + frente) * 0.95 * pow(miolo, 1.6)) * pontas;
  vec3 c = mix(v_cor, vec3(1.0), clamp((brilho + frente) * 0.45 * miolo, 0.0, 0.8));
  cor = vec4(c * a, a);
}`;

const VS_PULSO = `#version 300 es
precision highp float;
uniform mat4 u_matrix;
uniform vec2 u_tela;
uniform float u_tempo;
in vec2 a_centro;
in vec2 a_canto;
in vec3 a_cor;
in float a_inicio;
in float a_duracao;
in float a_raio;
in float a_loop;
in float a_mundo;
out vec2 v_canto;
out vec3 v_cor;
out float v_prog;

void main() {
  float bruto = (u_tempo - a_inicio) / a_duracao;
  float prog = a_loop > 0.5 ? fract(max(bruto, 0.0)) : bruto;
  float cresce = 0.15 + 0.85 * (1.0 - pow(1.0 - clamp(prog, 0.0, 1.0), 3.0));
  vec4 p;
  if (a_mundo > 0.0) {
    // No chão: o anel é um círculo de verdade no mapa (km → unidades Mercator).
    p = u_matrix * vec4(a_centro + a_canto * a_mundo * cresce, 0.0, 1.0);
  } else {
    p = u_matrix * vec4(a_centro, 0.0, 1.0);
    p.xy += a_canto * a_raio * cresce / u_tela * p.w;
  }
  gl_Position = p;
  v_canto = a_canto;
  v_cor = a_cor;
  v_prog = bruto < 0.0 ? -1.0 : prog;
}`;

const FS_PULSO = `#version 300 es
precision highp float;
in vec2 v_canto;
in vec3 v_cor;
in float v_prog;
out vec4 cor;

void main() {
  if (v_prog < 0.0 || v_prog > 1.0) discard;
  float d = length(v_canto);
  if (d > 1.0) discard;
  // Anel fino; o miolo é só um véu.
  // Espessura constante na tela (~2 px), seja qual for o zoom.
  float px = fwidth(d);
  float anel = 1.0 - smoothstep(px * 0.6, px * 1.8, abs(d - (1.0 - px * 2.0)));
  float miolo = smoothstep(0.2, 0.98, d) * 0.06;
  float vida = pow(1.0 - v_prog, 1.6) * 0.75;
  float a = (anel + miolo) * vida;
  cor = vec4(v_cor * a, a);
}`;

function compilar(gl: WebGL2RenderingContext, vs: string, fs: string) {
  const sh = (tipo: number, src: string) => {
    const s = gl.createShader(tipo)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`[mapa-gl] shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`[mapa-gl] link: ${gl.getProgramInfoLog(p)}`);
  return p;
}

/** Mercator 0..1 (o mesmo espaço que a matriz da camada espera). */
function merc(lng: number, lat: number): [number, number] {
  const x = (lng + 180) / 360;
  const s = Math.sin((lat * Math.PI) / 180);
  const y = 0.5 - (0.25 * Math.log((1 + s) / (1 - s))) / Math.PI;
  return [x, y];
}

type Prog = { prog: WebGLProgram; vao: WebGLVertexArrayObject; vbo: WebGLBuffer; ibo: WebGLBuffer; n: number; u: Record<string, WebGLUniformLocation | null> };

export class CamadaFluxo implements maplibregl.CustomLayerInterface {
  readonly id: string;
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private arcoGl: Prog | null = null;
  private pulsoGl: Prog | null = null;
  private arcos: Arco[] = [];
  private pulsos: Pulso[] = [];
  private sujoArcos = true;
  private sujoPulsos = true;
  private t0 = performance.now();
  private revelarDe = -1;
  private revelarDur = 1.8;
  private raf = 0;
  private parado = false;

  /** Mostra os arcos (o fluxo) — os pulsos aparecem sempre. */
  arcosVisiveis = true;
  /** Sem animação (prefers-reduced-motion): arcos parados, sem partículas. */
  semMovimento = false;
  /** Brilho aditivo (fica lindo no escuro; no claro, mistura normal). */
  aditivo = true;

  constructor(id: string) {
    this.id = id;
  }

  /** Relógio da camada, em segundos. */
  agora() {
    return (performance.now() - this.t0) / 1000;
  }

  setArcos(arcos: Arco[]) {
    this.arcos = arcos;
    this.sujoArcos = true;
    this.acordar();
  }

  /** Os arcos se desenham do cliente até a sede (abertura de cena). */
  revelar(duracao = 1.8) {
    this.revelarDe = this.agora();
    this.revelarDur = duracao;
    this.acordar();
  }

  setFarois(farois: Omit<Pulso, 'inicio' | 'loop'>[]) {
    const agora = this.agora();
    this.pulsos = [...this.pulsos.filter((p) => !p.loop), ...farois.map((f, i) => ({ ...f, inicio: agora - i * 0.7, loop: true }))];
    this.sujoPulsos = true;
    this.acordar();
  }

  pulsar(p: Omit<Pulso, 'inicio'> & { atraso?: number }) {
    this.pulsos.push({ ...p, inicio: this.agora() + (p.atraso || 0) });
    this.sujoPulsos = true;
    this.acordar();
  }

  /** Para o laço de animação (aba escondida, mapa fora da tela). */
  pausar(sim: boolean) {
    this.parado = sim;
    if (!sim) this.acordar();
  }

  private precisaAnimar() {
    if (this.parado || !this.map) return false;
    if (this.semMovimento) return this.pulsos.some((p) => !p.loop && this.agora() < p.inicio + p.duracao);
    return (this.arcosVisiveis && this.arcos.length > 0) || this.pulsos.length > 0;
  }

  private acordar() {
    if (this.raf || !this.map) return;
    const passo = () => {
      this.raf = 0;
      if (!this.precisaAnimar()) {
        this.map?.triggerRepaint();
        return;
      }
      this.map?.triggerRepaint();
      this.raf = requestAnimationFrame(passo);
    };
    this.raf = requestAnimationFrame(passo);
  }

  onAdd(map: maplibregl.Map, gl: WebGL2RenderingContext) {
    this.map = map;
    this.gl = gl;
    this.arcoGl = this.montarArcos(gl);
    this.pulsoGl = this.montarPulsos(gl);
    this.sujoArcos = true;
    this.sujoPulsos = true;
    this.acordar();
  }

  onRemove(_map: maplibregl.Map, gl: WebGL2RenderingContext) {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const p of [this.arcoGl, this.pulsoGl]) {
      if (!p) continue;
      gl.deleteBuffer(p.vbo);
      gl.deleteBuffer(p.ibo);
      gl.deleteVertexArray(p.vao);
      gl.deleteProgram(p.prog);
    }
    this.arcoGl = null;
    this.pulsoGl = null;
    this.map = null;
    this.gl = null;
  }

  private montarArcos(gl: WebGL2RenderingContext): Prog {
    const prog = compilar(gl, VS_ARCO, FS_ARCO);
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    const ibo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    const passo = 13 * 4;
    const attr = (nome: string, n: number, off: number) => {
      const loc = gl.getAttribLocation(prog, nome);
      if (loc < 0) return;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, passo, off * 4);
    };
    attr('a_de', 2, 0);
    attr('a_para', 2, 2);
    attr('a_t', 1, 4);
    attr('a_lado', 1, 5);
    attr('a_cor', 3, 6);
    attr('a_peso', 1, 9);
    attr('a_semente', 1, 10);
    attr('a_altura', 1, 11);
    gl.bindVertexArray(null);
    const u: Prog['u'] = {};
    for (const k of ['u_matrix', 'u_tela', 'u_largura', 'u_tempo', 'u_revelar', 'u_base', 'u_animar']) u[k] = gl.getUniformLocation(prog, k);
    return { prog, vao, vbo, ibo, n: 0, u };
  }

  private montarPulsos(gl: WebGL2RenderingContext): Prog {
    const prog = compilar(gl, VS_PULSO, FS_PULSO);
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    const ibo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    const passo = 12 * 4;
    const attr = (nome: string, n: number, off: number) => {
      const loc = gl.getAttribLocation(prog, nome);
      if (loc < 0) return;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, passo, off * 4);
    };
    attr('a_centro', 2, 0);
    attr('a_canto', 2, 2);
    attr('a_cor', 3, 4);
    attr('a_inicio', 1, 7);
    attr('a_duracao', 1, 8);
    attr('a_raio', 1, 9);
    attr('a_loop', 1, 10);
    attr('a_mundo', 1, 11);
    gl.bindVertexArray(null);
    const u: Prog['u'] = {};
    for (const k of ['u_matrix', 'u_tela', 'u_tempo']) u[k] = gl.getUniformLocation(prog, k);
    return { prog, vao, vbo, ibo, n: 0, u };
  }

  private subirArcos(gl: WebGL2RenderingContext) {
    const p = this.arcoGl!;
    const verts = new Float32Array(this.arcos.length * (SEG + 1) * 2 * 13);
    const idx = new Uint32Array(this.arcos.length * SEG * 6);
    let v = 0;
    let i = 0;
    this.arcos.forEach((a, k) => {
      const de = merc(a.de[0], a.de[1]);
      const para = merc(a.para[0], a.para[1]);
      const dist = Math.hypot(para[0] - de[0], para[1] - de[1]);
      // Altura do arco em unidades Mercator: proporcional à distância, com piso para arcos curtos.
      const altura = Math.max(dist * 0.42, 0.000012);
      const semente = ((k * 2654435761) % 1000) / 1000;
      const base = (v / 13) | 0;
      for (let s = 0; s <= SEG; s += 1) {
        const t = s / SEG;
        for (const lado of [-1, 1]) {
          verts.set([de[0], de[1], para[0], para[1], t, lado, a.cor[0], a.cor[1], a.cor[2], a.peso, semente, altura, 0], v);
          v += 13;
        }
      }
      for (let s = 0; s < SEG; s += 1) {
        const a0 = base + s * 2;
        idx.set([a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2], i);
        i += 6;
      }
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, p.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    p.n = idx.length;
    this.sujoArcos = false;
  }

  private subirPulsos(gl: WebGL2RenderingContext) {
    const agora = this.agora();
    // Pulsos que já terminaram saem do buffer.
    this.pulsos = this.pulsos.filter((p) => p.loop || agora < p.inicio + p.duracao);
    const p = this.pulsoGl!;
    const verts = new Float32Array(this.pulsos.length * 4 * 12);
    const idx = new Uint32Array(this.pulsos.length * 6);
    this.pulsos.forEach((pu, k) => {
      const c = merc(pu.lng, pu.lat);
      // km → Mercator: a circunferência da Terra é 1 unidade, corrigida pela latitude.
      const mundo = pu.raioKm ? pu.raioKm / (40075 * Math.cos((pu.lat * Math.PI) / 180)) : 0;
      const cantos = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
      cantos.forEach(([x, y], j) => verts.set([c[0], c[1], x, y, pu.cor[0], pu.cor[1], pu.cor[2], pu.inicio, pu.duracao, pu.raioPx, pu.loop ? 1 : 0, mundo], (k * 4 + j) * 12));
      const b = k * 4;
      idx.set([b, b + 1, b + 2, b, b + 2, b + 3], k * 6);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, p.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.DYNAMIC_DRAW);
    p.n = idx.length;
    this.sujoPulsos = false;
  }

  render(gl: WebGL2RenderingContext, args: maplibregl.CustomRenderMethodInput) {
    if (!this.arcoGl || !this.pulsoGl) return;
    const agora = this.agora();
    if (this.sujoArcos) this.subirArcos(gl);
    if (this.sujoPulsos || this.pulsos.some((p) => !p.loop && agora > p.inicio + p.duracao)) this.subirPulsos(gl);
    const matriz = args.defaultProjectionData.mainMatrix as unknown as Float32List;
    const tela: [number, number] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const dpr = window.devicePixelRatio || 1;

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    if (this.aditivo) gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    if (this.arcosVisiveis && this.arcoGl.n) {
      const p = this.arcoGl;
      const revelar = this.revelarDe < 0 ? 1 : Math.min(1, (agora - this.revelarDe) / this.revelarDur);
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.u_matrix, false, matriz);
      gl.uniform2f(p.u.u_tela, tela[0] / 2, tela[1] / 2);
      gl.uniform1f(p.u.u_largura, 1.6 * dpr);
      gl.uniform1f(p.u.u_tempo, this.semMovimento ? 0 : agora);
      gl.uniform1f(p.u.u_revelar, this.semMovimento ? 1 : revelar);
      gl.uniform1f(p.u.u_base, this.aditivo ? 0.22 : 0.5);
      gl.uniform1f(p.u.u_animar, this.semMovimento ? 0 : 1);
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0);
    }
    if (this.pulsoGl.n && !this.semMovimento) {
      const p = this.pulsoGl;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.u_matrix, false, matriz);
      gl.uniform2f(p.u.u_tela, tela[0] / 2 / dpr, tela[1] / 2 / dpr);
      gl.uniform1f(p.u.u_tempo, agora);
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }
}

/** "#22c55e" → [r, g, b] em 0..1. */
export function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
