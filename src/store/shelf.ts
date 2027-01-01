import { getFile, putFile, removeFile } from './files.ts';

/** Keeps the latest `limit` things of a kind. What was put away longest ago goes first. */
export class Shelf {
  private readonly name: string;
  private readonly limit: number;
  /** One at a time, or two would overwrite each other's list. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(name: string, limit: number) {
    this.name = name;
    this.limit = limit;
  }

  /** Also finds what is still being put away. */
  async get(key: string): Promise<unknown> {
    await this.queue;
    return getFile(`${this.name}:${key}`);
  }

  put(key: string, value: unknown): Promise<void> {
    const run = this.queue.then(async () => {
      const keys = (await this.keys()).filter((k) => k !== key);
      keys.push(key);
      const gone = keys.splice(0, Math.max(0, keys.length - this.limit));
      await putFile(`${this.name}:${key}`, value);
      await putFile(this.name, keys);
      for (const old of gone) await removeFile(`${this.name}:${old}`);
    });
    this.queue = run;
    return run;
  }

  remove(key: string): Promise<void> {
    const run = this.queue.then(async () => {
      await putFile(this.name, (await this.keys()).filter((k) => k !== key));
      await removeFile(`${this.name}:${key}`);
    });
    this.queue = run;
    return run;
  }

  /** What is on it, the oldest first. */
  async list(): Promise<string[]> {
    await this.queue;
    return this.keys();
  }

  private async keys(): Promise<string[]> {
    const list = await getFile(this.name);
    return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : [];
  }
}
