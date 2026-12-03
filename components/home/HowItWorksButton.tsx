'use client';

import { useEffect, useState } from 'react';
import { FileLock2, Gavel, Globe2, Headset, Play } from 'lucide-react';
import { usePreferences } from '@/components/providers/PreferencesProvider';
import { Modal } from '@/components/ui/Modal';

const STEPS = [
  {
    icon: FileLock2,
    title: 'Curated global inventory & private deal rooms',
    text: 'Every listing is submitted by a vetted dealer and reviewed by our moderators before it is published. Floor plans, provenance and survey documents wait in a private deal room, released when you register your interest.',
  },
  {
    icon: Gavel,
    title: 'Live timed auctions & instant multi-currency pricing',
    text: 'See every price in your own currency at the live rate. Buy outright, reserve with a refundable deposit, or bid in a timed auction that extends by two minutes whenever a late bid arrives.',
  },
  {
    icon: Headset,
    title: 'Direct specialist concierge & jet charter',
    text: 'Each enquiry is registered with a reference and protected for twelve months. Our concierge introduces you to the right specialist and can arrange the charter, the FX and the insurance around your purchase.',
  },
  {
    icon: Globe2,
    title: 'One address for six worlds',
    text: 'Residences, supercars, yachts, aviation, watches and jewellery: one account, one concierge, and one standard of discretion from London and Geneva to Dubai, Monaco and New York.',
  },
];

/** "Watch how RequestLuxury works (60s)". Plays the explainer film when one has been rendered, otherwise a storyboard. */
export function HowItWorksButton({ videoSrc }: { videoSrc: string }) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!open || videoSrc) return;
    const timer = window.setInterval(() => setStep((current) => (current + 1) % STEPS.length), 6000);
    return () => window.clearInterval(timer);
  }, [open, videoSrc]);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="group inline-flex items-center gap-4 text-start">
        <span className="flex h-14 w-14 items-center justify-center border border-white/70 text-white transition-colors group-hover:bg-white group-hover:text-night">
          <Play aria-hidden="true" className="h-5 w-5 translate-x-0.5 fill-current rtl:-translate-x-0.5 rtl:rotate-180" />
        </span>
        <span className="text-[12px] font-medium uppercase tracking-[0.18em] text-white/90 group-hover:text-white">{t('hero.watch')}</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="How RequestLuxury works" size="xl" tone="dark">
        {videoSrc ? (
          <video src={videoSrc} controls autoPlay playsInline className="aspect-video w-full bg-black">
            <track kind="captions" src="/videos/requestluxury-explainer.vtt" srcLang="en" label="English" default />
          </video>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[1fr_1.1fr]">
            <ol className="space-y-2">
              {STEPS.map((item, index) => (
                <li key={item.title}>
                  <button
                    type="button"
                    onClick={() => setStep(index)}
                    aria-current={index === step}
                    className={`flex w-full items-center gap-4 border-s-2 px-4 py-3 text-start transition-colors ${
                      index === step ? 'border-burgundy bg-white/5' : 'border-white/10 hover:border-white/40'
                    }`}
                  >
                    <item.icon aria-hidden="true" className="h-5 w-5 shrink-0 text-burgundy" strokeWidth={1.25} />
                    <span className={`text-[15px] leading-snug ${index === step ? 'text-white' : 'text-white/60'}`}>{item.title}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div key={step} className="hero-poster hero-lines flex min-h-[18rem] animate-fade-up flex-col justify-end border border-white/10 p-8">
              {(() => {
                const Icon = STEPS[step].icon;
                return <Icon aria-hidden="true" className="h-10 w-10 text-burgundy" strokeWidth={1} />;
              })()}
              <h3 className="mt-5 font-serif text-3xl leading-tight">{STEPS[step].title}</h3>
              <p className="mt-4 text-[15px] leading-relaxed text-white/75">{STEPS[step].text}</p>
              <div aria-hidden="true" className="mt-6 flex gap-2">
                {STEPS.map((item, index) => (
                  <span key={item.title} className={`h-0.5 flex-1 ${index <= step ? 'bg-burgundy' : 'bg-white/15'}`} />
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
