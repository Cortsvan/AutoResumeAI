import { inflateSync, inflateRawSync } from 'node:zlib';
import { config } from '../../config/index.js';
import { AppError } from '../../utils/errors.js';
import { openDocx } from './package.js';
import { detectFeatures, listParagraphs, matchSectionHeading } from './inspect.js';
import { structureHeuristically } from '../resumes/structureResume.js';
import { generateResumeDocx } from '../resumes/generate.js';

const BULLET_PREFIX_RE = /^\s*[\u2022\u25AA\u25CF\u00B7\u2023\u25E6\-\*]\s+/;
const MAX_PDF_STREAM_BYTES = 10 * 1024 * 1024; // 10 MB per stream
const MAX_PDF_TOTAL_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB cumulative across streams
const MAX_PDF_OBJECTS = 2500;
const MAX_PDF_FILTER_CHAIN = 3;

export function isPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false;
  const head = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1');
  return head.includes('%PDF-');
}

function decodeAsciiHex(buf) {
  const hex = buf.toString('latin1').replace(/[^0-9a-fA-F]/g, '');
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  return Buffer.from(padded, 'hex');
}

function decodeAscii85(buf) {
  const raw = buf.toString('latin1').replace(/~>[\s\S]*$/, '').replace(/\s+/g, '');
  const out = [];
  let tuple = 0;
  let count = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === 'z' && count === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 33 || code > 117) continue;
    tuple = tuple * 85 + (code - 33);
    count++;
    if (count === 5) {
      out.push((tuple >>> 24) & 0xff, (tuple >>> 16) & 0xff, (tuple >>> 8) & 0xff, tuple & 0xff);
      tuple = 0;
      count = 0;
    }
  }
  if (count > 1) {
    for (let i = count; i < 5; i++) tuple = tuple * 85 + 84;
    for (let i = 0; i < count - 1; i++) {
      out.push((tuple >>> (24 - i * 8)) & 0xff);
    }
  }
  return Buffer.from(out);
}

function tryInflate(buf) {
  try {
    return inflateSync(buf, { maxOutputLength: MAX_PDF_STREAM_BYTES });
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new AppError(422, 'UNSAFE_PDF', 'PDF stream exceeds safe decompression limits.');
    }
    try {
      return inflateRawSync(buf, { maxOutputLength: MAX_PDF_STREAM_BYTES });
    } catch (rawErr) {
      if (rawErr?.code === 'ERR_BUFFER_TOO_LARGE') {
        throw new AppError(422, 'UNSAFE_PDF', 'PDF stream exceeds safe decompression limits.');
      }
      return null;
    }
  }
}

function decodeStreamData(dictStr, rawBytes) {
  if (rawBytes.length > MAX_PDF_STREAM_BYTES) {
    throw new AppError(422, 'UNSAFE_PDF', 'PDF stream exceeds safe decompression limits.');
  }
  let data = rawBytes;
  // Trim single leading CRLF/LF if any slipped through, and trailing whitespace before endstream
  const filterMatch = dictStr.match(/\/Filter\s*(\[[^\]]+\]|\/[A-Za-z0-9]+)/);
  if (!filterMatch) return data;
  const filters = [...filterMatch[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]);
  if (filters.length > MAX_PDF_FILTER_CHAIN) {
    throw new AppError(422, 'UNSAFE_PDF', 'PDF stream exceeds safe decompression limits.');
  }
  for (const f of filters) {
    if (f === 'ASCIIHexDecode' || f === 'AHx') {
      data = decodeAsciiHex(data);
    } else if (f === 'ASCII85Decode' || f === 'A85') {
      data = decodeAscii85(data);
    } else if (f === 'FlateDecode' || f === 'Fl') {
      const inflated = tryInflate(data);
      if (!inflated) return null;
      data = inflated;
    } else {
      return null;
    }
    if (data.length > MAX_PDF_STREAM_BYTES) {
      throw new AppError(422, 'UNSAFE_PDF', 'PDF stream exceeds safe decompression limits.');
    }
  }
  return data;
}

function hexToUtf16OrAscii(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const buf = Buffer.from(padded, 'hex');
  if (buf.length >= 2 && buf.length % 2 === 0 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = '';
    for (let i = 2; i < buf.length; i += 2) {
      const code = (buf[i] << 8) | buf[i + 1];
      if (code >= 0x20 || code === 0x09 || code === 0x0a) out += String.fromCharCode(code);
    }
    return out;
  }
  if (buf.length >= 2 && buf.length % 2 === 0 && (buf[0] === 0x00 || buf.some((b, idx) => idx % 2 === 0 && b === 0x00))) {
    let out = '';
    for (let i = 0; i < buf.length; i += 2) {
      const code = (buf[i] << 8) | buf[i + 1];
      if (code >= 0x20 || code === 0x09 || code === 0x0a) out += String.fromCharCode(code);
    }
    return out;
  }
  return buf.toString('latin1');
}

function parseCMap(cmapText) {
  const map = new Map();
  let keyByteLen = 0;

  // Parse codespacerange to know typical byte length
  const csMatch = cmapText.match(/begincodespacerange([\s\S]*?)endcodespacerange/);
  if (csMatch) {
    const firstHex = csMatch[1].match(/<([0-9a-fA-F]+)>/);
    if (firstHex) keyByteLen = Math.ceil(firstHex[1].length / 2);
  }

  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = m[1].toUpperCase();
      const dst = hexToUtf16OrAscii(m[2]);
      if (dst) {
        map.set(src, dst);
        if (!keyByteLen) keyByteLen = Math.ceil(src.length / 2);
      }
    }
  }

  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1];
    // Handle array form: <start> <end> [<dst1> <dst2> ...]
    const arrayRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]+)\]/g;
    for (const m of body.matchAll(arrayRe)) {
      const start = parseInt(m[1], 16);
      const end = parseInt(m[2], 16);
      const width = m[1].length;
      if (!keyByteLen) keyByteLen = Math.ceil(width / 2);
      const dsts = [...m[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => hexToUtf16OrAscii(x[1]));
      const count = Math.min(end - start + 1, dsts.length, 2048);
      for (let i = 0; i < count; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(width, '0');
        if (dsts[i]) map.set(key, dsts[i]);
      }
    }
    // Handle scalar form: <start> <end> <dstStart>
    const stripped = body.replace(arrayRe, '');
    const scalarRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    for (const m of stripped.matchAll(scalarRe)) {
      const start = parseInt(m[1], 16);
      const end = parseInt(m[2], 16);
      const width = m[1].length;
      if (!keyByteLen) keyByteLen = Math.ceil(width / 2);
      const dstStart = parseInt(m[3], 16);
      const count = Math.min(end - start + 1, 2048);
      for (let i = 0; i < count; i++) {
        const key = (start + i).toString(16).toUpperCase().padStart(width, '0');
        const code = dstStart + i;
        if (code >= 0x20 && code <= 0x10ffff) {
          map.set(key, String.fromCodePoint(code));
        }
      }
    }
  }

  return map.size ? { map, keyHexLen: (keyByteLen || 2) * 2 } : null;
}

function unescapePdfLiteral(str) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = str[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '\r') {
      if (str[i + 1] === '\n') i++;
    } else if (next === '\n') {
      // escaped line continuation
    } else if (next >= '0' && next <= '7') {
      let oct = next;
      if (str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
      if (str[i + 1] >= '0' && str[i + 1] <= '7') oct += str[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else {
      out += next;
    }
  }
  return out;
}

function decodeHexToken(hexStr, cmapEntry) {
  const clean = hexStr.replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  if (cmapEntry && cmapEntry.map.size > 0) {
    const step = cmapEntry.keyHexLen || 4;
    if (clean.length % step === 0) {
      let out = '';
      let hits = 0;
      for (let i = 0; i < clean.length; i += step) {
        const code = clean.slice(i, i + step);
        const mapped = cmapEntry.map.get(code);
        if (mapped !== undefined) {
          out += mapped;
          hits++;
        } else {
          const val = parseInt(code, 16);
          if (val >= 0x20 && val <= 0x7e) out += String.fromCharCode(val);
        }
      }
      if (hits > 0 || out.trim()) return out;
    }
  }
  return hexToUtf16OrAscii(clean);
}

function decodeLiteralToken(rawLiteral, cmapEntry) {
  const unescaped = unescapePdfLiteral(rawLiteral);
  if (cmapEntry && cmapEntry.map.size > 0) {
    const byteStep = Math.max(1, (cmapEntry.keyHexLen || 2) / 2);
    if (unescaped.length >= byteStep && unescaped.length % byteStep === 0) {
      let out = '';
      let hits = 0;
      for (let i = 0; i < unescaped.length; i += byteStep) {
        let hex = '';
        for (let b = 0; b < byteStep; b++) {
          hex += unescaped.charCodeAt(i + b).toString(16).toUpperCase().padStart(2, '0');
        }
        const mapped = cmapEntry.map.get(hex);
        if (mapped !== undefined) {
          out += mapped;
          hits++;
        } else {
          out += unescaped.slice(i, i + byteStep);
        }
      }
      if (hits > 0) return out;
    }
  }
  return unescaped;
}

function parsePdfObjectsAndStreams(buffer) {
  const latin1 = buffer.toString('latin1');
  if (/\/Encrypt\s+\d+\s+\d+\s+R|\/Encrypt\s*<</.test(latin1)) {
    throw new AppError(
      422,
      'ENCRYPTED_PDF',
      'This PDF is password-protected or encrypted. Please export an unprotected PDF or upload a .docx file.',
    );
  }

  const objects = new Map(); // objNum -> { dict, streamText, rawText }
  const cmaps = new Map(); // objNum -> { map, keyHexLen }
  const mergedCMap = new Map();
  let mergedKeyHexLen = 4;
  let objectCount = 0;
  let totalDecompressedBytes = 0;

  const objRe = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  for (const m of latin1.matchAll(objRe)) {
    objectCount++;
    if (objectCount > MAX_PDF_OBJECTS) {
      throw new AppError(422, 'UNSAFE_PDF', 'PDF contains too many internal objects.');
    }
    const objNum = Number(m[1]);
    const bodyStartInMatch = m.index + m[0].indexOf(m[2]);
    const body = m[2];
    const streamIdx = body.indexOf('stream');
    let dictStr = body;
    let streamText = null;

    if (streamIdx !== -1) {
      dictStr = body.slice(0, streamIdx);
      const afterStreamKeyword = bodyStartInMatch + streamIdx + 6;
      let dataStart = afterStreamKeyword;
      if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
      else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

      const endStreamRel = body.indexOf('endstream', streamIdx + 6);
      if (endStreamRel !== -1) {
        let dataEnd = bodyStartInMatch + endStreamRel;
        if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0a) dataEnd--;
        if (dataEnd > dataStart && buffer[dataEnd - 1] === 0x0d) dataEnd--;
        const rawSlice = buffer.subarray(dataStart, Math.max(dataStart, dataEnd));
        const decoded = decodeStreamData(dictStr, rawSlice);
        if (decoded) {
          totalDecompressedBytes += decoded.length;
          if (totalDecompressedBytes > MAX_PDF_TOTAL_UNCOMPRESSED_BYTES) {
            throw new AppError(422, 'UNSAFE_PDF', 'PDF decompressed content exceeds safe memory limits.');
          }
          streamText = decoded.toString('latin1');
          // Unpack ObjStm objects so indirect Font/ToUnicode references work on PDF 1.5+
          if (/\/Type\s*\/ObjStm\b/.test(dictStr)) {
            const firstM = dictStr.match(/\/First\s+(\d+)/);
            const nM = dictStr.match(/\/N\s+(\d+)/);
            if (firstM && nM) {
              const first = Number(firstM[1]);
              const n = Number(nM[1]);
              const header = streamText.slice(0, first).trim().split(/\s+/).map(Number);
              const payload = streamText.slice(first);
              for (let i = 0; i < n && i * 2 + 1 < header.length; i++) {
                objectCount++;
                if (objectCount > MAX_PDF_OBJECTS) {
                  throw new AppError(422, 'UNSAFE_PDF', 'PDF contains too many internal objects.');
                }
                const subId = header[i * 2];
                const subOff = header[i * 2 + 1];
                const nextOff = i + 1 < n && (i + 1) * 2 + 1 < header.length ? header[(i + 1) * 2 + 1] : payload.length;
                const subBody = payload.slice(subOff, nextOff).trim();
                objects.set(subId, { dict: subBody, streamText: null, rawText: subBody });
              }
            }
          }
          if (/begincmap|beginbfchar|beginbfrange/.test(streamText)) {
            const parsedCMap = parseCMap(streamText);
            if (parsedCMap) {
              cmaps.set(objNum, parsedCMap);
              for (const [k, v] of parsedCMap.map.entries()) {
                if (!mergedCMap.has(k)) mergedCMap.set(k, v);
              }
              mergedKeyHexLen = parsedCMap.keyHexLen;
            }
          }
        }
      }
    }

    objects.set(objNum, { dict: dictStr, streamText, rawText: body });
  }

  // Build Font Resource Name -> CMap mapping (e.g. "F1" -> cmapEntry)
  const fontNameToCMap = new Map();
  for (const obj of objects.values()) {
    const fontBlock = obj.dict.match(/\/Font\s*<<([\s\S]*?)>>/);
    if (!fontBlock) continue;
    for (const fm of fontBlock[1].matchAll(/\/([A-Za-z0-9._-]+)\s+(\d+)\s+\d+\s+R/g)) {
      const fontName = fm[1];
      const fontObjNum = Number(fm[2]);
      const fontObj = objects.get(fontObjNum);
      if (!fontObj) continue;
      const toUni = fontObj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
      if (toUni) {
        const cmap = cmaps.get(Number(toUni[1]));
        if (cmap) fontNameToCMap.set(fontName, cmap);
      }
    }
  }

  return {
    objects,
    fontNameToCMap,
    fallbackCMap: mergedCMap.size ? { map: mergedCMap, keyHexLen: mergedKeyHexLen } : null,
    latin1,
  };
}

function tokenizeContentStream(stream) {
  const tokens = [];
  let i = 0;
  const len = stream.length;

  while (i < len) {
    const ch = stream[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '%') {
      while (i < len && stream[i] !== '\n' && stream[i] !== '\r') i++;
      continue;
    }
    if (ch === '(') {
      let depth = 1;
      let buf = '';
      i++;
      while (i < len && depth > 0) {
        const c = stream[i];
        if (c === '\\') {
          buf += c + (stream[i + 1] ?? '');
          i += 2;
          continue;
        }
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        buf += c;
        i++;
      }
      tokens.push({ type: 'str', value: buf });
      continue;
    }
    if (ch === '<' && stream[i + 1] === '<') {
      tokens.push({ type: 'dictStart' });
      i += 2;
      continue;
    }
    if (ch === '>' && stream[i + 1] === '>') {
      tokens.push({ type: 'dictEnd' });
      i += 2;
      continue;
    }
    if (ch === '<') {
      let buf = '';
      i++;
      while (i < len && stream[i] !== '>') {
        buf += stream[i++];
      }
      if (stream[i] === '>') i++;
      tokens.push({ type: 'hex', value: buf });
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'arrStart' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'arrEnd' });
      i++;
      continue;
    }
    if (ch === '/') {
      let name = '';
      i++;
      while (i < len && !/[\s\[\]<>(){}\/%]/.test(stream[i])) {
        name += stream[i++];
      }
      tokens.push({ type: 'name', value: name });
      continue;
    }
    let word = '';
    while (i < len && !/[\s\[\]<>(){}\/%]/.test(stream[i])) {
      word += stream[i++];
    }
    if (!word) {
      i++;
      continue;
    }
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ type: 'num', value: Number(word) });
    } else {
      tokens.push({ type: 'op', value: word });
    }
  }
  return tokens;
}

function extractTextRunsFromContentStream(streamText, fontNameToCMap, fallbackCMap) {
  if (!streamText || !/\bBT\b/.test(streamText)) return [];
  const tokens = tokenizeContentStream(streamText);
  const runs = [];

  let inText = false;
  let tx = 0;
  let ty = 0;
  let lineX = 0;
  let lineY = 0;
  let leading = 14;
  let fontSize = 11;
  let currentFont = null;
  let stack = [];
  let inArray = false;
  let arrayItems = [];
  let ctmX = 0;
  let ctmY = 0;
  const ctmStack = [];
  let syntheticY = 800;
  let blockMovedY = false;

  const resolveCMap = () => (currentFont && fontNameToCMap.get(currentFont)) || fallbackCMap;

  const pushText = (text, advanceHint = 0) => {
    const clean = text.replace(/\u0000/g, '').replace(/[\r\n]+/g, ' ');
    if (!clean) return;
    const effX = ctmX + tx;
    const effY = blockMovedY || ctmY !== 0 ? ctmY + ty : syntheticY;
    runs.push({ x: effX, y: effY, fontSize, text: clean });
    tx += Math.max(clean.length * (fontSize * 0.45), advanceHint);
  };

  for (const tok of tokens) {
    if (tok.type === 'arrStart') {
      inArray = true;
      arrayItems = [];
      continue;
    }
    if (tok.type === 'arrEnd') {
      inArray = false;
      stack.push({ type: 'array', value: arrayItems });
      arrayItems = [];
      continue;
    }
    if (inArray) {
      arrayItems.push(tok);
      continue;
    }
    if (tok.type !== 'op') {
      stack.push(tok);
      continue;
    }

    const op = tok.value;
    if (op === 'q') {
      ctmStack.push({ x: ctmX, y: ctmY });
    } else if (op === 'Q') {
      const prev = ctmStack.pop();
      if (prev) {
        ctmX = prev.x;
        ctmY = prev.y;
      }
    } else if (op === 'cm' && stack.length >= 6) {
      const f = Number(stack[stack.length - 1]?.value);
      const e = Number(stack[stack.length - 2]?.value);
      if (Number.isFinite(e)) ctmX += e;
      if (Number.isFinite(f)) ctmY += f;
    } else if (op === 'BT') {
      inText = true;
      tx = 0;
      ty = 0;
      lineX = 0;
      lineY = 0;
      syntheticY -= leading;
      blockMovedY = false;
    } else if (op === 'ET') {
      inText = false;
    } else if (inText) {
      if (op === 'Tf' && stack.length >= 2) {
        const sizeTok = stack[stack.length - 1];
        const fontTok = stack[stack.length - 2];
        if (fontTok?.type === 'name') currentFont = fontTok.value;
        if (sizeTok?.type === 'num' && sizeTok.value > 0) fontSize = sizeTok.value;
      } else if (op === 'TL' && stack.length >= 1) {
        const l = stack[stack.length - 1];
        if (l?.type === 'num') leading = Math.abs(l.value) || 14;
      } else if ((op === 'Td' || op === 'TD') && stack.length >= 2) {
        const dy = stack[stack.length - 1]?.value || 0;
        const dx = stack[stack.length - 2]?.value || 0;
        if (op === 'TD' && dy !== 0) leading = Math.abs(dy);
        if (dy !== 0) blockMovedY = true;
        lineX += dx;
        lineY += dy;
        tx = lineX;
        ty = lineY;
      } else if (op === 'Tm' && stack.length >= 6) {
        const e = stack[stack.length - 2]?.value || 0;
        const f = stack[stack.length - 1]?.value || 0;
        const a = Math.abs(stack[stack.length - 6]?.value || 1);
        const d = Math.abs(stack[stack.length - 3]?.value || 1);
        if (a > 2 && d > 2 && fontSize <= 1.5) fontSize = Math.max(a, d);
        if (f !== 0 || f !== lineY) blockMovedY = true;
        lineX = e;
        lineY = f;
        tx = e;
        ty = f;
      } else if (op === 'T*') {
        blockMovedY = true;
        lineY -= leading;
        tx = lineX;
        ty = lineY;
      } else if ((op === 'Tj' || op === "'" || op === '"') && stack.length >= 1) {
        if (op === "'" || op === '"') {
          blockMovedY = true;
          lineY -= leading;
          tx = lineX;
          ty = lineY;
        }
        const arg = stack[stack.length - 1];
        const cmap = resolveCMap();
        const text =
          arg?.type === 'str'
            ? decodeLiteralToken(arg.value, cmap)
            : arg?.type === 'hex'
              ? decodeHexToken(arg.value, cmap)
              : '';
        pushText(text);
      } else if (op === 'TJ' && stack.length >= 1) {
        const arg = stack[stack.length - 1];
        if (arg?.type === 'array') {
          const cmap = resolveCMap();
          let combined = '';
          for (const item of arg.value) {
            if (item.type === 'str') {
              combined += decodeLiteralToken(item.value, cmap);
            } else if (item.type === 'hex') {
              combined += decodeHexToken(item.value, cmap);
            } else if (item.type === 'num' && item.value < -180) {
              if (combined && !combined.endsWith(' ')) combined += ' ';
            }
          }
          pushText(combined);
        }
      }
    }
    stack = [];
  }

  return runs;
}

function splitOversizedLine(line, maxLen = 450) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length <= maxLen) return trimmed ? [trimmed] : [];

  const bulletParts = trimmed.split(/\s+(?=[\u2022\u25AA\u25CF\u00B7\u2023\u25E6]\s+)/);
  const out = [];

  for (const part of bulletParts) {
    const cleanPart = part.trim();
    if (!cleanPart) continue;
    if (cleanPart.length <= maxLen) {
      out.push(cleanPart);
      continue;
    }

    const sentences = cleanPart.split(/(?<=[.!?])\s+(?=[A-Z])/);
    let current = '';
    for (const s of sentences) {
      const sentence = s.trim();
      if (!sentence) continue;
      if (current && current.length + sentence.length + 1 <= maxLen) {
        current += ` ${sentence}`;
      } else {
        if (current) out.push(current);
        if (sentence.length <= maxLen) {
          current = sentence;
        } else {
          let remaining = sentence;
          while (remaining.length > maxLen) {
            let cut = remaining.lastIndexOf(' ', maxLen);
            if (cut < Math.floor(maxLen * 0.4)) cut = maxLen;
            out.push(remaining.slice(0, cut).trim());
            remaining = remaining.slice(cut).trim();
          }
          current = remaining;
        }
      }
    }
    if (current) out.push(current);
  }

  return out;
}

function groupRunsIntoLines(runs) {
  if (!runs.length) return [];
  const sorted = [...runs].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.2) return b.y - a.y;
    return a.x - b.x;
  });

  const rows = [];
  for (const r of sorted) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - r.y) <= Math.max(3.2, r.fontSize * 0.35)) {
      last.items.push(r);
    } else {
      rows.push({ y: r.y, items: [r] });
    }
  }

  const lines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd = null;
    for (const item of row.items) {
      const part = item.text;
      if (!part) continue;
      if (prevEnd !== null) {
        const gap = item.x - prevEnd;
        if (gap > Math.max(24, item.fontSize * 2.2) && !line.endsWith('  ')) {
          line += '  ';
        } else if (gap > item.fontSize * 0.18 && !line.endsWith(' ') && !part.startsWith(' ')) {
          line += ' ';
        }
      }
      line += part;
      prevEnd = item.x + part.length * (item.fontSize * 0.48);
    }
    const cleaned = line
      .replace(/[^\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]/g, ' ')
      .replace(/[ \t]{2,}/g, '  ')
      .trim();
    if (cleaned) lines.push(...splitOversizedLine(cleaned));
  }
  return lines;
}

function getPageOrderStreams(objects) {
  const pageContents = [];
  for (const obj of objects.values()) {
    if (!/\/Type\s*\/Page\b/.test(obj.dict) || /\/Type\s*\/Pages\b/.test(obj.dict)) continue;
    const arrM = obj.dict.match(/\/Contents\s*\[([^\]]+)\]/);
    const singleM = obj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
    const contentIds = [];
    if (arrM) {
      for (const r of arrM[1].matchAll(/(\d+)\s+\d+\s+R/g)) contentIds.push(Number(r[1]));
    } else if (singleM) {
      contentIds.push(Number(singleM[1]));
    }
    if (contentIds.length) pageContents.push(contentIds);
  }
  return pageContents;
}

function extractLinesFallback(latin1) {
  const lines = [];
  for (const m of latin1.matchAll(/BT\b([\s\S]*?)ET\b/g)) {
    const runs = extractTextRunsFromContentStream(`BT${m[1]}ET`, new Map(), null);
    lines.push(...groupRunsIntoLines(runs));
  }
  return lines;
}

export function extractPdfLines(buffer) {
  const { objects, fontNameToCMap, fallbackCMap, latin1 } = parsePdfObjectsAndStreams(buffer);
  const pageContents = getPageOrderStreams(objects);
  const allLines = [];

  if (pageContents.length > 0) {
    for (const ids of pageContents) {
      const combinedStream = ids
        .map((id) => objects.get(id)?.streamText || '')
        .filter(Boolean)
        .join('\n');
      const runs = extractTextRunsFromContentStream(combinedStream, fontNameToCMap, fallbackCMap);
      allLines.push(...groupRunsIntoLines(runs));
    }
  }

  // If page tree traversal didn't yield lines, inspect all decoded content streams directly
  if (allLines.length === 0) {
    for (const obj of objects.values()) {
      if (!obj.streamText || !/\bBT\b/.test(obj.streamText)) continue;
      if (/begincmap|beginbfchar|beginbfrange/.test(obj.streamText)) continue;
      const runs = extractTextRunsFromContentStream(obj.streamText, fontNameToCMap, fallbackCMap);
      allLines.push(...groupRunsIntoLines(runs));
    }
  }

  if (allLines.length === 0) {
    allLines.push(...extractLinesFallback(latin1));
  }

  return {
    lines: allLines.slice(0, config.limits.maxParagraphs),
    pageCount: Math.max(1, pageContents.length || 1),
  };
}

function linesToRawParagraphs(lines) {
  const paragraphs = [];
  let section = 'header';
  let sectionLabel = '';

  lines.forEach((rawLine, index) => {
    const text = rawLine.trim();
    if (!text) return;

    const headingProbe =
      text.length <= 48
        ? text.replace(/^(?:\d+|[IVX]+)[.)]\s*/i, '').replace(/[:|\-\u2013\u2014]+$/, '').trim()
        : '';
    const matched = (headingProbe && matchSectionHeading(headingProbe)) || matchSectionHeading(text);
    const isListItem = BULLET_PREFIX_RE.test(text);
    let isHeading = false;

    if (matched && !isListItem) {
      isHeading = true;
      section = matched;
      sectionLabel = text;
    }

    paragraphs.push({
      id: `body#${index}`,
      part: 'body',
      index,
      text,
      section,
      sectionLabel: isHeading ? text : sectionLabel,
      isHeading,
      style: isHeading ? 'Heading 1' : 'Normal',
      isListItem,
      hasHyperlink: /https?:\/\/|linkedin\.com|github\.com/i.test(text),
      inTable: false,
      inTextbox: false,
      editable: text.length > 0,
      note: isHeading ? 'Section heading' : '',
    });
  });

  return paragraphs;
}

/**
 * Ensures any non-heading lines that heuristic parsing didn't capture (such as long unheaded
 * intros or misc lines) are preserved in `resumeData` so nothing vanishes from the editable DOCX.
 */
function ensureUnmappedLinesPreserved(rawParagraphs, resumeData) {
  const serialized = JSON.stringify(resumeData).toLowerCase();
  const extraBullets = [];
  const headerBio = [];

  for (const p of rawParagraphs) {
    if (p.isHeading) continue;
    const clean = p.text.replace(BULLET_PREFIX_RE, '').trim();
    if (clean.length < 4) continue;
    const probe = clean.slice(0, Math.min(32, clean.length)).toLowerCase();
    if (serialized.includes(probe)) continue;

    if (p.section === 'header' && clean.length > 45 && !/@/.test(clean)) {
      headerBio.push(clean);
    } else if (p.section !== 'header') {
      extraBullets.push(...splitOversizedLine(clean, 450));
    }
  }

  if (headerBio.length > 0 && !resumeData.summary) {
    const summaryParts = [];
    let summaryLen = 0;
    for (const piece of headerBio) {
      if (summaryLen === 0) {
        const clipped = piece.slice(0, 650);
        summaryParts.push(clipped);
        summaryLen += clipped.length;
        if (piece.length > 650) {
          extraBullets.push(...splitOversizedLine(piece.slice(650).trim(), 450));
        }
      } else if (summaryLen + piece.length + 1 <= 650) {
        summaryParts.push(piece);
        summaryLen += piece.length + 1;
      } else {
        extraBullets.push(...splitOversizedLine(piece, 450));
      }
    }
    resumeData.summary = summaryParts.join(' ');
  } else if (headerBio.length > 0) {
    extraBullets.unshift(...headerBio.flatMap((piece) => splitOversizedLine(piece, 450)));
  }

  if (extraBullets.length > 0) {
    resumeData.additional = [
      ...(resumeData.additional || []),
      {
        id: `add_pdf_${Date.now().toString(36)}`,
        title: 'Additional Information',
        bullets: extraBullets.slice(0, 60),
      },
    ];
  }

  return resumeData;
}

/**
 * Parses an uploaded PDF resume buffer into structured resume data and generates an editable
 * working DOCX file with matching paragraph IDs.
 */
export async function inspectPdfBuffer(buffer) {
  if (!isPdfBuffer(buffer)) {
    throw new AppError(422, 'INVALID_PDF', 'This file is not a valid PDF document.');
  }
  if (buffer.length > config.limits.maxUploadBytes) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'That file is larger than the allowed upload size.');
  }

  const { lines, pageCount } = extractPdfLines(buffer);
  const meaningfulWords = lines.join(' ').trim().split(/\s+/).filter(Boolean);
  if (meaningfulWords.length < 3) {
    throw new AppError(
      422,
      'EMPTY_PDF',
      'No readable text could be extracted from this PDF (it may be a scanned image). Please upload a text-based PDF, a .docx file, or paste a screenshot in chat.',
    );
  }

  const rawParagraphs = linesToRawParagraphs(lines);
  const resumeData = ensureUnmappedLinesPreserved(rawParagraphs, structureHeuristically(rawParagraphs));
  const workingDocxBuffer = await generateResumeDocx(resumeData, { template: 'modern', paper: 'letter' });

  const docx = await openDocx(workingDocxBuffer);
  const [paragraphs, features] = await Promise.all([listParagraphs(docx), detectFeatures(docx)]);

  return {
    paragraphs,
    features: {
      ...features,
      sourceFormat: 'PDF',
      pages: pageCount,
    },
    notes: [
      'Imported from PDF and converted into an editable resume canvas. Your original PDF stays saved for reference.',
    ],
    resumeData,
    docx: workingDocxBuffer.toString('base64'),
    sourceFormat: 'pdf',
  };
}

