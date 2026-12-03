'use client';

import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CircleCheck, ShieldCheck } from 'lucide-react';
import { usePreferences } from '@/components/providers/PreferencesProvider';
import type { ConciergeField } from '@/lib/concierge';
import { recallContact, rememberContact } from '@/lib/contact-memory';
import type { LeadReceipt, LeadType } from '@/types';
import { leadRequestBody } from './lead-payload';
import { leadSuccessView, type LeadSuccessCopy } from './lead-success';

/**
 * One part of a custom layout: a built-in input, or `field:<name>` for one of the `fields`.
 * 'firstName' and 'lastName' are sent together as the single `name` the API expects.
 */
export type LeadFormSlot = 'name' | 'firstName' | 'lastName' | 'email' | 'phone' | 'message' | `field:${string}`;
/** A slot with its width: half a row (default) or the whole row (`wide`). 'message' is always wide. */
export interface LeadFormLayoutItem {
  slot: LeadFormSlot;
  wide?: boolean;
}

export interface LeadFormProps {
  leadType: LeadType;
  listingId?: string | null;
  /** Extra questions; answers are stored in the lead's metadata. */
  fields?: ConciergeField[];
  /** Fixed metadata sent with the lead (source page, service, and so on). */
  metadata?: Record<string, string | number | boolean>;
  messageLabel?: string;
  messagePlaceholder?: string;
  messageRequired?: boolean;
  submitLabel?: string;
  /** 'dark' puts the form in the night theme (for a night section or panel). */
  tone?: 'light' | 'dark';
  /** Shown under the confirmation, for example an onward partner link. */
  afterSuccess?: ReactNode;
  /** Replaces the confirmation wording (the stays page: no "Protected until" line). */
  success?: LeadSuccessCopy;
  onSuccess?: (receipt: LeadReceipt) => void;
  /** Where the form posts; the stays page uses its own route. */
  endpoint?: string;
  /**
   * Order of the inputs, two to a row on wider screens. Without it the form keeps its standard
   * order: the extra fields, the message, name and email, then phone.
   */
  layout?: Array<LeadFormSlot | LeadFormLayoutItem>;
  /** Makes the phone number required (it is optional by default). */
  phoneRequired?: boolean;
  /** Replaces the privacy line under the button, for example a consent sentence with a link. */
  consent?: ReactNode;
  /** Prefix for input ids, so two forms of the same lead type can share a page. */
  idPrefix?: string;
}

/** Splits a remembered full name into first and last name at the last space. */
function splitFullName(full: string): [string, string] {
  const trimmed = full.trim();
  const at = trimmed.lastIndexOf(' ');
  return at > 0 ? [trimmed.slice(0, at), trimmed.slice(at + 1)] : [trimmed, ''];
}

export function LeadForm({
  leadType,
  listingId = null,
  fields = [],
  metadata = {},
  messageLabel,
  messagePlaceholder,
  messageRequired = false,
  submitLabel,
  tone = 'light',
  afterSuccess,
  success,
  onSuccess,
  endpoint = '/api/leads',
  layout,
  phoneRequired = false,
  consent,
  idPrefix,
}: LeadFormProps) {
  const { t } = usePreferences();
  const [name, setName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState('');
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<'idle' | 'sending' | 'error'>('idle');
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<LeadReceipt | null>(null);

  const items: LeadFormLayoutItem[] | null = layout ? layout.map((item) => (typeof item === 'string' ? { slot: item } : item)) : null;
  const splitName = Boolean(items?.some((item) => item.slot === 'firstName' || item.slot === 'lastName'));

  useEffect(() => {
    const remembered = recallContact();
    if (remembered) {
      setName(remembered.name);
      const [first, last] = splitFullName(remembered.name);
      setFirstName(first);
      setLastName(last);
      setEmail(remembered.email);
      setPhone(remembered.phone);
    }
  }, []);

  const dark = tone === 'dark';
  // The night theme remaps the colours of .input, .label, .btn-primary and the text tokens.
  const themeClass = dark ? 'theme-night bg-transparent' : '';
  const inputClass = 'input';
  const labelClass = 'label';
  const id = (part: string) => `${idPrefix ?? `lead-${leadType}`}-${part}`;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setStatus('sending');
    setError('');
    const payload = leadRequestBody({
      leadType,
      listingId,
      name,
      firstName,
      lastName,
      splitName,
      email,
      phone,
      message,
      website,
      metadata,
      fields,
      extra,
    });
    const fullName = payload.name;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { receipt?: LeadReceipt; error?: string };
      if (!response.ok || !body.receipt) {
        setStatus('error');
        setError(body.error || t('form.error'));
        return;
      }
      rememberContact({ name: fullName, email, phone });
      setReceipt(body.receipt);
      setStatus('idle');
      onSuccess?.(body.receipt);
    } catch {
      setStatus('error');
      setError(t('form.error'));
    }
  };

  if (receipt) {
    const view = leadSuccessView(receipt, success, { thanks: t('form.thanks'), reference: t('form.reference') });
    return (
      <div role="status" className={`border border-burgundy/50 bg-mist p-6 text-ink ${themeClass}`.trim()}>
        <CircleCheck aria-hidden="true" className="h-7 w-7 text-burgundy" />
        <p className="mt-3 font-serif text-2xl">{view.title}</p>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {view.rows.map((row, index) => (
            <Fragment key={row.label}>
              <dt className="text-slate">{row.label}</dt>
              <dd className={index === 0 ? 'font-semibold tracking-wide' : undefined}>{row.value}</dd>
            </Fragment>
          ))}
        </dl>
        {view.note && <p className="mt-4 text-sm leading-relaxed text-ink">{view.note}</p>}
        {afterSuccess && <div className="mt-5">{afterSuccess}</div>}
      </div>
    );
  }

  const renderField = (field: ConciergeField) => (
    <>
      <label className={labelClass} htmlFor={id(field.name)}>
        {field.label}
      </label>
      {field.type === 'select' ? (
        <select
          id={id(field.name)}
          required={field.required}
          value={extra[field.name] ?? ''}
          onChange={(event) => setExtra((current) => ({ ...current, [field.name]: event.target.value }))}
          className={inputClass}
        >
          <option value="">Select…</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={id(field.name)}
          type={field.type === 'number' ? 'text' : field.type}
          inputMode={field.type === 'number' ? 'decimal' : undefined}
          required={field.required}
          placeholder={field.placeholder}
          maxLength={200}
          value={extra[field.name] ?? ''}
          onChange={(event) => setExtra((current) => ({ ...current, [field.name]: event.target.value }))}
          className={inputClass}
        />
      )}
    </>
  );

  const nameInput = (
    <>
      <label className={labelClass} htmlFor={id('name')}>
        {t('form.name')}
      </label>
      <input id={id('name')} required minLength={2} maxLength={160} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
    </>
  );
  const emailInput = (
    <>
      <label className={labelClass} htmlFor={id('email')}>
        {t('form.email')}
      </label>
      <input id={id('email')} type="email" required maxLength={320} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClass} />
    </>
  );
  const phoneInput = (
    <>
      <label className={labelClass} htmlFor={id('phone')}>
        {t('form.phone')}
      </label>
      <input
        id={id('phone')}
        type="tel"
        required={phoneRequired}
        maxLength={40}
        autoComplete="tel"
        value={phone}
        onChange={(event) => setPhone(event.target.value)}
        className={inputClass}
      />
    </>
  );
  const messageInput = (
    <>
      <label className={labelClass} htmlFor={id('message')}>
        {messageLabel ?? t('form.message')}
      </label>
      <textarea
        id={id('message')}
        required={messageRequired}
        maxLength={5000}
        placeholder={messagePlaceholder}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        className={inputClass}
      />
    </>
  );

  const renderSlot = (slot: LeadFormSlot): ReactNode => {
    switch (slot) {
      case 'name':
        return nameInput;
      case 'firstName':
        return (
          <>
            <label className={labelClass} htmlFor={id('first-name')}>
              First name
            </label>
            <input
              id={id('first-name')}
              required
              maxLength={80}
              autoComplete="given-name"
              value={firstName}
              onChange={(event) => setFirstName(event.target.value)}
              className={inputClass}
            />
          </>
        );
      case 'lastName':
        return (
          <>
            <label className={labelClass} htmlFor={id('last-name')}>
              Last name
            </label>
            <input
              id={id('last-name')}
              required
              maxLength={79}
              autoComplete="family-name"
              value={lastName}
              onChange={(event) => setLastName(event.target.value)}
              className={inputClass}
            />
          </>
        );
      case 'email':
        return emailInput;
      case 'phone':
        return phoneInput;
      case 'message':
        return messageInput;
      default: {
        const field = fields.find((candidate) => `field:${candidate.name}` === slot);
        return field ? renderField(field) : null;
      }
    }
  };

  return (
    <form onSubmit={onSubmit} className={`grid gap-4 ${themeClass}`.trim()} noValidate={false}>
      {items ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((item) => (
            <div key={item.slot} className={item.wide || item.slot === 'message' ? 'sm:col-span-2' : undefined}>
              {renderSlot(item.slot)}
            </div>
          ))}
        </div>
      ) : (
        <>
          {fields.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map((field) => (
                <div key={field.name}>{renderField(field)}</div>
              ))}
            </div>
          )}

          <div>{messageInput}</div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>{nameInput}</div>
            <div>{emailInput}</div>
          </div>
          <div>{phoneInput}</div>
        </>
      )}

      {/* Honeypot: hidden from people, tempting to bots. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
        </label>
      </div>

      {status === 'error' && (
        <p role="alert" className="text-sm text-red-700 night:text-red-300">
          {error}
        </p>
      )}

      <button type="submit" disabled={status === 'sending'} className="btn btn-primary w-full">
        {status === 'sending' ? t('form.sending') : (submitLabel ?? t('form.send'))}
      </button>
      <div className="flex items-start gap-2 text-xs leading-relaxed text-slate">
        <ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-burgundy" />
        {consent ?? <p>{t('form.privacy')}</p>}
      </div>
    </form>
  );
}
