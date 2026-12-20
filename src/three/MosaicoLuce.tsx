// Guscio leggero del mosaico 3D: sul server e al primo disegno è solo un riquadro scuro con la sua descrizione.
// three.js e la scena si caricano dopo, quando il riquadro entra nello schermo (isola Astro client:visible).
import { lazy, Suspense, useEffect, useState } from 'react';

const Scena = lazy(() => import('./ScenaMosaico'));

export default function MosaicoLuce({ descrizione }: { descrizione: string }) {
  const [pronto, setPronto] = useState(false);
  useEffect(() => setPronto(true), []);
  return (
    <div className="mosaico-luce" role="img" aria-label={descrizione}>
      {pronto && (
        <Suspense fallback={null}>
          <Scena />
        </Suspense>
      )}
    </div>
  );
}
