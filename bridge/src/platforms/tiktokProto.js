// Minimal protobuf reader / writer for the WebCast frames of TikTok Live (only what the connector needs: varints, length-delimited
// fields, skipping everything else). Port of the helper of the Java mod "Take Your Stream Chat" (ijustseen). Bedrock port: King Cat Uia. MIT.
//
// 64-bit values (room ids, log ids, message ids) do not fit into a JavaScript number, so varints that exceed 2^53 are returned as
// BigInt and ids are handled as exact decimal strings (idString) or BigInt.
import { gunzipSync } from 'node:zlib';

export const MAX_DEPTH = 64;
export const MAX_FIELD_BYTES = 16 * 1024 * 1024;
const EMPTY = Buffer.alloc(0);
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);

export class ProtoError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'ProtoError';
  }
}

class Reader {
  /** @param {Buffer} buf */
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
  }

  /** @returns {number | bigint} */
  varint() {
    const buf = this.buf;
    let lo = 0;
    let mul = 1;
    let i = 0;
    for (; i < 7; i++) {
      if (this.pos >= buf.length) throw new ProtoError('truncated varint');
      const b = buf[this.pos++];
      lo += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) return lo;
      mul *= 128;
    }
    let big = BigInt(lo);
    let shift = 49n;
    for (; i < 10; i++) {
      if (this.pos >= buf.length) throw new ProtoError('truncated varint');
      const b = buf[this.pos++];
      big |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return big <= SAFE ? Number(big) : big;
      shift += 7n;
    }
    throw new ProtoError('varint too long');
  }

  lengthDelimited() {
    const len = this.varint();
    if (typeof len !== 'number' || len > MAX_FIELD_BYTES) throw new ProtoError('length-delimited field too large');
    if (this.pos + len > this.buf.length) throw new ProtoError('truncated length-delimited field');
    const out = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return out;
  }

  /** @param {number} n */
  skip(n) {
    if (this.pos + n > this.buf.length) this.pos = this.buf.length;
    else this.pos += n;
  }

  /** @param {number} wire */
  skipField(wire) {
    switch (wire) {
      case 0:
        this.varint();
        break;
      case 1:
        this.skip(8);
        break;
      case 2:
        this.lengthDelimited();
        break;
      case 3:
        this.skipGroup();
        break;
      case 4:
        break;
      case 5:
        this.skip(4);
        break;
      default:
        this.pos = this.buf.length;
    }
  }

  skipGroup() {
    while (this.pos < this.buf.length) {
      const tag = Number(this.varint());
      const wire = tag % 8;
      if (wire === 4) return;
      this.skipField(wire);
    }
  }
}

export class ProtoMessage {
  /** @param {Map<number, Array<number | bigint | Buffer>>} fields @param {number} depth */
  constructor(fields, depth) {
    this.fields = fields;
    this.depth = depth;
  }

  /** @param {number} field */
  first(field) {
    const v = this.fields.get(field);
    return v && v.length > 0 ? v[0] : undefined;
  }

  /** Varint as a number (0 when absent or not a varint). Large ids lose precision: use idString() for them. @param {number} field */
  varint(field) {
    const v = this.first(field);
    return typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : 0;
  }

  /** Exact decimal text of a varint ("0" when absent). @param {number} field */
  idString(field) {
    const v = this.first(field);
    return typeof v === 'number' || typeof v === 'bigint' ? String(v) : '0';
  }

  /** @param {number} field */
  bigint(field) {
    const v = this.first(field);
    return typeof v === 'number' || typeof v === 'bigint' ? BigInt(v) : 0n;
  }

  /** @param {number} field */
  bytes(field) {
    const v = this.first(field);
    return Buffer.isBuffer(v) ? v : EMPTY;
  }

  /** @param {number} field */
  string(field) {
    return this.bytes(field).toString('utf8');
  }

  /** Nested message (empty when absent). @param {number} field */
  message(field) {
    const b = this.bytes(field);
    return b.length > 0 ? decode(b, this.depth + 1) : new ProtoMessage(new Map(), this.depth + 1);
  }

  /** @param {number} field @returns {ProtoMessage[]} */
  messages(field) {
    const out = [];
    for (const v of this.fields.get(field) ?? []) if (Buffer.isBuffer(v) && v.length > 0) out.push(decode(v, this.depth + 1));
    return out;
  }

  /** @param {number} field @returns {string[]} */
  strings(field) {
    const out = [];
    for (const v of this.fields.get(field) ?? []) if (Buffer.isBuffer(v)) out.push(v.toString('utf8'));
    return out;
  }
}

/**
 * @param {Buffer | Uint8Array} data
 * @param {number} [depth]
 * @returns {ProtoMessage}
 * @throws {ProtoError} on malformed input
 */
export function decode(data, depth = 0) {
  if (depth > MAX_DEPTH) throw new ProtoError('protobuf nesting too deep');
  const r = new Reader(Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  /** @type {Map<number, Array<number | bigint | Buffer>>} */
  const fields = new Map();
  while (r.pos < r.buf.length) {
    const tag = r.varint();
    if (typeof tag !== 'number') throw new ProtoError('field number too large');
    const field = Math.floor(tag / 8);
    const wire = tag % 8;
    if (field === 0) break;
    /** @type {number | bigint | Buffer | undefined} */
    let value;
    switch (wire) {
      case 0:
        value = r.varint();
        break;
      case 1:
        r.skip(8);
        break;
      case 2:
        value = r.lengthDelimited();
        break;
      case 3:
        r.skipGroup();
        break;
      case 4:
        break;
      case 5:
        r.skip(4);
        break;
      default:
        r.pos = r.buf.length;
    }
    if (value !== undefined) {
      const list = fields.get(field);
      if (list) list.push(value);
      else fields.set(field, [value]);
    }
  }
  return new ProtoMessage(fields, depth);
}

export class ProtoWriter {
  constructor() {
    /** @type {Buffer[]} */
    this.parts = [];
  }

  /** @param {number | bigint} value non-negative (negative values are written as 64-bit two's complement) */
  rawVarint(value) {
    /** @type {number[]} */
    const out = [];
    let v = value;
    if (typeof v === 'bigint' || v < 0 || !Number.isSafeInteger(v)) {
      let b = BigInt.asUintN(64, BigInt(v));
      while (b >= 128n) {
        out.push(Number(b & 127n) | 128);
        b >>= 7n;
      }
      out.push(Number(b));
    } else {
      while (v >= 128) {
        out.push((v % 128) | 128);
        v = Math.floor(v / 128);
      }
      out.push(v);
    }
    this.parts.push(Buffer.from(out));
  }

  /** @param {number} field @param {number | bigint} value */
  uint64(field, value) {
    this.rawVarint(field * 8);
    this.rawVarint(value);
    return this;
  }

  /** @param {number} field @param {string} value */
  string(field, value) {
    return this.bytes(field, Buffer.from(String(value), 'utf8'));
  }

  /** @param {number} field @param {Buffer | Uint8Array} value */
  bytes(field, value) {
    this.rawVarint(field * 8 + 2);
    this.rawVarint(value.length);
    this.parts.push(Buffer.from(value));
    return this;
  }

  toBuffer() {
    return Buffer.concat(this.parts);
  }
}

/** @param {(w: ProtoWriter) => void} build */
export function encode(build) {
  const w = new ProtoWriter();
  build(w);
  return w.toBuffer();
}

// ---------------------------------------------------------------------------------------------------- WebCast frames

/** Keep-alive frame. @param {string | number | bigint} roomId */
export function buildHeartbeat(roomId) {
  const hb = encode((w) => w.uint64(1, BigInt(roomId)));
  return encode((w) => {
    w.string(6, 'pb');
    w.string(7, 'hb');
    w.bytes(8, hb);
  });
}

/** "I am an audience member of this room". @param {string | number | bigint} roomId */
export function buildEnterRoom(roomId) {
  const enter = encode((w) => {
    w.uint64(1, BigInt(roomId));
    w.uint64(4, 12);
    w.string(5, 'audience');
    w.string(9, '0');
  });
  return encode((w) => {
    w.string(6, 'pb');
    w.string(7, 'im_enter_room');
    w.bytes(8, enter);
  });
}

/** Acknowledges a pushed frame. @param {string | number | bigint} logId @param {Buffer} internalExt */
export function buildAck(logId, internalExt) {
  return encode((w) => {
    w.string(6, 'pb');
    w.string(7, 'ack');
    w.uint64(2, BigInt(logId));
    w.bytes(8, internalExt);
  });
}

/** @param {Buffer} data */
export function gunzipIfNeeded(data) {
  if (data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) return gunzipSync(data, { maxOutputLength: MAX_FIELD_BYTES });
  return data;
}
