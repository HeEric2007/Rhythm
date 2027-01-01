import type { Party } from './party.ts';

export interface Env {
  DB: D1Database;
  PARTY: DurableObjectNamespace<Party>;
  SIGNUPS: RateLimit;
  WRITES: RateLimit;
}
