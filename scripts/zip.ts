import { crc32, deflateRawSync } from 'node:zlib';

/** 1 January 2026, so that the same files always make the same archive. */
const DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** A plain zip archive. Names use forward slashes. */
export function zip(files: ReadonlyMap<string, Uint8Array>): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const path = Buffer.from(name);
    const packed = deflateRawSync(content, { level: 9 });
    const info = Buffer.alloc(26);
    info.writeUInt16LE(20, 0);
    info.writeUInt16LE(0x0800, 2); // names are UTF-8
    info.writeUInt16LE(8, 4);
    info.writeUInt16LE(DATE, 8);
    info.writeUInt32LE(crc32(content), 10);
    info.writeUInt32LE(packed.length, 14);
    info.writeUInt32LE(content.length, 18);
    info.writeUInt16LE(path.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), info, path, packed);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    directory.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), info, rest, path);
    offset += 30 + path.length + packed.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
