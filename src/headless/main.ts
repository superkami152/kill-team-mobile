/**
 * Entry point: `pnpm headless` (env KT_HEADLESS_PORT, default 8787; KT_HEADLESS_HOST, default
 * 127.0.0.1 — set 0.0.0.0 to accept LAN/Tailscale clients).
 */
import { createHeadlessServer } from './server.ts';

const port = Number(process.env['KT_HEADLESS_PORT'] ?? 8787);
const host = process.env['KT_HEADLESS_HOST'] ?? '127.0.0.1';
const { server } = createHeadlessServer();
server.listen(port, host, () => {
  console.log(`kill-team headless server on http://${host}:${port}  (GET /health, POST /games)`);
});
