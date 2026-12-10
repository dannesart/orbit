// Assistant connections, end to end against Orbit's BUILT outputs (both are needed first):
//   npx nuxt build && NITRO_PRESET=netlify npx nuxt build && npm run test:assistant
// (The Netlify build writes .netlify/ and dist/; the Node build writes .output/.)
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  test: { include: ['test/assistant-integration/**/*.test.ts'], hookTimeout: 180_000, testTimeout: 60_000, fileParallelism: false },
})
