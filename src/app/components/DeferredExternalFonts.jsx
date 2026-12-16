'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

// Only external decorative fonts NOT already self-hosted by next/font/google in layout.js
// (Cinzel & Cinzel Decorative are already self-hosted via next/font/google — never duplicate them).
const EVENT_GALLERY_FONT_STYLESHEETS = [
  'https://fonts.cdnfonts.com/css/black-mustang',
  'https://fonts.cdnfonts.com/css/bad-coma',
  'https://fonts.googleapis.com/css2?family=Rubik+Glitch&display=swap',
];

/**
 * Loads optional third-party decorative display fonts lazily on idle only for
 * routes that actually use them (/events, /workshop, /online-workshops),
 * keeping the homepage critical network chain free of slow third-party CSS.
 */
export default function DeferredExternalFonts() {
  const pathname = usePathname();

  useEffect(() => {
    const needsGalleryFonts =
      pathname?.startsWith('/events') ||
      pathname?.startsWith('/workshop') ||
      pathname?.startsWith('/online-workshops');

    if (!needsGalleryFonts) return;

    const inject = () => {
      for (const href of EVENT_GALLERY_FONT_STYLESHEETS) {
        if (document.querySelector(`link[data-deferred-font="${href}"]`)) continue;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.dataset.deferredFont = href;
        document.head.appendChild(link);
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(inject, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(inject, 300);
    return () => clearTimeout(timer);
  }, [pathname]);

  return null;
}
