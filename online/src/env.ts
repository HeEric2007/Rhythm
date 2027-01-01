import type { Party } from './party.ts';

export interface Env {
  DB: D1Database;
  PARTY: DurableObjectNamespace<Party>;
  SIGNUPS: RateLimit;
  WRITES: RateLimit;
  /** Where YouTube says what a video is called. */
  OEMBED_URL: string;
  /** Only ever set by the tests: whoever sends it as X-Test-Pass may do a lot at once. */
  TEST_PASS?: string;
}
