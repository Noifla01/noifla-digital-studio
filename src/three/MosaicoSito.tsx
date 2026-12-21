// Guscio della scena della home. Al primo disegno non c'è: si carica quando il browser è libero
// (isola Astro client:idle), e solo se WebGL c'è e il movimento non è ridotto.
// Altrimenti resta l'immagine ferma della scena vera, messa dalla pagina sotto la tela.
import { lazy, Suspense, useEffect, useState } from 'react';

const Scena = lazy(() => import('./ScenaSito'));

function webglDisponibile() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export default function MosaicoSito() {
  const [via, setVia] = useState(false);
  useEffect(() => {
    const fermo = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (fermo || !webglDisponibile()) {
      document.documentElement.classList.add('scena-ferma');
      return;
    }
    document.documentElement.classList.add('scena-3d');
    setVia(true);
  }, []);
  return via ? (
    <Suspense fallback={null}>
      <Scena />
    </Suspense>
  ) : null;
}
