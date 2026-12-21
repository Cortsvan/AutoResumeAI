import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { Badge } from '../ui/Badge.jsx';
import { brand } from '../../app/brand.js';
import { ContactModal } from './ContactModal.jsx';
import {
  FileText,
  ShieldCheck,
  Scale,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Calendar,
  MessageSquare,
} from 'lucide-react';

const TABS = [
  { id: 'summary', label: 'Plain-English Summary', icon: ShieldCheck },
  { id: 'full', label: 'Full Terms & Conditions', icon: Scale },
];

export function TermsModal({ isOpen, onClose, onOpenContact }) {
  const [activeTab, setActiveTab] = useState('summary');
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

  const fullSections = [
    {
      num: '01',
      title: 'Acceptance of Terms',
      body: (
        <p>
          By accessing or using {brand.name} (&quot;the Service&quot;), you agree to be bound by these Terms of Service. If you do not agree to these terms, you may not use the Service.
        </p>
      ),
    },
    {
      num: '02',
      title: 'Eligibility & Minimum Age',
      body: (
        <p>
          You must be at least 16 years old (or the minimum legal working age in your jurisdiction) to create an account and use the Service. The Service is not directed to children under 13.
        </p>
      ),
    },
    {
      num: '03',
      title: 'User Documents & Intellectual Property',
      body: (
        <p>
          You retain all right, title, and interest in and to your original resume files, text entries, and personal career materials. We do not sell, rent, or claim ownership over any documents you process through the Service. Original uploaded DOCX and PDF files remain immutable in your browser&apos;s local storage.
        </p>
      ),
    },
    {
      num: '04',
      title: 'Use of Artificial Intelligence Providers',
      body: (
        <p>
          When live AI is enabled, resume text, chat context, job descriptions, and any screenshots you attach are routed through OpenRouter with Zero Data Retention (
          <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">zdr: true</code>
          ) and{' '}
          <code className="px-1 py-0.5 bg-accent-soft text-accent rounded text-[11px] font-mono">
            data_collection: &quot;deny&quot;
          </code>{' '}
          enforced. If the primary model endpoint is unavailable, the Service may automatically fall back to a configured secondary ZDR-compliant model. When external AI keys are not configured, the Service operates in an internal Demo Mode without calling external providers.
        </p>
      ),
    },
    {
      num: '05',
      title: 'Account Quotas, Rate Limits & Global Budget',
      body: (
        <p>
          Standard user accounts are granted a default quota of 10 AI transformation requests per 24-hour UTC window. The Service enforces an internal global spending guard to prevent API overages. Administrators reserve the right to modify individual quotas, suspend abusive accounts, or temporarily pause AI features when spending thresholds are reached.
        </p>
      ),
    },
    {
      num: '06',
      title: 'Prohibited Conduct',
      body: (
        <p>
          You agree not to: (a) attempt to bypass rate limits or quota guards; (b) upload malformed files, ZIP/PDF bombs, or materials containing malicious payloads; (c) reverse-engineer or attempt to extract private API credentials; or (d) use automated bots or scripts without explicit authorization.
        </p>
      ),
    },
    {
      num: '07',
      title: 'Account Termination & Deletion',
      body: (
        <p>
          You may stop using the Service and erase all locally stored documents from Settings at any time. To request permanent deletion of your account and server-side profile metadata, submit a request through our{' '}
          <button
            type="button"
            onClick={() => openContact('Privacy & Account Deletion')}
            className="text-accent hover:underline font-medium cursor-pointer"
          >
            Contact Support form
          </button>
          . We may suspend or terminate accounts that violate these Terms.
        </p>
      ),
    },
    {
      num: '08',
      title: 'Disclaimers & Limitation of Liability',
      body: (
        <p>
          The Service is provided on an &quot;AS IS&quot; and &quot;AS AVAILABLE&quot; basis. {brand.name} makes no guarantees regarding interview invitations, job placement, or hiring outcomes. In no event shall {brand.name} or its operators be liable for indirect, incidental, special, or consequential damages resulting from your use of the Service.
        </p>
      ),
    },
    {
      num: '09',
      title: 'Governing Law & Changes to Terms',
      body: (
        <p>
          These Terms are governed by applicable local laws, without prejudice to any mandatory consumer protection laws that apply in your country of residence. We may revise these Terms from time to time; the updated effective date will be shown above, and continued use constitutes acceptance of the revised Terms.
        </p>
      ),
    },
    {
      num: '10',
      title: 'Contact',
      body: (
        <p>
          Questions about these Terms may be sent through our{' '}
          <button
            type="button"
            onClick={() => openContact('General Question')}
            className="text-accent hover:underline font-medium cursor-pointer"
          >
            Contact Support form
          </button>
          .
        </p>
      ),
    },
  ];

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="Terms of Service"
        description="Clear, fair guidelines on using AutoResumeAI, your document ownership, and AI policies."
        maxWidth="max-w-2xl"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <span className="text-[11px] text-ink-muted flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
              <span>You retain 100% ownership of your resume content and files.</span>
            </span>
            <Button variant="primary" onClick={onClose} size="sm">
              I Understand
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Highlight pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sunken border border-line text-[11px] text-ink-soft">
              <Calendar className="w-3 h-3 text-ink-muted" />
              Updated Dec 21, 2026
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-ok-soft border border-ok-line text-[11px] font-medium text-ok">
              <CheckCircle2 className="w-3 h-3" />
              100% User Ownership
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent-soft border border-accent-line text-[11px] font-medium text-accent">
              <Sparkles className="w-3 h-3" />
              Advisory AI Only
            </span>
          </div>

          {/* Sticky segmented tabs */}
          <div className="sticky -top-4 sm:-top-5 z-10 -mx-5 sm:-mx-6 px-5 sm:px-6 pt-1 pb-3 bg-surface/95 backdrop-blur-sm border-b border-line">
            <div className="grid grid-cols-2 gap-1 p-1 bg-sunken rounded-lg border border-line">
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

          {activeTab === 'summary' ? (
            <div className="space-y-3 animate-fade-in">
              <div className="p-4 sm:p-5 bg-paper border border-line rounded-xl space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-ok-soft text-ok">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-sm text-ink">Your Rights &amp; Ownership</h3>
                      <p className="text-[11px] text-ink-muted">Key highlights in plain English.</p>
                    </div>
                  </div>
                  <Badge variant="ok" size="xs">
                    100% User Owned
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="p-1.5 rounded-md bg-ok-soft text-ok">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </span>
                      <span className="font-semibold text-ink text-xs">Complete File Ownership</span>
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      You own your resumes, job descriptions, and all edited documents. {brand.name} claims no copyright or proprietary rights over any text or DOCX/PDF files you import or export.
                    </p>
                  </div>

                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="p-1.5 rounded-md bg-accent-soft text-accent">
                        <Sparkles className="w-3.5 h-3.5" />
                      </span>
                      <span className="font-semibold text-ink text-xs">AI Advisory Nature</span>
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      AI suggestions, keyword matches, and bullet enhancements are advisory recommendations. You have full review control to accept, edit, or reject any change.
                    </p>
                  </div>

                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="p-1.5 rounded-md bg-sunken text-ink-soft">
                        <Scale className="w-3.5 h-3.5" />
                      </span>
                      <span className="font-semibold text-ink text-xs">Fair Daily Quotas</span>
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      Standard accounts receive 10 free AI requests daily (resets 00:00 UTC). Automated abuse, credential sharing, or scraping is strictly prohibited.
                    </p>
                  </div>

                  <div className="p-3.5 bg-surface rounded-lg border border-line space-y-1.5">
                    <div className="flex items-center gap-2">
                      <span className="p-1.5 rounded-md bg-warn-soft text-warn">
                        <AlertCircle className="w-3.5 h-3.5" />
                      </span>
                      <span className="font-semibold text-ink text-xs">Global Budget Caps</span>
                    </div>
                    <p className="text-[11.5px] text-ink-muted leading-relaxed">
                      To protect service viability, a global spending threshold is enforced across all accounts. If reached, paid AI calls pause safely until refreshed.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-3.5 bg-warn-soft/50 border border-warn-line rounded-xl text-[12px] text-ink-soft leading-relaxed flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
                <span>
                  <strong className="text-ink">Applicant Responsibility:</strong> You are solely responsible for ensuring the truthfulness and accuracy of all career experience, employment dates, and credentials before submitting applications to potential employers.
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-3 animate-fade-in">
              {fullSections.map((sec) => (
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
                    {sec.body}
                  </div>
                </section>
              ))}

              {/* Support CTA card */}
              <div className="p-4 bg-accent-softer border border-accent-line rounded-xl flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <MessageSquare className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-ink text-xs">Have Questions About These Terms?</div>
                    <p className="text-[11.5px] text-ink-muted mt-0.5">
                      Reach out anytime through our Contact Support form.
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => openContact('General Question')}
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
