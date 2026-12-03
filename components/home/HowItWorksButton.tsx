'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';

/**
 * "Watch the film": plays the explainer film in a modal. The hero shows it only when a film exists
 * (NEXT_PUBLIC_EXPLAINER_VIDEO, or public/videos/requestluxury-explainer.mp4 at build time), so there
 * is no storyboard fallback and no stated running time.
 */
export function HowItWorksButton({ videoSrc }: { videoSrc: string }) {
  const [open, setOpen] = useState(false);
  if (!videoSrc) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-outline-light">
        <Play aria-hidden="true" className="h-4 w-4 fill-current rtl:rotate-180" />
        Watch the film
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="How RequestLuxury works" size="xl" tone="dark">
        <video src={videoSrc} controls autoPlay playsInline className="aspect-video w-full bg-black">
          <track kind="captions" src="/videos/requestluxury-explainer.vtt" srcLang="en" label="English" default />
        </video>
      </Modal>
    </>
  );
}
