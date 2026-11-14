import { randomBytes } from 'node:crypto';
import { isAiConfigured } from '../../config/index.js';
import { completeJson } from '../ai/providers/index.js';
import { buildStructureSystemPrompt, neutralize } from '../ai/prompts.js';
import { extractJson } from '../ai/chatService.js';
import { resumeDataSchema } from './schema.js';

const uid = () => randomBytes(4).toString('hex');
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}\\/\\d{4}|\\d{4})`;
const RANGE_RE = new RegExp(`(${DATE})\\s*(?:-|\\u2013|\\u2014|to)\\s*(${DATE}|present|current|now|ongoing)`, 'i');
const SINGLE_DATE_RE = new RegExp(`\\b(${DATE})\\b`, 'i');
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(\+?\d[\d\s().-]{7,}\d)/;
const URL_RE = /((?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|github\.com|gitlab\.com|behance\.net)[^\s|,;]*|https?:\/\/[^\s|,;]+)/gi;
const BULLET_RE = /^\s*[\u2022\u25AA\u25CF\u00B7*\-\u2013\u2014\u25E6\u2023]\s+/;

const cleanBullet = (t) => t.replace(BULLET_RE, '').trim();
const isBullet = (p) => p.isListItem || BULLET_RE.test(p.text);

function splitDates(line) {
  const text = line.replace(/\t/g, '  ');
  const r = RANGE_RE.exec(text);
  if (r) {
    return { rest: (text.slice(0, r.index) + ' ' + text.slice(r.index + r[0].length)).trim(), start: r[1], end: r[2] };
  }
  const s = SINGLE_DATE_RE.exec(text);
  if (s && /\d{4}/.test(s[1])) {
    return { rest: (text.slice(0, s.index) + ' ' + text.slice(s.index + s[0].length)).trim(), start: '', end: s[1] };
  }
  return { rest: text.trim(), start: '', end: '' };
}

const tidy = (s) => s.replace(/\s{2,}/g, ' ').replace(/^[\s,|\u2013\u2014-]+|[\s,|\u2013\u2014(-]+$/g, '').replace(/\s*\(\s*\)/g, '').trim();

const NON_NAME_RE =
  /^(?:successfully|developed|built|created|designed|implemented|conducted|prepared|supported|responsible|helped|assisted|bachelor|master|associate|university|college|school|alliance|sap\b|projects?\b|education\b|skills?\b|certificat|experience\b|summary\b)/i;
const DEGREE_RE =
  /\b(?:bachelor|master|doctor|associate|diploma|b\.?\s*s\.?|m\.?\s*s\.?|b\.?\s*a\.?|m\.?\s*a\.?|ph\.?\s*d|bsit|bscs|bsba|science in|arts in|information technology|computer science)\b/i;
const SCHOOL_RE = /\b(?:university|college|institute|academy|school|campus|polytechnic)\b/i;
const PROJECT_ROLE_RE =
  /(?:^Tech:\s*|developer|engineer|manager|designer|analyst|intern|lead|architect|capstone|full\s*stack|front\s*end|back\s*end|programmer|qa|tester|researcher|technologies?:|stack:)/i;
const DESCRIPTION_START_RE =
  /^(?:developed|built|created|designed|implemented|engineered|architected|led|managed|conducted|prepared|supported|established|maintained|tested|deployed|integrated|automated|an?\s+(?:ai|web|mobile|full|desktop))/i;

const normalizeAlnum = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function looksLikePersonName(raw) {
  const t = raw.trim();
  if (!t || t.length > 55) return false;
  if (BULLET_RE.test(t) || EMAIL_RE.test(t) || PHONE_RE.test(t) || /https?:\/\/|linkedin\.com|github\.com/i.test(t)) return false;
  if (/[.!?]$/.test(t) && t.split(/\s+/).length >= 4) return false;
  if (NON_NAME_RE.test(t) || /\b(?:19|20)\d{2}\b/.test(t)) return false;
  return t.split(/\s+/).filter(Boolean).length <= 5;
}

function parseContact(lines) {
  const contact = { name: '', headline: '', email: '', phone: '', location: '', links: [] };
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  if (!nonEmpty.length) return contact;
  const firstParts = nonEmpty[0].split(/\t+/);
  const firstCandidate = firstParts[0].trim();
  const hasName = looksLikePersonName(firstCandidate);
  if (hasName) contact.name = firstCandidate;

  const leftovers = [];
  const restLines = [
    ...(hasName ? [] : [firstCandidate]),
    firstParts.slice(1).join(' ').trim(),
    ...nonEmpty.slice(1),
  ].filter(Boolean);
  for (const line of restLines) {
    let rest = line;
    const email = EMAIL_RE.exec(rest);
    if (email) {
      contact.email ||= email[0];
      rest = rest.replace(email[0], '|');
    }
    for (const m of rest.matchAll(URL_RE)) {
      const url = m[0];
      const label = /linkedin/i.test(url) ? 'LinkedIn' : /github/i.test(url) ? 'GitHub' : url.replace(/^https?:\/\/(www\.)?/, '');
      if (!contact.links.some((l) => l.url === url)) contact.links.push({ label, url: /^https?:/i.test(url) ? url : `https://${url}` });
    }
    rest = rest.replace(URL_RE, '|');
    const phone = PHONE_RE.exec(rest);
    if (phone) {
      contact.phone ||= phone[0].trim();
      rest = rest.replace(phone[0], '|');
    }
    for (const piece of rest.split(/[|\u2022\u00B7\t]+/).map((s) => s.trim()).filter(Boolean)) leftovers.push(piece);
  }
  const safeLeftovers = leftovers.filter((l) => l.length <= 70 && !/[.!?]$/.test(l) && !NON_NAME_RE.test(l));
  const loc = safeLeftovers.find((l) => /,/.test(l) && l.length < 60);
  if (loc) contact.location = loc;
  const headline = safeLeftovers.find((l) => l !== loc && l.length < 70);
  if (headline) contact.headline = headline;
  return contact;
}

function parseEntries(paragraphs, kind) {
  const entries = [];
  let cur = null;
  for (const p of paragraphs) {
    const text = p.text.trim();
    if (!text) continue;
    const bullet = isBullet(p) || (cur && cur.headerLines.length && text.length > 110);
    if (bullet) {
      if (!cur) {
        cur = { headerLines: [], bullets: [] };
        entries.push(cur);
      }
      cur.bullets.push(cleanBullet(text));
    } else if (!cur || cur.bullets.length || (kind === 'education' && cur.headerLines.length >= 2)) {
      cur = { headerLines: [text], bullets: [] };
      entries.push(cur);
    } else {
      cur.headerLines.push(text);
    }
  }

  return entries.map((e) => {
    const first = splitDates(e.headerLines[0] || '');
    const second = e.headerLines[1] ? splitDates(e.headerLines[1]) : null;
    const start = first.start || second?.start || '';
    const end = first.end || second?.end || '';
    const l1 = tidy(first.rest);
    const l2 = second ? tidy(second.rest) : '';
    if (kind === 'education') {
      if (DEGREE_RE.test(l1) && (!l2 || SCHOOL_RE.test(l2) || !DEGREE_RE.test(l2))) {
        return { id: uid(), school: l2, degree: l1, location: '', start, end, details: e.bullets };
      }
      return { id: uid(), school: l1, degree: l2, location: '', start, end, details: e.bullets };
    }
    if (kind === 'projects') {
      return { id: uid(), name: l1, link: '', tech: '', description: e.headerLines.slice(1).join(' '), bullets: e.bullets };
    }
    let title = l1;
    let company = l2;
    if (!l2) {
      const bits = l1.split(/\s+(?:\||\u2013|\u2014|-|at|@)\s+|,\s+/i);
      if (bits.length >= 2) [title, company] = [tidy(bits[0]), tidy(bits.slice(1).join(', '))];
    }
    return { id: uid(), title, company, location: '', start, end, bullets: e.bullets };
  });
}

function isProjectDescription(t) {
  if (t.length >= 65) return true;
  if (DESCRIPTION_START_RE.test(t) && t.split(/\s+/).length >= 5) return true;
  if (/[.!?]$/.test(t) && t.split(/\s+/).length >= 6) return true;
  return false;
}

function isProjectSubtitle(t) {
  if (isProjectDescription(t)) return false;
  if (/\t|\|/.test(t)) return true;
  return PROJECT_ROLE_RE.test(t);
}

function parseProjectEntries(paragraphs) {
  const items = paragraphs.map((p) => ({ text: p.text.trim(), list: isBullet(p) })).filter((x) => x.text);
  const allDescNorms = items.filter((x) => !x.list && isProjectDescription(x.text)).map((x) => normalizeAlnum(x.text));
  const appearsInDesc = (title) => {
    const norm = normalizeAlnum(title);
    return norm.length >= 4 && !title.includes(',') && allDescNorms.some((d) => d.includes(norm));
  };

  const cards = [];
  const descCandidates = [];

  for (const item of items) {
    const t = item.text;
    const last = cards[cards.length - 1];
    if (item.list) {
      if (!last) cards.push({ id: uid(), name: '', link: '', tech: '', description: '', bullets: [] });
      cards[cards.length - 1].bullets.push(cleanBullet(t));
      continue;
    }
    if (isProjectDescription(t)) {
      descCandidates.push({ text: t, afterCardIdx: cards.length - 1, assigned: false });
      continue;
    }

    const noDescAfterLast = !descCandidates.some((d) => d.afterCardIdx === cards.length - 1);
    if (
      last &&
      !last.tech &&
      !last.description &&
      last.bullets.length === 0 &&
      noDescAfterLast &&
      (isProjectSubtitle(t) || (!appearsInDesc(t) && t.length <= 45))
    ) {
      last.tech = t.replace(/^Tech:\s*/i, '').trim();
    } else if (last && last.name && last.tech && !last.description && last.bullets.length === 0 && /[.!?]$/.test(t) && !isProjectSubtitle(t)) {
      descCandidates.push({ text: t, afterCardIdx: cards.length - 1, assigned: false });
    } else {
      cards.push({ id: uid(), name: tidy(t), link: '', tech: '', description: '', bullets: [] });
    }
  }

  if (cards.length === 0 && descCandidates.length > 0) {
    return descCandidates.map((d) => ({ id: uid(), name: '', link: '', tech: '', description: d.text, bullets: [] }));
  }

  // Pass 1: Match description sentences explicitly mentioning a project's name (handles 2-column PDF splits).
  const cardsByNameLen = cards
    .map((card, idx) => ({ card, idx, norm: normalizeAlnum(card.name) }))
    .filter((entry) => entry.norm.length >= 3)
    .sort((a, b) => b.norm.length - a.norm.length);

  for (const d of descCandidates) {
    const dNorm = normalizeAlnum(d.text);
    const hit = cardsByNameLen.find((c) => !c.card.description && dNorm.includes(c.norm));
    if (hit) {
      hit.card.description = d.text;
      d.assigned = true;
    }
  }

  // Pass 2: Assign remaining descriptions to their adjacent card or the first remaining empty card.
  for (const d of descCandidates) {
    if (d.assigned) continue;
    if (d.afterCardIdx >= 0 && cards[d.afterCardIdx] && !cards[d.afterCardIdx].description) {
      cards[d.afterCardIdx].description = d.text;
      d.assigned = true;
      continue;
    }
    const nextEmpty = cards.find((c) => !c.description);
    if (nextEmpty) {
      nextEmpty.description = d.text;
      d.assigned = true;
    } else {
      const target = cards[d.afterCardIdx] || cards[cards.length - 1];
      target.bullets.push(d.text);
      d.assigned = true;
    }
  }

  return cards;
}

function matchInlineSkill(t) {
  const mColon = /^([^:\t]{2,40}):\s*(.+)$/.exec(t);
  if (mColon) return { label: mColon[1].trim(), items: mColon[2].trim() };
  const mTab = /^([^\t]{2,40})\t+(.+)$/.exec(t);
  if (mTab) return { label: mTab[1].trim(), items: mTab[2].trim() };
  const mSpace = /^([A-Za-z][A-Za-z0-9 &/+.-]{1,34})\s{2,}(.+)$/.exec(t);
  if (mSpace && !mSpace[1].includes(',')) return { label: mSpace[1].trim(), items: mSpace[2].trim() };
  return null;
}

const isShortSkillLabel = (t) => t.length <= 32 && !t.includes(',') && !/[.!?]$/.test(t) && t.split(/\s+/).length <= 4;

function parseSkillEntries(paragraphs) {
  const raw = paragraphs.map((p) => cleanBullet(p.text)).filter(Boolean);
  if (!raw.length) return [];

  const inline = raw.map((t) => ({ t, m: matchInlineSkill(t) }));
  if (inline.every((x) => x.m)) {
    return inline.map((x) => ({ id: uid(), label: x.m.label, items: x.m.items }));
  }

  // Column-split skills: N short category labels followed by N skill value lists.
  if (raw.length >= 4 && raw.length % 2 === 0 && !inline.some((x) => x.m)) {
    const half = raw.length / 2;
    const firstHalf = raw.slice(0, half);
    const secondHalf = raw.slice(half);
    const labelsOk = firstHalf.every(isShortSkillLabel);
    const valueSignals = secondHalf.filter((v, i) => v.includes(',') || v.length > firstHalf[i].length + 2).length;
    if (labelsOk && valueSignals >= Math.max(2, Math.ceil(half * 0.6))) {
      return firstHalf.map((label, i) => ({ id: uid(), label, items: secondHalf[i] }));
    }
  }

  return inline.map((x) => (x.m ? { id: uid(), label: x.m.label, items: x.m.items } : { id: uid(), label: '', items: x.t }));
}

const CERT_DETAIL_RE = /^(?:successfully\s+completed|completed|earned|achieved|awarded|passed|finished)\b/i;

function parseCertificationEntries(paragraphs) {
  const certs = [];
  for (const p of paragraphs) {
    const raw = p.text.trim();
    if (!raw) continue;
    const cleaned = cleanBullet(raw);
    if (!cleaned) continue;
    const d = splitDates(cleaned);
    const last = certs[certs.length - 1];
    const isDetailSentence =
      last &&
      !last.issuer &&
      (isBullet(p) ||
        CERT_DETAIL_RE.test(cleaned) ||
        (!d.start && !d.end && /[.!]$/.test(cleaned) && !/certificate|certification/i.test(cleaned)));

    if (isDetailSentence) {
      last.issuer = cleaned;
      continue;
    }

    certs.push({ id: uid(), name: tidy(d.rest), issuer: '', date: d.end || d.start });
  }
  return certs;
}

/** Rule-based structuring: no AI, never invents content. The user reviews the result before use. */
export function structureHeuristically(paragraphs) {
  const body = paragraphs.filter((p) => p.part === 'body' && !p.isHeading);
  const data = resumeDataSchema.parse({});
  const bySection = new Map();
  for (const p of body) {
    if (!bySection.has(p.section)) bySection.set(p.section, []);
    if (p.text.trim()) bySection.get(p.section).push(p);
  }

  data.contact = resumeDataSchema.shape.contact.parse(parseContact((bySection.get('header') || []).map((p) => p.text)));
  const summaryParas = (bySection.get('summary') || []).map((p) => p.text.trim()).filter(Boolean);
  if (summaryParas.length > 1 && summaryParas.join(' ').length > 580) {
    const kept = [];
    const overflow = [];
    let total = 0;
    for (const sp of summaryParas) {
      if (kept.length === 0 || total + sp.length + 1 <= 580) {
        kept.push(sp);
        total += sp.length + 1;
      } else {
        overflow.push(sp);
      }
    }
    data.summary = kept.join(' ');
    if (overflow.length) {
      data.additional = [...(data.additional || []), { id: uid(), title: 'Summary Details', bullets: overflow }];
    }
  } else {
    data.summary = summaryParas.join(' ');
  }
  data.experience = parseEntries(bySection.get('experience') || [], 'experience');
  data.education = parseEntries(bySection.get('education') || [], 'education');
  data.projects = parseProjectEntries(bySection.get('projects') || []);
  data.skills = parseSkillEntries(bySection.get('skills') || []);
  data.certifications = parseCertificationEntries(bySection.get('certifications') || []);

  // Remaining headed sections ("other") become additional sections grouped by their heading.
  const extra = new Map();
  let label = '';
  for (const p of paragraphs.filter((x) => x.part === 'body')) {
    if (p.isHeading) {
      label = p.section === 'other' ? p.text.trim() : '';
    } else if (p.section === 'other' && p.text.trim() && label) {
      if (!extra.has(label)) extra.set(label, []);
      extra.get(label).push(cleanBullet(p.text));
    }
  }
  data.additional = [
    ...(data.additional || []),
    ...[...extra.entries()].slice(0, 8).map(([title, bullets]) => ({ id: uid(), title, bullets })),
  ];
  return data;
}

function wordsOf(text) {
  return (String(text).toLowerCase().match(/[\p{L}\p{N}+#]+/gu) || []).filter(Boolean);
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k === 'id') continue;
      collectStrings(v, out);
    }
  }
  return out;
}

/** True when (almost) every word in the AI output also appears in the source text. */
function isFaithful(data, sourceText) {
  const source = new Set(wordsOf(sourceText));
  const words = collectStrings(data)
    .flatMap(wordsOf)
    .filter((w) => w !== 'http' && w !== 'https');
  if (!words.length) return false;
  const missing = words.filter((w) => !source.has(w)).length;
  return missing / words.length <= 0.03;
}

async function structureWithAi(paragraphs) {
  const source = paragraphs
    .filter((p) => p.part === 'body' && p.text.trim())
    .map((p) => `${p.isHeading ? '## ' : p.isListItem ? '- ' : ''}${neutralize(p.text)}`)
    .join('\n');
  const res = await completeJson({
    system: buildStructureSystemPrompt(),
    messages: [{ role: 'user', content: `<resume_fields>\n${source.slice(0, 40000)}\n</resume_fields>` }],
  });
  const raw = res?.text || res;
  const parsed = resumeDataSchema.safeParse(extractJson(raw));
  if (!parsed.success) return null;
  if (!isFaithful(parsed.data, source)) return null;
  return {
    ...parsed.data,
    experience: parsed.data.experience.map((e) => ({ ...e, id: e.id || uid() })),
    education: parsed.data.education.map((e) => ({ ...e, id: e.id || uid() })),
    projects: parsed.data.projects.map((e) => ({ ...e, id: e.id || uid() })),
    skills: parsed.data.skills.map((e) => ({ ...e, id: e.id || uid() })),
    certifications: parsed.data.certifications.map((e) => ({ ...e, id: e.id || uid() })),
    additional: parsed.data.additional.map((e) => ({ ...e, id: e.id || uid() })),
  };
}

/** Structures imported paragraphs into resume data. Tries AI (when allowed and configured), falls back to rules. */
export async function structureResume(paragraphs, { useAi }) {
  if (useAi && isAiConfigured()) {
    try {
      const ai = await structureWithAi(paragraphs);
      if (ai) return { data: ai, method: 'ai' };
    } catch {
      // fall through to the rule-based parser
    }
  }
  return { data: structureHeuristically(paragraphs), method: 'rules' };
}
