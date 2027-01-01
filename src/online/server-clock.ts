/** Tells the time of the server on this device's performance.now(). */
export class ServerClock {
  private best = Infinity;
  /** Server time minus local time. */
  private offset = 0;

  /** Forget the quality of what is known, so that the next measurement counts whatever it is. */
  renew(): void {
    this.best = Infinity;
  }

  /**
   * The server's clock showed `server` somewhere between the two local times. The shorter the way there and back,
   * the less it can have been delayed on one side only, so the quickest answer wins.
   */
  add(sent: number, server: number, received: number): void {
    const trip = received - sent;
    if (trip < 0 || trip >= this.best) return;
    this.best = trip;
    this.offset = server - (sent + received) / 2;
  }

  /** Half of the quickest way there and back: the most the clock can be wrong. */
  get errorMs(): number {
    return this.best / 2;
  }

  toLocal(server: number): number {
    return server - this.offset;
  }
}
