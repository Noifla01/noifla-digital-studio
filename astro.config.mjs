// Noifla Digital Studio: sito pubblico in Astro (pagine statiche, JavaScript solo dove serve).
// I font arrivano da Fontshare durante la build e vengono serviti dal sito stesso:
// il visitatore non si collega mai a Fontshare (nessuna richiesta a terzi).
import { defineConfig, fontProviders } from 'astro/config';

export default defineConfig({
  site: 'https://noifla-digital-studio.pages.dev',
  // /design-system → dist/design-system.html: Cloudflare toglie ".html", gli indirizzi restano quelli di oggi
  build: { format: 'file' },
  trailingSlash: 'ignore',
  devToolbar: { enabled: false },
  fonts: [
    {
      provider: fontProviders.fontshare(),
      name: 'Zodiak',
      cssVariable: '--font-display',
      weights: [400],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['serif'],
    },
    {
      provider: fontProviders.fontshare(),
      name: 'Switzer',
      cssVariable: '--font-text',
      weights: [400, 500, 600],
      styles: ['normal'],
      subsets: ['latin'],
      fallbacks: ['sans-serif'],
    },
  ],
});
