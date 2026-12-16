import tailwindcss from '@tailwindcss/vite'
import { trustedOriginsFrom } from './server/utils/request-origin'

export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: false },
  devServer: { port: 3100 },
  css: ['~/assets/css/main.css'],
  vite: { plugins: [tailwindcss()] },
  runtimeConfig: {
    // Server-only. Set via NUXT_DATABASE_URL, NUXT_SUPABASE_URL, NUXT_SUPABASE_KEY (see .env.example).
    databaseUrl: '',
    supabaseUrl: '',
    supabaseKey: '',
    // Assistant connections (#49, #50; server/assistant/config.ts). Off unless NUXT_ASSISTANT_CONNECTIONS=on.
    assistantConnections: '',
    // The trusted public origin of this deployment, fixed at build time from Netlify's own deploy
    // settings (production: URL; deploy previews: their own DEPLOY_PRIME_URL), never from a request.
    // NUXT_ASSISTANT_ISSUER overrides it at runtime.
    assistantIssuer: process.env.CONTEXT === 'production' ? (process.env.URL ?? '') : process.env.CONTEXT === 'deploy-preview' ? (process.env.DEPLOY_PRIME_URL ?? '') : '',
    assistantJwks: '',
    assistantCookieKeys: '',
    assistantClientHosts: 'claude.ai',
    // The deployment's own origins, for its API (server/utils/request-origin.ts): fixed at build time
    // from Netlify's own deploy settings, never from a request. NUXT_TRUSTED_ORIGINS overrides them.
    trustedOrigins: trustedOriginsFrom(process.env),
  },
  routeRules: {
    // Invitations and workspaces are personal (addresses, offers, who belongs, membership ids
    // and what you may do to them): never stored by a browser, proxy or CDN, errors included.
    '/api/invitations/**': { headers: { 'cache-control': 'private, no-store' } },
    '/api/workspaces/**': { headers: { 'cache-control': 'private, no-store' } },
    // A person's connected assistants, and the consent page: personal, never stored by anyone.
    '/api/assistant-connections/**': { headers: { 'cache-control': 'private, no-store' } },
    '/connect/**': { headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' } },
    // An invitation's public preview is reached by a link that is effectively a secret: never
    // indexed, and never passed on in a Referer header.
    '/api/invitations/*/preview': { headers: { 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } },
    // The page behind an invitation's link: the same protections for the page itself.
    '/invitations/**': { headers: { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer' } },
  },
  app: {
    head: {
      title: 'Orbit',
      htmlAttrs: { lang: 'en' },
      meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1' }],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        // Inter, self-hosted (app/assets/css/main.css): fetched early so the swap from the fallback is quick.
        { rel: 'preload', href: '/fonts/inter/InterVariable.woff2', as: 'font', type: 'font/woff2', crossorigin: '' },
      ],
    },
  },
})
