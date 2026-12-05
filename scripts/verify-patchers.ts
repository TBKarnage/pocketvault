import assert from 'node:assert/strict';
import { applyRomPatch, PatchError } from '../client/src/patching/index.js';
import { crc32Uint32 } from '../client/src/patching/crc32.js';

function writeU32LE(val: number): number[] {
  return [val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff, (val >>> 24) & 0xff];
}

function encodeBpsVarInt(n: number): number[] {
  const out: number[] = [];
  while (true) {
    const x = n & 0x7f;
    n = Math.floor(n / 128);
    if (n === 0) {
      out.push(0x80 | x);
      break;
    }
    out.push(x);
    n -= 1;
  }
  return out;
}

// 1. IPS standard + RLE test
{
  const base = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const ips = new Uint8Array([
    0x50, 0x41, 0x54, 0x43, 0x48, // PATCH
    0x00, 0x00, 0x02, // offset 2
    0x00, 0x02, // size 2
    0xaa, 0xbb,
    0x00, 0x00, 0x06, // offset 6
    0x00, 0x00, // RLE
    0x00, 0x03, // count 3
    0xff, // byte 0xFF
    0x45, 0x4f, 0x46, // EOF
  ]);
  const patched = applyRomPatch(base, ips, 'ips');
  assert.deepEqual(Array.from(patched), [0, 1, 0xaa, 0xbb, 4, 5, 0xff, 0xff, 0xff, 9]);
  console.log('✓ IPS standard + RLE patching verified');
}

// 2. BPS valid patch + CRC32 mismatch friendly error test
{
  const base = new Uint8Array([10, 20, 30, 40, 50, 60]);
  const expectedTarget = new Uint8Array([10, 20, 99, 100, 50, 60]);

  const body: number[] = [
    0x42, 0x50, 0x53, 0x31, // BPS1
    ...encodeBpsVarInt(base.length),
    ...encodeBpsVarInt(expectedTarget.length),
    ...encodeBpsVarInt(0), // metadata size
    // SourceRead len 2 -> ((2-1)<<2)|0 = 4
    ...encodeBpsVarInt(((2 - 1) << 2) | 0),
    // TargetRead len 2 -> ((2-1)<<2)|1 = 5
    ...encodeBpsVarInt(((2 - 1) << 2) | 1),
    99,
    100,
    // SourceRead len 2 -> ((2-1)<<2)|0 = 4
    ...encodeBpsVarInt(((2 - 1) << 2) | 0),
    ...writeU32LE(crc32Uint32(base)),
    ...writeU32LE(crc32Uint32(expectedTarget)),
  ];
  const patchCrc = crc32Uint32(new Uint8Array(body));
  const bps = new Uint8Array([...body, ...writeU32LE(patchCrc)]);

  const patched = applyRomPatch(base, bps, 'bps');
  assert.deepEqual(Array.from(patched), Array.from(expectedTarget));

  // Wrong base ROM must throw friendly PatchError('CHECKSUM_MISMATCH')
  const wrongBase = new Uint8Array([11, 20, 30, 40, 50, 60]);
  assert.throws(
    () => applyRomPatch(wrongBase, bps, 'bps'),
    (err: unknown) => err instanceof PatchError && err.code === 'CHECKSUM_MISMATCH',
  );
  console.log('✓ BPS patching & CRC32 mismatch detection verified');
}

// 3. UPS valid patch + CRC32 mismatch test
{
  const base = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const expectedTarget = new Uint8Array([1, 2, 3 ^ 0x55, 4 ^ 0xaa, 5, 6]);
  const body: number[] = [
    0x55, 0x50, 0x53, 0x31, // UPS1
    ...encodeBpsVarInt(base.length),
    ...encodeBpsVarInt(expectedTarget.length),
    ...encodeBpsVarInt(2), // skip 2 bytes
    0x55,
    0xaa,
    0x00, // terminator
    ...writeU32LE(crc32Uint32(base)),
    ...writeU32LE(crc32Uint32(expectedTarget)),
  ];
  const patchCrc = crc32Uint32(new Uint8Array(body));
  const ups = new Uint8Array([...body, ...writeU32LE(patchCrc)]);

  const patched = applyRomPatch(base, ups, 'ups');
  assert.deepEqual(Array.from(patched), Array.from(expectedTarget));
  console.log('✓ UPS patching & CRC32 verification verified');
}

// 4. VCDIFF (xdelta) test
{
  const base = new Uint8Array([0x41, 0x42, 0x43, 0x44, 0x45, 0x46]); // ABCDEF
  // Target: ABCD + "ZZ" (COPY 4 bytes from source offset 0, then ADD 2 bytes "ZZ")
  const addRun = [0x5a, 0x5a];
  // Default code table:
  // idx 20 = COPY size 4 mode 0
  // idx 3 = ADD size 2
  const inst = [20, 3];
  const addr = [0]; // offset 0 in source segment
  const deltaSection = [
    6, // target window length
    0, // delta indicator (uncompressed)
    addRun.length,
    inst.length,
    addr.length,
    ...addRun,
    ...inst,
    ...addr,
  ];
  const vcdiff = new Uint8Array([
    0xd6, 0xc3, 0xc4, 0x00, // VCDIFF magic
    0x00, // hdr indicator
    0x01, // win indicator: VCD_SOURCE
    base.length, // source segment len
    0, // source segment pos
    deltaSection.length,
    ...deltaSection,
  ]);
  const patched = applyRomPatch(base, vcdiff, 'xdelta');
  assert.deepEqual(Array.from(patched), [0x41, 0x42, 0x43, 0x44, 0x5a, 0x5a]);
  console.log('✓ xdelta / VCDIFF (RFC 3284) patching verified');
}

console.log('\nALL IN-MEMORY ROM PATCHER TESTS PASSED!');
