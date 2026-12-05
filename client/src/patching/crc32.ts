const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32Uint32(data: Uint8Array, length = data.length): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function formatCrc32(val: number): string {
  return (val >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function readU32LE(data: Uint8Array, offset: number): number {
  return (
    (data[offset] |
      (data[offset + 1] << 8) |
      (data[offset + 2] << 16) |
      (data[offset + 3] << 24)) >>>
    0
  );
}

export class PatchError extends Error {
  code: 'CHECKSUM_MISMATCH' | 'INVALID_PATCH' | 'UNSUPPORTED_FEATURE';
  expectedCrc?: string;
  actualCrc?: string;

  constructor(
    code: 'CHECKSUM_MISMATCH' | 'INVALID_PATCH' | 'UNSUPPORTED_FEATURE',
    message: string,
    expectedCrc?: string,
    actualCrc?: string,
  ) {
    super(message);
    this.name = 'PatchError';
    this.code = code;
    this.expectedCrc = expectedCrc;
    this.actualCrc = actualCrc;
  }
}
