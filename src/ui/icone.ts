// Icone disegnate per Noifla: griglia 24, tratto 1,5 px, estremi tronchi e angoli vivi come le tessere.
// Niente emoji, niente loghi di terzi. Le usa Icona.astro; la pagina /design-system le mostra tutte.
export const ICONE = {
  freccia: 'M7 17 17 7M9.5 7H17v7.5',
  avanti: 'M4 12h15M13.5 6.5 19 12l-5.5 5.5',
  giu: 'M6 9.5 12 15.5l6-6',
  chat: 'M4 5h16v11H10l-6 4z',
  mail: 'M3 6h18v12H3zM3 6.5l9 6.5 9-6.5',
  telefono: 'M8 3h8v18H8zM11 17.5h2',
  orologio: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3.5 2',
  posizione: 'M12 21s-6.5-6-6.5-11.5a6.5 6.5 0 0 1 13 0C18.5 15 12 21 12 21zM12 7.25a2.25 2.25 0 1 0 0 4.5 2.25 2.25 0 0 0 0-4.5z',
  calendario: 'M4 6h16v14H4zM4 10h16M8.5 3.5V8M15.5 3.5V8',
  play: 'M8 5.5v13l10-6.5z',
  pausa: 'M8.5 5.5v13M15.5 5.5v13',
  ricomincia: 'M5 12a7 7 0 1 0 2.1-5M5 4.5v3.5h3.5',
  check: 'M5 12.5 9.5 17 19 7.5',
  croce: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  piu: 'M12 5v14M5 12h14',
  meno: 'M5 12h14',
  menu: 'M4 8.5h16M4 15.5h16',
  avviso: 'M12 4 21 20H3zM12 10v4.5M12 16.5V18',
  occhio: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
} as const;

export type NomeIcona = keyof typeof ICONE;
