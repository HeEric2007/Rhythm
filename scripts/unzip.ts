import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);
const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;

export interface ZipEntry {
  /** As it is in the archive: not yet checked. Ends with a slash for a folder. */
  name: string;
  mode: number;
  content: Buffer;
}

/** Reads a plain (not zip64, not encrypted) archive, file by file. There is no zip reader in Node. */
export async function* readZip(archive: Buffer, maxBytes = Infinity): AsyncGenerator<ZipEntry> {
  let end = archive.length - 22;
  while (end >= 0 && archive.readUInt32LE(end) !== END_OF_DIRECTORY) end--;
  if (end < 0) throw new Error('Not a zip archive');

  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  let left = maxBytes;
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(at) !== DIRECTORY_ENTRY) throw new Error('Damaged zip archive');
    const method = archive.readUInt16LE(at + 10);
    const crc = archive.readUInt32LE(at + 16);
    const packedSize = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const skip = archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    const mode = archive.readUInt32LE(at + 38) >>> 16;
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + skip;

    if (name.endsWith('/')) {
      yield { name, mode, content: Buffer.alloc(0) };
      continue;
    }
    if ((mode & 0o170000) === 0o120000) throw new Error(`Unexpected link in archive: ${name}`);
    if (method !== 0 && method !== 8) throw new Error(`Unsupported compression in archive: ${name}`);

    const data = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28);
    const packed = archive.subarray(data, data + packedSize);
    const tooBig = new Error(`The archive is too big when unpacked: ${name}`);
    if (method === 0 && packed.length > left) throw tooBig;
    const content = method === 8 ? await inflate(packed, left < Infinity ? { maxOutputLength: Math.max(1, left) } : {}).catch((e) => { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? tooBig : e; }) : packed;
    left -= content.length;
    if (crc32(content) !== crc) throw new Error(`Damaged file in archive: ${name}`);
    yield { name, mode, content };
  }
}

/** Extracts an archive into a folder. */
export async function unzip(archive: Buffer, target: string): Promise<void> {
  const root = resolve(target);
  for await (const { name, mode, content } of readZip(archive)) {
    const path = resolve(root, name);
    if (path !== root && !path.startsWith(root + sep)) throw new Error(`Unsafe path in archive: ${name}`);
    if (name.endsWith('/')) {
      await mkdir(path, { recursive: true });
      continue;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
    if (mode & 0o111) await chmod(path, 0o755);
  }
}
