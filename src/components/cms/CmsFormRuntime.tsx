'use client';

import { useEffect } from 'react';
import { initCmsFormRuntime, initGalleryRotation, initPvFaq } from '@/lib/cms-form-runtime';

/** Binds sector/interest tiles, enquiry submit, FAQ accordions and the rotating recent-installs gallery for published CMS HTML. */
export function CmsFormRuntime() {
  useEffect(() => {
    initCmsFormRuntime();
    initPvFaq();
    return initGalleryRotation();
  }, []);
  return null;
}
