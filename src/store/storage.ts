/** localStorage JSON with an in-memory stand-in for private mode and full quotas. */

const memory = new Map<string, string>();

export function readJson(key: string): unknown {
  try {
    const text = memory.get(key) ?? globalThis.localStorage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  const text = JSON.stringify(value);
  try {
    globalThis.localStorage.setItem(key, text);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
}
