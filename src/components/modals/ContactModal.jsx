import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal.jsx';
import { Button } from '../ui/Button.jsx';
import { useStore } from '../../app/store.js';
import { brand } from '../../app/brand.js';
import { CheckCircle2, AlertCircle, Send } from 'lucide-react';

const TOPICS = [
  'General Question',
  'Bug Report',
  'Privacy & Account Deletion',
  'Feedback / Feature Request',
];

export function ContactModal({ isOpen, onClose, defaultTopic = 'General Question' }) {
  const user = useStore((s) => s.auth?.user);
  const profile = useStore((s) => s.auth?.profile);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState(defaultTopic);
  const [message, setMessage] = useState('');
  const [botcheck, setBotcheck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTopic(TOPICS.includes(defaultTopic) ? defaultTopic : 'General Question');
    setErrorMsg('');
    setSubmitted(false);
    setBotcheck(false);
    setName((prev) => prev || profile?.full_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || '');
    setEmail((prev) => prev || user?.email || '');
  }, [isOpen, defaultTopic, profile, user]);

  const handleClose = () => {
    setErrorMsg('');
    setSubmitted(false);
    onClose();
  };

  const handleSendAnother = () => {
    setMessage('');
    setErrorMsg('');
    setSubmitted(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const accessKey = (import.meta.env.VITE_WEB3FORMS_ACCESS_KEY || '').trim();
    if (!accessKey) {
      setErrorMsg('The contact form is not configured yet (missing VITE_WEB3FORMS_ACCESS_KEY).');
      return;
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim();
    const cleanMessage = message.trim();

    if (!cleanName || !cleanEmail || !cleanMessage) {
      setErrorMsg('Please fill out your name, email address, and message.');
      return;
    }

    if (botcheck) {
      setSubmitted(true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('https://api.web3forms.com/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          access_key: accessKey,
          subject: `[${brand.name}] ${topic} — ${cleanName}`,
          from_name: `${brand.name} Support`,
          name: cleanName,
          email: cleanEmail,
          topic,
          message: cleanMessage,
          botcheck: '',
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || 'Could not send your message. Please try again shortly.');
      }

      setSubmitted(true);
      setMessage('');
    } catch (err) {
      setErrorMsg(err?.message || 'Network error while sending your request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Contact Support"
      description="Reach out for help, feedback, privacy inquiries, or account deletion requests."
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        <div className="text-center space-y-2 pb-1">
          <span className="inline-block px-3 py-1 rounded-full bg-sunken border border-line text-[10px] font-semibold tracking-wider text-ink-soft uppercase">
            Support &amp; Privacy Inquiries
          </span>
          <h3 className="text-xl font-bold text-ink tracking-tight">
            Let&apos;s talk about your needs
          </h3>
          <p className="text-xs text-ink-muted">
            Fill out the form below and we&apos;ll get back to you as soon as possible.
          </p>
        </div>

        {submitted ? (
          <div className="p-6 bg-surface border border-line rounded-xl text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-ok mx-auto" />
            <div className="space-y-1">
              <h4 className="font-semibold text-sm text-ink">Request sent</h4>
              <p className="text-xs text-ink-muted leading-relaxed">
                Thanks for reaching out. We received your message and will reply to{' '}
                <span className="font-medium text-ink">{email}</span> as soon as possible.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={handleSendAnother}>
                Send Another
              </Button>
              <Button variant="primary" size="sm" onClick={handleClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="p-5 bg-surface border border-line-strong rounded-xl shadow-panel space-y-3.5 text-xs"
          >
            {/* Web3Forms spam honeypot */}
            <input
              type="checkbox"
              name="botcheck"
              checked={botcheck}
              onChange={(e) => setBotcheck(e.target.checked)}
              className="hidden"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
            />

            {errorMsg && (
              <div className="p-2.5 bg-bad-soft/40 border border-bad-line rounded-lg text-bad text-[11px] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="contact-name" className="block font-semibold text-ink-soft text-[11px]">
                Full Name
              </label>
              <input
                id="contact-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                required
                maxLength={120}
                className="w-full px-3 py-2 bg-paper border border-line rounded-md text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="contact-email" className="block font-semibold text-ink-soft text-[11px]">
                Email address
              </label>
              <input
                id="contact-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                maxLength={160}
                className="w-full px-3 py-2 bg-paper border border-line rounded-md text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="contact-topic" className="block font-semibold text-ink-soft text-[11px]">
                Topic
              </label>
              <select
                id="contact-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="w-full px-3 py-2 bg-paper border border-line rounded-md text-xs text-ink focus:outline-none focus:border-accent"
              >
                {TOPICS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="contact-message" className="block font-semibold text-ink-soft text-[11px]">
                How can we help?
              </label>
              <textarea
                id="contact-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tell us about your question, issue, or privacy/account deletion request..."
                required
                rows={4}
                maxLength={4000}
                className="w-full px-3 py-2 bg-paper border border-line rounded-md text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-y"
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              loading={submitting}
              disabled={submitting}
              icon={Send}
              className="w-full justify-center py-2.5 h-10 text-xs font-semibold"
            >
              {submitting ? 'Sending Request...' : 'Send Request'}
            </Button>

            <p className="text-[10.5px] text-ink-muted text-center leading-relaxed">
              Your name, email, and message are delivered via Web3Forms solely so we can respond to your inquiry.
            </p>
          </form>
        )}
      </div>
    </Modal>
  );
}
