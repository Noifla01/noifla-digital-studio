// Sfondo liquido della home: un velo verde acqua che scorre piano sul nero, disegnato in WebGL puro
// (nessuna libreria: pochi KB). La luce si raccoglie dove dice stato.fuoco e si abbassa sotto i testi
// lunghi (stato.forza); il puntatore la fa girare appena, lo scroll la fa salire con la pagina.
// Con movimento ridotto si disegna un solo fotogramma fermo. Senza WebGL resta lo sfondo in CSS.
import tokens from '../tokens/tokens.json';
import { stato } from './stato';

const VERTICI = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAMMENTI = `
precision highp float;
uniform vec2 uRis;
uniform float uT;
uniform vec2 uTopo;
uniform float uTopoF;
uniform float uScorri;
uniform float uForza;
uniform vec2 uFuoco;
uniform vec3 uFondo;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;

float caso(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float rumore(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(caso(i), caso(i + vec2(1.0, 0.0)), u.x), mix(caso(i + vec2(0.0, 1.0)), caso(i + vec2(1.0, 1.0)), u.x), u.y);
}
float strati(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 giro = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 4; i++) {
    v += a * rumore(p);
    p = giro * p;
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRis;
  float asp = uRis.x / uRis.y;
  // misure sul lato lungo: sul telefono in verticale il disegno non si stringe in una striscia
  float lato = max(uRis.x, uRis.y);
  vec2 p = gl_FragCoord.xy / lato * 1.4;
  p.y -= uScorri * 0.3;
  float t = uT * 0.045;

  // il puntatore fa girare il liquido intorno a sé, appena
  vec2 m = uTopo * uRis / lato * 1.4;
  m.y -= uScorri * 0.3;
  vec2 d = p - m;
  float g = exp(-dot(d, d) * 7.0) * uTopoF;
  p += vec2(-d.y, d.x) * g * 0.45;

  // il liquido: rumore che si piega su se stesso due volte
  vec2 q = vec2(strati(p + vec2(0.0, t)), strati(p + vec2(5.2, 1.3) - t));
  vec2 r = vec2(strati(p + 3.4 * q + vec2(1.7, 9.2) + 0.7 * t), strati(p + 3.4 * q + vec2(8.3, 2.8) - 0.6 * t));
  float f = strati(p + 3.0 * r);

  // il rumore sta quasi tutto tra 0,3 e 0,66 (mediana 0,45): lo si allarga da 0 a 1,
  // così un quarto è fondo, metà è corpo verde e solo le pieghe più alte diventano creste chiare
  float fn = smoothstep(0.3, 0.66, f);
  vec3 col = mix(uC0, uC1, smoothstep(0.0, 0.6, fn));
  col = mix(col, uC2, smoothstep(0.45, 0.88, fn) * (0.7 + 0.3 * smoothstep(0.35, 0.65, r.x)));
  // le creste: fili chiari dove il liquido si piega; tenuti bassi perché sopra ci passa il testo
  float cresta = smoothstep(0.82, 1.0, fn) * smoothstep(0.3, 0.6, r.y);
  col = mix(col, uC3, cresta * 0.45);
  // il lucido: la superficie ha una pendenza, e dove guarda verso la luce brilla come acqua
  float e = 0.02;
  float fx = strati(p + 3.0 * r + vec2(e, 0.0));
  float fy = strati(p + 3.0 * r + vec2(0.0, e));
  vec3 n = normalize(vec3((f - fx) / e, (f - fy) / e, 1.6));
  float lucido = pow(max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 14.0);
  col += uC3 * lucido * 0.22 * smoothstep(0.35, 0.8, fn);

  // la luce si raccoglie intorno al fuoco; lontano resta il fondo, così i testi si leggono
  vec2 fd = vec2((uv.x - uFuoco.x) * asp, uv.y - uFuoco.y);
  float pozza = exp(-dot(fd, fd) * 1.7);
  float luce = clamp(uForza * (0.12 + 0.9 * pozza), 0.0, 1.0);
  col = mix(uFondo, col, luce);
  col += uC3 * g * 0.05 * uForza;

  // un granello di rumore toglie le scalette ai passaggi di colore
  col += (caso(gl_FragCoord.xy + fract(uT)) - 0.5) / 128.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as const;
};

export interface Liquido {
  distruggi: () => void;
}

// riquadro: il liquido sta in un riquadro della pagina (la prova di /design-system), non dietro tutto lo schermo
export function avviaLiquido(tela: HTMLCanvasElement, opz: { fermo: boolean; mobile: boolean; riquadro?: boolean }): Liquido | null {
  const gl = tela.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const shader = (tipo: number, src: string) => {
    const s = gl.createShader(tipo)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  };
  let prog: WebGLProgram;
  try {
    prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERTICI));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAMMENTI));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'programma');
  } catch {
    return null;
  }
  gl.useProgram(prog);

  // un solo triangolo che copre lo schermo
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const u = (n: string) => gl.getUniformLocation(prog, n);
  const U = {
    ris: u('uRis'), t: u('uT'), topo: u('uTopo'), topoF: u('uTopoF'), scorri: u('uScorri'),
    forza: u('uForza'), fuoco: u('uFuoco'),
  };
  const [c0, c1, c2, c3] = tokens.liquido.tinte.map(rgb);
  gl.uniform3fv(u('uFondo'), rgb(tokens.colore['fondo-950'].hex));
  gl.uniform3fv(u('uC0'), c0);
  gl.uniform3fv(u('uC1'), c1);
  gl.uniform3fv(u('uC2'), c2);
  gl.uniform3fv(u('uC3'), c3);

  // il liquido è morbido: si disegna a mezza risoluzione (meno ancora sul telefono) e il browser lo allarga
  const scala = opz.mobile ? tokens.scena.risoluzioneMobile : tokens.scena.risoluzione;
  const misura = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(tela.clientWidth * dpr * scala));
    const h = Math.max(1, Math.round(tela.clientHeight * dpr * scala));
    if (tela.width !== w || tela.height !== h) {
      tela.width = w;
      tela.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(U.ris, w, h);
  };

  // valori di adesso, che inseguono quelli voluti: niente scatti quando cambia sezione
  const lerp = tokens.scena.lerp;
  const ora = { forza: stato.forza, fx: stato.fuoco[0], fy: stato.fuoco[1], mx: 0.5, my: 0.5, mf: 0 };
  const topo = { x: 0.5, y: 0.5, f: 0, ultimo: 0 };
  const inclina = { x: 0, y: 0 };

  const muovi = (e: PointerEvent) => {
    if (opz.riquadro) {
      const r = tela.getBoundingClientRect();
      topo.x = (e.clientX - r.left) / Math.max(1, r.width);
      topo.y = 1 - (e.clientY - r.top) / Math.max(1, r.height);
    } else {
      topo.x = e.clientX / innerWidth;
      topo.y = 1 - e.clientY / innerHeight;
    }
    topo.f = 1;
    topo.ultimo = performance.now();
    pronto();
  };
  const gira = (e: DeviceOrientationEvent) => {
    if (e.gamma == null || e.beta == null) return;
    inclina.x = Math.max(-1, Math.min(1, e.gamma / 30)) * 0.12;
    inclina.y = Math.max(-1, Math.min(1, (e.beta - 45) / 30)) * -0.1;
    pronto();
  };
  if (!opz.fermo) {
    addEventListener('pointermove', muovi, { passive: true });
    addEventListener('deviceorientation', gira, { passive: true });
  }

  const inizio = performance.now();
  const passoMinimo = opz.mobile ? 1000 / tokens.scena.fpsMobile - 2 : 0;
  let raf = 0;
  let prima = 0;

  const disegna = (adesso: number) => {
    raf = 0;
    if (!stato.visibile || document.hidden) return;
    if (adesso - prima < passoMinimo) { raf = requestAnimationFrame(disegna); return; }
    prima = adesso;
    misura();
    // il puntatore fermo da un secondo smette piano di girare il liquido
    if (adesso - topo.ultimo > 1000) topo.f = 0;
    const k = opz.fermo ? 1 : lerp;
    ora.forza += (stato.forza - ora.forza) * k;
    ora.fx += (stato.fuoco[0] + inclina.x - ora.fx) * k;
    ora.fy += (stato.fuoco[1] + inclina.y - ora.fy) * k;
    ora.mx += (topo.x - ora.mx) * 0.12;
    ora.my += (topo.y - ora.my) * 0.12;
    ora.mf += (topo.f - ora.mf) * 0.04;
    gl.uniform1f(U.t, opz.fermo ? 40 : (adesso - inizio) / 1000);
    gl.uniform2f(U.topo, ora.mx, ora.my);
    gl.uniform1f(U.topoF, ora.mf);
    gl.uniform1f(U.scorri, opz.fermo || opz.riquadro ? 0 : scrollY / Math.max(1, innerHeight));
    gl.uniform1f(U.forza, ora.forza);
    gl.uniform2f(U.fuoco, ora.fx, ora.fy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // fermo: un fotogramma solo, ridisegnato quando cambia sezione
    if (!opz.fermo) raf = requestAnimationFrame(disegna);
  };
  const pronto = () => { if (!raf) raf = requestAnimationFrame(disegna); };

  stato.ridisegna = pronto;
  const visibilita = () => { if (!document.hidden) pronto(); };
  document.addEventListener('visibilitychange', visibilita);
  const ridimensiona = () => pronto();
  addEventListener('resize', ridimensiona, { passive: true });

  // se la scheda grafica si perde il contesto, torna lo sfondo in CSS
  const perso = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(raf);
    raf = 0;
    document.documentElement.classList.add('scena-ferma');
  };
  tela.addEventListener('webglcontextlost', perso);

  pronto();

  return {
    distruggi() {
      cancelAnimationFrame(raf);
      raf = 0;
      stato.ridisegna = () => {};
      removeEventListener('pointermove', muovi);
      removeEventListener('deviceorientation', gira);
      removeEventListener('resize', ridimensiona);
      document.removeEventListener('visibilitychange', visibilita);
      tela.removeEventListener('webglcontextlost', perso);
    },
  };
}
