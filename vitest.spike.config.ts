// EXPERIMENTAL (A1.2b spike, never merged): the compatibility suite, against BOTH built outputs.
//   npx nuxt build && NITRO_PRESET=netlify npx nuxt build && npm run test:spike
// (The Netlify build writes .netlify/ and dist/; the Node build writes .output/. Build both.)
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  test: { include: ['test/spike/**/*.test.ts'], hookTimeout: 180_000, testTimeout: 60_000, fileParallelism: false },
})
