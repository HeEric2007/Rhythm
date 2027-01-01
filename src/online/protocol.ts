/** What the game and its online server (online/) say to each other. Used by both, so nothing here may need a browser. */

export type OnlineErrorCode = 'bad_request' | 'not_signed_in' | 'not_found' | 'too_fast' | 'too_large' | 'refused' | 'failed';
export interface ErrorReply {
  error: { code: OnlineErrorCode; message: string };
}

/** What a device knows about its player. The secret never goes anywhere but the server. */
export interface Account {
  id: string;
  secret: string;
  name: string;
}
