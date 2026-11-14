import React, { useState, useEffect, useRef } from 'react';
import { setUi, toast } from '../../app/store.js';
import {
  blobForView,
  downloadResume,
  deleteResume,
  applyEditsToResume,
  syncResumeParagraphs,
  updateCreatedResume,
} from '../../services/resumeRepo.js';
import { sendMessage } from '../../services/chatOrchestrator.js';
import { DocxViewer } from './DocxViewer.jsx';
import { ChangesList } from './ChangesList.jsx';
import { StructuredEditor } from './StructuredEditor.jsx';
import { Button } from '../ui/Button.jsx';
import { Badge } from '../ui/Badge.jsx';
import {
  Download,
  FileText,
  X,
  Layers,
  Trash2,
  Printer,
  Palette,
} from 'lucide-react';

function exportCanvasAsPdf(containerEl, resumeName) {
  if (!containerEl) {
    toast('Resume preview is still loading.', 'info');
    return;
  }
  const clone = containerEl.cloneNode(true);
  clone.querySelectorAll('[contenteditable]').forEach((el) => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('data-edit-id');
    el.removeAttribute('data-edit-selected');
    el.removeAttribute('data-edit-dirty');
  });
  clone.querySelectorAll('script, iframe, object, embed, link, meta').forEach((el) => el.remove());
  clone.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      }
    }
  });

  const safeTitle = String(resumeName || 'Resume').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    toast('Could not open print view for PDF export.', 'error');
    return;
  }

  doc.open();
  doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data: https:;" />
<title>${safeTitle}</title>
<style>
  @page { margin: 0; size: auto; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .docx-wrapper { background: #fff !important; padding: 0 !important; }
  section.docx { box-shadow: none !important; margin: 0 auto !important; page-break-after: always; }
  section.docx:last-child { page-break-after: auto; }
</style>
</head>
<body>${clone.innerHTML}</body>
</html>`);
  doc.close();

  setTimeout(() => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 1500);
    }
  }, 250);
}

export function DocxPreviewPanel({ resume, conversationId, onOpenRedesignModal }) {
  const [tab, setTab] = useState('preview'); // 'preview' | 'changes' | 'editor' | 'info'
  const [viewing, setViewing] = useState('current'); // 'current' | 'original' | <versionId>
  const [blob, setBlob] = useState(null);
  const [loadingBlob, setLoadingBlob] = useState(true);
  const containerExportRef = useRef(null);

  // Ensure paragraph metadata exists so Canva-style canvas editing works for every resume
  useEffect(() => {
    if (resume?.id && (!resume.paragraphs || resume.paragraphs.length === 0)) {
      syncResumeParagraphs(resume.id).catch(() => {});
    }
  }, [resume?.id, resume?.versions?.length, resume?.paragraphs?.length]);

  // Reset viewing mode when switching between resumes
  useEffect(() => {
    setViewing('current');
  }, [resume?.id]);

  // Load the appropriate blob when resume, updatedAt, or viewing version changes
  useEffect(() => {
    let active = true;
    if (!resume) {
      setBlob(null);
      setLoadingBlob(false);
      return;
    }

    setLoadingBlob(true);
    blobForView(resume, viewing)
      .then((b) => {
        if (!active) return;
        setBlob(b);
        setLoadingBlob(false);
      })
      .catch((err) => {
        if (!active) return;
        console.error('Blob load error:', err);
        setLoadingBlob(false);
      });

    return () => {
      active = false;
    };
  }, [resume?.id, resume?.updatedAt, resume?.versions?.length, viewing]);

  if (!resume) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-ink-muted bg-paper text-xs space-y-3">
        <div className="w-12 h-12 rounded-full bg-sunken border border-line flex items-center justify-center">
          <FileText className="w-6 h-6 text-ink-faint" />
        </div>
        <p className="font-medium text-ink">No resume selected for preview</p>
        <p className="max-w-xs text-ink-faint leading-relaxed">
          Upload a DOCX or PDF resume, or create one from scratch to customize it in the visual studio.
        </p>
      </div>
    );
  }

  const versions = resume.versions || [];
  const features = resume.features || {};
  const notes = resume.notes || [];

  const handleSaveEdits = async (edits) => {
    try {
      const res = await applyEditsToResume(resume.id, edits, { label: 'Canvas visual edit', source: 'user' });
      const failed = res.results.filter((r) => r.status !== 'applied');
      if (res.applied > 0 && !failed.length) {
        toast(`Saved ${res.applied} edit${res.applied === 1 ? '' : 's'} to your resume.`, 'success');
      } else if (res.applied > 0) {
        toast(`Saved ${res.applied} edit(s); ${failed.length} could not be applied: ${failed[0].message}`, 'warn');
      } else {
        toast(failed[0]?.message || 'No changes could be applied.', 'error');
      }
    } catch (err) {
      toast(err.message || 'Could not save your edits.', 'error');
    }
  };

  const handleAiPolishBlock = async (block) => {
    if (!conversationId) {
      toast('Open or start a conversation to polish blocks with AI.', 'info');
      return;
    }
    setUi({ mobileView: 'chat' });
    await sendMessage(
      conversationId,
      `Please improve and strengthen this line from my ${block.section || 'resume'} section (keep all facts accurate):\n"${block.text}"`,
    );
  };

  const handleSwitchTemplate = async (nextTemplate) => {
    if (resume.kind !== 'created') return;
    try {
      await updateCreatedResume(resume.id, { template: nextTemplate });
      toast(`Switched layout to ${nextTemplate} template.`, 'success');
    } catch (err) {
      toast(err.message || 'Could not switch template.', 'error');
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-paper min-w-0 border-l border-line">
      {/* Top action header */}
      <div className="px-4 py-2.5 bg-surface border-b border-line shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          {/* Version Switcher */}
          <div className="relative flex items-center gap-1.5 min-w-0">
            <select
              value={viewing}
              onChange={(e) => setViewing(e.target.value)}
              className="text-xs font-semibold text-ink bg-sunken hover:bg-line-strong px-2.5 py-1.5 rounded border border-line focus:outline-none focus:border-accent cursor-pointer truncate max-w-[190px]"
              title="Switch document version to view"
            >
              <option value="current">Current Version ({versions.length})</option>
              {resume.kind === 'imported' && (
                <option value="original">
                  Original Uploaded {resume.source?.format === 'pdf' ? 'PDF' : 'File'}
                </option>
              )}
              {versions.slice(0, -1).map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>

          {/* Export DOCX / Export PDF / Delete / Close */}
          <div className="flex items-center gap-1.5">
            {viewing !== 'original' || resume.source?.format !== 'pdf' ? (
              <Button
                size="sm"
                variant="outline"
                icon={Printer}
                onClick={() => exportCanvasAsPdf(containerExportRef.current, resume.name)}
                title="Save or print as PDF"
                className="text-xs"
              >
                PDF
              </Button>
            ) : null}

            <Button
              size="sm"
              variant="primary"
              icon={Download}
              onClick={() => downloadResume(resume)}
              title="Download .docx resume"
              className="text-xs"
            >
              Download DOCX
            </Button>

            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Are you sure you want to delete "${resume.name}"? This action cannot be undone.`)) {
                  deleteResume(resume.id);
                }
              }}
              className="p-1.5 text-ink-muted hover:text-bad hover:bg-bad-soft rounded transition-colors"
              title="Delete this resume"
            >
              <Trash2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setUi({ mobileView: 'chat', previewOpen: false })}
              className="p-1.5 text-ink-muted hover:text-ink hover:bg-sunken rounded transition-colors"
              title="Close preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Tab navigation */}
        <div className="flex items-center gap-1 pt-1 border-t border-line text-xs flex-wrap">
          <button
            onClick={() => setTab('preview')}
            className={`px-2.5 py-1 rounded font-medium transition-colors ${
              tab === 'preview'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-muted hover:text-ink hover:bg-sunken'
            }`}
          >
            Visual Canvas
          </button>
          <button
            onClick={() => setTab('changes')}
            className={`px-2.5 py-1 rounded font-medium transition-colors flex items-center gap-1 ${
              tab === 'changes'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-muted hover:text-ink hover:bg-sunken'
            }`}
          >
            History & Changes
            {resume.changes?.length > 0 && (
              <span className="w-4 h-4 rounded-full bg-accent text-white text-[10px] flex items-center justify-center font-bold">
                {resume.changes.length}
              </span>
            )}
          </button>
          {resume.kind === 'created' && (
            <button
              onClick={() => setTab('editor')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                tab === 'editor'
                  ? 'bg-accent-soft text-accent'
                  : 'text-ink-muted hover:text-ink hover:bg-sunken'
              }`}
            >
              Form Editor
            </button>
          )}
          <button
            onClick={() => setTab('info')}
            className={`px-2.5 py-1 rounded font-medium transition-colors ${
              tab === 'info'
                ? 'bg-accent-soft text-accent'
                : 'text-ink-muted hover:text-ink hover:bg-sunken'
            }`}
          >
            Document Info
          </button>

          {resume.kind === 'imported' && onOpenRedesignModal && (
            <button
              type="button"
              onClick={() => onOpenRedesignModal(resume)}
              className="ml-auto px-2 py-1 rounded text-[11px] font-medium text-accent hover:bg-accent-soft/60 flex items-center gap-1 transition-colors"
              title="Restyle into one of the built-in resume templates"
            >
              <Palette className="w-3 h-3" />
              Switch Template
            </button>
          )}
        </div>
      </div>

      {/* Main Tab Content */}
      <div className="flex-1 min-h-0 flex flex-col">
        {tab === 'preview' && (
          <DocxViewer
            blob={blob}
            resumeName={resume.name}
            resumeKind={resume.kind}
            template={resume.template}
            isOriginal={viewing === 'original'}
            paragraphs={resume.paragraphs}
            canEdit={viewing === 'current'}
            onSaveEdits={handleSaveEdits}
            onAiPolishBlock={handleAiPolishBlock}
            onSwitchTemplate={handleSwitchTemplate}
            onOpenRedesignModal={onOpenRedesignModal ? () => onOpenRedesignModal(resume) : null}
            containerExportRef={containerExportRef}
          />
        )}

        {tab === 'changes' && (
          <ChangesList
            resume={resume}
            currentViewing={viewing}
            onSelectVersion={(vId) => {
              setViewing(vId);
              setTab('preview');
            }}
          />
        )}

        {tab === 'editor' && resume.kind === 'created' && (
          <StructuredEditor resume={resume} />
        )}

        {tab === 'info' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-xs bg-paper">
            <div className="p-4 bg-surface border border-line-strong rounded-lg shadow-panel space-y-2">
              <div className="flex items-center gap-2 font-semibold text-ink text-sm">
                <Layers className="w-4 h-4 text-accent" />
                <span>Document Structure & Editing</span>
              </div>
              <p className="text-xs text-ink-soft leading-relaxed">
                {resume.source?.format === 'pdf'
                  ? 'Imported PDFs are extracted into structured sections and converted into an editable working DOCX so you can refine wording, typography, colors, and blocks on the visual canvas while keeping your original PDF saved.'
                  : 'Uploaded DOCX files are parsed into addressable paragraphs for targeted AI suggestions and Canva-style canvas editing. Complex desktop Word features like custom floating shapes or print metrics can render slightly differently in browser previews than in Microsoft Word.'}
              </p>
            </div>

            <div className="p-4 bg-surface border border-line rounded-lg shadow-panel space-y-3">
              <h4 className="font-semibold text-ink border-b border-line pb-1.5">Document Specifications</h4>
              <div className="grid grid-cols-2 gap-3 text-ink-soft">
                <div>
                  <span className="text-ink-faint block text-[10px] uppercase">Source Format</span>
                  <span className="font-medium text-ink">{features.sourceFormat || (resume.kind === 'created' ? 'Template Builder' : 'DOCX')}</span>
                </div>
                <div>
                  <span className="text-ink-faint block text-[10px] uppercase">Page Size</span>
                  <span className="font-medium text-ink">{features.pageSize || 'Letter'}</span>
                </div>
                <div>
                  <span className="text-ink-faint block text-[10px] uppercase">Columns</span>
                  <span className="font-medium text-ink">{features.columns || 1}</span>
                </div>
                <div>
                  <span className="text-ink-faint block text-[10px] uppercase">Paragraph Count</span>
                  <span className="font-medium text-ink">{resume.paragraphs?.length || 0}</span>
                </div>
              </div>

              {features.fonts && features.fonts.length > 0 && (
                <div className="pt-2 border-t border-line">
                  <span className="text-ink-faint block text-[10px] uppercase mb-1">Detected Fonts</span>
                  <div className="flex flex-wrap gap-1.5">
                    {features.fonts.map((f, i) => (
                      <Badge key={i} variant="neutral" size="xs">
                        {f}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {notes.length > 0 && (
              <div className="p-4 bg-surface border border-line rounded-lg shadow-panel space-y-2">
                <h4 className="font-semibold text-ink border-b border-line pb-1.5">Processing Notes</h4>
                <ul className="space-y-1.5 text-ink-soft list-disc list-inside">
                  {notes.map((note, i) => (
                    <li key={i} className="leading-snug">
                      {note}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
