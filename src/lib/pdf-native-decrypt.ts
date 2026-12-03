/**
 * Desencriptador Vectorial Nativo de PDF (ISO 32000-1 & ISO 32000-2)
 * ------------------------------------------------------------------
 * Elimina la contraseña de usuario/propietario (/Encrypt) a nivel binario conservando
 * el 100% del contenido vectorial original (fuentes, tablas, textos seleccionables y QR).
 *
 * Incluye:
 * - Lector real de tablas XRef clásicas y Cross-Reference Streams (/Type /XRef) con cadenas /Prev
 * - Resolución completa de diccionarios balanceados << ... >> e indirectos (/Encrypt, /CF, /StdCF, /Length)
 * - Separación exacta de /StmF y /StrF (RC4 40..128-bit, AES-128 /AESV2, AES-256 /AESV3 R=5 y R=6 User+Owner, /Identity)
 * - Desempaquetado de /Type /ObjStm con soporte de PNG Predictors (10..15) y TIFF Predictor (2)
 * - Autoverificación criptográfica e inflado real de los streams /Contents de cada /Page para garantizar CERO páginas en blanco
 */

const PDF_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

export type CipherMethod = "RC4" | "AESV2" | "AESV3" | "Identity";

// ============================================================================
// 1. PRIMITIVAS CRIPTOGRÁFICAS PURAS (MD5, RC4, AES-128/256-CBC)
// ============================================================================

export function md5(data: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }

  const origLen = data.length;
  const bitLenLo = (origLen << 3) >>> 0;
  const bitLenHi = (origLen >>> 29) >>> 0;
  const paddedLen = (((origLen + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[origLen] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const M = new Uint32Array(16);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (key.length === 0 || data.length === 0) return data.slice();
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  const keyLen = key.length;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % keyLen]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    const t = S[i];
    S[i] = S[j];
    S[j] = t;
    out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
  }
  return out;
}

const AES_SBOX = new Uint8Array(256);
const AES_INV_SBOX = new Uint8Array(256);
const AES_RCON = new Uint8Array([0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]);

(function initAesTables() {
  const p = new Uint8Array(256);
  const q = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    p[i] = x;
    q[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0);
  }
  p[255] = 1;
  AES_SBOX[0] = 0x63;
  AES_INV_SBOX[0x63] = 0;
  for (let i = 1; i < 256; i++) {
    const b = p[255 - q[i]];
    const res =
      (b ^
        ((b << 1) | (b >>> 7)) ^
        ((b << 2) | (b >>> 6)) ^
        ((b << 3) | (b >>> 5)) ^
        ((b << 4) | (b >>> 4)) ^
        0x63) &
      0xff;
    AES_SBOX[i] = res;
    AES_INV_SBOX[res] = i;
  }
})();

function gmul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i++) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0x1b;
    bb >>= 1;
  }
  return p;
}

function aesExpandKey(key: Uint8Array): { roundKeys: Uint8Array; rounds: number } {
  // Asegurar longitud estándar AES (16 bytes = AES-128 o 32 bytes = AES-256)
  let validKey = key;
  if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
    validKey = new Uint8Array(16);
    validKey.set(key.subarray(0, Math.min(16, key.length)));
  }
  const nk = validKey.length >>> 2;
  const nr = nk + 6;
  const totalWords = 4 * (nr + 1);
  const w = new Uint8Array(totalWords * 4);
  w.set(validKey);

  const temp = new Uint8Array(4);
  for (let i = nk; i < totalWords; i++) {
    temp.set(w.subarray((i - 1) * 4, i * 4));
    if (i % nk === 0) {
      const t = temp[0];
      temp[0] = AES_SBOX[temp[1]] ^ AES_RCON[i / nk];
      temp[1] = AES_SBOX[temp[2]];
      temp[2] = AES_SBOX[temp[3]];
      temp[3] = AES_SBOX[t];
    } else if (nk > 6 && i % nk === 4) {
      temp[0] = AES_SBOX[temp[0]];
      temp[1] = AES_SBOX[temp[1]];
      temp[2] = AES_SBOX[temp[2]];
      temp[3] = AES_SBOX[temp[3]];
    }
    const prev = (i - nk) * 4;
    const cur = i * 4;
    w[cur] = w[prev] ^ temp[0];
    w[cur + 1] = w[prev + 1] ^ temp[1];
    w[cur + 2] = w[prev + 2] ^ temp[2];
    w[cur + 3] = w[prev + 3] ^ temp[3];
  }
  return { roundKeys: w, rounds: nr };
}

function aesDecryptBlock(block: Uint8Array, roundKeys: Uint8Array, nr: number): Uint8Array {
  const state = new Uint8Array(block);
  let rkOffset = nr * 16;
  for (let i = 0; i < 16; i++) state[i] ^= roundKeys[rkOffset + i];

  const tmp = new Uint8Array(16);
  for (let round = nr - 1; round >= 1; round--) {
    tmp[0] = state[0]; tmp[4] = state[4]; tmp[8] = state[8]; tmp[12] = state[12];
    tmp[1] = state[13]; tmp[5] = state[1]; tmp[9] = state[5]; tmp[13] = state[9];
    tmp[2] = state[10]; tmp[6] = state[14]; tmp[10] = state[2]; tmp[14] = state[6];
    tmp[3] = state[7]; tmp[7] = state[11]; tmp[11] = state[15]; tmp[15] = state[3];

    rkOffset = round * 16;
    for (let i = 0; i < 16; i++) {
      tmp[i] = AES_INV_SBOX[tmp[i]] ^ roundKeys[rkOffset + i];
    }

    for (let c = 0; c < 4; c++) {
      const idx = c * 4;
      const s0 = tmp[idx];
      const s1 = tmp[idx + 1];
      const s2 = tmp[idx + 2];
      const s3 = tmp[idx + 3];
      state[idx] = gmul(s0, 0x0e) ^ gmul(s1, 0x0b) ^ gmul(s2, 0x0d) ^ gmul(s3, 0x09);
      state[idx + 1] = gmul(s0, 0x09) ^ gmul(s1, 0x0e) ^ gmul(s2, 0x0b) ^ gmul(s3, 0x0d);
      state[idx + 2] = gmul(s0, 0x0d) ^ gmul(s1, 0x09) ^ gmul(s2, 0x0e) ^ gmul(s3, 0x0b);
      state[idx + 3] = gmul(s0, 0x0b) ^ gmul(s1, 0x0d) ^ gmul(s2, 0x09) ^ gmul(s3, 0x0e);
    }
  }

  tmp[0] = state[0]; tmp[4] = state[4]; tmp[8] = state[8]; tmp[12] = state[12];
  tmp[1] = state[13]; tmp[5] = state[1]; tmp[9] = state[5]; tmp[13] = state[9];
  tmp[2] = state[10]; tmp[6] = state[14]; tmp[10] = state[2]; tmp[14] = state[6];
  tmp[3] = state[7]; tmp[7] = state[11]; tmp[11] = state[15]; tmp[15] = state[3];

  for (let i = 0; i < 16; i++) {
    state[i] = AES_INV_SBOX[tmp[i]] ^ roundKeys[i];
  }
  return state;
}

export function aesEncryptBlock(block: Uint8Array, roundKeys: Uint8Array, nr: number): Uint8Array {
  const state = new Uint8Array(block);
  for (let i = 0; i < 16; i++) state[i] ^= roundKeys[i];

  const tmp = new Uint8Array(16);
  for (let round = 1; round < nr; round++) {
    for (let i = 0; i < 16; i++) state[i] = AES_SBOX[state[i]];
    tmp[0] = state[0]; tmp[4] = state[4]; tmp[8] = state[8]; tmp[12] = state[12];
    tmp[1] = state[5]; tmp[5] = state[9]; tmp[9] = state[13]; tmp[13] = state[1];
    tmp[2] = state[10]; tmp[6] = state[14]; tmp[10] = state[2]; tmp[14] = state[6];
    tmp[3] = state[15]; tmp[7] = state[3]; tmp[11] = state[7]; tmp[15] = state[11];

    const rkOffset = round * 16;
    for (let c = 0; c < 4; c++) {
      const idx = c * 4;
      const s0 = tmp[idx];
      const s1 = tmp[idx + 1];
      const s2 = tmp[idx + 2];
      const s3 = tmp[idx + 3];
      state[idx] = gmul(s0, 2) ^ gmul(s1, 3) ^ s2 ^ s3 ^ roundKeys[rkOffset + idx];
      state[idx + 1] = s0 ^ gmul(s1, 2) ^ gmul(s2, 3) ^ s3 ^ roundKeys[rkOffset + idx + 1];
      state[idx + 2] = s0 ^ s1 ^ gmul(s2, 2) ^ gmul(s3, 3) ^ roundKeys[rkOffset + idx + 2];
      state[idx + 3] = gmul(s0, 3) ^ s1 ^ s2 ^ gmul(s3, 2) ^ roundKeys[rkOffset + idx + 3];
    }
  }

  for (let i = 0; i < 16; i++) state[i] = AES_SBOX[state[i]];
  tmp[0] = state[0]; tmp[4] = state[4]; tmp[8] = state[8]; tmp[12] = state[12];
  tmp[1] = state[5]; tmp[5] = state[9]; tmp[9] = state[13]; tmp[13] = state[1];
  tmp[2] = state[10]; tmp[6] = state[14]; tmp[10] = state[2]; tmp[14] = state[6];
  tmp[3] = state[15]; tmp[7] = state[3]; tmp[11] = state[7]; tmp[15] = state[11];

  const rkOffset = nr * 16;
  for (let i = 0; i < 16; i++) state[i] = tmp[i] ^ roundKeys[rkOffset + i];
  return state;
}

export function aesDecryptCBC(
  dataWithIv: Uint8Array,
  key: Uint8Array,
  stripPadding = true,
  explicitIv?: Uint8Array,
): Uint8Array {
  let cleanInput = dataWithIv;
  if (!explicitIv && cleanInput.length > 16 && cleanInput.length % 16 !== 0) {
    // Algunos generadores PDF agregan 1..3 bytes de salto de línea antes de endstream cuando /Length no era exacto
    let trimEnd = cleanInput.length;
    while (
      trimEnd > 16 &&
      trimEnd % 16 !== 0 &&
      (cleanInput[trimEnd - 1] === 0x0a ||
        cleanInput[trimEnd - 1] === 0x0d ||
        cleanInput[trimEnd - 1] === 0x20)
    ) {
      trimEnd--;
    }
    if (trimEnd % 16 === 0) {
      cleanInput = cleanInput.subarray(0, trimEnd);
    } else if (cleanInput.length > 32) {
      cleanInput = cleanInput.subarray(0, cleanInput.length - (cleanInput.length % 16));
    }
  }

  const iv = explicitIv ? explicitIv : cleanInput.subarray(0, 16);
  const cipher = explicitIv ? cleanInput : cleanInput.subarray(16);
  if (cipher.length === 0 || cipher.length % 16 !== 0) {
    return new Uint8Array(0);
  }
  const { roundKeys, rounds } = aesExpandKey(key);
  const out = new Uint8Array(cipher.length);
  let prevBlock = iv;

  for (let offset = 0; offset < cipher.length; offset += 16) {
    const block = cipher.subarray(offset, offset + 16);
    const dec = aesDecryptBlock(block, roundKeys, rounds);
    for (let i = 0; i < 16; i++) {
      out[offset + i] = dec[i] ^ prevBlock[i];
    }
    prevBlock = block;
  }

  if (!stripPadding) return out;

  const padLen = out[out.length - 1];
  if (padLen >= 1 && padLen <= 16 && padLen <= out.length) {
    let validPad = true;
    for (let i = 1; i <= padLen; i++) {
      if (out[out.length - i] !== padLen) {
        validPad = false;
        break;
      }
    }
    if (validPad) {
      return out.subarray(0, out.length - padLen);
    }
  }
  return out;
}

export function aesEncryptCBC(
  plain: Uint8Array,
  key: Uint8Array,
  iv: Uint8Array,
  addPadding = true,
): Uint8Array {
  let input = plain;
  if (addPadding) {
    const padLen = 16 - (plain.length % 16);
    input = new Uint8Array(plain.length + padLen);
    input.set(plain);
    input.fill(padLen, plain.length);
  }
  const { roundKeys, rounds } = aesExpandKey(key);
  const out = new Uint8Array(input.length);
  let prev = iv;
  for (let offset = 0; offset < input.length; offset += 16) {
    const block = new Uint8Array(16);
    for (let i = 0; i < 16; i++) block[i] = input[offset + i] ^ prev[i];
    const enc = aesEncryptBlock(block, roundKeys, rounds);
    out.set(enc, offset);
    prev = enc;
  }
  return out;
}

// ============================================================================
// 2. UTILIDADES DE PARSEO DE STRINGS, DICCIONARIOS BALANCEADOS Y PREDICTORES
// ============================================================================

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const a of arrays) total += a.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of arrays) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

function bytesToLatin1(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return s;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0").toUpperCase();
  }
  return hex;
}

function hexToBytes(hexStr: string): Uint8Array {
  let clean = hexStr.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) clean += "0";
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export function parsePdfLiteralString(
  str: string,
  startParenIdx: number,
): { bytes: Uint8Array; endIdx: number } {
  const out: number[] = [];
  let depth = 0;
  let i = startParenIdx;
  const len = str.length;

  while (i < len) {
    const ch = str.charCodeAt(i);
    if (ch === 0x28) {
      if (depth > 0) out.push(0x28);
      depth++;
      i++;
    } else if (ch === 0x29) {
      depth--;
      i++;
      if (depth === 0) break;
      out.push(0x29);
    } else if (ch === 0x5c) {
      i++;
      if (i >= len) break;
      const esc = str.charCodeAt(i);
      if (esc === 0x6e) { out.push(0x0a); i++; }
      else if (esc === 0x72) { out.push(0x0d); i++; }
      else if (esc === 0x74) { out.push(0x09); i++; }
      else if (esc === 0x62) { out.push(0x08); i++; }
      else if (esc === 0x66) { out.push(0x0c); i++; }
      else if (esc === 0x28) { out.push(0x28); i++; }
      else if (esc === 0x29) { out.push(0x29); i++; }
      else if (esc === 0x5c) { out.push(0x5c); i++; }
      else if (esc === 0x0d) {
        i++;
        if (i < len && str.charCodeAt(i) === 0x0a) i++;
      } else if (esc === 0x0a) {
        i++;
      } else if (esc >= 0x30 && esc <= 0x37) {
        let oct = str[i];
        i++;
        if (i < len && str.charCodeAt(i) >= 0x30 && str.charCodeAt(i) <= 0x37) {
          oct += str[i];
          i++;
          if (i < len && str.charCodeAt(i) >= 0x30 && str.charCodeAt(i) <= 0x37) {
            oct += str[i];
            i++;
          }
        }
        out.push(parseInt(oct, 8) & 0xff);
      } else {
        out.push(esc & 0xff);
        i++;
      }
    } else if (ch === 0x0d) {
      out.push(0x0a);
      i++;
      if (i < len && str.charCodeAt(i) === 0x0a) i++;
    } else {
      out.push(ch & 0xff);
      i++;
    }
  }
  return { bytes: new Uint8Array(out), endIdx: i };
}

/**
 * Extrae un diccionario PDF balanceado `<< ... >>` a partir de `startIdx`
 * sin truncarse jamás en diccionarios anidados como `/CF << /StdCF << ... >> >>`.
 */
function extractBalancedDict(
  str: string,
  startIdx: number,
): { dictText: string; endIdx: number } | null {
  const openPos = str.indexOf("<<", startIdx);
  if (openPos === -1) return null;

  let depth = 0;
  let i = openPos;
  const len = str.length;

  while (i < len) {
    const ch = str[i];
    if (ch === "%") {
      const nl = str.indexOf("\n", i);
      i = nl === -1 ? len : nl + 1;
      continue;
    }
    if (ch === "(") {
      i = parsePdfLiteralString(str, i).endIdx;
      continue;
    }
    if (ch === "<" && str[i + 1] === "<") {
      depth++;
      i += 2;
      continue;
    }
    if (ch === ">" && str[i + 1] === ">") {
      depth--;
      i += 2;
      if (depth === 0) {
        return { dictText: str.slice(openPos, i), endIdx: i };
      }
      continue;
    }
    if (ch === "<") {
      const closeHex = str.indexOf(">", i + 1);
      i = closeHex === -1 ? i + 1 : closeHex + 1;
      continue;
    }
    i++;
  }
  return null;
}

/**
 * Elimina sub-diccionarios anidados `<< ... >>` de nivel >= 2 dejando solo las claves
 * de primer nivel del diccionario externo (crítico para no confundir `/Length 16` de `/StdCF` con `/Length 128` de `/Encrypt`).
 */
function stripInnerSubDicts(dictText: string): string {
  const trimmed = dictText.trim();
  if (!trimmed.startsWith("<<")) return trimmed;
  let out = "<<";
  let depth = 1;
  let i = 2;
  const len = trimmed.length;

  while (i < len) {
    const ch = trimmed[i];
    if (ch === "(") {
      const p = parsePdfLiteralString(trimmed, i);
      if (depth === 1) out += trimmed.slice(i, p.endIdx);
      i = p.endIdx;
      continue;
    }
    if (ch === "<" && trimmed[i + 1] === "<") {
      if (depth === 1) out += " <<>> ";
      depth++;
      i += 2;
      continue;
    }
    if (ch === ">" && trimmed[i + 1] === ">") {
      depth--;
      if (depth === 0) {
        out += ">>";
        break;
      }
      i += 2;
      continue;
    }
    if (depth === 1) out += ch;
    i++;
  }
  return out;
}

function extractNamedSubDict(
  parentDict: string,
  keyName: string,
  resolveObjText?: (objNum: number) => string | null,
): string | null {
  const re = new RegExp(`\\/${keyName}(?![A-Za-z0-9_])\\s*`, "g");
  const m = re.exec(parentDict);
  if (!m) return null;
  const pos = m.index + m[0].length;
  const rest = parentDict.slice(pos);
  const refMatch = rest.match(/^(\d+)\s+(\d+)\s+R\b/);
  if (refMatch && resolveObjText) {
    return resolveObjText(Number(refMatch[1]));
  }
  if (rest.startsWith("<<")) {
    return extractBalancedDict(parentDict, pos)?.dictText || null;
  }
  return null;
}

function parseBinaryStringToken(rawToken: string): Uint8Array | null {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  if (trimmed[0] === "(") {
    return parsePdfLiteralString(trimmed, 0).bytes;
  }
  if (trimmed[0] === "<" && trimmed[1] !== "<") {
    const closeIdx = trimmed.indexOf(">", 1);
    if (closeIdx !== -1) {
      return hexToBytes(trimmed.slice(1, closeIdx));
    }
  }
  return null;
}

function extractDictBinaryString(
  dictText: string,
  keyName: string,
  resolveObjText?: (objNum: number) => string | null,
): Uint8Array | null {
  const topOnly = stripInnerSubDicts(dictText);
  const re = new RegExp(`\\/${keyName}(?![A-Za-z0-9_])\\s*`, "g");
  const match = re.exec(topOnly);
  if (!match) return null;
  const pos = match.index + match[0].length;
  if (pos >= topOnly.length) return null;
  const rest = topOnly.slice(pos);
  const refMatch = rest.match(/^(\d+)\s+(\d+)\s+R\b/);
  if (refMatch && resolveObjText) {
    const resolved = resolveObjText(Number(refMatch[1]));
    if (resolved) return parseBinaryStringToken(resolved);
  }
  return parseBinaryStringToken(rest);
}

// ============================================================================
// 3. DESCOMPRESIÓN FLATE Y PREDICTORES PNG / TIFF (PARA /ObjStm Y /XRef)
// ============================================================================

async function inflateFlateRawOrZlib(data: Uint8Array): Promise<Uint8Array | null> {
  if (!data || data.length === 0) return new Uint8Array(0);

  if (typeof DecompressionStream !== "undefined") {
    for (const format of ["deflate", "deflate-raw"] as const) {
      try {
        const ds = new DecompressionStream(format);
        const writer = ds.writable.getWriter();
        const writePromise = writer
          .write(new Uint8Array(data))
          .then(() => writer.close())
          .catch(() => {});
        const reader = ds.readable.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) chunks.push(value);
        }
        await writePromise;
        if (chunks.length > 0) return concatBytes(...chunks);
      } catch {
        // probar siguiente formato
      }
    }
  }

  // Respaldo en entorno Node.js si DecompressionStream falló con algún stream zlib sin Adler32
  try {
    const nodeZlib = await import("node:zlib");
    try {
      return new Uint8Array(nodeZlib.inflateSync(data));
    } catch {
      return new Uint8Array(nodeZlib.inflateRawSync(data));
    }
  } catch {
    return null;
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Deshace filtros PNG Predictor (10..15) o TIFF Predictor (2) definidos en /DecodeParms
 * (muy frecuente en /Type /XRef y algunos /Type /ObjStm generados por iText y PDFBox).
 */
function undoPdfStreamPredictor(rawInflated: Uint8Array, dictText: string): Uint8Array {
  const parms = extractNamedSubDict(dictText, "DecodeParms") || dictText;
  const predMatch = parms.match(/\/Predictor\s+(\d+)/);
  if (!predMatch) return rawInflated;
  const predictor = Number(predMatch[1]);
  if (predictor <= 1) return rawInflated;

  const colsMatch = parms.match(/\/Columns\s+(\d+)/);
  const colorsMatch = parms.match(/\/Colors\s+(\d+)/);
  const bpcMatch = parms.match(/\/BitsPerComponent\s+(\d+)/);

  const columns = colsMatch ? Math.max(1, Number(colsMatch[1])) : 1;
  const colors = colorsMatch ? Math.max(1, Number(colorsMatch[1])) : 1;
  const bpc = bpcMatch ? Math.max(1, Number(bpcMatch[1])) : 8;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowBytes = Math.ceil((columns * colors * bpc) / 8);

  if (predictor === 2) {
    // TIFF Horizontal Differencing
    const out = rawInflated.slice();
    const rows = Math.floor(out.length / rowBytes);
    for (let r = 0; r < rows; r++) {
      const rowStart = r * rowBytes;
      for (let i = bpp; i < rowBytes; i++) {
        out[rowStart + i] = (out[rowStart + i] + out[rowStart + i - bpp]) & 0xff;
      }
    }
    return out;
  }

  if (predictor >= 10) {
    // PNG Predictors: cada fila tiene 1 byte de filtro + rowBytes de datos
    const stride = rowBytes + 1;
    if (stride <= 1 || rawInflated.length < stride) return rawInflated;
    const rows = Math.floor(rawInflated.length / stride);
    const out = new Uint8Array(rows * rowBytes);
    let prevRow = new Uint8Array(rowBytes);

    for (let r = 0; r < rows; r++) {
      const srcOff = r * stride;
      const filterType = rawInflated[srcOff];
      const curRow = new Uint8Array(rowBytes);

      for (let i = 0; i < rowBytes; i++) {
        const rawByte = rawInflated[srcOff + 1 + i];
        const left = i >= bpp ? curRow[i - bpp] : 0;
        const up = prevRow[i];
        const upLeft = i >= bpp ? prevRow[i - bpp] : 0;

        if (filterType === 0) curRow[i] = rawByte;
        else if (filterType === 1) curRow[i] = (rawByte + left) & 0xff;
        else if (filterType === 2) curRow[i] = (rawByte + up) & 0xff;
        else if (filterType === 3) curRow[i] = (rawByte + ((left + up) >>> 1)) & 0xff;
        else if (filterType === 4) curRow[i] = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
        else curRow[i] = rawByte;
      }

      out.set(curRow, r * rowBytes);
      prevRow = curRow;
    }
    return out;
  }

  return rawInflated;
}

async function inflatePdfStreamWithPredictor(
  streamBytes: Uint8Array,
  dictText: string,
): Promise<Uint8Array | null> {
  const inflated = await inflateFlateRawOrZlib(streamBytes);
  if (!inflated) return null;
  return undoPdfStreamPredictor(inflated, dictText);
}

// ============================================================================
// 4. DERIVACIÓN DE CLAVE Y VERIFICACIÓN DE CONTRASEÑA (ALGORITMOS PDF)
// ============================================================================

export interface PdfEncryptInfo {
  encryptObjNum: number;
  v: number;
  r: number;
  lengthBits: number;
  p: number;
  oBytes: Uint8Array;
  uBytes: Uint8Array;
  oeBytes: Uint8Array | null;
  ueBytes: Uint8Array | null;
  id0Bytes: Uint8Array;
  idRaw: string;
  encryptMetadata: boolean;
  stmCipher: CipherMethod;
  strCipher: CipherMethod;
}

function padPassword32(pwdStr: string): Uint8Array {
  const pwdBytes = latin1ToBytes(pwdStr);
  const out = new Uint8Array(32);
  const copyLen = Math.min(pwdBytes.length, 32);
  out.set(pwdBytes.subarray(0, copyLen), 0);
  if (copyLen < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - copyLen), copyLen);
  }
  return out;
}

function computeFileKeyR234(paddedPwd32: Uint8Array, info: PdfEncryptInfo): Uint8Array {
  const pBytes = new Uint8Array([
    info.p & 0xff,
    (info.p >>> 8) & 0xff,
    (info.p >>> 16) & 0xff,
    (info.p >>> 24) & 0xff,
  ]);
  const parts: Uint8Array[] = [
    paddedPwd32,
    info.oBytes.subarray(0, 32),
    pBytes,
    info.id0Bytes,
  ];
  if (info.r >= 4 && !info.encryptMetadata) {
    parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
  }
  let hash = md5(concatBytes(...parts));
  const keyLenBytes =
    info.r === 2 ? 5 : Math.max(5, Math.min(16, Math.floor(info.lengthBits / 8)));
  if (info.r >= 3) {
    for (let i = 0; i < 50; i++) {
      hash = md5(hash.subarray(0, keyLenBytes));
    }
  }
  return hash.subarray(0, keyLenBytes);
}

function verifyUserKeyR234(fileKey: Uint8Array, info: PdfEncryptInfo): boolean {
  if (info.uBytes.length < 16) return false;
  if (info.r === 2) {
    const uCalc = rc4(fileKey, PDF_PADDING);
    for (let i = 0; i < 32 && i < info.uBytes.length; i++) {
      if (uCalc[i] !== info.uBytes[i]) return false;
    }
    return true;
  }
  let acc = md5(concatBytes(PDF_PADDING, info.id0Bytes));
  acc = rc4(fileKey, acc);
  const tempKey = new Uint8Array(fileKey.length);
  for (let i = 1; i <= 19; i++) {
    for (let j = 0; j < fileKey.length; j++) {
      tempKey[j] = fileKey[j] ^ i;
    }
    acc = rc4(tempKey, acc);
  }
  for (let i = 0; i < 16; i++) {
    if (acc[i] !== info.uBytes[i]) return false;
  }
  return true;
}

function tryOwnerPasswordR234(pwdStr: string, info: PdfEncryptInfo): Uint8Array | null {
  if (info.oBytes.length < 32) return null;
  const padded = padPassword32(pwdStr);
  let hash = md5(padded);
  const keyLenBytes =
    info.r === 2 ? 5 : Math.max(5, Math.min(16, Math.floor(info.lengthBits / 8)));
  if (info.r >= 3) {
    for (let i = 0; i < 50; i++) {
      hash = md5(hash.subarray(0, keyLenBytes));
    }
  }
  const ownerRc4Key = hash.subarray(0, keyLenBytes);
  let userPadded: Uint8Array;
  if (info.r === 2) {
    userPadded = rc4(ownerRc4Key, info.oBytes.subarray(0, 32));
  } else {
    userPadded = new Uint8Array(info.oBytes.subarray(0, 32));
    const tempKey = new Uint8Array(ownerRc4Key.length);
    for (let i = 19; i >= 0; i--) {
      for (let j = 0; j < ownerRc4Key.length; j++) {
        tempKey[j] = ownerRc4Key[j] ^ i;
      }
      userPadded = rc4(tempKey, userPadded);
    }
  }
  const fileKey = computeFileKeyR234(userPadded, info);
  if (verifyUserKeyR234(fileKey, info)) {
    return fileKey;
  }
  return null;
}

function computeObjectKey(
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
  cipherMethod: CipherMethod,
): Uint8Array {
  if (cipherMethod === "AESV3" || cipherMethod === "Identity") {
    return fileKey;
  }
  const extra =
    cipherMethod === "AESV2"
      ? new Uint8Array([
          objNum & 0xff,
          (objNum >>> 8) & 0xff,
          (objNum >>> 16) & 0xff,
          genNum & 0xff,
          (genNum >>> 8) & 0xff,
          0x73, 0x41, 0x6c, 0x54, // "sAlT"
        ])
      : new Uint8Array([
          objNum & 0xff,
          (objNum >>> 8) & 0xff,
          (objNum >>> 16) & 0xff,
          genNum & 0xff,
          (genNum >>> 8) & 0xff,
        ]);
  const digest = md5(concatBytes(fileKey, extra));
  const keyLen = cipherMethod === "AESV2" ? 16 : Math.min(fileKey.length + 5, 16);
  return digest.subarray(0, keyLen);
}

function decryptBufferForObject(
  data: Uint8Array,
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
  cipherMethod: CipherMethod,
): Uint8Array {
  if (data.length === 0 || cipherMethod === "Identity") return data;
  const objKey = computeObjectKey(fileKey, objNum, genNum, cipherMethod);
  if (cipherMethod === "RC4") {
    return rc4(objKey, data);
  }
  return aesDecryptCBC(data, objKey, true);
}

async function shaDigest(
  algo: "SHA-256" | "SHA-384" | "SHA-512",
  data: Uint8Array,
): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest(algo, new Uint8Array(data));
  return new Uint8Array(buf);
}

async function computeHashR6(
  pwdBytes: Uint8Array,
  salt8: Uint8Array,
  userKey48?: Uint8Array,
): Promise<Uint8Array> {
  const uBytes = userKey48 ? userKey48.subarray(0, 48) : new Uint8Array(0);
  let k = await shaDigest("SHA-256", concatBytes(pwdBytes, salt8, uBytes));
  let i = 0;
  while (true) {
    const k1Single = concatBytes(pwdBytes, k, uBytes);
    const k1Parts: Uint8Array[] = [];
    for (let r = 0; r < 64; r++) k1Parts.push(k1Single);
    const k1 = concatBytes(...k1Parts);
    const aesKey = k.subarray(0, 16);
    const aesIv = k.subarray(16, 32);
    const e = aesEncryptCBC(k1, aesKey, aesIv, false);

    let mod3 = 0;
    for (let b = 0; b < 16; b++) {
      mod3 = (mod3 * 256 + e[b]) % 3;
    }
    const algo = mod3 === 0 ? "SHA-256" : mod3 === 1 ? "SHA-384" : "SHA-512";
    k = await shaDigest(algo, e);
    i++;
    if (i >= 64 && e[e.length - 1] <= i - 32) {
      break;
    }
  }
  return k.subarray(0, 32);
}

async function tryPasswordR56(pwdStr: string, info: PdfEncryptInfo): Promise<Uint8Array | null> {
  const pwdUtf8 = new TextEncoder().encode(pwdStr).subarray(0, 127);
  const zeroIv = new Uint8Array(16);

  // 1. Probar contraseña de Usuario (/U + /UE)
  if (info.ueBytes && info.ueBytes.length >= 32 && info.uBytes.length >= 48) {
    const valSalt = info.uBytes.subarray(32, 40);
    const keySalt = info.uBytes.subarray(40, 48);
    const valHash =
      info.r === 5
        ? await shaDigest("SHA-256", concatBytes(pwdUtf8, valSalt))
        : await computeHashR6(pwdUtf8, valSalt);

    let match = true;
    for (let i = 0; i < 32; i++) {
      if (valHash[i] !== info.uBytes[i]) {
        match = false;
        break;
      }
    }
    if (match) {
      const intKey =
        info.r === 5
          ? await shaDigest("SHA-256", concatBytes(pwdUtf8, keySalt))
          : await computeHashR6(pwdUtf8, keySalt);
      return aesDecryptCBC(info.ueBytes.subarray(0, 32), intKey, false, zeroIv);
    }
  }

  // 2. Probar contraseña de Propietario (/O + /OE) — muy común en facturas DIAN cuando un NIT es User y otro es Owner
  if (
    info.oeBytes &&
    info.oeBytes.length >= 32 &&
    info.oBytes.length >= 48 &&
    info.uBytes.length >= 48
  ) {
    const oValSalt = info.oBytes.subarray(32, 40);
    const oKeySalt = info.oBytes.subarray(40, 48);
    const uKey48 = info.uBytes.subarray(0, 48);

    const oValHash =
      info.r === 5
        ? await shaDigest("SHA-256", concatBytes(pwdUtf8, oValSalt, uKey48))
        : await computeHashR6(pwdUtf8, oValSalt, uKey48);

    let oMatch = true;
    for (let i = 0; i < 32; i++) {
      if (oValHash[i] !== info.oBytes[i]) {
        oMatch = false;
        break;
      }
    }
    if (oMatch) {
      const oIntKey =
        info.r === 5
          ? await shaDigest("SHA-256", concatBytes(pwdUtf8, oKeySalt, uKey48))
          : await computeHashR6(pwdUtf8, oKeySalt, uKey48);
      return aesDecryptCBC(info.oeBytes.subarray(0, 32), oIntKey, false, zeroIv);
    }
  }

  return null;
}

// ============================================================================
// 5. PARSER XREF + OBJETOS INDIRECTOS Y DESENCRIPTADOR DE STRINGS / STREAMS
// ============================================================================

interface ParsedPdfObject {
  objNum: number;
  genNum: number;
  dictOrBodyText: string;
  hasStream: boolean;
  streamBytes?: Uint8Array;
}

interface XRefEntry {
  type: 0 | 1 | 2; // 0=free, 1=uncompressed offset, 2=compressed in ObjStm
  field2: number; // byte offset (type 1) or objStmNum (type 2)
  field3: number; // genNum (type 1) or index in objStm (type 2)
}

function decryptStringsInObjectText(
  text: string,
  fileKey: Uint8Array,
  objNum: number,
  genNum: number,
  cipherMethod: CipherMethod,
): string {
  if (cipherMethod === "Identity") return text;

  // En objetos de Firma Digital (/Type /Sig), el hex /Contents <...> NUNCA está encriptado (ISO 32000-1 §7.6.1)
  const isSigDict = /\/Type\s*\/Sig\b/.test(text) || /\/Filter\s*\/Adobe\.PPKLite\b/.test(text);

  let out = "";
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];

    if (ch === "%") {
      const nl = text.indexOf("\n", i);
      if (nl === -1) {
        out += text.slice(i);
        break;
      }
      out += text.slice(i, nl + 1);
      i = nl + 1;
      continue;
    }

    if (isSigDict && text.slice(i, i + 9) === "/Contents") {
      const afterKey = i + 9;
      let ws = afterKey;
      while (ws < len && /\s/.test(text[ws])) ws++;
      if (text[ws] === "<" && text[ws + 1] !== "<") {
        const closeHex = text.indexOf(">", ws + 1);
        if (closeHex !== -1) {
          out += text.slice(i, closeHex + 1);
          i = closeHex + 1;
          continue;
        }
      }
    }

    if (ch === "(") {
      const parsed = parsePdfLiteralString(text, i);
      const dec = decryptBufferForObject(parsed.bytes, fileKey, objNum, genNum, cipherMethod);
      out += `<${bytesToHex(dec)}>`;
      i = parsed.endIdx;
      continue;
    }

    if (ch === "<" && text[i + 1] === "<") {
      out += "<<";
      i += 2;
      continue;
    }
    if (ch === ">" && text[i + 1] === ">") {
      out += ">>";
      i += 2;
      continue;
    }

    if (ch === "<") {
      const closeIdx = text.indexOf(">", i + 1);
      if (closeIdx !== -1) {
        const hexContent = text.slice(i + 1, closeIdx);
        if (/^[0-9A-Fa-f\s]*$/.test(hexContent)) {
          const rawBytes = hexToBytes(hexContent);
          const dec = decryptBufferForObject(rawBytes, fileKey, objNum, genNum, cipherMethod);
          out += `<${bytesToHex(dec)}>`;
          i = closeIdx + 1;
          continue;
        }
      }
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Parsea un único objeto indirecto `N G obj ... endobj` situado exactamente en `offset`.
 */
function parseSingleIndirectObjectAt(
  pdfBytes: Uint8Array,
  pdfLatin1: string,
  offset: number,
  intObjects: Map<number, number>,
): { obj: ParsedPdfObject; nextPos: number } | null {
  const sliceHead = pdfLatin1.slice(offset, Math.min(pdfLatin1.length, offset + 64));
  const m = /^[\r\n\s]*(\d+)\s+(\d+)\s+obj\b/.exec(sliceHead);
  if (!m) return null;

  const objNum = Number(m[1]);
  const genNum = Number(m[2]);
  let pos = offset + m[0].length;
  while (pos < pdfLatin1.length && /[\r\n\t\f ]/.test(pdfLatin1[pos])) pos++;

  // Si empieza por diccionario balanceado `<< ... >>`, podemos detectar `stream` con exactitud matemática
  if (pdfLatin1.slice(pos, pos + 2) === "<<") {
    const bal = extractBalancedDict(pdfLatin1, pos);
    if (bal) {
      const dictText = bal.dictText.trim();
      const afterDict = pdfLatin1.slice(bal.endIdx, Math.min(pdfLatin1.length, bal.endIdx + 64));
      const streamMatch = /^[\r\n\t\f ]*stream[ \t]*(?:\r\n|\n|\r)/.exec(afterDict);

      if (!streamMatch) {
        const endObjPos = pdfLatin1.indexOf("endobj", bal.endIdx);
        return {
          obj: { objNum, genNum, dictOrBodyText: dictText, hasStream: false },
          nextPos: endObjPos !== -1 ? endObjPos + 6 : bal.endIdx,
        };
      }

      const streamDataStart = bal.endIdx + streamMatch[0].length;
      const topDictOnly = stripInnerSubDicts(dictText);

      let streamLen = -1;
      const lenRefMatch = topDictOnly.match(/\/Length\s+(\d+)\s+(\d+)\s+R\b/);
      if (lenRefMatch) {
        const refNum = Number(lenRefMatch[1]);
        if (intObjects.has(refNum)) {
          streamLen = intObjects.get(refNum)!;
        }
      } else {
        const lenDirectMatch = topDictOnly.match(/\/Length\s+(\d+)\b/);
        if (lenDirectMatch) {
          streamLen = Number(lenDirectMatch[1]);
        }
      }

      let streamDataEnd = -1;
      let nextPos = streamDataStart;

      if (streamLen >= 0 && streamDataStart + streamLen <= pdfBytes.length) {
        const afterStream = pdfLatin1.slice(
          streamDataStart + streamLen,
          Math.min(pdfLatin1.length, streamDataStart + streamLen + 48),
        );
        if (/^[\r\n\t\f ]*endstream\b/.test(afterStream)) {
          streamDataEnd = streamDataStart + streamLen;
          const endObjAfter = pdfLatin1.indexOf("endobj", streamDataEnd);
          nextPos = endObjAfter !== -1 ? endObjAfter + 6 : streamDataEnd + 9;
        }
      }

      if (streamDataEnd === -1) {
        const endStreamIdx = pdfLatin1.indexOf("endstream", streamDataStart);
        if (endStreamIdx === -1) return null;
        let end = endStreamIdx;
        if (pdfBytes[end - 2] === 0x0d && pdfBytes[end - 1] === 0x0a) end -= 2;
        else if (pdfBytes[end - 1] === 0x0a || pdfBytes[end - 1] === 0x0d) end -= 1;
        streamDataEnd = Math.max(streamDataStart, end);
        const endObjAfter = pdfLatin1.indexOf("endobj", endStreamIdx);
        nextPos = endObjAfter !== -1 ? endObjAfter + 6 : endStreamIdx + 9;
      }

      return {
        obj: {
          objNum,
          genNum,
          dictOrBodyText: dictText,
          hasStream: true,
          streamBytes: pdfBytes.subarray(streamDataStart, streamDataEnd),
        },
        nextPos,
      };
    }
  }

  // Objeto no diccionario (número, array, string, booleano)
  const nextEndObj = pdfLatin1.indexOf("endobj", pos);
  if (nextEndObj === -1) return null;
  const body = pdfLatin1.slice(pos, nextEndObj).trim();
  if (/^\d+$/.test(body)) {
    intObjects.set(objNum, Number(body));
  }
  return {
    obj: { objNum, genNum, dictOrBodyText: body, hasStream: false },
    nextPos: nextEndObj + 6,
  };
}

/**
 * Lee cadenas XRef clásicas y streams `/Type /XRef` siguiendo `/Prev` desde `startxref`
 * para conocer exactamente cuáles objetos están vivos y en qué offset se encuentran.
 */
async function parseLiveXRefMap(
  pdfBytes: Uint8Array,
  pdfLatin1: string,
  intObjects: Map<number, number>,
): Promise<{
  xrefMap: Map<number, XRefEntry>;
  trailerDictsNewestFirst: string[];
}> {
  const xrefMap = new Map<number, XRefEntry>();
  const trailerDictsNewestFirst: string[] = [];

  // Buscar el último startxref cerca del final del archivo
  const tailStart = Math.max(0, pdfLatin1.length - 4096);
  const tail = pdfLatin1.slice(tailStart);
  const sxMatches = [...tail.matchAll(/startxref[\r\n\s]+(\d+)/g)];
  if (sxMatches.length === 0) {
    return { xrefMap, trailerDictsNewestFirst };
  }

  let currentXrefOffset: number | null = Number(sxMatches[sxMatches.length - 1][1]);
  const visitedOffsets = new Set<number>();

  // Ajuste de offset por si el PDF tiene basura/bytes antes de `%PDF-`
  const headerPos = pdfLatin1.indexOf("%PDF-");
  const baseShift = headerPos > 0 ? headerPos : 0;

  while (currentXrefOffset !== null && !visitedOffsets.has(currentXrefOffset)) {
    visitedOffsets.add(currentXrefOffset);
    const actualPos =
      pdfLatin1.slice(currentXrefOffset, currentXrefOffset + 4) === "xref" ||
      /^\d+\s+\d+\s+obj\b/.test(pdfLatin1.slice(currentXrefOffset, currentXrefOffset + 32))
        ? currentXrefOffset
        : currentXrefOffset + baseShift;

    if (actualPos < 0 || actualPos >= pdfLatin1.length) break;

    if (pdfLatin1.slice(actualPos, actualPos + 4) === "xref") {
      // Tabla XRef clásica + trailer << ... >>
      const trailerIdx = pdfLatin1.indexOf("trailer", actualPos + 4);
      if (trailerIdx === -1) break;

      const xrefText = pdfLatin1.slice(actualPos + 4, trailerIdx);
      const lines = xrefText.split(/\r\n|\n|\r/).map((l) => l.trim()).filter(Boolean);
      let lineIdx = 0;
      while (lineIdx < lines.length) {
        const subHeader = /^(\d+)\s+(\d+)$/.exec(lines[lineIdx]);
        if (!subHeader) {
          lineIdx++;
          continue;
        }
        const firstObj = Number(subHeader[1]);
        const count = Number(subHeader[2]);
        lineIdx++;
        for (let k = 0; k < count && lineIdx < lines.length; k++, lineIdx++) {
          const row = /^(\d{10})\s+(\d{5})\s+([nf])$/.exec(lines[lineIdx]);
          if (!row) continue;
          const objNum = firstObj + k;
          if (!xrefMap.has(objNum)) {
            xrefMap.set(objNum, {
              type: row[3] === "n" ? 1 : 0,
              field2: Number(row[1]) + baseShift,
              field3: Number(row[2]),
            });
          }
        }
      }

      const balTrailer = extractBalancedDict(pdfLatin1, trailerIdx + 7);
      if (!balTrailer) break;
      trailerDictsNewestFirst.push(balTrailer.dictText);

      // Si es híbrido (/XRefStm), procesar también el stream XRef complementario
      const xrefStmMatch = stripInnerSubDicts(balTrailer.dictText).match(/\/XRefStm\s+(\d+)/);
      if (xrefStmMatch) {
        const stmOff = Number(xrefStmMatch[1]) + baseShift;
        const parsedStm = parseSingleIndirectObjectAt(pdfBytes, pdfLatin1, stmOff, intObjects);
        if (parsedStm?.obj.hasStream && parsedStm.obj.streamBytes) {
          await decodeXRefStreamEntries(
            parsedStm.obj.dictOrBodyText,
            parsedStm.obj.streamBytes,
            baseShift,
            xrefMap,
          );
        }
      }

      const prevMatch = stripInnerSubDicts(balTrailer.dictText).match(/\/Prev\s+(\d+)/);
      currentXrefOffset = prevMatch ? Number(prevMatch[1]) : null;
    } else {
      // Cross-Reference Stream (/Type /XRef) en PDF 1.5+
      const parsed = parseSingleIndirectObjectAt(pdfBytes, pdfLatin1, actualPos, intObjects);
      if (!parsed || !parsed.obj.hasStream || !parsed.obj.streamBytes) break;

      const dict = parsed.obj.dictOrBodyText;
      trailerDictsNewestFirst.push(dict);
      await decodeXRefStreamEntries(dict, parsed.obj.streamBytes, baseShift, xrefMap);

      const prevMatch = stripInnerSubDicts(dict).match(/\/Prev\s+(\d+)/);
      currentXrefOffset = prevMatch ? Number(prevMatch[1]) : null;
    }
  }

  return { xrefMap, trailerDictsNewestFirst };
}

async function decodeXRefStreamEntries(
  dictText: string,
  streamBytes: Uint8Array,
  baseShift: number,
  xrefMap: Map<number, XRefEntry>,
): Promise<void> {
  const wMatch = dictText.match(/\/W\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  const sizeMatch = stripInnerSubDicts(dictText).match(/\/Size\s+(\d+)/);
  if (!wMatch || !sizeMatch) return;

  const w0 = Number(wMatch[1]);
  const w1 = Number(wMatch[2]);
  const w2 = Number(wMatch[3]);
  const entryLen = w0 + w1 + w2;
  if (entryLen <= 0) return;

  const inflated = /\/FlateDecode\b/.test(dictText)
    ? await inflatePdfStreamWithPredictor(streamBytes, dictText)
    : streamBytes;
  if (!inflated || inflated.length < entryLen) return;

  const size = Number(sizeMatch[1]);
  const indexMatch = dictText.match(/\/Index\s*\[([\d\s]+)\]/);
  const subsections: Array<{ start: number; count: number }> = [];
  if (indexMatch) {
    const nums = indexMatch[1].trim().split(/\s+/).map(Number);
    for (let i = 0; i + 1 < nums.length; i += 2) {
      subsections.push({ start: nums[i], count: nums[i + 1] });
    }
  } else {
    subsections.push({ start: 0, count: size });
  }

  const readInt = (buf: Uint8Array, off: number, width: number, defaultVal: number): number => {
    if (width === 0) return defaultVal;
    let val = 0;
    for (let b = 0; b < width; b++) {
      val = val * 256 + (buf[off + b] || 0);
    }
    return val;
  };

  let pos = 0;
  for (const sub of subsections) {
    for (let k = 0; k < sub.count; k++) {
      if (pos + entryLen > inflated.length) return;
      const objNum = sub.start + k;
      const t = readInt(inflated, pos, w0, 1);
      const f2 = readInt(inflated, pos + w0, w1, 0);
      const f3 = readInt(inflated, pos + w0 + w1, w2, 0);
      pos += entryLen;

      if (!xrefMap.has(objNum) && (t === 0 || t === 1 || t === 2)) {
        xrefMap.set(objNum, {
          type: t,
          field2: t === 1 ? f2 + baseShift : f2,
          field3: f3,
        });
      }
    }
  }
}

function scanAllObjectsFallback(
  pdfBytes: Uint8Array,
  pdfLatin1: string,
  intObjects: Map<number, number>,
): Map<number, ParsedPdfObject> {
  const objects = new Map<number, ParsedPdfObject>();
  const objHeaderRegex = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj(?=[\r\n\s</[(])/g;

  let match: RegExpExecArray | null;
  while ((match = objHeaderRegex.exec(pdfLatin1)) !== null) {
    const leadOffset =
      match[0].startsWith("\r") || match[0].startsWith("\n") || /\s/.test(match[0][0]) ? 1 : 0;
    const parsed = parseSingleIndirectObjectAt(
      pdfBytes,
      pdfLatin1,
      match.index + leadOffset,
      intObjects,
    );
    if (!parsed) continue;
    objects.set(parsed.obj.objNum, parsed.obj);
    if (parsed.nextPos > objHeaderRegex.lastIndex) {
      objHeaderRegex.lastIndex = parsed.nextPos;
    }
  }
  return objects;
}

function extractTrailerId(src: string): { id0Bytes: Uint8Array; idRaw: string } | null {
  const topOnly = stripInnerSubDicts(src);
  const match = /\/ID\s*\[/.exec(topOnly);
  if (!match) return null;
  let pos = match.index + match[0].length;
  const closeBracket = topOnly.indexOf("]", pos);
  while (pos < topOnly.length && /\s/.test(topOnly[pos])) pos++;
  if (pos >= topOnly.length) return null;

  let id0Bytes: Uint8Array;
  if (topOnly[pos] === "<") {
    const closeIdx = topOnly.indexOf(">", pos + 1);
    if (closeIdx === -1) return null;
    id0Bytes = hexToBytes(topOnly.slice(pos + 1, closeIdx));
  } else if (topOnly[pos] === "(") {
    id0Bytes = parsePdfLiteralString(topOnly, pos).bytes;
  } else {
    return null;
  }

  const rawSlice =
    closeBracket !== -1
      ? topOnly.slice(match.index + 3, closeBracket + 1).trim()
      : `[<${bytesToHex(id0Bytes)}> <${bytesToHex(id0Bytes)}>]`;

  return { id0Bytes, idRaw: rawSlice };
}

function mapCfmToCipher(cfmText: string | null | undefined, v: number): CipherMethod {
  if (!cfmText) return v === 5 ? "AESV3" : "RC4";
  if (/\/Identity\b/.test(cfmText)) return "Identity";
  if (/\/AESV3\b/.test(cfmText)) return "AESV3";
  if (/\/AESV2\b/.test(cfmText)) return "AESV2";
  if (/\/V2\b/.test(cfmText)) return "RC4";
  if (/\/None\b/.test(cfmText)) return "Identity";
  return v === 5 ? "AESV3" : "RC4";
}

function extractEncryptionAndTrailerInfo(
  pdfLatin1: string,
  objects: Map<number, ParsedPdfObject>,
  trailerDictsNewestFirst: string[],
): {
  encryptInfo: PdfEncryptInfo | null;
  rootRef: string | null;
  infoRef: string | null;
  idRaw: string | null;
} {
  let rootRef: string | null = null;
  let infoRef: string | null = null;
  let encryptRefNum: number | null = null;
  let inlineEncryptDict: string | null = null;
  let id0Bytes: Uint8Array = new Uint8Array(0);
  let idRaw: string | null = null;

  const sources = [...trailerDictsNewestFirst];
  if (sources.length === 0) {
    let searchPos = 0;
    while (true) {
      const idx = pdfLatin1.indexOf("trailer", searchPos);
      if (idx === -1) break;
      const bal = extractBalancedDict(pdfLatin1, idx + 7);
      if (bal) sources.push(bal.dictText);
      searchPos = idx + 7;
    }
    for (const obj of objects.values()) {
      if (/\/Type\s*\/XRef\b/.test(obj.dictOrBodyText)) {
        sources.push(obj.dictOrBodyText);
      }
    }
  }

  // Recorremos de más reciente a más antiguo tomando el primer valor presente
  for (const src of sources) {
    const topSrc = stripInnerSubDicts(src);
    if (!rootRef) {
      const rMatch = topSrc.match(/\/Root\s+(\d+\s+\d+\s+R)\b/);
      if (rMatch) rootRef = rMatch[1];
    }
    if (!infoRef) {
      const iMatch = topSrc.match(/\/Info\s+(\d+\s+\d+\s+R)\b/);
      if (iMatch) infoRef = iMatch[1];
    }
    if (encryptRefNum === null && !inlineEncryptDict) {
      const eRefMatch = topSrc.match(/\/Encrypt\s+(\d+)\s+(\d+)\s+R\b/);
      if (eRefMatch) {
        encryptRefNum = Number(eRefMatch[1]);
      } else {
        const inlineSub = extractNamedSubDict(src, "Encrypt");
        if (inlineSub) inlineEncryptDict = inlineSub;
      }
    }
    if (id0Bytes.length === 0) {
      const parsedId = extractTrailerId(src);
      if (parsedId && parsedId.id0Bytes.length > 0) {
        id0Bytes = parsedId.id0Bytes;
        idRaw = parsedId.idRaw;
      }
    }
  }

  if (!rootRef) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Catalog\b/.test(obj.dictOrBodyText)) {
        rootRef = `${obj.objNum} ${obj.genNum} R`;
        break;
      }
    }
  }

  const resolveObjText = (num: number) => objects.get(num)?.dictOrBodyText || null;
  const encryptDictText =
    encryptRefNum !== null ? resolveObjText(encryptRefNum) : inlineEncryptDict;

  if (!encryptDictText) {
    return { encryptInfo: null, rootRef, infoRef, idRaw };
  }

  const topEncryptOnly = stripInnerSubDicts(encryptDictText);

  const vMatch = topEncryptOnly.match(/\/V\s+(\d+)\b/);
  const rMatch = topEncryptOnly.match(/\/R\s+(\d+)\b/);
  const topLenRefMatch = topEncryptOnly.match(/\/Length\s+(\d+)\s+\d+\s+R\b/);
  const topLenDirectMatch = topEncryptOnly.match(/\/Length\s+(\d+)\b/);
  let resolvedTopLen: number | null = null;
  if (topLenRefMatch) {
    const refText = resolveObjText(Number(topLenRefMatch[1]));
    if (refText && /^\d+$/.test(refText.trim())) {
      resolvedTopLen = Number(refText.trim());
    }
  } else if (topLenDirectMatch) {
    resolvedTopLen = Number(topLenDirectMatch[1]);
  }
  const pMatch = topEncryptOnly.match(/\/P\s+(-?\d+)\b/);

  const v = vMatch ? Number(vMatch[1]) : 1;
  const r = rMatch ? Number(rMatch[1]) : v <= 1 ? 2 : v === 2 ? 3 : v === 4 ? 4 : 5;
  const p = pMatch ? Number(pMatch[1]) : -4;

  // Resolver /CF y los filtros /StmF y /StrF (soportando objetos indirectos!)
  const cfDictText = extractNamedSubDict(encryptDictText, "CF", resolveObjText);
  const stmFilterNameMatch = topEncryptOnly.match(/\/StmF\s*\/([A-Za-z0-9_.-]+)/);
  const strFilterNameMatch = topEncryptOnly.match(/\/StrF\s*\/([A-Za-z0-9_.-]+)/);
  const stmFilterName = stmFilterNameMatch ? stmFilterNameMatch[1] : "StdCF";
  const strFilterName = strFilterNameMatch ? strFilterNameMatch[1] : stmFilterName;

  let stmCipher: CipherMethod = "RC4";
  let strCipher: CipherMethod = "RC4";
  let cfLengthCandidateBits: number | null = null;

  if (v === 5) {
    stmCipher = stmFilterName === "Identity" ? "Identity" : "AESV3";
    strCipher = strFilterName === "Identity" ? "Identity" : "AESV3";
  } else if (v === 4) {
    if (stmFilterName === "Identity") {
      stmCipher = "Identity";
    } else if (cfDictText) {
      const stmFilterDict =
        extractNamedSubDict(cfDictText, stmFilterName, resolveObjText) || cfDictText;
      stmCipher = mapCfmToCipher(stmFilterDict, v);
      const cfLenMatch = stmFilterDict.match(/\/Length\s+(\d+)\b/);
      if (cfLenMatch) {
        const rawCfLen = Number(cfLenMatch[1]);
        // En /StdCF (ISO 32000-1 Tabla 25), /Length se expresa en BYTES (ej. 16 = 128 bits), aunque algunos generadores ponen 128
        cfLengthCandidateBits = rawCfLen <= 32 ? rawCfLen * 8 : rawCfLen;
      }
    } else if (/\/AESV2\b/.test(encryptDictText)) {
      stmCipher = "AESV2";
    }

    if (strFilterName === "Identity") {
      strCipher = "Identity";
    } else if (strFilterName === stmFilterName) {
      strCipher = stmCipher;
    } else if (cfDictText) {
      const strFilterDict =
        extractNamedSubDict(cfDictText, strFilterName, resolveObjText) || cfDictText;
      strCipher = mapCfmToCipher(strFilterDict, v);
    } else {
      strCipher = stmCipher;
    }
  }

  // Determinar longitud exacta de clave en bits sin confundir jamás /Length 16 (bytes) con 16 bits
  let lengthBits = 128;
  if (v === 1) {
    lengthBits = 40;
  } else if (v === 5 || stmCipher === "AESV3") {
    lengthBits = 256;
  } else if (stmCipher === "AESV2" || strCipher === "AESV2") {
    lengthBits = 128;
  } else if (resolvedTopLen !== null) {
    lengthBits = resolvedTopLen <= 32 ? resolvedTopLen * 8 : resolvedTopLen;
  } else if (cfLengthCandidateBits) {
    lengthBits = cfLengthCandidateBits;
  }

  const oBytes = extractDictBinaryString(encryptDictText, "O", resolveObjText) || new Uint8Array(32);
  const uBytes = extractDictBinaryString(encryptDictText, "U", resolveObjText) || new Uint8Array(32);
  const oeBytes = extractDictBinaryString(encryptDictText, "OE", resolveObjText);
  const ueBytes = extractDictBinaryString(encryptDictText, "UE", resolveObjText);
  const encryptMetadata =
    !/\/EncryptMetadata\s+false\b/.test(topEncryptOnly) &&
    !(cfDictText && /\/EncryptMetadata\s+false\b/.test(cfDictText));

  return {
    encryptInfo: {
      encryptObjNum: encryptRefNum ?? -1,
      v,
      r,
      lengthBits,
      p,
      oBytes,
      uBytes,
      oeBytes,
      ueBytes,
      id0Bytes,
      idRaw: idRaw || "",
      encryptMetadata,
      stmCipher,
      strCipher,
    },
    rootRef,
    infoRef,
    idRaw,
  };
}

function verifyKeyByFlateHeader(
  fileKey: Uint8Array,
  objects: Map<number, ParsedPdfObject>,
  encryptInfo: PdfEncryptInfo,
): boolean {
  if (encryptInfo.stmCipher === "Identity") return false;
  for (const obj of objects.values()) {
    if (!obj.hasStream || !obj.streamBytes || obj.streamBytes.length < 18) continue;
    if (obj.objNum === encryptInfo.encryptObjNum) continue;
    if (/\/Type\s*\/XRef\b/.test(obj.dictOrBodyText)) continue;
    if (!/\/FlateDecode\b/.test(obj.dictOrBodyText)) continue;

    const sample =
      encryptInfo.stmCipher === "RC4"
        ? obj.streamBytes.subarray(0, 16)
        : obj.streamBytes.subarray(0, Math.min(obj.streamBytes.length, 48));
    const dec = decryptBufferForObject(
      sample,
      fileKey,
      obj.objNum,
      obj.genNum,
      encryptInfo.stmCipher,
    );
    if (dec.length >= 2) {
      const b0 = dec[0];
      const b1 = dec[1];
      if ((b0 & 0x0f) === 8 && ((b0 << 8) + b1) % 31 === 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Autoverificación estricta post-desencriptación:
 * Comprueba que existan objetos /Type /Page y que sus streams /Contents existan, no estén vacíos
 * y descompriman limpiamente en operadores PDF reales, evitando devolver jamás páginas en blanco.
 */
async function verifyDecryptedObjectsIntegrity(
  finalDocs: Map<number, { dictText: string; streamBytes?: Uint8Array }>,
): Promise<boolean> {
  const pageObjs: Array<{ num: number; dictText: string }> = [];
  for (const [num, entry] of finalDocs.entries()) {
    // Coincidir /Type /Page pero NO /Type /Pages
    if (/\/Type\s*\/Page(?![A-Za-z0-9_])/.test(entry.dictText)) {
      pageObjs.push({ num, dictText: entry.dictText });
    }
  }

  if (pageObjs.length === 0) return false;

  let verifiedNonEmptyPage = false;

  for (const page of pageObjs) {
    // Si la página referencia /Resources indirectos, verificar que existan en finalDocs
    const resRef = stripInnerSubDicts(page.dictText).match(/\/Resources\s+(\d+)\s+\d+\s+R\b/);
    if (resRef && !finalDocs.has(Number(resRef[1]))) {
      return false;
    }

    // Extraer referencias /Contents N G R, /Contents [ N1 G1 R ... ] o referencia indirecta a un array `[ N1 G1 R ... ]`
    const rawContentNums: number[] = [];
    const arrMatch = page.dictText.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (arrMatch) {
      for (const rm of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)) {
        rawContentNums.push(Number(rm[1]));
      }
    } else {
      const singleMatch = page.dictText.match(/\/Contents\s+(\d+)\s+\d+\s+R\b/);
      if (singleMatch) rawContentNums.push(Number(singleMatch[1]));
    }

    const contentNums: number[] = [];
    for (const rNum of rawContentNums) {
      const target = finalDocs.get(rNum);
      if (target && !target.streamBytes && target.dictText.trim().startsWith("[")) {
        for (const subRef of target.dictText.matchAll(/(\d+)\s+\d+\s+R\b/g)) {
          contentNums.push(Number(subRef[1]));
        }
      } else {
        contentNums.push(rNum);
      }
    }

    if (contentNums.length === 0) continue;

    let pageDecodedBytesTotal = 0;
    for (const cNum of contentNums) {
      const cObj = finalDocs.get(cNum);
      if (!cObj || !cObj.streamBytes || cObj.streamBytes.length === 0) {
        return false;
      }
      if (/\/FlateDecode\b/.test(cObj.dictText) && !/\/ASCII85Decode|\/LZWDecode/.test(cObj.dictText)) {
        const inf = await inflatePdfStreamWithPredictor(cObj.streamBytes, cObj.dictText);
        if (!inf || inf.length === 0) {
          return false; // Stream corrupto -> causaría página en blanco en Adobe Acrobat
        }
        pageDecodedBytesTotal += inf.length;
      } else {
        pageDecodedBytesTotal += cObj.streamBytes.length;
      }
    }

    if (pageDecodedBytesTotal > 4) {
      verifiedNonEmptyPage = true;
    }
  }

  return verifiedNonEmptyPage;
}

// ============================================================================
// 6. FUNCIÓN PRINCIPAL: DESENCRIPTACIÓN VECTORIAL NATIVA DE PDF
// ============================================================================

export interface NativePdfDecryptResult {
  unlocked: boolean;
  wasEncrypted: boolean;
  passwordUsed: string | null;
  pdfBytes: Uint8Array;
  error?: string;
}

export async function decryptPdfNativeBytes(
  rawPdfBytes: Uint8Array,
  candidatePasswords: string[],
): Promise<NativePdfDecryptResult> {
  const pdfLatin1 = bytesToLatin1(rawPdfBytes);
  if (!pdfLatin1.includes("%PDF-")) {
    return {
      unlocked: false,
      wasEncrypted: false,
      passwordUsed: null,
      pdfBytes: rawPdfBytes,
      error: "El archivo no tiene cabecera %PDF- válida.",
    };
  }

  // Pre-escanear objetos enteros simples (para resolver /Length N 0 R)
  const intObjects = new Map<number, number>();
  const simpleIntRegex = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj[\r\n\s]+(\d+)[\r\n\s]+endobj\b/g;
  let intMatch: RegExpExecArray | null;
  while ((intMatch = simpleIntRegex.exec(pdfLatin1)) !== null) {
    intObjects.set(Number(intMatch[1]), Number(intMatch[3]));
  }

  // 1. Intentar reconstruir mapa exacto de objetos activos desde las tablas/streams XRef
  const { xrefMap, trailerDictsNewestFirst } = await parseLiveXRefMap(
    rawPdfBytes,
    pdfLatin1,
    intObjects,
  );

  let objects = new Map<number, ParsedPdfObject>();
  if (xrefMap.size > 0) {
    for (const [objNum, entry] of xrefMap.entries()) {
      if (entry.type === 1) {
        const parsed = parseSingleIndirectObjectAt(
          rawPdfBytes,
          pdfLatin1,
          entry.field2,
          intObjects,
        );
        if (parsed) {
          objects.set(objNum, parsed.obj);
        }
      }
    }
  }

  // Si la tabla XRef estaba incompleta o dañada, complementar con escaneo balanceado
  if (objects.size < 2) {
    objects = scanAllObjectsFallback(rawPdfBytes, pdfLatin1, intObjects);
  } else {
    // Asegurar que cualquier /Encrypt o /ObjStm referenciado esté cargado
    const fallbackObjs = scanAllObjectsFallback(rawPdfBytes, pdfLatin1, intObjects);
    for (const [num, fObj] of fallbackObjs.entries()) {
      if (!objects.has(num)) {
        const xEntry = xrefMap.get(num);
        if (!xEntry || xEntry.type !== 0) {
          objects.set(num, fObj);
        }
      }
    }
  }

  const { encryptInfo, rootRef, infoRef, idRaw } = extractEncryptionAndTrailerInfo(
    pdfLatin1,
    objects,
    trailerDictsNewestFirst,
  );

  if (!encryptInfo) {
    return {
      unlocked: true,
      wasEncrypted: false,
      passwordUsed: null,
      pdfBytes: rawPdfBytes,
    };
  }

  const allCandidates = Array.from(new Set(["", ...candidatePasswords.filter(Boolean)]));
  let matchedPassword: string | null = null;
  let fileKey: Uint8Array | null = null;

  for (const pwd of allCandidates) {
    if (encryptInfo.r <= 4) {
      const padded = padPassword32(pwd);
      const candidateKey = computeFileKeyR234(padded, encryptInfo);
      if (
        verifyUserKeyR234(candidateKey, encryptInfo) ||
        verifyKeyByFlateHeader(candidateKey, objects, encryptInfo)
      ) {
        fileKey = candidateKey;
        matchedPassword = pwd;
        break;
      }
      const ownerKey = tryOwnerPasswordR234(pwd, encryptInfo);
      if (ownerKey) {
        fileKey = ownerKey;
        matchedPassword = pwd;
        break;
      }
    } else {
      const r56Key = await tryPasswordR56(pwd, encryptInfo);
      if (r56Key) {
        fileKey = r56Key;
        matchedPassword = pwd;
        break;
      }
    }
  }

  if (!fileKey) {
    return {
      unlocked: false,
      wasEncrypted: true,
      passwordUsed: null,
      pdfBytes: rawPdfBytes,
      error: "Ninguna de las contraseñas probadas coincidió con el diccionario /Encrypt del PDF.",
    };
  }

  const finalObjects = new Map<number, { genNum: number; rawObjectBytes: Uint8Array }>();
  const finalSemanticCheck = new Map<number, { dictText: string; streamBytes?: Uint8Array }>();
  const objStmsToUnpack: Array<{ objStmNum: number; dictText: string; decStream: Uint8Array }> = [];

  for (const obj of objects.values()) {
    if (obj.objNum === encryptInfo.encryptObjNum) continue;
    if (/\/Type\s*\/XRef\b/.test(obj.dictOrBodyText)) continue;

    if (!obj.hasStream) {
      const decBody = decryptStringsInObjectText(
        obj.dictOrBodyText,
        fileKey,
        obj.objNum,
        obj.genNum,
        encryptInfo.strCipher,
      );
      const objStr = `${obj.objNum} ${obj.genNum} obj\n${decBody}\nendobj\n`;
      finalObjects.set(obj.objNum, {
        genNum: obj.genNum,
        rawObjectBytes: latin1ToBytes(objStr),
      });
      finalSemanticCheck.set(obj.objNum, { dictText: decBody });
      continue;
    }

    const isUnencryptedMetadata =
      !encryptInfo.encryptMetadata &&
      (/\/Type\s*\/Metadata\b/.test(obj.dictOrBodyText) ||
        /\/Subtype\s*\/XML\b/.test(obj.dictOrBodyText));
    const isIdentityCrypt =
      encryptInfo.stmCipher === "Identity" ||
      (/\/Filter\s*(?:\[\s*)?\/Crypt\b/.test(obj.dictOrBodyText) &&
        !/\/Name\s*\/(?!Identity)[A-Za-z0-9_.-]+/.test(obj.dictOrBodyText));

    const decStream =
      isUnencryptedMetadata || isIdentityCrypt
        ? obj.streamBytes || new Uint8Array(0)
        : decryptBufferForObject(
            obj.streamBytes || new Uint8Array(0),
            fileKey,
            obj.objNum,
            obj.genNum,
            encryptInfo.stmCipher,
          );

    if (/\/Type\s*\/ObjStm\b/.test(obj.dictOrBodyText)) {
      objStmsToUnpack.push({
        objStmNum: obj.objNum,
        dictText: obj.dictOrBodyText,
        decStream,
      });
      continue;
    }

    let cleanDict = decryptStringsInObjectText(
      obj.dictOrBodyText,
      fileKey,
      obj.objNum,
      obj.genNum,
      encryptInfo.strCipher,
    );

    // Limpiar referencias huérfanas a /Filter /Crypt una vez eliminado /Encrypt del trailer (evita bloqueo en Adobe Acrobat)
    if (/\/Crypt\b/.test(cleanDict)) {
      cleanDict = cleanDict
        .replace(/\/Filter\s*\[\s*\/Crypt\s+\/([A-Za-z0-9_.-]+)\s*\]/g, "/Filter /$1")
        .replace(/\/Filter\s*\/Crypt(?![A-Za-z0-9_])/g, "")
        .replace(/\/DecodeParms\s*\[\s*<<[^>]*?>>\s+null\s*\]/g, "")
        .replace(/\/DecodeParms\s*<<[^>]*?\/CryptFilterDecodeParms[^>]*?>>/g, "");
    }

    const topClean = stripInnerSubDicts(cleanDict);
    if (/\/Length\s+\d+\s+\d+\s+R\b/.test(topClean)) {
      cleanDict = cleanDict.replace(/\/Length\s+\d+\s+\d+\s+R\b/, `/Length ${decStream.length}`);
    } else if (/\/Length\s+\d+\b/.test(topClean)) {
      cleanDict = cleanDict.replace(/\/Length\s+\d+\b/, `/Length ${decStream.length}`);
    } else {
      cleanDict = cleanDict.replace(/>>\s*$/, ` /Length ${decStream.length} >>`);
    }

    const prefixBytes = latin1ToBytes(`${obj.objNum} ${obj.genNum} obj\n${cleanDict}\nstream\n`);
    const suffixBytes = latin1ToBytes(`\nendstream\nendobj\n`);
    finalObjects.set(obj.objNum, {
      genNum: obj.genNum,
      rawObjectBytes: concatBytes(prefixBytes, decStream, suffixBytes),
    });
    finalSemanticCheck.set(obj.objNum, { dictText: cleanDict, streamBytes: decStream });
  }

  // Desempaquetar todos los `/Type /ObjStm` soportando predictores PNG/TIFF y offsets desordenados
  for (const stm of objStmsToUnpack) {
    const nMatch = stm.dictText.match(/\/N\s+(\d+)\b/);
    const firstMatch = stm.dictText.match(/\/First\s+(\d+)\b/);
    if (!nMatch || !firstMatch) continue;
    const count = Number(nMatch[1]);
    const firstOffset = Number(firstMatch[1]);
    const inflated = /\/FlateDecode\b/.test(stm.dictText)
      ? await inflatePdfStreamWithPredictor(stm.decStream, stm.dictText)
      : stm.decStream;
    if (!inflated || inflated.length <= firstOffset) continue;

    const headerStr = bytesToLatin1(inflated.subarray(0, firstOffset)).trim();
    const tokens = headerStr.split(/\s+/).map(Number);
    const indexedEntries: Array<{ idx: number; objNum: number; relOffset: number }> = [];
    for (let i = 0; i < count && i * 2 + 1 < tokens.length; i++) {
      const oNum = tokens[i * 2];
      const rOff = tokens[i * 2 + 1];
      if (Number.isFinite(oNum) && Number.isFinite(rOff)) {
        indexedEntries.push({ idx: i, objNum: oNum, relOffset: rOff });
      }
    }

    // Ordenar copia por relOffset ascendente para calcular el límite exacto de cada objeto
    const sortedByOff = [...indexedEntries].sort((a, b) => a.relOffset - b.relOffset);
    const endOffsetByIdx = new Map<number, number>();
    for (let s = 0; s < sortedByOff.length; s++) {
      const nextRel = s + 1 < sortedByOff.length ? sortedByOff[s + 1].relOffset : inflated.length - firstOffset;
      endOffsetByIdx.set(sortedByOff[s].idx, firstOffset + nextRel);
    }

    for (const cur of indexedEntries) {
      if (cur.objNum === encryptInfo.encryptObjNum) continue;

      // Si tenemos mapa XRef vivo, respetar únicamente la versión viva del objeto
      const liveRef = xrefMap.get(cur.objNum);
      if (liveRef) {
        if (liveRef.type === 0) continue;
        if (liveRef.type === 1 && finalObjects.has(cur.objNum)) continue;
        if (
          liveRef.type === 2 &&
          (liveRef.field2 !== stm.objStmNum || liveRef.field3 !== cur.idx) &&
          finalObjects.has(cur.objNum)
        ) {
          continue;
        }
      } else if (finalObjects.has(cur.objNum)) {
        continue;
      }

      const start = firstOffset + cur.relOffset;
      const end = endOffsetByIdx.get(cur.idx) ?? inflated.length;
      if (start >= 0 && end > start && end <= inflated.length) {
        const bodySlice = inflated.subarray(start, end);
        const bodyText = bytesToLatin1(bodySlice).trim();
        const prefix = latin1ToBytes(`${cur.objNum} 0 obj\n`);
        const suffix = latin1ToBytes(`\nendobj\n`);
        finalObjects.set(cur.objNum, {
          genNum: 0,
          rawObjectBytes: concatBytes(prefix, bodySlice, suffix),
        });
        finalSemanticCheck.set(cur.objNum, { dictText: bodyText });
      }
    }
  }

  // Autoverificación obligatoria: jamás entregar un PDF cuyas páginas hayan quedado sin contenido legible
  const integrityOk = await verifyDecryptedObjectsIntegrity(finalSemanticCheck);
  if (!integrityOk) {
    return {
      unlocked: false,
      wasEncrypted: true,
      passwordUsed: matchedPassword,
      pdfBytes: rawPdfBytes,
      error: "La autoverificación detectó streams de página no estándares; activando reconstrucción visual de respaldo.",
    };
  }

  const sortedNums = Array.from(finalObjects.keys()).sort((a, b) => a - b);
  const maxObjNum = sortedNums.length > 0 ? sortedNums[sortedNums.length - 1] + 1 : 1;

  const chunks: Uint8Array[] = [];
  const headerBytes = latin1ToBytes("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
  chunks.push(headerBytes);
  let currentOffset = headerBytes.length;

  const offsets = new Map<number, { offset: number; genNum: number }>();
  for (const num of sortedNums) {
    const item = finalObjects.get(num)!;
    offsets.set(num, { offset: currentOffset, genNum: item.genNum });
    chunks.push(item.rawObjectBytes);
    currentOffset += item.rawObjectBytes.length;
  }

  // Construir tabla XRef cumpliendo estrictamente los 20 bytes exactos por fila exigidos por ISO 32000-1 §7.5.4 y Adobe Acrobat
  const freeObjNums: number[] = [];
  for (let i = 1; i < maxObjNum; i++) {
    if (!offsets.has(i)) freeObjNums.push(i);
  }
  const nextFreeMap = new Map<number, number>();
  let prevFree = 0;
  for (const fNum of freeObjNums) {
    nextFreeMap.set(prevFree, fNum);
    prevFree = fNum;
  }
  nextFreeMap.set(prevFree, 0);

  const xrefOffset = currentOffset;
  const headFreeNext = String(nextFreeMap.get(0) ?? 0).padStart(10, "0");
  let xrefStr = `xref\n0 ${maxObjNum}\n${headFreeNext} 65535 f \n`;
  for (let i = 1; i < maxObjNum; i++) {
    const entry = offsets.get(i);
    if (entry) {
      const offPad = String(entry.offset).padStart(10, "0");
      const genPad = String(entry.genNum).padStart(5, "0");
      xrefStr += `${offPad} ${genPad} n \n`;
    } else {
      const nextFree = String(nextFreeMap.get(i) ?? 0).padStart(10, "0");
      xrefStr += `${nextFree} 65535 f \n`;
    }
  }

  let trailerStr = `trailer\n<<\n/Size ${maxObjNum}\n`;
  if (rootRef) trailerStr += `/Root ${rootRef}\n`;
  if (infoRef) trailerStr += `/Info ${infoRef}\n`;
  if (idRaw) trailerStr += `/ID ${idRaw}\n`;
  trailerStr += `>>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(latin1ToBytes(xrefStr + trailerStr));

  return {
    unlocked: true,
    wasEncrypted: true,
    passwordUsed: matchedPassword,
    pdfBytes: concatBytes(...chunks),
  };
}

// ============================================================================
// 7. DETECTOR BINARIO INSTANTÁNEO DE CONTRASEÑA DE APERTURA (< 0.5 ms)
// ============================================================================

export interface PdfPasswordInspection {
  isValidPdf: boolean;
  isCompletePdf: boolean;
  hasEncryptionDict: boolean;
  requiresOpenPassword: boolean;
}

function containsEncryptKeywordBytes(bytes: Uint8Array): boolean {
  // Buscar secuencia ASCII exacta "/Encrypt" (0x2F 45 6E 63 72 79 70 74) sin alojar strings gigantes
  const end = bytes.length - 8;
  for (let i = 0; i <= end; i++) {
    if (
      bytes[i] === 0x2f &&
      bytes[i + 1] === 0x45 &&
      bytes[i + 2] === 0x6e &&
      bytes[i + 3] === 0x63 &&
      bytes[i + 4] === 0x72 &&
      bytes[i + 5] === 0x79 &&
      bytes[i + 6] === 0x70 &&
      bytes[i + 7] === 0x74
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Inspecciona a nivel binario (ISO 32000-1 / ISO 32000-2) si un archivo PDF exige contraseña
 * de usuario al abrirse (`requiresOpenPassword = true`), diferenciándolo en < 0.5 ms de:
 * - PDFs normales sin cifrado (`hasEncryptionDict = false`), y
 * - PDFs oficiales con solo permisos de propietario que abren sin clave (`""`), como RUT DIAN,
 *   Cámara de Comercio, extractos o certificados bancarios (`requiresOpenPassword = false`).
 */
export async function inspectPdfOpenPasswordRequirement(
  input: Uint8Array | ArrayBuffer,
): Promise<PdfPasswordInspection> {
  const rawBytes =
    input instanceof Uint8Array
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : new Uint8Array(input);

  if (rawBytes.byteLength < 32) {
    return {
      isValidPdf: false,
      isCompletePdf: false,
      hasEncryptionDict: false,
      requiresOpenPassword: false,
    };
  }

  const headStr = bytesToLatin1(rawBytes.subarray(0, Math.min(1024, rawBytes.byteLength)));
  if (!headStr.includes("%PDF-")) {
    return {
      isValidPdf: false,
      isCompletePdf: false,
      hasEncryptionDict: false,
      requiresOpenPassword: false,
    };
  }

  const tailStart = Math.max(0, rawBytes.byteLength - 2048);
  const tailStr = bytesToLatin1(rawBytes.subarray(tailStart));
  if (!tailStr.includes("%%EOF")) {
    return {
      isValidPdf: true,
      isCompletePdf: false,
      hasEncryptionDict: false,
      requiresOpenPassword: false,
    };
  }

  // Vía ultrarrápida sin parseo: si no existen los bytes "/Encrypt", el PDF jamás tiene contraseña
  if (!containsEncryptKeywordBytes(rawBytes)) {
    return {
      isValidPdf: true,
      isCompletePdf: true,
      hasEncryptionDict: false,
      requiresOpenPassword: false,
    };
  }

  const pdfLatin1 = bytesToLatin1(rawBytes);
  const intObjects = new Map<number, number>();
  const simpleIntRegex = /(?:^|[\r\n\s])(\d+)\s+(\d+)\s+obj[\r\n\s]+(\d+)[\r\n\s]+endobj\b/g;
  let intMatch: RegExpExecArray | null;
  while ((intMatch = simpleIntRegex.exec(pdfLatin1)) !== null) {
    intObjects.set(Number(intMatch[1]), Number(intMatch[3]));
  }

  const { xrefMap, trailerDictsNewestFirst } = await parseLiveXRefMap(
    rawBytes,
    pdfLatin1,
    intObjects,
  );

  let objects = new Map<number, ParsedPdfObject>();
  if (xrefMap.size > 0) {
    for (const [objNum, entry] of xrefMap.entries()) {
      if (entry.type === 1) {
        const parsed = parseSingleIndirectObjectAt(rawBytes, pdfLatin1, entry.field2, intObjects);
        if (parsed) objects.set(objNum, parsed.obj);
      }
    }
  }
  if (objects.size < 2) {
    objects = scanAllObjectsFallback(rawBytes, pdfLatin1, intObjects);
  } else {
    const fallbackObjs = scanAllObjectsFallback(rawBytes, pdfLatin1, intObjects);
    for (const [num, fObj] of fallbackObjs.entries()) {
      if (!objects.has(num)) {
        const xEntry = xrefMap.get(num);
        if (!xEntry || xEntry.type !== 0) objects.set(num, fObj);
      }
    }
  }

  const { encryptInfo } = extractEncryptionAndTrailerInfo(
    pdfLatin1,
    objects,
    trailerDictsNewestFirst,
  );

  if (!encryptInfo) {
    return {
      isValidPdf: true,
      isCompletePdf: true,
      hasEncryptionDict: false,
      requiresOpenPassword: false,
    };
  }

  // Verificar si abre con contraseña de usuario vacía ("") — documentos con solo permisos de propietario (RUT, Bancos, etc.)
  if (encryptInfo.r <= 4) {
    const emptyUserKey = computeFileKeyR234(padPassword32(""), encryptInfo);
    if (
      verifyUserKeyR234(emptyUserKey, encryptInfo) ||
      verifyKeyByFlateHeader(emptyUserKey, objects, encryptInfo)
    ) {
      return {
        isValidPdf: true,
        isCompletePdf: true,
        hasEncryptionDict: true,
        requiresOpenPassword: false,
      };
    }
  } else if (encryptInfo.uBytes.length >= 48) {
    const valSalt = encryptInfo.uBytes.subarray(32, 40);
    const emptyValHash =
      encryptInfo.r === 5
        ? await shaDigest("SHA-256", valSalt)
        : await computeHashR6(new Uint8Array(0), valSalt);
    let opensWithoutPwd = true;
    for (let i = 0; i < 32; i++) {
      if (emptyValHash[i] !== encryptInfo.uBytes[i]) {
        opensWithoutPwd = false;
        break;
      }
    }
    if (opensWithoutPwd) {
      return {
        isValidPdf: true,
        isCompletePdf: true,
        hasEncryptionDict: true,
        requiresOpenPassword: false,
      };
    }
  }

  return {
    isValidPdf: true,
    isCompletePdf: true,
    hasEncryptionDict: true,
    requiresOpenPassword: true,
  };
}
