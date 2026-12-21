// Link WhatsApp e email con il messaggio guidato: stesso numero e stesso testo del sito di oggi (src/content/site.json).
export const linkWhatsApp = (numero: string, testo?: string) =>
  `https://wa.me/${numero}${testo ? `?text=${encodeURIComponent(testo)}` : ''}`;

export const linkEmail = (indirizzo: string, oggetto: string, corpo: string) =>
  `mailto:${indirizzo}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(corpo)}`;
