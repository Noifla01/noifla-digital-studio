// Stato condiviso tra la pagina (lo scroll) e la scena 3D, che arriva dopo in un pezzo a parte.
// obiettivo: a che punto del viaggio dovrebbero essere le tessere
//   0 = muro al buio (prima schermata) · 1 = pagina della trattoria · 2 = griglia dei passaggi · 3 = un solo punto d'oro
// visibile: almeno una sezione «notte» è sullo schermo (sotto la calce la scena non si disegna)
export const stato = {
  obiettivo: 0,
  visibile: true,
  /** passaggio della sezione 03 che si sta leggendo (0-3), -1 fuori dalla sezione */
  passo: -1,
  /** la scena, quando è pronta, mette qui la funzione che le chiede un nuovo fotogramma */
  ridisegna: () => {},
};
