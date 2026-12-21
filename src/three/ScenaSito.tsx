// La scena di tutta la home: una sola tela fissa dietro alle sezioni «notte».
// Le tessere fanno un viaggio legato allo scroll (stato.obiettivo, da 0 a 3):
//   0 muro al buio → 1 compongono la pagina della trattoria, sopra la bozza vera della sezione 01
//   → 2 si allontanano nella griglia dei quattro passaggi → 3 si raccolgono in un'unica tessera d'oro, il punto di «noifla.».
// Le posizioni di ogni tappa sono calcolate una volta; il passaggio da una all'altra lo fa la scheda video.
// Colori e misure da src/tokens/tokens.json, lo stesso file del CSS.
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import tokens from '../tokens/tokens.json';
import { stato } from './stato';

const VERT = /* glsl */ `
  uniform float uProg;
  uniform vec4 uPagina;      // angolo in alto a sinistra (x, y) e misura di una cella, colonne
  uniform vec3 uPunto;       // centro della tessera finale e suo lato
  uniform float uLatoA;
  uniform vec3 uCornice;     // centro della scena del passaggio (x, y) e misura di una cella del tappeto
  // attributi accorpati a quattro a quattro: molte schede video ne accettano al massimo 16 in tutto
  attribute vec4 aA;         // muro (x, y, z) + rotazione x
  attribute vec4 aB;         // colonna, riga, dentro la pagina (1/0), oro nella pagina (1/0)
  attribute vec4 aBFuori;    // posto fuori dalla pagina (x, y, z) + tessera finale (1/0)
  attribute vec4 aC;         // griglia dei passaggi (x, y, z) + rotazione y
  attribute vec4 aVar;       // misura, ritardo, blocco della griglia (0-3), oro (1/0)
  attribute vec4 aColore;    // tinta di smalto + rotazione z
  attribute vec3 aColoreB;
  varying vec3 vNormale;
  varying vec3 vPos;
  varying vec3 vColore;
  varying float vOro;
  varying float vPagina;
  varying float vPunto;
  varying float vBlocco;

  mat3 ruota(vec3 r) {
    float cx = cos(r.x), sx = sin(r.x), cy = cos(r.y), sy = sin(r.y), cz = cos(r.z), sz = sin(r.z);
    mat3 X = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
    mat3 Y = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
    mat3 Z = mat3(cz, sz, 0.0, -sz, cz, 0.0, 0.0, 0.0, 1.0);
    return Z * Y * X;
  }
  // stessa curva della camera nel brief: cubic-bezier(.65,0,.35,1), qui come easeInOutCubic
  float curva(float t) { return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0; }

  void main() {
    vec3 aRot = vec3(aA.w, aC.w, aColore.w);
    float aOro = aVar.w;
    float aScelta = aBFuori.w;
    float misura = aVar.x;
    vec3 pA = aA.xyz;        float lA = uLatoA * misura;
    vec3 pB = aBFuori.xyz;   float lB = uLatoA * misura * 0.8;
    if (aB.z > 0.5) {
      pB = vec3(uPagina.x + (aB.x + 0.5) * uPagina.z, uPagina.y - (aB.y + 0.5) * uPagina.z, 0.0);
      lB = uPagina.z * 0.9 * (0.96 + misura * 0.04);
    }
    vec3 pC = vec3(uCornice.xy + aC.xy * uCornice.z, aC.z);
    float lC = uCornice.z * 0.9 * (0.96 + misura * 0.04);
    vec3 pD = vec3(uPunto.xy, 0.4);
    float lD = aScelta > 0.5 ? uPunto.z : 0.0;

    float p = clamp(uProg, 0.0, 3.0);
    float tappa = min(floor(p), 2.0);
    float t = p - tappa;
    float tt = curva(clamp((t - aVar.y * 0.35) / 0.65, 0.0, 1.0));
    vec3 da = pA; vec3 a = pB; float lda = lA; float la = lB;
    float pagina = aB.z * tt;
    if (tappa > 1.5) { da = pC; a = pD; lda = lC; la = lD; pagina = 0.0; }
    else if (tappa > 0.5) { da = pB; a = pC; lda = lB; la = lC; pagina = aB.z * (1.0 - tt); }
    vec3 pos = mix(da, a, tt);
    float volo = sin(tt * 3.14159);
    pos.z += volo * (0.8 + aVar.y * 1.6);
    float lato = mix(lda, la, tt);
    // in volo le tessere girano un po'; posate nella pagina stanno dritte come in un muro vero
    vec3 rot = aRot * (1.0 + volo * 5.0) * (1.0 - pagina * 0.85);
    mat3 R = ruota(rot);
    vec4 mondo = modelMatrix * vec4(R * (position * lato) + pos, 1.0);
    vPos = mondo.xyz;
    vNormale = normalize(mat3(modelMatrix) * (R * normal));
    vColore = mix(aColore.rgb, aColoreB, pagina);
    vOro = mix(aOro, aB.w, pagina);
    vPagina = pagina;
    vPunto = aScelta * (tappa > 1.5 ? tt : 0.0);
    vBlocco = aVar.z;
    gl_Position = projectionMatrix * viewMatrix * mondo;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uLuce;
  uniform vec3 uOcchio;
  uniform vec3 uOro;
  uniform vec4 uVelo;        // riquadro dei testi della prima schermata: sinistra, alto, destra, basso
  uniform float uVeloForza;
  uniform float uPasso;      // passaggio della sezione 03 che si sta leggendo (-1 nessuno)
  uniform float uGriglia;    // quanto le tessere sono nella griglia dei passaggi
  varying vec3 vNormale;
  varying vec3 vPos;
  varying vec3 vColore;
  varying float vOro;
  varying float vPagina;
  varying float vPunto;
  varying float vBlocco;
  void main() {
    vec3 N = normalize(vNormale);
    vec3 L = uLuce - vPos;
    float d = length(L);
    L /= d;
    vec3 V = normalize(uOcchio - vPos);
    vec3 H = normalize(L + V);
    float att = 1.0 / (1.0 + 0.32 * d * d);
    float lamb = max(dot(N, L), 0.0);
    float nh = max(dot(N, H), 0.0);
    // sotto ai testi della prima schermata la lampada si abbassa: il testo non perde mai contrasto
    float fuori = max(max(uVelo.x - vPos.x, vPos.x - uVelo.z), max(vPos.y - uVelo.y, uVelo.w - vPos.y));
    float velo = (1.0 - smoothstep(0.0, 0.7, fuori)) * uVeloForza;
    float luce = mix(1.0, 0.2, velo);
    float lucido = 1.0 - 0.96 * velo;
    float acceso = (abs(vBlocco - uPasso) < 0.5 ? 0.14 : 0.0) * uGriglia;
    // nella pagina composta le tessere sono illuminate piano, come la carta: si legge la forma della pagina
    float ambiente = mix(0.07 + acceso, 0.62, vPagina);
    vec3 smalto = vColore * (ambiente + 1.9 * lamb * att * luce * (1.0 - vPagina * 0.75))
      + vec3(0.85, 0.9, 1.0) * pow(nh, 60.0) * 0.55 * att * lucido;
    float sp = pow(nh, 90.0);
    float attS = att * att * lucido;
    vec3 oro = uOro * (0.035 + vPagina * 0.4 + 0.45 * lamb * att * luce) + uOro * sp * 7.0 * attS
      + vec3(1.0, 0.93, 0.78) * pow(sp, 3.0) * 2.5 * attS;
    vec3 c = mix(smalto, oro, vOro);
    // il punto finale: la foglia d'oro accesa da sola, come il punto del logo
    c = mix(c, uOro * 1.15 + vec3(1.0, 0.93, 0.78) * sp * 1.5, vPunto);
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function generatore(seme: number) {
  let s = seme;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

const tinta = (h: string) => new THREE.Color(h);

/** riquadro di un elemento della pagina, in coordinate del mondo sul piano z = 0.
 *  sw e sh sono le misure della tela (fissa in alto, alta quanto lo schermo più grande: niente salti con la barra del telefono) */
function riquadro(el: Element | null, W: number, H: number, sw: number, sh: number) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = (px: number) => (px / sw - 0.5) * W;
  const y = (py: number) => (0.5 - py / sh) * H;
  return { sinistra: x(r.left), destra: x(r.right), alto: y(r.top), basso: y(r.bottom), largo: (r.width / sw) * W, alto2: (r.height / sh) * H };
}

/** la pagina della trattoria disegnata a tessere: che ruolo ha ogni cella */
function ruoloCella(r: number, c: number, colonne: number, righe: number) {
  const ultima = colonne - 2;
  if (c === 0 || c === colonne - 1 || r === 0 || r === righe - 1) return 'fondo';
  if (r >= 1 && r <= 2 && c >= 1 && c <= Math.min(9, ultima - 4)) return 'testo';
  if (r >= 1 && r <= 2 && c >= ultima - 1 && c <= ultima) return 'oro';
  if (r === 4) return 'filetto';
  if (r >= 6 && r <= 7 && c >= 1 && c <= Math.round(colonne * 0.6)) return 'testo';
  const inizio = Math.max(10, Math.round(righe * 0.3));
  const passo = Math.max(2, Math.floor((righe - 7 - inizio) / 4));
  for (let k = 0; k < 4; k++) {
    const r0 = inizio + k * passo;
    if (r === r0) {
      const nuovo = k === 1;
      if (c >= 1 && c <= Math.round(colonne * (0.42 + ((k * 7) % 3) * 0.06))) return nuovo ? 'nuovo' : 'testo';
      if (c >= ultima - 3 && c <= ultima) return nuovo ? 'nuovo' : 'testo';
    }
    if (passo >= 3 && r === r0 + Math.floor(passo / 2) + (passo > 3 ? 1 : 0) && c >= 1 && c <= ultima) return 'filetto';
  }
  if (r >= righe - 5 && r <= righe - 3 && c >= 1 && c <= Math.round(colonne * 0.55)) return 'bottone';
  return 'fondo';
}

function Tessere({ quante, mobile }: { quante: number; mobile: boolean }) {
  const { camera, size, invalidate } = useThree();
  const mesh = useRef<THREE.InstancedMesh>(null);
  const luce = useRef(new THREE.Vector3(-2.2, 0.9, 1.1));
  const mira = useRef(new THREE.Vector2(0, 0));
  const prog = useRef(0);
  const eraNascosta = useRef(false);
  const cornice = useRef({ colC: 60, rigC: 45 });
  const fermo = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  // misura del mondo visibile sul piano z = 0 (camera a 13, campo verticale di 34°)
  const persp = camera as THREE.PerspectiveCamera;
  const H = 2 * Math.tan(THREE.MathUtils.degToRad(persp.fov / 2)) * 13;
  const W = H * (size.width / size.height);
  const colonnePagina = mobile ? 16 : 22;

  const geometria = useMemo(() => new RoundedBoxGeometry(1, 1, 0.32, mobile ? 1 : 2, 0.08), [mobile]);
  const materiale = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uProg: { value: 0 },
          uPagina: { value: new THREE.Vector4(0, 0, 0.2, colonnePagina) },
          uPunto: { value: new THREE.Vector3(0, 0, 0.3) },
          uLatoA: { value: 0.2 },
          uCornice: { value: new THREE.Vector3(0, -50, 0.1) },
          uLuce: { value: luce.current },
          uOcchio: { value: camera.position },
          uOro: { value: tinta(tokens.colore.oro.hex) },
          uVelo: { value: new THREE.Vector4(0, 0, 0, 0) },
          uVeloForza: { value: 1 },
          uPasso: { value: -1 },
          uGriglia: { value: 0 },
        },
      }),
    [camera, colonnePagina],
  );

  // le quattro tappe del viaggio: posizioni, colori e ritardi, calcolati per la misura dello schermo
  useEffect(() => {
    const caso = generatore(1500);
    const tinte = tokens.smalto.tinte.map(tinta);
    const ruoli: Record<string, THREE.Color[]> = {
      fondo: [tinta(tokens.colore['calce-50'].hex), tinta(tokens.colore['calce-100'].hex)],
      testo: [tinta(tokens.colore.inchiostro.hex)],
      bottone: [tinta(tokens.colore.inchiostro.hex)],
      filetto: [tinta(tokens.colore['calce-300'].hex)],
      oro: [tinta(tokens.colore.oro.hex)],
      nuovo: [tinta(tokens.colore.oro.hex)],
    };

    // tappa 0: il muro riempie lo schermo con le tessere che ci sono
    let lato = Math.sqrt((W * H) / quante);
    let col = 0;
    let rig = 0;
    for (;;) {
      col = Math.ceil(W / (lato * 1.02)) + 1;
      rig = Math.ceil(H / (lato * 1.02)) + 1;
      if (col * rig <= quante) break;
      lato *= 1.015;
    }
    // tappa 1: la pagina ha celle quadrate; la sua misura vera arriva a ogni fotogramma dalla bozza
    const bozza = riquadro(document.querySelector('[data-pagina]'), W, H, size.width, size.height);
    const righePagina = bozza ? Math.max(12, Math.floor((bozza.alto2 / bozza.largo) * colonnePagina)) : 30;
    const celle = colonnePagina * righePagina;
    // tappa 2: un tappeto fitto dietro la scena del passaggio, appena più grande: intorno si vede una cornice di mosaico.
    // I quattro quarti della cornice sono i quattro passaggi, in senso orario: si accende quello che stai leggendo.
    const scenaC = riquadro(document.querySelector('[data-scena]'), W, H, size.width, size.height);
    const aspettoC = scenaC && scenaC.alto2 > 0 ? scenaC.largo / scenaC.alto2 : 1.35;
    const colC = Math.max(10, Math.floor(Math.sqrt(quante * aspettoC)));
    const rigC = Math.max(8, Math.floor(quante / colC));
    cornice.current = { colC, rigC };

    const A = new Float32Array(quante * 3);
    const B = new Float32Array(quante * 4);
    const BF = new Float32Array(quante * 3);
    const C = new Float32Array(quante * 3);
    const ROT = new Float32Array(quante * 3);
    const VAR = new Float32Array(quante * 3);
    const COL = new Float32Array(quante * 3);
    const COLB = new Float32Array(quante * 3);
    const ORO = new Float32Array(quante);
    const SCELTA = new Float32Array(quante);

    // quali tessere vanno nella pagina: un ordine sparso, sempre lo stesso
    const ordine = Array.from({ length: quante }, (_, i) => i).sort(() => caso() - 0.5);
    const cellaDi = new Int32Array(quante).fill(-1);
    for (let k = 0; k < Math.min(celle, quante); k++) cellaDi[ordine[k]] = k;
    let scelta = -1;

    for (let i = 0; i < quante; i++) {
      const isOro = caso() < 0.09 ? 1 : 0;
      if (isOro && scelta < 0) scelta = i;
      const inclina = isOro ? 0.38 : 0.07;
      // muro
      if (i < col * rig) {
        const c = i % col;
        const r = Math.floor(i / col);
        A.set([(c - (col - 1) / 2) * lato * 1.02 + (caso() - 0.5) * lato * 0.08, (r - (rig - 1) / 2) * lato * 1.02 + (caso() - 0.5) * lato * 0.08, (caso() - 0.5) * 0.12 * lato], i * 3);
      } else {
        A.set([(caso() - 0.5) * W * 1.4, (caso() - 0.5) * H * 1.4, -18 - caso() * 10], i * 3);
      }
      // pagina
      const k = cellaDi[i];
      if (k >= 0) {
        const c = k % colonnePagina;
        const r = Math.floor(k / colonnePagina);
        const ruolo = ruoloCella(r, c, colonnePagina, righePagina);
        B.set([c, r, 1, ruolo === 'oro' || ruolo === 'nuovo' ? 1 : 0], i * 4);
        const scelte = ruoli[ruolo];
        scelte[Math.floor(caso() * scelte.length)].toArray(COLB, i * 3);
      } else {
        B.set([0, 0, 0, isOro], i * 4);
        tinte[i % tinte.length].toArray(COLB, i * 3);
      }
      BF.set([A[i * 3] * 1.7, A[i * 3 + 1] * 1.7, -9 - caso() * 14], i * 3);
      // griglia dei passaggi: 2×2 a destra su computer, in colonna e più lontana sul telefono
      let blocco = -5;
      if (i < colC * rigC) {
        const c = i % colC;
        const r = Math.floor(i / colC);
        C.set([c - (colC - 1) / 2, (rigC - 1) / 2 - r, (caso() - 0.5) * 0.1], i * 3);
        const destra = c >= colC / 2;
        blocco = r < rigC / 2 ? (destra ? 1 : 0) : destra ? 2 : 3;
      } else {
        C.set([(caso() - 0.5) * colC * 2, (caso() - 0.5) * rigC * 2, -20 - caso() * 10], i * 3);
      }
      ROT.set([(caso() - 0.5) * inclina, (caso() - 0.5) * inclina, (caso() - 0.5) * 0.12], i * 3);
      VAR.set([0.84 + (caso() - 0.5) * 0.1, caso(), blocco], i * 3);
      tinte[Math.floor(caso() * tinte.length)].toArray(COL, i * 3);
      ORO[i] = isOro;
    }
    if (scelta >= 0) SCELTA[scelta] = 1;

    const g = geometria;
    const metti = (nome: string, dati: Float32Array, n: number) => g.setAttribute(nome, new THREE.InstancedBufferAttribute(dati, n));
    // tre valori + un quarto preso da un altro elenco, nello stesso attributo
    const unisci = (tre: Float32Array, quarto: (i: number) => number) => {
      const out = new Float32Array(quante * 4);
      for (let i = 0; i < quante; i++) out.set([tre[i * 3], tre[i * 3 + 1], tre[i * 3 + 2], quarto(i)], i * 4);
      return out;
    };
    metti('aA', unisci(A, (i) => ROT[i * 3]), 4);
    metti('aB', B, 4);
    metti('aBFuori', unisci(BF, (i) => SCELTA[i]), 4);
    metti('aC', unisci(C, (i) => ROT[i * 3 + 1]), 4);
    metti('aVar', unisci(VAR, (i) => ORO[i]), 4);
    metti('aColore', unisci(COL, (i) => ROT[i * 3 + 2]), 4);
    metti('aColoreB', COLB, 3);
    ['aRot', 'aOro', 'aScelta'].forEach((n) => g.deleteAttribute(n));
    materiale.uniforms.uLatoA.value = lato;
    if (mesh.current) mesh.current.count = quante;
    invalidate();
  }, [quante, mobile, W, H, colonnePagina, geometria, materiale, invalidate, size]);

  // la lampada: mouse, dito o, sul telefono, l'inclinazione
  useEffect(() => {
    const piano = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const raggio = new THREE.Raycaster();
    const punto = new THREE.Vector3();
    const verso = (cx: number, cy: number) => {
      const ndc = new THREE.Vector2((cx / size.width) * 2 - 1, -(cy / size.height) * 2 + 1);
      raggio.setFromCamera(ndc, camera);
      if (raggio.ray.intersectPlane(piano, punto)) luce.current.set(punto.x, punto.y, 1.1);
      mira.current.copy(ndc);
      stato.ridisegna();
    };
    const muovi = (e: PointerEvent) => verso(e.clientX, e.clientY);
    const inclina = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      const x = THREE.MathUtils.clamp(e.gamma / 35, -1, 1);
      const y = THREE.MathUtils.clamp((e.beta - 45) / 30, -1, 1);
      verso(((x + 1) / 2) * size.width, ((y + 1) / 2) * size.height);
    };
    addEventListener('pointermove', muovi, { passive: true });
    addEventListener('pointerdown', muovi, { passive: true });
    addEventListener('deviceorientation', inclina, { passive: true });
    return () => {
      removeEventListener('pointermove', muovi);
      removeEventListener('pointerdown', muovi);
      removeEventListener('deviceorientation', inclina);
    };
  }, [camera, size]);

  // la pagina chiede un fotogramma solo quando serve (scroll, luce, cambio di passaggio)
  useEffect(() => {
    stato.ridisegna = () => {
      if (stato.visibile) invalidate();
      else eraNascosta.current = true;
    };
    addEventListener('scroll', stato.ridisegna, { passive: true });
    return () => {
      removeEventListener('scroll', stato.ridisegna);
      stato.ridisegna = () => {};
    };
  }, [invalidate]);

  useFrame((s, dt) => {
    const u = materiale.uniforms;
    // sotto la calce le tessere non si vedono: al ritorno sono già dove devono essere
    if (eraNascosta.current) {
      prog.current = stato.obiettivo;
      eraNascosta.current = false;
    }
    const distanza = stato.obiettivo - prog.current;
    prog.current += distanza * (fermo ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) * 2.6));
    u.uProg.value = prog.current;

    const elBozza = document.querySelector<HTMLElement>('[data-pagina]');
    const bozza = riquadro(elBozza, W, H, size.width, size.height);
    if (bozza) u.uPagina.value.set(bozza.sinistra, bozza.alto, bozza.largo / colonnePagina, colonnePagina);
    // la bozza vera (testo leggibile) compare solo quando le tessere l'hanno composta
    elBozza?.style.setProperty('--comparsa', THREE.MathUtils.clamp(1 - Math.abs(prog.current - 1) * 5, 0, 1).toFixed(3));
    const punto = riquadro(document.querySelector('[data-punto]'), W, H, size.width, size.height);
    if (punto) u.uPunto.value.set((punto.sinistra + punto.destra) / 2, (punto.alto + punto.basso) / 2, punto.largo);
    const velo = riquadro(document.querySelector('[data-velo]'), W, H, size.width, size.height);
    if (velo) u.uVelo.value.set(velo.sinistra, velo.alto, velo.destra, velo.basso);
    u.uVeloForza.value = THREE.MathUtils.clamp(1 - prog.current * 2, 0, 1);
    const scena = riquadro(document.querySelector('[data-scena].is-attiva') ?? document.querySelector('[data-scena]'), W, H, size.width, size.height);
    if (scena) {
      const { colC, rigC } = cornice.current;
      const cella = Math.min(scena.largo / (colC - 6), scena.alto2 / (rigC - 6));
      u.uCornice.value.set((scena.sinistra + scena.destra) / 2, (scena.alto + scena.basso) / 2, cella);
    }
    u.uPasso.value = stato.passo;
    u.uGriglia.value = THREE.MathUtils.clamp(1 - Math.abs(prog.current - 2) * 2, 0, 1);

    // la camera segue il mouse solo nella prima schermata; quando la pagina si compone sta ferma e dritta
    const libera = fermo ? 0 : THREE.MathUtils.clamp(1 - prog.current * 2, 0, 1);
    const cam = s.camera;
    const tx = mira.current.x * 0.5 * libera;
    const ty = mira.current.y * 0.3 * libera;
    cam.position.x += (tx - cam.position.x) * tokens.scena.lerpCamera;
    cam.position.y += (ty - cam.position.y) * tokens.scena.lerpCamera;
    cam.lookAt(0, 0, 0);
    const ancora = Math.abs(distanza) > 0.0005 || Math.abs(tx - cam.position.x) > 0.001 || Math.abs(ty - cam.position.y) > 0.001;
    if (ancora && stato.visibile && !document.hidden) s.invalidate();
  });

  return <instancedMesh ref={mesh} args={[geometria, materiale, quante]} frustumCulled={false} />;
}

export default function ScenaSito() {
  const mobile = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches || innerWidth < 768);
  const quante = mobile ? tokens.scena.tessereMobile : tokens.scena.tessere;
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, mobile ? tokens.scena.dprMassimoMobile : tokens.scena.dprMassimo]}
      camera={{ position: [0, 0, 13], fov: 34 }}
      gl={{ antialias: !mobile, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: location.search.includes('cattura') }}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      onCreated={() => document.documentElement.classList.add('scena-pronta')}
    >
      <Tessere quante={quante} mobile={mobile} />
    </Canvas>
  );
}
