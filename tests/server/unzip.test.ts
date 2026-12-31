import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { unzip } from '../../scripts/unzip.ts';

function zip(name: string, text: string, crc = crc32(text)): Buffer {
  const packed = deflateRawSync(text);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(name.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(crc, 16);
  entry.writeUInt32LE(packed.length, 20);
  entry.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + packed.length, 16);
  return Buffer.concat([local, Buffer.from(name), packed, entry, Buffer.from(name), end]);
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rhythm-zip-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('extracts files', async () => {
  await unzip(zip('a/b.txt', 'hello'), dir);
  expect(readFileSync(join(dir, 'a/b.txt'), 'utf8')).toBe('hello');
});
it('refuses damaged files and paths outside the target', async () => {
  await expect(unzip(zip('b.txt', 'hello', 1), dir)).rejects.toThrow('Damaged');
  await expect(unzip(zip('../evil.txt', 'hello'), dir)).rejects.toThrow('Unsafe');
  await expect(unzip(Buffer.from('nope'), dir)).rejects.toThrow('Not a zip');
});
