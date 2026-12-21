import React, { useState } from 'react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Badge } from '../ui/Badge.jsx';
import { brand } from '../../app/brand.js';
import { ContactModal } from './ContactModal.jsx';
import {
  ShieldCheck,
  Lock,
  Database,
  Trash2,
  HardDrive,
  EyeOff,
  FileCheck,
  Server,
} from 'lucide-react';

export function PrivacyModal({ isOpen, onClose, onOpenContact }) {
  const [activeTab, setActiveTab] = useState('storage'); // 'storage' | 'ai' | 'documents'
  const [internalContactOpen, setInternalContactOpen] = useState(false);
  const [internalContactTopic, setInternalContactTopic] = useState('General Question');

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
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Privacy & Document Safety"
      description="How AutoResumeAI protects your personal information, files, and privacy. Last updated: December 21, 2026."
      size="lg"
      footer={
        <div className="flex items-center justify-between w-full">
          <span className="text-[11px] text-ink-muted flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-ok" />
            Zero remote document storage · Resumes & chats stored 100% in your browser
          </span>
          <Button variant="primary" onClick={onClose} size="sm">
            Close
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {/* Navigation Tabs */}
        <div className="flex border-b border-line gap-2">
          <button
            onClick={() => setActiveTab('storage')}
            className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'storage'
                ? 'border-accent text-accent'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            Local Browser Storage
          </button>
          <button
            onClick={() => setActiveTab('ai')}
            className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'ai'
                ? 'border-accent text-accent'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            AI Privacy & Data
          </button>
          <button
            onClick={() => setActiveTab('documents')}
            className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'documents'
                ? 'border-accent text-accent'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <FileCheck className="w-3.5 h-3.5" />
            Document File Safety
          </button>
          <button
            onClick={() => setActiveTab('policy')}
            className={`pb-2 px-2 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'policy'
                ? 'border-accent text-accent'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            Full Privacy Policy
          </button>
        </div>

        {/* Tab 1: Local Storage */}
        {activeTab === 'storage' && (
          <div className="space-y-3 pt-1">
            <div className="p-4 bg-surface border border-line-strong rounded-xl shadow-panel space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-accent" />
                  Your Data Stays on Your Device
                </span>
                <Badge variant="ok" size="xs">
                  IndexedDB Local
                </Badge>
              </div>

              <p className="text-ink-soft text-[11px] leading-relaxed">
                AutoResumeAI operates with a privacy-first local architecture. Your resumes,
                chat history, and tailored versions are stored directly in your browser's
                local IndexedDB database—not on a remote company database.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div className="p-3 bg-sunken/40 rounded-lg border border-line space-y-1">
                  <div className="font-semibold text-ink text-[11px]">User Account Isolation</div>
                  <p className="text-[10px] text-ink-muted leading-relaxed">
                    When you sign in, your local database is dynamically partitioned so your resumes and chats cannot be seen by other users on the same computer.
                  </p>
                </div>

                <div className="p-3 bg-sunken/40 rounded-lg border border-line space-y-1">
                  <div className="font-semibold text-ink text-[11px]">Complete Data Erasure</div>
                  <p className="text-[10px] text-ink-muted leading-relaxed">
                    You can wipe all stored resumes, conversation history, and versions at any time in Settings with one click.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-3 bg-surface border border-line rounded-lg text-[11px] text-ink-muted flex items-center justify-between gap-2">
              <span>No tracking cookies or behavioral analytics · Essential browser storage used for sessions &amp; local files</span>
              <span className="text-ok font-medium shrink-0">Local-First</span>
            </div>
          </div>
        )}

        {/* Tab 2: AI Privacy */}
        {activeTab === 'ai' && (
          <div className="space-y-3 pt-1">
            <div className="p-4 bg-surface border border-line-strong rounded-xl shadow-panel space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-accent" />
                  How AI Processes Your Resume
                </span>
                <Badge variant="accent" size="xs">
                  In-Memory Only
                </Badge>
              </div>

              <p className="text-ink-soft text-[11px] leading-relaxed">
                When you use live AI features (chat suggestions, tailoring, or PDF structuring while signed in),
                only the required text and any images you attach are routed through OpenRouter with Zero Data Retention enforced.
              </p>

              <div className="space-y-2 bg-paper p-3 rounded-lg border border-line text-[11px]">
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>Zero Data Retention &amp; No Training:</strong> Every OpenRouter request enforces <code>zdr: true</code> and <code>data_collection: &quot;deny&quot;</code> alongside account-level ZDR-only routing, so prompts and outputs are not retained or used to train AI models.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>In-memory server processing &amp; clean logs:</strong> Uploaded files are processed in temporary RAM only and never saved to disk. Server error logs record only technical metadata—never resume text or AI message bodies.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>Demo Mode available:</strong> You can test the workflow with built-in sample suggestions without sending any data to external AI providers.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-accent font-bold">ℹ</span>
                  <span className="text-ink-soft">
                    <strong>What is sent to live AI:</strong> Active resume text (up to 40,000 characters), up to the last 12 chat messages, job descriptions you submit, screenshots you explicitly attach, and—for signed-in users uploading PDFs—extracted PDF text for section structuring.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 3: DOCX File Safety */}
        {activeTab === 'documents' && (
          <div className="space-y-3 pt-1">
            <div className="p-4 bg-surface border border-line-strong rounded-xl shadow-panel space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink flex items-center gap-1.5">
                  <FileCheck className="w-4 h-4 text-accent" />
                  Your Original File is Never Overwritten
                </span>
                <Badge variant="ok" size="xs">
                  Immutable Master
                </Badge>
              </div>

              <p className="text-ink-soft text-[11px] leading-relaxed">
                When you upload a DOCX or PDF resume, AutoResumeAI locks the original file into an untouched,
                immutable record. All improvements and visual canvas edits are created in separate working drafts.
              </p>

              <div className="space-y-2 bg-paper p-3 rounded-lg border border-line text-[11px]">
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>Original file preserved:</strong> You can always view or download your original uploaded file exactly as it was.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>Version history & undo:</strong> Every accepted suggestion creates an undo checkpoint. You can revert any edit with one click.
                  </span>
                </div>
                <div className="flex items-start gap-2">
                  <span className="text-ok font-bold">✓</span>
                  <span className="text-ink-soft">
                    <strong>Separate job versions:</strong> Create tailored resumes for different roles without altering your main master copy.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Full Privacy Policy */}
        {activeTab === 'policy' && (
          <div className="space-y-4 pt-1 max-h-[50vh] overflow-y-auto pr-1 text-ink-soft text-[11px] leading-relaxed">
            <p className="text-[10.5px] text-ink-muted italic">
              Effective / Last Updated: December 21, 2026
            </p>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">1. Information We Collect</h3>
              <p>
                <strong>Account Information:</strong> When you register for an account, we collect your first name, last name, email address, and authentication credentials through Supabase Auth.
              </p>
              <p>
                <strong>Document Data (Local Only):</strong> Uploaded DOCX and PDF resumes, extracted text, edits, and conversation histories are stored locally in your browser&apos;s IndexedDB database—not in a remote database.
              </p>
              <p>
                <strong>Operational &amp; Technical Data:</strong> We maintain minimal server-side operational records including daily request counts, token usage, model identifiers, and quota status to enforce usage tiers and spending caps. Server error logs record only technical diagnostics (such as status codes and lengths), never resume text or AI reply contents.
              </p>
              <p>
                <strong>Contact Form Submissions:</strong> If you use the Contact Support form, we receive your name, email address, selected topic, and message solely so we can respond to your inquiry or process a deletion request.
              </p>
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">2. In-Memory Processing &amp; Essential Browser Storage</h3>
              <p>
                When a DOCX or PDF is uploaded for inspection or editing, it is processed strictly in volatile memory (RAM) and immediately discarded after returning the response. No uploaded files are persisted to server disks or remote object storage.
              </p>
              <p>
                We do not use advertising or behavioral tracking cookies. Essential browser storage (<code>IndexedDB</code> for local documents and <code>localStorage</code> for Supabase authentication sessions) is used solely to operate the application.
              </p>
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">3. External AI Data Processing (OpenRouter ZDR)</h3>
              <p>
                When live AI is enabled, the application transmits active resume text (up to 40,000 characters), up to the last 12 conversation messages, any job description you provide, and any screenshots you explicitly attach in chat to OpenRouter. For signed-in users uploading PDF files, extracted PDF text may also be sent for automated section structuring. Unauthenticated PDF uploads use local rule-based structuring only.
              </p>
              <p>
                All OpenRouter API requests enforce Zero Data Retention (<code>zdr: true</code>) and deny upstream data collection (<code>data_collection: &quot;deny&quot;</code>), matching our OpenRouter account-level ZDR-only routing policy. Prompts and completions are not retained or used to train public AI foundation models. If no ZDR-compliant endpoint is available for a model, the request is rejected or routed to a configured ZDR-compliant fallback model.
              </p>
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">4. Third-Party Subprocessors</h3>
              <p>
                We rely on the following infrastructure providers to operate the Service:
              </p>
              <ul className="list-disc list-inside space-y-0.5 pl-1">
                <li><strong>Supabase:</strong> Authentication, user profile metadata, usage quotas, and global spending ledger.</li>
                <li><strong>OpenRouter &amp; ZDR Model Providers:</strong> Transient AI inference under Zero Data Retention and no-training controls.</li>
                <li><strong>Web3Forms:</strong> Delivers optional Contact Support form submissions directly to our support inbox.</li>
                <li><strong>Hosting Infrastructure (e.g., Vercel &amp; Railway):</strong> Transient HTTPS request routing, static asset delivery, and in-memory IP rate-limiting.</li>
              </ul>
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">5. Local Storage &amp; Multi-Account Isolation</h3>
              <p>
                Data saved in your browser (resumes, drafts, version checkpoints, and chats) is partitioned by your authenticated account ID in IndexedDB, preventing accidental crossover between different users on shared devices.
              </p>
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">6. Data Retention, Deletion &amp; Privacy Rights</h3>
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
            </section>

            <section className="space-y-1">
              <h3 className="font-semibold text-ink text-xs">7. Contact &amp; Inquiries</h3>
              <p>
                For privacy questions, data access/deletion requests, or concerns regarding this Privacy Policy, please reach out to {brand.name} through our{' '}
                <button
                  type="button"
                  onClick={() => openContact('General Question')}
                  className="text-accent hover:underline font-medium cursor-pointer"
                >
                  Contact Support form
                </button>.
              </p>
            </section>
          </div>
        )}
      </div>

      {!onOpenContact && (
        <ContactModal
          isOpen={internalContactOpen}
          onClose={() => setInternalContactOpen(false)}
          defaultTopic={internalContactTopic}
        />
      )}
    </Modal>
  );
}
