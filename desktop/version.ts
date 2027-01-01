const parts = (version: string): number[] => version.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);

/** Whether release `a` comes after version `b`. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
