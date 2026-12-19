import { handle } from "./app.ts";
import type { Env } from "./gateway.ts";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, { env, db: env.DB, fetch: (...a) => fetch(...a), now: () => Date.now() });
  },
};
