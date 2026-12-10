# Assistant connection spike (A1.2b): experimental, never merged

Experimental compatibility spike for #49 and #50, on `exp/assistant-connection-spike` only.

**Isolation.** The endpoints exist only when all of these hold:

- `ORBIT_ASSISTANT_SPIKE=on`;
- a **loopback** `ORBIT_SPIKE_DATABASE_URL`;
- that database holds the spike's isolation marker;
- keys and an issuer are set.

Otherwise every experimental path answers 404 (see `server/spike/isolation.ts`). The spike never uses Orbit's own database connection. Nothing here can reach the shared hosted database.

## Automated evidence

```sh
npx nuxt build && NITRO_PRESET=netlify npx nuxt build
npm run test:spike
```

The suite exercises the built Node server and the built Netlify function handler, each as two instances behind a load balancer over one disposable database.

## Real client: Claude (manual, Daniel)

**Shortcut, clearly:** the isolated server has no real email sign-in, because that would need the shared Supabase project. On Orbit's consent page you choose a seeded **test account** (Ada or Ben) instead. That tests the OAuth/MCP journey, not Orbit's production sign-in.

1. **Install the tunnel (one-time):** `winget install --id Cloudflare.cloudflared`. This is Cloudflare's official quick tunnel; it needs no account.
2. **Build:** `npx nuxt build`.
3. **Start a session:** `node scripts/spike/claude-session.mjs`. It prints the MCP server URL, `https://<random>.trycloudflare.com/mcp`.
4. **Add the connector:** in Claude (claude.ai → Settings → Connectors → Add custom connector), name it "Orbit spike" and paste that URL. Leave the advanced OAuth fields empty. On the Free plan this uses your one custom connector, so remove it afterwards.
5. **Connect:** Claude opens Orbit's experimental page. Choose a test account, check the client and "Returns to claude.ai", then **Allow**.
6. **Check what was established**, and what you see in Claude:
   - connected, with **no tools** (empty catalogue);
   - in a chat, ask Claude what the Orbit spike connector offers. It should say there are no tools.
   - If Claude refuses an empty connector, stop the session and run it again with `--probe`. One tool appears: "Experimental connection probe". Ask Claude to run it, and it answers "Orbit experimental connection: reachable and authorized."
7. **Revoke:** open `https://<random>.trycloudflare.com/spike/connections` in the same browser and press **Revoke**. Then ask Claude to use the connector again. It should fail and ask you to reconnect.
8. **Clean up:** remove the connector in Claude, then press Ctrl+C in the terminal. The tunnel closes and the database is discarded.

Please report back with:

- which steps worked;
- Claude's exact wording at any failure;
- the terminal lines starting `[assistant-spike]`, which carry no secrets.

**Never share** tokens, cookies or your Claude credentials.
