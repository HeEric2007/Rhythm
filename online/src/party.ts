import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';
import { Refusal, refusal } from './http.ts';

/** One party: everyone in it is connected to the same object. */
export class Party extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    return refusal(new Refusal('not_found', 'There is no party with this code.'));
  }
}
