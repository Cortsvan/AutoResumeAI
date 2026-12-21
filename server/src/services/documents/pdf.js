import { inflateSync, inflateRawSync } from 'node:zlib';
import { BorderStyle, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from 'docx';
import { config, isAiConfigured } from '../../config/index.js';
import { AppError } from '../../utils/errors.js';
import { openDocx } from './package.js';
import { detectFeatures, listParagraphs, matchSectionHeading } from './inspect.js';
import { structureResume } from '../resumes/structureResume.js';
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

  // Build Font Resource Name -> CMap and XObject Resource Name -> Form Object mappings
  const fontNameToCMap = new Map();
  const xobjectNameToObj = new Map();
  const resolveSubDict = (dictStr, key) => {
    const inline = dictStr.match(new RegExp(`\\/${key}\\s*<<([\\s\\S]*?)>>`));
    if (inline) return inline[1];
    const ref = dictStr.match(new RegExp(`\\/${key}\\s+(\\d+)\\s+\\d+\\s+R`));
    return ref ? objects.get(Number(ref[1]))?.dict || '' : '';
  };

  for (const obj of objects.values()) {
    const fontBlock = resolveSubDict(obj.dict, 'Font');
    if (fontBlock) {
      for (const fm of fontBlock.matchAll(/\/([A-Za-z0-9._-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const fontName = fm[1];
        const fontObj = objects.get(Number(fm[2]));
        if (!fontObj) continue;
        const toUni = fontObj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
        if (toUni) {
          const cmap = cmaps.get(Number(toUni[1]));
          if (cmap) fontNameToCMap.set(fontName, cmap);
        }
      }
    }
    const xoBlock = resolveSubDict(obj.dict, 'XObject');
    if (xoBlock) {
      for (const xm of xoBlock.matchAll(/\/([A-Za-z0-9._-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const xoNum = Number(xm[2]);
        const xoObj = objects.get(xoNum);
        if (xoObj?.streamText && !/\/Subtype\s*\/Image\b/.test(xoObj.dict)) {
          xobjectNameToObj.set(xm[1], { objNum: xoNum, dict: xoObj.dict, streamText: xoObj.streamText });
        }
      }
    }
  }

  return {
    objects,
    fontNameToCMap,
    xobjectNameToObj,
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

function multiplyMatrix(m1, m2) {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function estimateTextWidth(text, fontSize) {
  let units = 0;
  for (const ch of text) {
    if (ch === ' ') units += 0.28;
    else if (/[mwMW@%]/.test(ch)) units += 0.78;
    else if (/[GDOQAHNUBKVXYCRT]/.test(ch)) units += 0.65;
    else if (/[EFPLSZJ]/.test(ch)) units += 0.55;
    else if (/[iljtI1.,;:'"!|()\[\]]/.test(ch)) units += 0.26;
    else if (/[fr]/.test(ch)) units += 0.34;
    else units += 0.48;
  }
  return units * fontSize;
}

function extractTextRunsFromContentStream(
  streamText,
  fontNameToCMap,
  fallbackCMap,
  xobjectNameToObj = null,
  initialCtm = [1, 0, 0, 1, 0, 0],
  depth = 0,
  visited = new Set(),
) {
  if (!streamText || (!/\bBT\b/.test(streamText) && !(/\bDo\b/.test(streamText) && xobjectNameToObj))) {
    return [];
  }
  const tokens = tokenizeContentStream(streamText);
  const runs = [];

  let inText = false;
  let leading = 14;
  let fontSize = 11;
  let currentFont = null;
  let stack = [];
  let inArray = false;
  let arrayItems = [];
  let ctm = [...initialCtm];
  const ctmStack = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let localX = 0;
  let syntheticY = 800;
  let blockMovedY = false;

  const resolveCMap = () => (currentFont && fontNameToCMap.get(currentFont)) || fallbackCMap;

  const pushText = (text) => {
    const clean = text.replace(/\u0000/g, '').replace(/[\r\n]+/g, ' ');
    if (!clean) return;
    const M = multiplyMatrix(tm, ctm);
    const scaleY = Math.hypot(M[2], M[3]) || 1;
    const effFontSize = Math.max(
      4,
      Math.min(72, scaleY !== 1 && fontSize * scaleY >= 4 ? fontSize * scaleY : fontSize),
    );
    const hasTransform =
      blockMovedY || ctm[4] !== 0 || ctm[5] !== 0 || tm[4] !== 0 || tm[5] !== 0;
    const effX = hasTransform ? M[4] + localX : localX;
    const effY = hasTransform ? M[5] : syntheticY;
    runs.push({ x: effX, y: effY, fontSize: effFontSize, m3: M[3], text: clean, seq: runs.length });
    localX += estimateTextWidth(clean, effFontSize);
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
      ctmStack.push([...ctm]);
    } else if (op === 'Q') {
      const prev = ctmStack.pop();
      if (prev) ctm = prev;
    } else if (op === 'cm' && stack.length >= 6) {
      const m = [
        Number(stack[stack.length - 6]?.value) || 0,
        Number(stack[stack.length - 5]?.value) || 0,
        Number(stack[stack.length - 4]?.value) || 0,
        Number(stack[stack.length - 3]?.value) || 0,
        Number(stack[stack.length - 2]?.value) || 0,
        Number(stack[stack.length - 1]?.value) || 0,
      ];
      ctm = multiplyMatrix(m, ctm);
    } else if (op === 'Do' && !inText && stack.length >= 1 && xobjectNameToObj && depth < 5) {
      const xTok = stack[stack.length - 1];
      if (xTok?.type === 'name') {
        const xo = xobjectNameToObj.get(xTok.value);
        if (xo && !visited.has(xo.objNum)) {
          const matMatch = xo.dict.match(/\/Matrix\s*\[\s*([^\]]+)\]/);
          let xoCtm = [...ctm];
          if (matMatch) {
            const nums = matMatch[1].trim().split(/\s+/).map(Number);
            if (nums.length === 6 && nums.every(Number.isFinite)) {
              xoCtm = multiplyMatrix(nums, ctm);
            }
          }
          const nextVisited = new Set(visited);
          nextVisited.add(xo.objNum);
          runs.push(
            ...extractTextRunsFromContentStream(
              xo.streamText,
              fontNameToCMap,
              fallbackCMap,
              xobjectNameToObj,
              xoCtm,
              depth + 1,
              nextVisited,
            ),
          );
        }
      }
    } else if (op === 'BT') {
      inText = true;
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
      localX = 0;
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
        const dy = Number(stack[stack.length - 1]?.value) || 0;
        const dx = Number(stack[stack.length - 2]?.value) || 0;
        if (op === 'TD' && dy !== 0) leading = Math.abs(dy);
        if (dy !== 0) blockMovedY = true;
        tlm = multiplyMatrix([1, 0, 0, 1, dx, dy], tlm);
        tm = [...tlm];
        localX = 0;
      } else if (op === 'Tm' && stack.length >= 6) {
        const a = Number(stack[stack.length - 6]?.value);
        const b = Number(stack[stack.length - 5]?.value);
        const c = Number(stack[stack.length - 4]?.value);
        const d = Number(stack[stack.length - 3]?.value);
        const e = Number(stack[stack.length - 2]?.value) || 0;
        const f = Number(stack[stack.length - 1]?.value) || 0;
        tlm = [
          Number.isFinite(a) ? a : 1,
          Number.isFinite(b) ? b : 0,
          Number.isFinite(c) ? c : 0,
          Number.isFinite(d) ? d : 1,
          e,
          f,
        ];
        tm = [...tlm];
        localX = 0;
        blockMovedY = true;
        const tmScale = Math.hypot(tlm[0], tlm[1]);
        if (tmScale > 2 && fontSize <= 1.5) fontSize = tmScale;
      } else if (op === 'T*') {
        blockMovedY = true;
        tlm = multiplyMatrix([1, 0, 0, 1, 0, -leading], tlm);
        tm = [...tlm];
        localX = 0;
      } else if ((op === 'Tj' || op === "'" || op === '"') && stack.length >= 1) {
        if (op === "'" || op === '"') {
          blockMovedY = true;
          tlm = multiplyMatrix([1, 0, 0, 1, 0, -leading], tlm);
          tm = [...tlm];
          localX = 0;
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
            } else if (item.type === 'num' && item.value < -260) {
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

const CAPS_JOIN_ALLOW = new Set([
  'SUMMARY',
  'PROFILE',
  'OBJECTIVE',
  'EDUCATION',
  'EXPERIENCE',
  'PROJECTS',
  'SKILLS',
  'CERTIFICATIONS',
  'CERTIFICATES',
  'ACHIEVEMENTS',
  'AWARDS',
  'LANGUAGES',
  'INTERESTS',
  'REFERENCES',
  'HIGHLIGHTS',
  'QUALIFICATIONS',
  'SAP',
  'SQL',
  'AWS',
  'GCP',
  'API',
  'HTML',
  'CSS',
  'PHP',
  'GIT',
  'UI',
  'UX',
  'QA',
]);

const CAPS_STOP_WORDS = new Set([
  'A',
  'I',
  'IN',
  'ON',
  'AT',
  'TO',
  'BY',
  'OF',
  'OR',
  'AS',
  'AN',
  'IS',
  'IT',
  'IF',
  'US',
  'UK',
  'AM',
  'PM',
  'MY',
  'THE',
  'AND',
  'FOR',
  'NOT',
  'WITH',
  'FROM',
]);

function repairBrokenKerningSpaces(line) {
  let out = line.replace(
    /(?:^|(?<=\s))([A-Z]{1,5}(?:\s+[A-Z]{1,5})+)(?=\s|$|[.,;:|/-])/g,
    (match) => {
      const tokens = match.split(/\s+/);
      const joined = tokens.join('');
      if (CAPS_JOIN_ALLOW.has(joined)) return joined;
      if (tokens.length >= 2 && tokens.every((t) => t.length === 1)) return joined;
      if (!tokens.some((t) => CAPS_STOP_WORDS.has(t)) && tokens.some((t) => t.length === 1)) {
        return joined;
      }
      return match;
    },
  );

  out = out.replace(/\b([B-HJ-Z])\s+([a-z]{2,})\b/g, '$1$2');
  out = out.replace(
    /\bA\s+(lliance|dministrat[a-z]+|ssociat[a-z]+|ccount[a-z]*|pplicat[a-z]+|utomat[a-z]+|nalys[a-z]+|ssign[a-z]+|chiev[a-z]+|ssist[a-z]+|rchitect[a-z]*)\b/g,
    'A$1',
  );
  out = out.replace(/\b([mw])\s+([a-z]{2,})\b/g, '$1$2');
  out = out.replace(
    /\b([A-Za-z]*[mwMW])\s+(pleted|pletion|pstart|pus|ation|ations|proved|proving|ooth|ance|ances|inistrat[a-z]+|anage[a-z]*|aintain[a-z]*|er|ers|ent|ents|entation|entations|ay|ays|s)\b/g,
    '$1$2',
  );
  out = out.replace(/\s+([.,;:])/g, '$1');
  return out;
}

function mergeWrappedPdfLines(lines) {
  const merged = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (merged.length > 0) {
      const prev = merged[merged.length - 1];
      const prevHeadingProbe =
        prev.length <= 48
          ? prev.replace(/^(?:\d+|[IVX]+)[.)]\s*/i, '').replace(/[:|\-\u2013\u2014]+$/, '').trim()
          : '';
      const prevIsHeading = Boolean(
        (prevHeadingProbe && matchSectionHeading(prevHeadingProbe)) || matchSectionHeading(prev),
      );
      if (
        !prevIsHeading &&
        !prev.includes('\t') &&
        !line.includes('\t') &&
        (prev.length >= 28 || /,\s*$/.test(prev)) &&
        !/[.!?:]$/.test(prev) &&
        !/@|https?:\/\/|linkedin\.com|github\.com/i.test(line) &&
        !BULLET_PREFIX_RE.test(line) &&
        /^[a-z]/.test(line) &&
        prev.length + line.length + 1 <= 420
      ) {
        merged[merged.length - 1] = `${prev} ${line}`;
        continue;
      }
    }
    merged.push(line);
  }
  return merged;
}

const cleanPdfSegmentText = (raw) =>
  repairBrokenKerningSpaces(
    raw
      .replace(/[^\x20-\x7E\u00A0-\u024F\u2010-\u2027\u2030-\u205E]/g, ' ')
      .replace(/[ \t]{2,}/g, '  ')
      .trim(),
  );

const DATE_SEG_RE = /\b(?:19|20)\d{2}\b|(?:0?[1-9]|1[0-2])\/\d{4}/;
const isDateSeg = (seg) => seg.text.length <= 32 && DATE_SEG_RE.test(seg.text);
const isSkillRow = (left, right) =>
  left.text.length <= 32 &&
  !left.text.includes(',') &&
  !/[.!?]$/.test(left.text) &&
  left.text.split(/\s+/).length <= 4 &&
  (right.x < 235 || (right.text.includes(',') && right.x < 275));

function splitRowIntoSegments(rowItems) {
  rowItems.sort((a, b) => a.x - b.x);
  const segments = [];
  let cur = null;
  let prevEnd = null;

  for (const item of rowItems) {
    const part = item.text;
    if (!part) continue;
    const gap = prevEnd !== null ? item.x - prevEnd : 0;

    if (cur && (gap > 45 || (gap < -item.fontSize * 1.5 && cur.x < 230 && item.x >= 260))) {
      const cleaned = cleanPdfSegmentText(cur.text);
      if (cleaned) segments.push({ ...cur, text: cleaned });
      cur = { x: item.x, fontSize: item.fontSize, text: part };
    } else if (!cur) {
      cur = { x: item.x, fontSize: item.fontSize, text: part };
    } else {
      const endsWithWideOrCap = /(?:[mwMW]|(?:\s|^)[B-HJ-Z])$/.test(cur.text);
      const startsLower = /^[a-z]/.test(part);
      const spaceThreshold =
        endsWithWideOrCap && startsLower ? item.fontSize * 0.60 : item.fontSize * 0.34;

      if (gap > Math.max(24, item.fontSize * 2.2) && !cur.text.endsWith('  ')) {
        cur.text += '  ';
      } else if (gap > spaceThreshold && !cur.text.endsWith(' ') && !part.startsWith(' ')) {
        cur.text += ' ';
      }
      cur.text += part;
      cur.fontSize = Math.max(cur.fontSize, item.fontSize);
    }
    prevEnd = item.x + estimateTextWidth(part, item.fontSize);
  }

  if (cur) {
    const cleaned = cleanPdfSegmentText(cur.text);
    if (cleaned) segments.push({ ...cur, text: cleaned });
  }
  return segments;
}

function groupRunsIntoLines(runs) {
  if (!runs.length) return [];

  let negVotes = 0;
  let posVotes = 0;
  for (const r of runs) {
    if (Number.isFinite(r.m3)) {
      if (r.m3 < 0) negVotes++;
      else posVotes++;
    }
  }
  const ascending = negVotes > posVotes;

  const sorted = [...runs].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.2) return ascending ? a.y - b.y : b.y - a.y;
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
  let colBand = null;
  const flushColBand = () => {
    if (!colBand) return;
    for (const s of mergeWrappedPdfLines(colBand.left)) lines.push(...splitOversizedLine(s));
    for (const s of mergeWrappedPdfLines(colBand.right)) lines.push(...splitOversizedLine(s));
    colBand = null;
  };

  for (const row of rows) {
    const segments = splitRowIntoSegments(row.items);
    if (!segments.length) continue;

    const rowFontSize = segments.reduce((m, s) => Math.max(m, s.fontSize || 11), 11);
    const rowGap = colBand ? Math.abs(row.y - colBand.lastY) : 0;

    if (segments.length === 2 && isDateSeg(segments[1])) {
      flushColBand();
      lines.push(`${segments[0].text}\t${segments[1].text}`);
      continue;
    }

    if (segments.length === 2 && !colBand && isSkillRow(segments[0], segments[1])) {
      lines.push(`${segments[0].text}\t${segments[1].text}`);
      continue;
    }

    if (segments.length >= 2) {
      if (colBand && rowGap > Math.max(20, rowFontSize * 1.75)) {
        flushColBand();
      }
      if (!colBand) colBand = { left: [], right: [], lastY: row.y };
      colBand.left.push(segments[0].text);
      colBand.right.push(
        segments
          .slice(1)
          .map((s) => s.text)
          .join('  '),
      );
      colBand.lastY = row.y;
      continue;
    }

    const seg = segments[0];
    const isHeading = Boolean(matchSectionHeading(seg.text));
    if (colBand && !isHeading && rowGap <= Math.max(18, rowFontSize * 1.65) && seg.text.length < 95) {
      if (seg.x >= 230) colBand.right.push(seg.text);
      else colBand.left.push(seg.text);
      colBand.lastY = row.y;
      continue;
    }

    flushColBand();
    lines.push(...splitOversizedLine(seg.text));
  }

  flushColBand();
  return mergeWrappedPdfLines(lines);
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
  const { objects, fontNameToCMap, xobjectNameToObj, fallbackCMap, latin1 } = parsePdfObjectsAndStreams(buffer);
  const pageContents = getPageOrderStreams(objects);
  const allLines = [];

  if (pageContents.length > 0) {
    for (const ids of pageContents) {
      const combinedStream = ids
        .map((id) => objects.get(id)?.streamText || '')
        .filter(Boolean)
        .join('\n');
      const runs = extractTextRunsFromContentStream(
        combinedStream,
        fontNameToCMap,
        fallbackCMap,
        xobjectNameToObj,
      );
      allLines.push(...groupRunsIntoLines(runs));
    }
  }

  // If page tree traversal didn't yield lines, inspect all decoded content streams directly
  if (allLines.length === 0) {
    for (const obj of objects.values()) {
      if (!obj.streamText || !/\bBT\b|\bDo\b/.test(obj.streamText)) continue;
      if (/begincmap|beginbfchar|beginbfrange/.test(obj.streamText)) continue;
      const runs = extractTextRunsFromContentStream(
        obj.streamText,
        fontNameToCMap,
        fallbackCMap,
        xobjectNameToObj,
      );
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
 * Builds an editable .docx working draft directly from extracted PDF paragraphs in their exact
 * sequential reading order without re-sorting sections or inventing headers.
 */
async function buildDirectPdfDocx(rawParagraphs) {
  const children = [];

  rawParagraphs.forEach((p, idx) => {
    const text = p.text.trim();
    if (!text) return;

    if (idx === 0 && !p.isHeading && !p.isListItem && text.length <= 70) {
      children.push(
        new Paragraph({
          spacing: { after: 80 },
          children: [new TextRun({ text, bold: true, size: 28, color: '0F172A' })],
        }),
      );
      return;
    }

    if (p.isHeading) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 180, after: 70 },
          border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1', space: 3 } },
          children: [new TextRun({ text, bold: true, size: 22, color: '1B365D' })],
        }),
      );
      return;
    }

    if (p.isListItem) {
      const cleanBullet = text.replace(BULLET_PREFIX_RE, '').trim() || text;
      children.push(
        new Paragraph({
          numbering: { reference: 'pdf-bullets', level: 0 },
          spacing: { before: 0, after: 45 },
          children: [new TextRun({ text: cleanBullet, size: 21, color: '1F2937' })],
        }),
      );
      return;
    }

    children.push(
      new Paragraph({
        spacing: { before: 0, after: 60 },
        children: [new TextRun({ text, size: 21, color: '1F2937' })],
      }),
    );
  });

  const doc = new Document({
    creator: 'AutoResumeAI',
    title: 'Imported PDF Resume',
    styles: {
      default: {
        document: {
          run: { font: 'Calibri', size: 21, color: '1F2937' },
          paragraph: { spacing: { line: 260, after: 60 } },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: 'pdf-bullets',
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: '\u2022',
              alignment: 'left',
              style: { paragraph: { indent: { left: 360, hanging: 180 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 12240, height: 15840 },
            margin: { top: 900, right: 1000, bottom: 900, left: 1000, header: 400, footer: 400 },
          },
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}

/**
 * Parses an uploaded PDF resume buffer, reconstructs multi-column/section structure,
 * and generates a formatted, editable working DOCX file with matching paragraph IDs.
 */
export async function inspectPdfBuffer(buffer, { useAi = false } = {}) {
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
  const headingLabels = {
    summary: 'SUMMARY',
    experience: 'EXPERIENCE',
    projects: 'PROJECTS',
    education: 'EDUCATION',
    skills: 'SKILLS',
    certifications: 'CERTIFICATIONS',
  };
  for (const p of rawParagraphs) {
    if (p.isHeading && p.section && p.section !== 'other') {
      headingLabels[p.section] = p.text.replace(/[:|\-\u2013\u2014]+$/, '').trim().toUpperCase();
    }
  }

  const { data: structuredData } = await structureResume(rawParagraphs, {
    useAi: Boolean(useAi) && isAiConfigured(),
  });

  const hasStructuredContent = Boolean(
    structuredData &&
      (structuredData.summary?.trim() ||
        structuredData.experience?.length ||
        structuredData.projects?.length ||
        structuredData.education?.length ||
        structuredData.skills?.length ||
        structuredData.certifications?.length ||
        structuredData.additional?.length),
  );

  const workingDocxBuffer = hasStructuredContent
    ? await generateResumeDocx(structuredData, {
        template: 'classic',
        paper: 'letter',
        headingLabels,
      })
    : await buildDirectPdfDocx(rawParagraphs);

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
      'Extracted and structured your PDF content into a clean, editable working DOCX copy. Your original PDF stays saved unchanged.',
    ],
    resumeData: null,
    docx: workingDocxBuffer.toString('base64'),
    sourceFormat: 'pdf',
  };
}

