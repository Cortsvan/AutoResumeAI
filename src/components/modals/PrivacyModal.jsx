import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Badge } from '../ui/Badge.jsx';
import { brand } from '../../app/brand.js';
import { ContactModal } from './ContactModal.jsx';
import {
  ShieldCheck,
  Lock,
  Database,
  HardDrive,
  EyeOff,
  FileCheck,
  Calendar,
  CheckCircle2,
  Info,
  MessageSquare,
  Globe,
  Cpu,
  Mail,
  Server,
} from 'lucide-react';

const TABS = [
  { id: 'storage', label: 'Local Storage', icon: HardDrive },
  { id: 'ai', label: 'AI & ZDR', icon: EyeOff },
  { id: 'documents', label: 'File Safety', icon: FileCheck },
  { id: 'policy', label: 'Full Policy', icon: ShieldCheck },
];

const POLICY_SECTIONS = [
  {
    num: '01',
    title: 'Information We Collect',
    content: (
      <div className="space-y-2">
        <p>
          <strong className="text-ink">Account Information:</strong> When you register for an account, we collect your first name, last name, email address, and authentication credentials through Supabase Auth.
        </p>
        <p>
          <strong className="text-ink">Document Data (Local Only):</strong> Uploaded DOCX and PDF resumes, extracted text, edits, and conversation histories are stored locally in your browser&apos;s IndexedDB database—not in a remote database.
        </p>
        <p>
          <strong className="text-ink">Operational &amp; Technical Data:</strong> We maintain minimal server-side operational records including daily request counts, token usage, model identifiers, and quota status to enforce usage tiers and spending caps. Server error logs record only technical diagnostics (such as status codes and lengths), never resume text or AI reply contents.
        </p>
        <p>
          <strong className="text-ink">Contact Form Submissions:</strong> If you use the Contact Support form, we receive your name, email address, selected topic, and message solely so we can respond to your inquiry or process a deletion request.
        </p>
      </div>
    ),
  },
  {
    num: '02',
    title: 'In-Memory Processing & Essential Browser Storage',
    content: (
      <div className="space-y-2">
        <p>
          When a DOCX or PDF is uploaded for inspection or editing, it is processed strictly in volatile memory (RAM) and immediately discarded after returning the response. No uploaded files are persisted to server disks or remote object storage.
        </p>
        <p>
          We do not use advertising or behavioral tracking cookies. Essential browser storage (
          <code className="px-1 py-0.5 bg-sunken rounded text-[11px] font-mono text-ink">IndexedDB</code>{' '}
          for local documents and{' '}
          <code className="px-1 py-0.5 bg-sunken rounded text-[11px] font-mono text-ink">localStorage</code>{' '}
          for Supabase authentication sessions) is used solely to operate the application.
        </p>
      </div>
    ),
  },
  {
    num: '03',
    title: 'External AI Data Processing (OpenRouter ZDR)',
    content: (
      <div className="space-y-2">
        <p>
          When live AI is enabled, the application transmits active resume text (up to 40,000 characters), up to the last 12 conversation messages, any job description you provide, and any screenshots you explicitly attach in chat to OpenRouter. For signed-in users uploading PDF files, extracted PDF text may also be sent for automated section structuring. Unauthenticated PDF uploads use local rule-based structuring only.
        </p>
        <p>
          All OpenRouter API requests enforce Zero Data Retention (
          <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">zdr: true</code>
          ) and deny upstream data collection (
          <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">
            data_collection: &quot;deny&quot;
          </code>
          ), matching our OpenRouter account-level ZDR-only routing policy. Prompts and completions are not retained or used to train public AI foundation models. If no ZDR-compliant endpoint is available for a model, the request is rejected or routed to a configured ZDR-compliant fallback model.
        </p>
      </div>
    ),
  },
  {
    num: '04',
    title: 'Third-Party Subprocessors',
    content: (
      <div className="space-y-2.5">
        <p>We rely on the following infrastructure providers to operate the Service:</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="p-2.5 rounded-lg bg-paper border border-line flex items-start gap-2.5">
            <div className="p-1.5 rounded-md bg-ok-soft text-ok shrink-0">
              <Database className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="font-semibold text-ink text-[11.5px]">Supabase</div>
              <p className="text-[11px] text-ink-muted leading-snug mt-0.5">
                Authentication, profile metadata, usage quotas, and spending ledger.
              </p>
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-paper border border-line flex items-start gap-2.5">
            <div className="p-1.5 rounded-md bg-accent-soft text-accent shrink-0">
              <Cpu className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="font-semibold text-ink text-[11.5px]">OpenRouter &amp; ZDR Providers</div>
              <p className="text-[11px] text-ink-muted leading-snug mt-0.5">
                Transient AI inference with Zero Data Retention and no-training controls.
              </p>
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-paper border border-line flex items-start gap-2.5">
            <div className="p-1.5 rounded-md bg-sunken text-ink-soft shrink-0">
              <Mail className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="font-semibold text-ink text-[11.5px]">Web3Forms</div>
              <p className="text-[11px] text-ink-muted leading-snug mt-0.5">
                Delivers optional Contact Support inquiries directly to our inbox.
              </p>
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-paper border border-line flex items-start gap-2.5">
            <div className="p-1.5 rounded-md bg-sunken text-ink-soft shrink-0">
              <Server className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="font-semibold text-ink text-[11.5px]">Vercel &amp; Railway</div>
              <p className="text-[11px] text-ink-muted leading-snug mt-0.5">
                Transient HTTPS routing, static hosting, and in-memory IP rate-limiting.
              </p>
            </div>
          </div>
        </div>
      </div>
    ),
  },
  {
    num: '05',
    title: 'Local Storage & Multi-Account Isolation',
    content: (
      <p>
        Data saved in your browser (resumes, drafts, version checkpoints, and chats) is partitioned by your authenticated account ID in IndexedDB, preventing accidental crossover between different users on shared devices.
      </p>
    ),
  },
  {
    num: '06',
    title: 'Data Retention, Deletion & Privacy Rights',
    hasDeletionLink: true,
  },
  {
    num: '07',
    title: 'Contact & Inquiries',
    hasContactLink: true,
  },
];

export function PrivacyModal({ isOpen, onClose, onOpenContact }) {
  const [activeTab, setActiveTab] = useState('storage');
  const [internalContactOpen, setInternalContactOpen] = useState(false);
  const [internalContactTopic, setInternalContactTopic] = useState('General Question');

  useEffect(() => {
    if (!isOpen) setInternalContactOpen(false);
  }, [isOpen]);

  const openContact = (topic = 'General Question') => {
    if (onOpenContact) {
      onClose();
      onOpenContact(topic);
    } else {
      setInternalContactTopic(topic);
      setInternalContactOpen(true);
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Privacy & Document Safety"
        description="How AutoResumeAI protects your personal information, files, and privacy."
        maxWidth="max-w-2xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-[11px] text-ink-muted flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-ok shrink-0" />
              <span>Zero remote document storage · Resumes &amp; chats stay in your browser</span>
            </span>
            <Button variant="primary" onClick={onClose} size="sm">
              Close
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Trust summary pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sunken border border-line text-[11px] text-ink-soft">
              <Calendar className="w-3 h-3 text-ink-muted" />
              Updated Dec 21, 2026
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-ok-soft border border-ok-line text-[11px] font-medium text-ok">
              <Lock className="w-3 h-3" />
              Zero Data Retention (ZDR)
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-soft border border-accent-line text-[11px] font-medium text-accent">
              <Database className="w-3 h-3" />
              Local IndexedDB Only
            </span>
          </div>

          {/* Sticky segmented tabs */}
          <div className="sticky -top-4 sm:-top-5 z-10 -mx-5 sm:-mx-6 px-5 sm:px-6 pt-1 pb-3 bg-surface/95 backdrop-blur-sm border-b border-line">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-sunken rounded-lg border border-line">
              {TABS.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11.5px] font-medium transition-all cursor-pointer ${
                      active
                        ? 'bg-surface text-ink shadow-panel ring-1 ring-line'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-accent' : ''}`} />
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab 1: Local Storage */}
          {activeTab === 'storage' && (
            <div className="space-y-3 animate-fade-in">
              <div className="p-4 sm:p-5 bg-paper border border-line rounded-xl space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-accent-soft text-accent">
                      <Database className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm text-ink">Your Data Stays on Your Device</h3>
                      <p className="text-[11px] text-ink-muted">No cloud copy of your resume is saved.</p>
                    </div>
                  </div>
                  <Badge variant="ok" size="xs">
                    IndexedDB Local
                  </Badge>
                </div>

                <p className="text-ink-soft text-[12.5px] leading-relaxed">
                  {brand.name} operates with a privacy-first local architecture. Your resumes, chat history, and tailored versions are stored directly in your browser&apos;s local IndexedDB database—not on a remote company database.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="font-semibold text-ink text-xs flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-ok" />
                      User Account Isolation
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      When you sign in, your local database is partitioned by account ID so your resumes and chats cannot be seen by other users on the same computer.
                    </p>
                  </div>

                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="font-semibold text-ink text-xs flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5 text-accent" />
                      One-Click Data Erasure
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      You can wipe all stored resumes, conversation history, and versions at any time in Settings with a single confirmation.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-surface border border-line rounded-xl text-[11.5px] text-ink-muted flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <Globe className="w-3.5 h-3.5 text-ok shrink-0" />
                  <span>No tracking cookies or behavioral analytics · Essential storage used for sessions &amp; local files</span>
                </span>
                <span className="text-ok font-semibold shrink-0">Local-First</span>
              </div>
            </div>
          )}

          {/* Tab 2: AI & ZDR */}
          {activeTab === 'ai' && (
            <div className="space-y-3 animate-fade-in">
              <div className="p-4 sm:p-5 bg-paper border border-line rounded-xl space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-accent-soft text-accent">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm text-ink">How AI Processes Your Resume</h3>
                      <p className="text-[11px] text-ink-muted">Enforced Zero Data Retention via OpenRouter.</p>
                    </div>
                  </div>
                  <Badge variant="accent" size="xs">
                    ZDR Only
                  </Badge>
                </div>

                <p className="text-ink-soft text-[12.5px] leading-relaxed">
                  When you use live AI features (chat suggestions, tailoring, or PDF structuring while signed in), only the required text and any images you attach are routed through OpenRouter with Zero Data Retention enforced.
                </p>

                <div className="space-y-2.5 text-[12px]">
                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">Zero Data Retention &amp; No Training:</strong> Every OpenRouter request enforces{' '}
                      <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">zdr: true</code>{' '}
                      and{' '}
                      <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">
                        data_collection: &quot;deny&quot;
                      </code>{' '}
                      alongside account-level ZDR-only routing, so prompts and outputs are not retained or used to train AI models.
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">In-memory processing &amp; clean logs:</strong> Uploaded files are processed in temporary RAM only and never saved to disk. Server error logs record only technical metadata—never resume text or AI message bodies.
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">Demo Mode available:</strong> You can test the workflow with built-in sample suggestions without sending any data to external AI providers.
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 bg-accent-softer rounded-lg border border-accent-line">
                    <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">What is sent to live AI:</strong> Active resume text (up to 40,000 characters), up to the last 12 chat messages, job descriptions you submit, screenshots you explicitly attach, and—for signed-in users uploading PDFs—extracted PDF text for section structuring.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tab 3: File Safety */}
          {activeTab === 'documents' && (
            <div className="space-y-3 animate-fade-in">
              <div className="p-4 sm:p-5 bg-paper border border-line rounded-xl space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-ok-soft text-ok">
                      <FileCheck className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm text-ink">Your Original File is Never Overwritten</h3>
                      <p className="text-[11px] text-ink-muted">Every edit happens on an isolated working copy.</p>
                    </div>
                  </div>
                  <Badge variant="ok" size="xs">
                    Immutable Master
                  </Badge>
                </div>

                <p className="text-ink-soft text-[12.5px] leading-relaxed">
                  When you upload a DOCX or PDF resume, {brand.name} locks the original file into an untouched, immutable record. All improvements and visual canvas edits are created in separate working drafts.
                </p>

                <div className="space-y-2.5 text-[12px]">
                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">Original file preserved:</strong> You can always view or download your original uploaded file exactly as it was.
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">Version history &amp; undo:</strong> Every accepted suggestion creates a checkpoint. Revert any edit with one click.
                    </span>
                  </div>

                  <div className="flex items-start gap-2.5 p-3 bg-surface rounded-lg border border-line">
                    <CheckCircle2 className="w-4 h-4 text-ok shrink-0 mt-0.5" />
                    <span className="text-ink-soft leading-relaxed">
                      <strong className="text-ink">Separate job versions:</strong> Create tailored resumes for different roles without altering your main master copy.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tab 4: Full Policy */}
          {activeTab === 'policy' && (
            <div className="space-y-3 animate-fade-in">
              {POLICY_SECTIONS.map((sec) => (
                <section
                  key={sec.num}
                  className="p-4 bg-surface border border-line rounded-xl space-y-2 shadow-panel"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-accent-soft text-accent text-[11px] font-bold shrink-0">
                      {sec.num}
                    </span>
                    <h3 className="font-semibold text-ink text-[13px]">{sec.title}</h3>
                  </div>

                  <div className="text-[12.5px] text-ink-soft leading-relaxed pl-[34px]">
                    {sec.content}
                    {sec.hasDeletionLink && (
                      <p>
                        You may delete all locally stored resumes, drafts, and conversations at any time from Settings with one click. To request deletion of your account and associated server-side metadata (profile and usage records), submit a request through our{' '}
                        <button
                          type="button"
                          onClick={() => openContact('Privacy & Account Deletion')}
                          className="text-accent hover:underline font-medium cursor-pointer"
                        >
                          Contact Support form
                        </button>{' '}
                        using your registered email address.
                      </p>
                    )}
                    {sec.hasContactLink && (
                      <p>
                        For privacy questions, data access/deletion requests, or concerns regarding this Privacy Policy, please reach out to {brand.name} through our{' '}
                        <button
                          type="button"
                          onClick={() => openContact('General Question')}
                          className="text-accent hover:underline font-medium cursor-pointer"
                        >
                          Contact Support form
                        </button>
                        .
                      </p>
                    )}
                  </div>
                </section>
              ))}

              {/* Support CTA card */}
              <div className="p-4 bg-accent-softer border border-accent-line rounded-xl flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <MessageSquare className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-ink text-xs">Need Help or Account Deletion?</div>
                    <p className="text-[11.5px] text-ink-muted mt-0.5">
                      Send a private message via our Contact Support form—no public email exposed.
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openContact('Privacy & Account Deletion')}
                >
                  Open Contact Form
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {!onOpenContact && (
        <ContactModal
          isOpen={isOpen && internalContactOpen}
          onClose={() => setInternalContactOpen(false)}
          defaultTopic={internalContactTopic}
        />
      )}
    </>
  );
}
