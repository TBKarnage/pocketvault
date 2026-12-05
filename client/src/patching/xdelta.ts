import { PatchError } from './crc32';

const VCD_DECOMPRESS = 0x01;
const VCD_CODETABLE = 0x02;
const VCD_APPHEADER = 0x04;

const VCD_SOURCE = 0x01;
const VCD_TARGET = 0x02;
const VCD_ADLER32 = 0x04;

const INST_NOOP = 0;
const INST_ADD = 1;
const INST_RUN = 2;
const INST_COPY = 3;

interface CodeEntry {
  type1: number;
  size1: number;
  mode1: number;
  type2: number;
  size2: number;
  mode2: number;
}

function buildDefaultCodeTable(): CodeEntry[] {
  const table: CodeEntry[] = [];
  // 0: RUN size 0
  table.push({ type1: INST_RUN, size1: 0, mode1: 0, type2: INST_NOOP, size2: 0, mode2: 0 });
  // 1..18: ADD sizes 0..17
  for (let s = 0; s <= 17; s++) {
    table.push({ type1: INST_ADD, size1: s, mode1: 0, type2: INST_NOOP, size2: 0, mode2: 0 });
  }
  // 19..162: COPY modes 0..8, sizes 0, 4..18
  for (let mode = 0; mode <= 8; mode++) {
    table.push({ type1: INST_COPY, size1: 0, mode1: mode, type2: INST_NOOP, size2: 0, mode2: 0 });
    for (let s = 4; s <= 18; s++) {
      table.push({ type1: INST_COPY, size1: s, mode1: mode, type2: INST_NOOP, size2: 0, mode2: 0 });
    }
  }
  // 163..234: ADD(1..4) + COPY(4..6, modes 0..5)
  for (let mode = 0; mode <= 5; mode++) {
    for (let addSz = 1; addSz <= 4; addSz++) {
      for (let cpSz = 4; cpSz <= 6; cpSz++) {
        table.push({
          type1: INST_ADD,
          size1: addSz,
          mode1: 0,
          type2: INST_COPY,
          size2: cpSz,
          mode2: mode,
        });
      }
    }
  }
  // 235..246: ADD(1..4) + COPY(4, modes 6..8)
  for (let mode = 6; mode <= 8; mode++) {
    for (let addSz = 1; addSz <= 4; addSz++) {
      table.push({
        type1: INST_ADD,
        size1: addSz,
        mode1: 0,
        type2: INST_COPY,
        size2: 4,
        mode2: mode,
      });
    }
  }
  // 247..255: COPY(4, modes 0..8) + ADD(1)
  for (let mode = 0; mode <= 8; mode++) {
    table.push({
      type1: INST_COPY,
      size1: 4,
      mode1: mode,
      type2: INST_ADD,
      size2: 1,
      mode2: 0,
    });
  }
  return table;
}

const DEFAULT_CODE_TABLE = buildDefaultCodeTable();

function adler32(data: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

class Reader {
  data: Uint8Array;
  pos: number;
  constructor(data: Uint8Array, pos = 0) {
    this.data = data;
    this.pos = pos;
  }
  readU8(): number {
    if (this.pos >= this.data.length) {
      throw new PatchError('INVALID_PATCH', 'Unexpected end of xdelta/VCDIFF stream.');
    }
    return this.data[this.pos++];
  }
  readVarInt(): number {
    let val = 0;
    while (true) {
      const b = this.readU8();
      val = val * 128 + (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  }
  readBytes(len: number): Uint8Array {
    if (this.pos + len > this.data.length) {
      throw new PatchError('INVALID_PATCH', 'Unexpected end of xdelta/VCDIFF section.');
    }
    const slice = this.data.subarray(this.pos, this.pos + len);
    this.pos += len;
    return slice;
  }
}

/**
 * RFC 3284 VCDIFF (xdelta3) in-memory ROM patch decoder.
 */
export function applyXdeltaPatch(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (patch.length < 5 || patch[0] !== 0xd6 || patch[1] !== 0xc3 || patch[2] !== 0xc4) {
    throw new PatchError('INVALID_PATCH', 'Invalid xdelta/VCDIFF header magic.');
  }

  const r = new Reader(patch, 4);
  const hdrIndicator = r.readU8();

  if (hdrIndicator & VCD_DECOMPRESS) {
    const compId = r.readU8();
    throw new PatchError(
      'UNSUPPORTED_FEATURE',
      `This xdelta patch uses secondary compression (id=${compId}). Please re-create it with "xdelta3 -S none" or use a BPS/IPS patch.`,
    );
  }
  if (hdrIndicator & VCD_CODETABLE) {
    throw new PatchError(
      'UNSUPPORTED_FEATURE',
      'Custom VCDIFF code tables are not supported in browser patching.',
    );
  }
  if (hdrIndicator & VCD_APPHEADER) {
    const appLen = r.readVarInt();
    r.readBytes(appLen);
  }

  const targetChunks: Uint8Array[] = [];
  let totalTargetLen = 0;

  while (r.pos < patch.length) {
    const winIndicator = r.readU8();
    let srcSegLen = 0;
    let srcSegPos = 0;
    let useTargetSeg = false;

    if (winIndicator & VCD_SOURCE) {
      srcSegLen = r.readVarInt();
      srcSegPos = r.readVarInt();
    } else if (winIndicator & VCD_TARGET) {
      srcSegLen = r.readVarInt();
      srcSegPos = r.readVarInt();
      useTargetSeg = true;
    }

    const deltaLen = r.readVarInt();
    const deltaEnd = r.pos + deltaLen;
    const targetWinLen = r.readVarInt();
    const deltaIndicator = r.readU8();

    if (deltaIndicator !== 0) {
      throw new PatchError(
        'UNSUPPORTED_FEATURE',
        'Compressed VCDIFF delta sections are not supported. Export with secondary compression disabled.',
      );
    }

    const addRunLen = r.readVarInt();
    const instLen = r.readVarInt();
    const addrLen = r.readVarInt();

    let expectedAdler: number | null = null;
    if (winIndicator & VCD_ADLER32) {
      const b0 = r.readU8();
      const b1 = r.readU8();
      const b2 = r.readU8();
      const b3 = r.readU8();
      expectedAdler = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    }

    const addRunBuf = r.readBytes(addRunLen);
    const instBuf = r.readBytes(instLen);
    const addrBuf = r.readBytes(addrLen);

    r.pos = deltaEnd;

    // Build unified copy address space (source/target segment + current target window)
    const targetWin = new Uint8Array(targetWinLen);
    let sourceSegment: Uint8Array;
    if (srcSegLen > 0) {
      if (useTargetSeg) {
        const flatTarget = concatChunks(targetChunks, totalTargetLen);
        sourceSegment = flatTarget.subarray(srcSegPos, srcSegPos + srcSegLen);
      } else {
        sourceSegment = source.subarray(srcSegPos, srcSegPos + srcSegLen);
      }
    } else {
      sourceSegment = new Uint8Array(0);
    }

    const nearCache = new Int32Array(4);
    let nextNearSlot = 0;
    const sameCache = new Int32Array(3 * 256);

    const updateCache = (addr: number) => {
      nearCache[nextNearSlot] = addr;
      nextNearSlot = (nextNearSlot + 1) & 3;
      sameCache[addr % (3 * 256)] = addr;
    };

    const instReader = new Reader(instBuf);
    const addrReader = new Reader(addrBuf);
    let addRunPos = 0;
    let outPos = 0;

    const decodeAddr = (here: number, mode: number): number => {
      let addr = 0;
      if (mode === 0) {
        addr = addrReader.readVarInt();
      } else if (mode === 1) {
        addr = here - addrReader.readVarInt();
      } else if (mode >= 2 && mode <= 5) {
        addr = nearCache[mode - 2] + addrReader.readVarInt();
      } else {
        const m = mode - 6;
        addr = sameCache[m * 256 + addrReader.readU8()];
      }
      updateCache(addr);
      return addr;
    };

    const execInst = (type: number, rawSize: number, mode: number) => {
      if (type === INST_NOOP) return;
      const size = rawSize === 0 ? instReader.readVarInt() : rawSize;
      if (type === INST_ADD) {
        targetWin.set(addRunBuf.subarray(addRunPos, addRunPos + size), outPos);
        addRunPos += size;
        outPos += size;
      } else if (type === INST_RUN) {
        const val = addRunBuf[addRunPos++];
        targetWin.fill(val, outPos, outPos + size);
        outPos += size;
      } else if (type === INST_COPY) {
        const here = srcSegLen + outPos;
        const addr = decodeAddr(here, mode);
        for (let i = 0; i < size; i++) {
          const idx = addr + i;
          if (idx < srcSegLen) {
            targetWin[outPos++] = sourceSegment[idx] ?? 0;
          } else {
            targetWin[outPos++] = targetWin[idx - srcSegLen] ?? 0;
          }
        }
      }
    };

    while (instReader.pos < instBuf.length) {
      const codeIdx = instReader.readU8();
      const entry = DEFAULT_CODE_TABLE[codeIdx];
      execInst(entry.type1, entry.size1, entry.mode1);
      execInst(entry.type2, entry.size2, entry.mode2);
    }

    if (expectedAdler !== null) {
      const actualAdler = adler32(targetWin);
      if (actualAdler !== expectedAdler) {
        throw new PatchError(
          'CHECKSUM_MISMATCH',
          'Base ROM mismatch! The xdelta patch target window Adler-32 checksum failed. Please verify you are using the exact base ROM revision expected by this mod.',
        );
      }
    }

    targetChunks.push(targetWin);
    totalTargetLen += targetWin.length;
  }

  return concatChunks(targetChunks, totalTargetLen);
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
