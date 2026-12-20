// Il mosaico al buio: tessere di smalto e d'oro, irregolari come quelle vere, con le fughe scure in mezzo.
// Il cursore (o il dito) è una lampada radente: l'oro vicino si accende una tessera alla volta.
// Colori e misure arrivano da src/tokens/tokens.json, lo stesso file del CSS.
import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import tokens from '../tokens/tokens.json';

const VERT = /* glsl */ `
  attribute vec3 aColore;
  attribute float aOro;
  varying vec3 vNormale;
  varying vec3 vPos;
  varying vec3 vColore;
  varying float vOro;
  void main() {
    vec4 mondo = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vPos = mondo.xyz;
    vNormale = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    vColore = aColore;
    vOro = aOro;
    gl_Position = projectionMatrix * viewMatrix * mondo;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uLuce;
  uniform vec3 uOcchio;
  uniform vec3 uOro;
  varying vec3 vNormale;
  varying vec3 vPos;
  varying vec3 vColore;
  varying float vOro;
  void main() {
    vec3 N = normalize(vNormale);
    vec3 L = uLuce - vPos;
    float d = length(L);
    L /= d;
    vec3 V = normalize(uOcchio - vPos);
    vec3 H = normalize(L + V);
    // la lampada illumina da vicino: oltre un paio di tessere il mosaico torna al buio
    float att = 1.0 / (1.0 + 0.32 * d * d);
    float lamb = max(dot(N, L), 0.0);
    float nh = max(dot(N, H), 0.0);
    // smalto: vetro colorato con un po' di luce propria e un riflesso morbido
    vec3 smalto = vColore * (0.07 + 1.9 * lamb * att) + vec3(0.85, 0.9, 1.0) * pow(nh, 60.0) * 0.55 * att;
    // foglia d'oro: quasi spenta al buio, riflesso forte e caldo quando la lampada la prende di taglio
    float sp = pow(nh, 90.0);
    float attS = att * att;
    vec3 oro = uOro * (0.035 + 0.45 * lamb * att) + uOro * sp * 7.0 * attS + vec3(1.0, 0.93, 0.78) * pow(sp, 3.0) * 2.5 * attS;
    gl_FragColor = vec4(mix(smalto, oro, vOro), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// variazioni fisse (stesse a ogni visita): misura, rotazione, inclinazione, quali sono d'oro
function generatore(seme: number) {
  let s = seme;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

function Tessere() {
  const { viewport, camera, gl, invalidate } = useThree();
  const mesh = useRef<THREE.InstancedMesh>(null);
  const luce = useRef(new THREE.Vector3(-2.2, 0.9, 1.1));
  const mira = useRef(new THREE.Vector2(0, 0));
  const fermo = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  // tessere piccole: il riquadro ne mostra circa 13 in altezza, le colonne seguono la larghezza
  const righe = 15;
  const LATO = viewport.height / (righe - 2);
  const colonne = Math.ceil(viewport.width / LATO) + 2;
  const quante = righe * colonne;

  const geometria = useMemo(() => new RoundedBoxGeometry(1, 1, 0.32, 2, 0.07), []);
  const materiale = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uLuce: { value: luce.current },
          uOcchio: { value: camera.position },
          uOro: { value: new THREE.Color(tokens.colore.oro.hex) },
        },
      }),
    [camera],
  );

  useEffect(() => {
    const m = mesh.current;
    if (!m) return;
    const caso = generatore(1500);
    const tinte = tokens.smalto.tinte.map((h) => new THREE.Color(h));
    const colori = new Float32Array(quante * 3);
    const oro = new Float32Array(quante);
    const o = new THREE.Object3D();
    let i = 0;
    for (let r = 0; r < righe; r++) {
      for (let c = 0; c < colonne; c++) {
        const isOro = caso() < 0.09 ? 1 : 0;
        const inclina = isOro ? 0.38 : 0.07;
        const s = 0.84 + (caso() - 0.5) * 0.1;
        o.position.set(
          (c - (colonne - 1) / 2) * LATO * 1.02 + (caso() - 0.5) * 0.08,
          (r - (righe - 1) / 2) * LATO * 1.02 + (caso() - 0.5) * 0.08,
          (caso() - 0.5) * 0.12 * LATO,
        );
        o.rotation.set((caso() - 0.5) * inclina, (caso() - 0.5) * inclina, (caso() - 0.5) * 0.12);
        o.scale.set(LATO * s * (1 + (caso() - 0.5) * 0.1), LATO * s * (1 + (caso() - 0.5) * 0.1), LATO);
        o.updateMatrix();
        m.setMatrixAt(i, o.matrix);
        tinte[Math.floor(caso() * tinte.length)].toArray(colori, i * 3);
        oro[i] = isOro;
        i++;
      }
    }
    m.instanceMatrix.needsUpdate = true;
    geometria.setAttribute('aColore', new THREE.InstancedBufferAttribute(colori, 3));
    geometria.setAttribute('aOro', new THREE.InstancedBufferAttribute(oro, 1));
    invalidate();
  }, [quante, righe, colonne, LATO, geometria, invalidate]);

  // la lampada segue il mouse o il dito; la camera la segue piano (lerp 0.05), mai con movimento ridotto
  useEffect(() => {
    const el = gl.domElement;
    const piano = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    const raggio = new THREE.Raycaster();
    const punto = new THREE.Vector3();
    const muovi = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      raggio.setFromCamera(ndc, camera);
      if (raggio.ray.intersectPlane(piano, punto)) luce.current.set(punto.x, punto.y, 1.1);
      mira.current.set(ndc.x, ndc.y);
      invalidate();
    };
    el.addEventListener('pointermove', muovi);
    el.addEventListener('pointerdown', muovi);
    return () => {
      el.removeEventListener('pointermove', muovi);
      el.removeEventListener('pointerdown', muovi);
    };
  }, [gl, camera, invalidate]);

  useFrame((state) => {
    if (fermo) return;
    const cam = state.camera;
    const tx = mira.current.x * 0.6;
    const ty = mira.current.y * 0.4;
    cam.position.x += (tx - cam.position.x) * tokens.scena.lerpCamera;
    cam.position.y += (ty - cam.position.y) * tokens.scena.lerpCamera;
    cam.lookAt(0, 0, 0);
    if (Math.abs(tx - cam.position.x) > 0.001 || Math.abs(ty - cam.position.y) > 0.001) state.invalidate();
  });

  return <instancedMesh ref={mesh} args={[geometria, materiale, quante]} key={quante} frustumCulled={false} />;
}

export default function ScenaMosaico() {
  const mobile = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  return (
    <Canvas
      frameloop="demand"
      dpr={[1, mobile ? tokens.scena.dprMassimoMobile : tokens.scena.dprMassimo]}
      camera={{ position: [0, 0, 13], fov: 34 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0, touchAction: 'pan-y' }}
      fallback={<p className="mosaico-luce__senza">Questo browser non mostra la grafica 3D: il resto della pagina funziona lo stesso.</p>}
    >
      <Tessere />
    </Canvas>
  );
}
