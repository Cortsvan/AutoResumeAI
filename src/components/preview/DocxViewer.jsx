import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { renderAsync } from 'docx-preview';
import { Button } from '../ui/Button.jsx';
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  AlertCircle,
  FileText,
  Pencil,
  Save,
  Undo2,
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Plus,
  Copy,
  Trash2,
  ArrowUp,
  ArrowDown,
  Sparkles,
  Palette,
  Type,
  Minus,
  CaseSensitive,
  LayoutTemplate,
  Eye,
} from 'lucide-react';

/* ----------------------------- constants & helpers ----------------------------- */

const FONT_OPTIONS = [
  { label: 'Default', value: '' },
  { label: 'Inter', value: 'Inter' },
  { label: 'Calibri', value: 'Calibri' },
  { label: 'Arial', value: 'Arial' },
  { label: 'Georgia', value: 'Georgia' },
  { label: 'Times New Roman', value: 'Times New Roman' },
  { label: 'Garamond', value: 'Garamond' },
  { label: 'Verdana', value: 'Verdana' },
  { label: 'Courier New', value: 'Courier New' },
];

const TEXT_COLORS = [
  { name: 'Charcoal', hex: '#1F2328' },
  { name: 'Black', hex: '#000000' },
  { name: 'Slate', hex: '#475569' },
  { name: 'Indigo', hex: '#454F9B' },
  { name: 'Navy', hex: '#1E3A8A' },
  { name: 'Teal', hex: '#0F766E' },
  { name: 'Forest', hex: '#166534' },
  { name: 'Crimson', hex: '#991B1B' },
];

const ACCENT_THEMES = [
  { name: 'Classic Ink', hex: '#111827' },
  { name: 'Studio Indigo', hex: '#454F9B' },
  { name: 'Executive Navy', hex: '#1E3A8A' },
  { name: 'Modern Teal', hex: '#0F766E' },
  { name: 'Editorial Plum', hex: '#6B21A8' },
  { name: 'Warm Burgundy', hex: '#881337' },
];

const fuzzy = (s) =>
  (s || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\t/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Plain text of a rendered paragraph; <br> becomes a newline, nbsp becomes a space. */
function domText(el) {
  let out = '';
  const walk = (node) => {
    node.childNodes.forEach((c) => {
      if (c.nodeType === 3) out += c.nodeValue;
      else if (c.nodeName === 'BR') out += '\n';
      else if (c.nodeType === 1) walk(c);
    });
  };
  walk(el);
  return out.replace(/\u00a0/g, ' ');
}

/**
 * The browser preview renders tabs as spaced spans, so apply the user's change onto the
 * ORIGINAL paragraph text when possible so tab stops stay intact.
 */
function mergeIntoOriginal(orig, before, after) {
  if (!orig.includes('\t')) return after;
  const map = [];
  let stripped = '';
  for (let i = 0; i < orig.length; i += 1) {
    if (orig[i] === '\t') continue;
    map.push(i);
    stripped += orig[i] === '\u00a0' ? ' ' : orig[i];
  }
  if (stripped !== before) return null;

  const minLen = Math.min(before.length, after.length);
  let p = 0;
  while (p < minLen && before[p] === after[p]) p += 1;
  let q = 0;
  while (q < minLen - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q += 1;

  const delStart = p;
  const delEnd = before.length - q;
  const inserted = after.slice(p, after.length - q);

  const startPos = delEnd > delStart ? map[delStart] : delStart > 0 ? map[delStart - 1] + 1 : 0;
  const endPos = delEnd < map.length ? map[delEnd] : orig.length;
  const keptTabs = orig.slice(startPos, endPos).replace(/[^\t]/g, '');
  return orig.slice(0, startPos) + inserted + keptTabs + orig.slice(endPos);
}

/** Pairs rendered body paragraphs with the parsed paragraph list (same order, text-verified). */
function matchParagraphs(domParas, bodyParas) {
  const matches = [];
  let j = 0;
  for (const el of domParas) {
    const text = fuzzy(domText(el));
    if (!text) {
      if (j < bodyParas.length && !fuzzy(bodyParas[j].text)) j += 1;
      continue;
    }
    const limit = Math.min(j + 12, bodyParas.length);
    for (let k = j; k < limit; k += 1) {
      if (fuzzy(bodyParas[k].text) === text) {
        if (bodyParas[k].editable) matches.push({ el, para: bodyParas[k] });
        j = k + 1;
        break;
      }
    }
  }
  return matches;
}

function rgbToHex(rgb) {
  if (!rgb) return '#1F2328';
  if (rgb.startsWith('#')) return rgb.toUpperCase();
  const m = rgb.match(/\d+/g);
  if (!m || m.length < 3) return '#1F2328';
  return (
    '#' +
    m
      .slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function readElementFormatting(el) {
  if (!el) {
    return {
      font: '',
      fontSize: 11,
      bold: false,
      italic: false,
      underline: false,
      uppercase: false,
      color: '#1F2328',
      align: 'left',
    };
  }
  const sample = el.querySelector('span') || el;
  const cs = window.getComputedStyle(sample);
  const pcs = window.getComputedStyle(el);
  const px = parseFloat(cs.fontSize) || 14.67;
  const pt = Math.max(8, Math.min(36, Math.round((px * 72) / 96)));
  const rawFont = (cs.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim();
  const matchedFont = FONT_OPTIONS.find((f) => f.value && f.value.toLowerCase() === rawFont.toLowerCase())?.value || '';
  const alignMap = { left: 'left', start: 'left', center: 'center', right: 'right', end: 'right', justify: 'both' };

  return {
    font: matchedFont,
    fontSize: pt,
    bold: Number(cs.fontWeight) >= 600 || cs.fontWeight === 'bold',
    italic: cs.fontStyle === 'italic',
    underline: (cs.textDecorationLine || '').includes('underline'),
    uppercase: cs.textTransform === 'uppercase',
    color: rgbToHex(cs.color),
    align: alignMap[pcs.textAlign] || 'left',
  };
}

function applyStyleToDom(el, stylePatch) {
  if (!el) return;
  const targets = [el, ...el.querySelectorAll('span, a')];

  if (stylePatch.align !== undefined) {
    el.style.textAlign = stylePatch.align === 'both' ? 'justify' : stylePatch.align;
  }
  if (stylePatch.font !== undefined && stylePatch.font !== '') {
    for (const t of targets) t.style.fontFamily = `"${stylePatch.font}", sans-serif`;
  }
  if (stylePatch.fontSize !== undefined) {
    for (const t of targets) t.style.fontSize = `${stylePatch.fontSize}pt`;
  }
  if (stylePatch.bold !== undefined) {
    for (const t of targets) t.style.fontWeight = stylePatch.bold ? '700' : '400';
  }
  if (stylePatch.italic !== undefined) {
    for (const t of targets) t.style.fontStyle = stylePatch.italic ? 'italic' : 'normal';
  }
  if (stylePatch.underline !== undefined) {
    for (const t of targets) t.style.textDecoration = stylePatch.underline ? 'underline' : 'none';
  }
  if (stylePatch.uppercase !== undefined) {
    for (const t of targets) t.style.textTransform = stylePatch.uppercase ? 'uppercase' : 'none';
  }
  if (stylePatch.color !== undefined) {
    for (const t of targets) t.style.color = stylePatch.color;
  }
}

const CANVAS_STYLES = `
.docx-host.show-guides [data-edit-id] {
  cursor: text;
  position: relative;
  transition: background 120ms ease, outline-color 120ms ease, box-shadow 120ms ease;
  outline: 1px dashed transparent;
  outline-offset: 3px;
  border-radius: 3px;
}
.docx-host.is-editing.show-guides [data-edit-id]:hover {
  outline: 1.5px dashed rgba(99, 102, 241, 0.55);
  background: rgba(99, 102, 241, 0.03);
}
.docx-host.is-editing [data-edit-selected="1"] {
  outline: 2px solid #454f9b !important;
  outline-offset: 4px;
  background: rgba(69, 79, 155, 0.045) !important;
  box-shadow: 0 0 0 4px rgba(69, 79, 155, 0.08);
}
.docx-host [data-edit-dirty="1"] {
  background: rgba(250, 204, 21, 0.16);
}
`;

/* -------------------------------- viewer -------------------------------- */

export function DocxViewer({
  blob,
  resumeName,
  resumeKind = 'imported',
  template = 'classic',
  isOriginal = false,
  paragraphs = null,
  canEdit = false,
  onSaveEdits = null,
  onAiPolishBlock = null,
  onSwitchTemplate = null,
  onOpenRedesignModal = null,
  containerExportRef = null,
}) {
  const internalContainerRef = useRef(null);
  const containerRef = containerExportRef || internalContainerRef;
  const scrollStageRef = useRef(null);

  const blocksRef = useRef([]); // [{ key, el, para, before, isInserted, anchorId, anchorOriginal, isDeleted, style }]
  const selectedKeyRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [pdfUrl, setPdfUrl] = useState(null);

  const [zoom, setZoom] = useState(100);
  const [editMode, setEditMode] = useState(true);
  const [showGuides, setShowGuides] = useState(true);
  const [designDrawerOpen, setDesignDrawerOpen] = useState(false);
  const [colorPopoverOpen, setColorPopoverOpen] = useState(false);

  const [dirtyCount, setDirtyCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [renderKey, setRenderKey] = useState(0);

  const [selectedKey, setSelectedKey] = useState(null);
  const [floatingPos, setFloatingPos] = useState(null);
  const [fmt, setFmt] = useState(() => readElementFormatting(null));

  const editingEnabled = Boolean(canEdit && editMode && !isOriginal && !pdfUrl);

  const recomputeDirtyCount = useCallback(() => {
    const count = blocksRef.current.filter((b) => {
      if (b.isDeleted) return !b.isInserted;
      if (b.isInserted) return true;
      const textChanged = domText(b.el) !== b.before;
      const styleChanged = b.style && Object.keys(b.style).length > 0;
      return textChanged || styleChanged;
    }).length;
    setDirtyCount(count);
  }, []);

  const updateFloatingPosition = useCallback((el) => {
    const stage = scrollStageRef.current;
    if (!el || !stage || !el.isConnected) {
      setFloatingPos(null);
      return;
    }
    const stageRect = stage.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const top = elRect.top - stageRect.top + stage.scrollTop - 40;
    const left = Math.max(12, Math.min(elRect.left - stageRect.left + stage.scrollLeft, stage.clientWidth - 260));
    setFloatingPos({
      top: Math.max(8, top),
      left,
    });
  }, []);

  const selectBlockByKey = useCallback(
    (key) => {
      blocksRef.current.forEach((b) => {
        if (b.el?.isConnected) b.el.removeAttribute('data-edit-selected');
      });
      if (!key) {
        selectedKeyRef.current = null;
        setSelectedKey(null);
        setFloatingPos(null);
        return;
      }
      const block = blocksRef.current.find((b) => b.key === key && !b.isDeleted);
      if (!block || !block.el?.isConnected) {
        selectedKeyRef.current = null;
        setSelectedKey(null);
        setFloatingPos(null);
        return;
      }
      block.el.setAttribute('data-edit-selected', '1');
      selectedKeyRef.current = key;
      setSelectedKey(key);
      setFmt(readElementFormatting(block.el));
      updateFloatingPosition(block.el);
    },
    [updateFloatingPosition],
  );

  const applyEditableAttrs = useCallback(() => {
    for (const block of blocksRef.current) {
      if (!block.el?.isConnected) continue;
      if (editingEnabled && !block.isDeleted) {
        block.el.setAttribute('contenteditable', 'true');
        block.el.setAttribute('spellcheck', 'true');
        block.el.setAttribute('data-edit-id', block.key);
      } else {
        block.el.removeAttribute('contenteditable');
        block.el.removeAttribute('data-edit-id');
        block.el.removeAttribute('data-edit-selected');
      }
    }
    if (!editingEnabled) {
      setSelectedKey(null);
      setFloatingPos(null);
    }
  }, [editingEnabled]);

  // Render blob (PDF viewer when viewing original PDF, otherwise docx-preview canvas)
  useEffect(() => {
    let active = true;
    let objectUrl = null;

    if (!blob) {
      setLoading(false);
      setPdfUrl(null);
      return;
    }

    setSelectedKey(null);
    selectedKeyRef.current = null;
    setFloatingPos(null);
    blocksRef.current = [];
    setDirtyCount(0);
    setError(null);

    if (blob.type === 'application/pdf') {
      const pdfBlob = new Blob([blob], { type: 'application/pdf' });
      objectUrl = URL.createObjectURL(pdfBlob);
      setPdfUrl(objectUrl);
      setLoading(false);
      return () => {
        active = false;
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    setPdfUrl(null);
    if (!containerRef.current) return;

    setLoading(true);
    containerRef.current.innerHTML = '';

    renderAsync(blob, containerRef.current, null, {
      className: 'docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      experimental: false,
      useBase64URL: false,
      renderChanges: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
    })
      .then(() => {
        if (!active) return;
        if (canEdit && paragraphs?.length && containerRef.current) {
          const domParas = Array.from(containerRef.current.querySelectorAll('article p'));
          const body = paragraphs.filter((p) => p.part === 'body');
          blocksRef.current = matchParagraphs(domParas, body).map((m) => ({
            key: m.para.id,
            el: m.el,
            para: m.para,
            before: domText(m.el),
            isInserted: false,
            isDeleted: false,
            style: {},
          }));
        }
        applyEditableAttrs();
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        console.error('Docx render error:', err);
        setError('This document could not be previewed directly in the browser. You can still download the .docx file.');
        setLoading(false);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob, renderKey, paragraphs?.length]);

  useEffect(() => {
    applyEditableAttrs();
  }, [applyEditableAttrs]);

  // Reposition floating toolbar on scroll / zoom / resize
  useEffect(() => {
    const stage = scrollStageRef.current;
    if (!stage || !selectedKey) return;
    const block = blocksRef.current.find((b) => b.key === selectedKey);
    if (!block) return;
    const sync = () => updateFloatingPosition(block.el);
    sync();
    stage.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      stage.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [selectedKey, zoom, updateFloatingPosition]);

  // Delegated input, selection, paste, and keyboard listeners
  useEffect(() => {
    const host = containerRef.current;
    if (!host) return undefined;

    const paragraphOf = (target) => (target instanceof Element ? target.closest('[data-edit-id]') : null);

    const onMouseDown = (e) => {
      const el = paragraphOf(e.target);
      if (el) {
        const key = el.getAttribute('data-edit-id');
        if (key) selectBlockByKey(key);
      }
    };

    const onFocusIn = (e) => {
      const el = paragraphOf(e.target);
      if (el) {
        const key = el.getAttribute('data-edit-id');
        if (key) selectBlockByKey(key);
      }
    };

    const onInput = (e) => {
      const el = paragraphOf(e.target);
      if (!el) return;
      const key = el.getAttribute('data-edit-id');
      const block = blocksRef.current.find((b) => b.key === key);
      if (!block) return;
      const dirty = block.isInserted || domText(el) !== block.before || Object.keys(block.style || {}).length > 0;
      if (dirty) el.setAttribute('data-edit-dirty', '1');
      else el.removeAttribute('data-edit-dirty');
      recomputeDirtyCount();
      updateFloatingPosition(el);
    };

    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveRef.current?.();
        return;
      }
      if (!paragraphOf(e.target)) return;
      if (e.key === 'Enter' && !e.shiftKey) e.preventDefault();
    };

    const onPaste = (e) => {
      if (!paragraphOf(e.target)) return;
      e.preventDefault();
      const text = (e.clipboardData?.getData('text/plain') || '').replace(/\r?\n+/g, ' ');
      document.execCommand('insertText', false, text);
    };

    host.addEventListener('mousedown', onMouseDown);
    host.addEventListener('focusin', onFocusIn);
    host.addEventListener('input', onInput);
    host.addEventListener('keydown', onKeyDown);
    host.addEventListener('paste', onPaste);
    return () => {
      host.removeEventListener('mousedown', onMouseDown);
      host.removeEventListener('focusin', onFocusIn);
      host.removeEventListener('input', onInput);
      host.removeEventListener('keydown', onKeyDown);
      host.removeEventListener('paste', onPaste);
    };
  }, [recomputeDirtyCount, selectBlockByKey, updateFloatingPosition, containerRef]);

  const selectedBlock = useMemo(
    () => blocksRef.current.find((b) => b.key === selectedKey && !b.isDeleted) || null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedKey, dirtyCount],
  );

  /* ------------------------- Canva Style & Block Actions ------------------------- */

  const applyFormattingPatch = (patch) => {
    const block = blocksRef.current.find((b) => b.key === selectedKeyRef.current && !b.isDeleted);
    if (!block) return;
    applyStyleToDom(block.el, patch);
    block.style = { ...(block.style || {}), ...patch };
    block.el.setAttribute('data-edit-dirty', '1');
    setFmt((prev) => ({ ...prev, ...patch }));
    recomputeDirtyCount();
    updateFloatingPosition(block.el);
  };

  const applyWholeDocFont = (fontName) => {
    if (!fontName) return;
    let updated = 0;
    for (const block of blocksRef.current) {
      if (block.isDeleted || !block.el?.isConnected) continue;
      applyStyleToDom(block.el, { font: fontName });
      block.style = { ...(block.style || {}), font: fontName };
      block.el.setAttribute('data-edit-dirty', '1');
      updated++;
    }
    if (updated > 0) {
      setFmt((prev) => ({ ...prev, font: fontName }));
      recomputeDirtyCount();
    }
  };

  const applyHeadingAccentColor = (hex) => {
    let updated = 0;
    for (const block of blocksRef.current) {
      if (block.isDeleted || !block.el?.isConnected) continue;
      if (block.para?.isHeading || block.para?.index === 0) {
        applyStyleToDom(block.el, { color: hex });
        block.style = { ...(block.style || {}), color: hex };
        block.el.setAttribute('data-edit-dirty', '1');
        updated++;
      }
    }
    if (updated > 0) recomputeDirtyCount();
  };

  const insertBlockRelative = (duplicateCurrent = false) => {
    const idx = blocksRef.current.findIndex((b) => b.key === selectedKeyRef.current && !b.isDeleted);
    if (idx === -1) return;
    const anchorBlock = blocksRef.current[idx];
    const clone = anchorBlock.el.cloneNode(true);
    const newText = duplicateCurrent ? domText(anchorBlock.el) : 'New bullet or detail...';

    // Replace text cleanly inside cloned node while keeping style structure
    const firstSpan = clone.querySelector('span');
    if (firstSpan) {
      Array.from(clone.childNodes).forEach((n) => {
        if (n !== firstSpan) n.remove();
      });
      firstSpan.textContent = newText;
    } else {
      clone.textContent = newText;
    }

    const newKey = `ins_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    clone.setAttribute('data-edit-id', newKey);
    clone.setAttribute('data-edit-dirty', '1');
    clone.removeAttribute('data-edit-selected');
    anchorBlock.el.parentNode.insertBefore(clone, anchorBlock.el.nextSibling);

    // Resolve root original paragraph anchor (in case user inserts multiple times after an inserted block)
    const realAnchor = anchorBlock.isInserted
      ? { id: anchorBlock.anchorId, text: anchorBlock.anchorOriginal }
      : { id: anchorBlock.para.id, text: anchorBlock.para.text };

    const newBlock = {
      key: newKey,
      el: clone,
      para: {
        ...anchorBlock.para,
        id: newKey,
        text: newText,
      },
      before: '',
      isInserted: true,
      anchorId: realAnchor.id,
      anchorOriginal: realAnchor.text,
      isDeleted: false,
      style: { ...(anchorBlock.style || {}) },
    };

    blocksRef.current.splice(idx + 1, 0, newBlock);
    recomputeDirtyCount();
    selectBlockByKey(newKey);
    clone.focus();
  };

  const deleteSelectedBlock = () => {
    const block = blocksRef.current.find((b) => b.key === selectedKeyRef.current && !b.isDeleted);
    if (!block) return;
    block.isDeleted = true;
    block.el.style.display = 'none';
    block.el.removeAttribute('data-edit-selected');
    selectBlockByKey(null);
    recomputeDirtyCount();
  };

  const moveSelectedBlock = (direction) => {
    const activeBlocks = blocksRef.current.filter((b) => !b.isDeleted);
    const pos = activeBlocks.findIndex((b) => b.key === selectedKeyRef.current);
    if (pos === -1) return;
    const targetPos = pos + direction;
    if (targetPos < 0 || targetPos >= activeBlocks.length) return;

    const a = activeBlocks[pos];
    const b = activeBlocks[targetPos];
    // Only swap text cleanly when tab structure matches (single-line or bullet text)
    if ((a.para.text.includes('\t') || b.para.text.includes('\t')) && a.para.text.includes('\t') !== b.para.text.includes('\t')) {
      return;
    }

    const textA = domText(a.el);
    const textB = domText(b.el);

    const setElPlainText = (el, txt) => {
      const sp = el.querySelector('span');
      if (sp) {
        Array.from(el.childNodes).forEach((n) => {
          if (n !== sp) n.remove();
        });
        sp.textContent = txt;
      } else {
        el.textContent = txt;
      }
    };

    setElPlainText(a.el, textB);
    setElPlainText(b.el, textA);
    a.el.setAttribute('data-edit-dirty', '1');
    b.el.setAttribute('data-edit-dirty', '1');

    recomputeDirtyCount();
    selectBlockByKey(b.key);
  };

  const handleAiPolishSelected = () => {
    const block = blocksRef.current.find((b) => b.key === selectedKeyRef.current && !b.isDeleted);
    if (!block || !onAiPolishBlock) return;
    onAiPolishBlock({
      id: block.para.id,
      section: block.para.section || 'resume',
      text: domText(block.el),
    });
  };

  /* ------------------------- Save & Discard ------------------------- */

  const handleSave = async () => {
    if (!onSaveEdits) return;
    const edits = [];

    for (const block of blocksRef.current) {
      if (block.isDeleted) {
        if (!block.isInserted) {
          edits.push({
            id: `u_${Date.now().toString(36)}_${edits.length}`,
            kind: 'delete',
            targetId: block.para.id,
            original: block.para.text,
            text: '',
            section: block.para.section || '',
            source: 'canvas',
          });
        }
        continue;
      }

      if (block.isInserted) {
        const current = domText(block.el).trim();
        if (!current) continue;
        edits.push({
          id: `u_${Date.now().toString(36)}_${edits.length}`,
          kind: 'insert_after',
          targetId: block.anchorId,
          original: block.anchorOriginal,
          text: current,
          section: block.para.section || '',
          source: 'canvas',
          ...(Object.keys(block.style || {}).length ? { style: block.style } : {}),
        });
        continue;
      }

      const after = domText(block.el);
      const textChanged = after !== block.before;
      const hasStyle = block.style && Object.keys(block.style).length > 0;
      if (!textChanged && !hasStyle) continue;

      const merged = textChanged ? mergeIntoOriginal(block.para.text, block.before, after) : block.para.text;
      if (merged === null) continue;

      edits.push({
        id: `u_${Date.now().toString(36)}_${edits.length}`,
        kind: 'replace',
        targetId: block.para.id,
        original: block.para.text,
        text: merged,
        section: block.para.section || '',
        source: 'canvas',
        ...(hasStyle ? { style: block.style } : {}),
      });
    }

    if (!edits.length) {
      setDirtyCount(0);
      return;
    }

    setSaving(true);
    try {
      await onSaveEdits(edits);
      setDirtyCount(0);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  const handleDiscard = () => setRenderKey((k) => k + 1);
  const handleZoomIn = () => setZoom((z) => Math.min(z + 15, 145));
  const handleZoomOut = () => setZoom((z) => Math.max(z - 15, 65));
  const handleZoomReset = () => setZoom(100);

  return (
    <div className="relative flex-1 flex flex-col h-full bg-sunken/60 min-h-0 overflow-hidden">
      <style>{CANVAS_STYLES}</style>

      {/* Top Canva Studio Bar */}
      <div className="bg-surface border-b border-line shrink-0 z-20">
        {/* Row 1: File title, Edit toggle, Save/Discard, Design & Zoom */}
        <div className="flex items-center justify-between px-3 py-1.5 text-xs gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 text-ink-muted text-[11px] min-w-0">
            <FileText className="w-3.5 h-3.5 text-accent shrink-0" />
            <span className="font-medium text-ink truncate max-w-[150px]">{resumeName}</span>
            {isOriginal && (
              <span className="bg-warn-soft text-warn border border-warn-line px-1.5 py-0.5 rounded text-[10px]">
                Original File View
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 flex-wrap">
            {canEdit && !isOriginal && !pdfUrl && (
              <>
                <Button
                  size="sm"
                  variant={editMode ? 'secondary' : 'ghost'}
                  icon={Pencil}
                  onClick={() => setEditMode((v) => !v)}
                  className="h-6 text-[11px] px-2"
                  title={editMode ? 'Switch to clean read-only view' : 'Enable Canva-style visual editing'}
                >
                  {editMode ? 'Visual Editor On' : 'Edit Canvas'}
                </Button>

                {editMode && (
                  <Button
                    size="sm"
                    variant={designDrawerOpen ? 'secondary' : 'ghost'}
                    icon={Palette}
                    onClick={() => setDesignDrawerOpen((v) => !v)}
                    className="h-6 text-[11px] px-2"
                    title="Page font, color theme & template options"
                  >
                    Design
                  </Button>
                )}

                {dirtyCount > 0 && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Undo2}
                      onClick={handleDiscard}
                      disabled={saving}
                      className="h-6 text-[11px] px-2"
                      title="Discard unsaved canvas edits"
                    >
                      Discard
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={Save}
                      onClick={handleSave}
                      loading={saving}
                      className="h-6 text-[11px] px-2.5 shadow-panel"
                      title="Save canvas edits to your document (Ctrl+S)"
                    >
                      Save ({dirtyCount})
                    </Button>
                  </>
                )}
                <div className="h-4 w-px bg-line mx-1" />
              </>
            )}

            {!pdfUrl && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={ZoomOut}
                  onClick={handleZoomOut}
                  disabled={zoom <= 65}
                  className="h-6 w-6 !p-0"
                  title="Zoom out"
                />
                <span className="text-[11px] text-ink-muted w-9 text-center font-mono">{zoom}%</span>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={ZoomIn}
                  onClick={handleZoomIn}
                  disabled={zoom >= 145}
                  className="h-6 w-6 !p-0"
                  title="Zoom in"
                />
                <Button
                  size="sm"
                  variant="ghost"
                  icon={RotateCcw}
                  onClick={handleZoomReset}
                  className="h-6 w-6 !p-0 ml-0.5"
                  title="Reset zoom"
                />
              </>
            )}
          </div>
        </div>

        {/* Row 2: Canva Contextual Typography & Formatting Toolbar */}
        {editingEnabled && (
          <div className="px-3 py-1.5 bg-paper/70 border-t border-line flex items-center gap-1.5 flex-wrap text-xs">
            {/* Font Picker */}
            <div className="flex items-center gap-1">
              <Type className="w-3.5 h-3.5 text-ink-muted hidden sm:block" />
              <select
                value={fmt.font}
                disabled={!selectedBlock}
                onChange={(e) => applyFormattingPatch({ font: e.target.value })}
                className="h-6 text-[11px] bg-surface border border-line rounded px-1.5 text-ink focus:outline-none focus:border-accent disabled:opacity-45 cursor-pointer max-w-[125px]"
                title={selectedBlock ? 'Font family for selected block' : 'Click any text on the page to style'}
              >
                {FONT_OPTIONS.map((f) => (
                  <option key={f.label} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Font Size Stepper */}
            <div className="flex items-center border border-line rounded bg-surface h-6 overflow-hidden">
              <button
                type="button"
                disabled={!selectedBlock || fmt.fontSize <= 8}
                onClick={() => applyFormattingPatch({ fontSize: Math.max(8, fmt.fontSize - 1) })}
                className="px-1.5 h-full hover:bg-sunken disabled:opacity-40 text-ink"
                title="Decrease font size"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1.5 text-[11px] font-mono text-ink min-w-[34px] text-center">
                {selectedBlock ? `${fmt.fontSize}pt` : '--'}
              </span>
              <button
                type="button"
                disabled={!selectedBlock || fmt.fontSize >= 36}
                onClick={() => applyFormattingPatch({ fontSize: Math.min(36, fmt.fontSize + 1) })}
                className="px-1.5 h-full hover:bg-sunken disabled:opacity-40 text-ink"
                title="Increase font size"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <div className="h-4 w-px bg-line mx-0.5" />

            {/* Bold / Italic / Underline / Uppercase */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                disabled={!selectedBlock}
                onClick={() => applyFormattingPatch({ bold: !fmt.bold })}
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors disabled:opacity-40 ${
                  selectedBlock && fmt.bold ? 'bg-accent-soft text-accent font-bold' : 'hover:bg-sunken text-ink-soft'
                }`}
                title="Bold"
              >
                <Bold className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!selectedBlock}
                onClick={() => applyFormattingPatch({ italic: !fmt.italic })}
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors disabled:opacity-40 ${
                  selectedBlock && fmt.italic ? 'bg-accent-soft text-accent' : 'hover:bg-sunken text-ink-soft'
                }`}
                title="Italic"
              >
                <Italic className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!selectedBlock}
                onClick={() => applyFormattingPatch({ underline: !fmt.underline })}
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors disabled:opacity-40 ${
                  selectedBlock && fmt.underline ? 'bg-accent-soft text-accent' : 'hover:bg-sunken text-ink-soft'
                }`}
                title="Underline"
              >
                <Underline className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!selectedBlock}
                onClick={() => applyFormattingPatch({ uppercase: !fmt.uppercase })}
                className={`h-6 w-6 rounded flex items-center justify-center transition-colors disabled:opacity-40 ${
                  selectedBlock && fmt.uppercase ? 'bg-accent-soft text-accent' : 'hover:bg-sunken text-ink-soft'
                }`}
                title="Toggle Uppercase"
              >
                <CaseSensitive className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Color Picker Popover */}
            <div className="relative">
              <button
                type="button"
                disabled={!selectedBlock}
                onClick={() => setColorPopoverOpen((v) => !v)}
                className="h-6 px-1.5 rounded border border-line bg-surface hover:bg-sunken flex items-center gap-1 disabled:opacity-40"
                title="Text color"
              >
                <span
                  className="w-3 h-3 rounded-sm border border-line-strong"
                  style={{ backgroundColor: fmt.color || '#1F2328' }}
                />
                <span className="text-[10px] text-ink-muted hidden sm:inline">Color</span>
              </button>

              {colorPopoverOpen && selectedBlock && (
                <div className="absolute left-0 top-7 z-40 p-2.5 bg-surface border border-line-strong rounded-lg shadow-page w-48 space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Text Color
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => {
                          applyFormattingPatch({ color: c.hex });
                          setColorPopoverOpen(false);
                        }}
                        className={`h-6 rounded border transition-transform hover:scale-105 ${
                          fmt.color === c.hex ? 'ring-2 ring-accent border-white' : 'border-line'
                        }`}
                        style={{ backgroundColor: c.hex }}
                        title={c.name}
                      />
                    ))}
                  </div>
                  <label className="flex items-center justify-between pt-1.5 border-t border-line text-[11px] text-ink-soft cursor-pointer">
                    <span>Custom hex</span>
                    <input
                      type="color"
                      value={fmt.color || '#1F2328'}
                      onChange={(e) => applyFormattingPatch({ color: e.target.value.toUpperCase() })}
                      className="w-6 h-5 p-0 border-0 bg-transparent cursor-pointer"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="h-4 w-px bg-line mx-0.5" />

            {/* Alignment */}
            <div className="flex items-center gap-0.5">
              {[
                { key: 'left', icon: AlignLeft, label: 'Align left' },
                { key: 'center', icon: AlignCenter, label: 'Align center' },
                { key: 'right', icon: AlignRight, label: 'Align right' },
                { key: 'both', icon: AlignJustify, label: 'Justify' },
              ].map((a) => {
                const Icon = a.icon;
                return (
                  <button
                    key={a.key}
                    type="button"
                    disabled={!selectedBlock}
                    onClick={() => applyFormattingPatch({ align: a.key })}
                    className={`h-6 w-6 rounded flex items-center justify-center transition-colors disabled:opacity-40 ${
                      selectedBlock && fmt.align === a.key ? 'bg-accent-soft text-accent' : 'hover:bg-sunken text-ink-soft'
                    }`}
                    title={a.label}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            <div className="ml-auto flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowGuides((v) => !v)}
                className={`h-6 px-2 rounded text-[10.5px] flex items-center gap-1 border transition-colors ${
                  showGuides ? 'bg-surface border-line text-ink-soft' : 'bg-accent-soft border-accent-line text-accent'
                }`}
                title="Toggle hover block outlines"
              >
                <Eye className="w-3 h-3" />
                <span className="hidden md:inline">{showGuides ? 'Guides On' : 'Clean View'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Row 3 (Collapsible): Canva Document Design Drawer */}
        {editingEnabled && designDrawerOpen && (
          <div className="px-3 py-2.5 bg-surface border-t border-line flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              {/* Document-wide Font Family */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-ink-soft">Document Font:</span>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) applyWholeDocFont(e.target.value);
                  }}
                  className="h-6 text-[11px] bg-paper border border-line rounded px-2 text-ink cursor-pointer"
                >
                  <option value="">Apply font to all...</option>
                  {FONT_OPTIONS.filter((f) => f.value).map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Heading Accent Palette */}
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-medium text-ink-soft">Heading Accent:</span>
                <div className="flex items-center gap-1">
                  {ACCENT_THEMES.map((theme) => (
                    <button
                      key={theme.hex}
                      type="button"
                      onClick={() => applyHeadingAccentColor(theme.hex)}
                      className="w-4 h-4 rounded-full border border-line-strong hover:scale-110 transition-transform"
                      style={{ backgroundColor: theme.hex }}
                      title={`Apply ${theme.name} to headings`}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Template Switcher */}
            <div className="flex items-center gap-1.5">
              {resumeKind === 'created' && onSwitchTemplate ? (
                <div className="flex items-center gap-1">
                  <LayoutTemplate className="w-3.5 h-3.5 text-accent" />
                  <span className="text-[11px] text-ink-soft mr-0.5">Template:</span>
                  {['classic', 'modern', 'compact'].map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => onSwitchTemplate(tpl)}
                      className={`px-2 py-0.5 rounded text-[11px] capitalize border transition-colors ${
                        template === tpl
                          ? 'bg-accent text-white border-accent font-medium'
                          : 'bg-paper border-line text-ink-soft hover:text-ink'
                      }`}
                    >
                      {tpl}
                    </button>
                  ))}
                </div>
              ) : (
                onOpenRedesignModal && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={LayoutTemplate}
                    onClick={onOpenRedesignModal}
                    className="h-6 text-[11px] px-2"
                  >
                    Switch Layout / Template
                  </Button>
                )
              )}
            </div>
          </div>
        )}
      </div>

      {/* Preview / Interactive Canva Stage */}
      <div
        ref={scrollStageRef}
        onClick={(e) => {
          if (e.target === scrollStageRef.current) {
            selectBlockByKey(null);
            setColorPopoverOpen(false);
          }
        }}
        className="relative flex-1 overflow-auto p-4 sm:p-6 flex justify-center"
      >
        {/* Floating Canva Element Action Pill above selected block */}
        {editingEnabled && selectedBlock && floatingPos && (
          <div
            style={{ top: `${floatingPos.top}px`, left: `${floatingPos.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
            className="absolute z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-lg bg-ink text-paper shadow-page border border-white/15 text-[11px] animate-fade-in"
          >
            <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-accent-soft/90 border-r border-white/15 mr-0.5">
              {selectedBlock.para.isHeading ? 'Heading' : selectedBlock.para.isListItem ? 'Bullet' : 'Text'}
            </span>

            <button
              type="button"
              onClick={() => insertBlockRelative(false)}
              className="p-1 rounded hover:bg-white/15 transition-colors flex items-center gap-1"
              title="Add new block below"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline text-[10.5px]">Add</span>
            </button>

            <button
              type="button"
              onClick={() => insertBlockRelative(true)}
              className="p-1 rounded hover:bg-white/15 transition-colors"
              title="Duplicate this block"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => moveSelectedBlock(-1)}
              className="p-1 rounded hover:bg-white/15 transition-colors"
              title="Move block up"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => moveSelectedBlock(1)}
              className="p-1 rounded hover:bg-white/15 transition-colors"
              title="Move block down"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>

            {onAiPolishBlock && !selectedBlock.isInserted && (
              <button
                type="button"
                onClick={handleAiPolishSelected}
                className="px-1.5 py-0.5 rounded bg-accent hover:bg-accent/90 text-white transition-colors flex items-center gap-1 ml-0.5"
                title="Ask AI to polish this block"
              >
                <Sparkles className="w-3 h-3" />
                <span className="text-[10.5px] font-medium">AI Polish</span>
              </button>
            )}

            <button
              type="button"
              onClick={deleteSelectedBlock}
              className="p-1 rounded hover:bg-bad/80 text-paper/85 hover:text-white transition-colors ml-0.5"
              title="Delete block"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {loading && (
          <div className="flex flex-col items-center justify-center gap-2 text-ink-muted my-auto text-xs">
            <span className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            <span>Loading resume canvas...</span>
          </div>
        )}

        {error && (
          <div className="max-w-md my-auto p-4 bg-surface border border-warn-line rounded-lg text-center space-y-2 shadow-panel">
            <AlertCircle className="w-6 h-6 text-warn mx-auto" />
            <p className="text-xs text-ink-soft leading-relaxed">{error}</p>
          </div>
        )}

        {pdfUrl && !loading && !error && (
          <div className="w-full max-w-[850px] h-full min-h-[680px] flex flex-col">
            <iframe
              src={pdfUrl}
              title="Original PDF Resume"
              className="w-full flex-1 min-h-[680px] rounded-lg border border-line-strong bg-white shadow-page"
            />
          </div>
        )}

        {!pdfUrl && (
          <div
            style={{
              transform: `scale(${zoom / 100})`,
              transformOrigin: 'top center',
              transition: 'transform 100ms ease-out',
            }}
            className={`docx-host ${editingEnabled ? 'is-editing' : ''} ${showGuides ? 'show-guides' : ''} w-full flex justify-center ${loading || error ? 'hidden' : 'block'}`}
          >
            <div ref={containerRef} className="w-full max-w-[850px]" />
          </div>
        )}
      </div>

      {/* Footer status bar */}
      <div className="px-3 py-1 bg-surface border-t border-line text-[10px] text-ink-faint text-center shrink-0">
        {pdfUrl
          ? 'Viewing your original uploaded PDF file. Switch to Current Version to edit text and design on the visual canvas.'
          : editingEnabled
            ? 'Click any block to edit text, customize font/color/alignment, add or reorder blocks, or use AI Polish. Press Save (Ctrl+S) when done.'
            : 'Read-only preview. Download as DOCX or export as PDF from the top bar.'}
      </div>
    </div>
  );
}
