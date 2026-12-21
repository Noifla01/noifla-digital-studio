// Stato condiviso tra la pagina (lo scroll) e lo sfondo liquido, che parte quando il browser è libero.
// forza: quanto è accesa la luce del liquido (1 nella prima schermata, più bassa sotto i testi lunghi)
// fuoco: dove si raccoglie la luce, in frazioni dello schermo (x da sinistra, y dal basso)
// visibile: falso quando lo sfondo non serve (scheda nascosta): allora non si disegna
export const stato = {
  forza: 1,
  fuoco: [0.8, 0.72] as [number, number],
  visibile: true,
  /** lo sfondo, quando è pronto, mette qui la funzione che gli chiede un nuovo fotogramma */
  ridisegna: () => {},
};
