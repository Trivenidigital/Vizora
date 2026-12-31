'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import {
  catalog,
  Currency,
  Flyer,
  formats,
  QUICK_PATH,
  startFlyer,
} from './catalog';
import { drawFlyer } from './render';
import styles from './quick.module.css';

export function Preview({
  flyer,
  thumbnail = false,
}: {
  flyer: Flyer;
  thumbnail?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(!thumbnail);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  useEffect(() => {
    const el = ref.current;
    if (!el || !thumbnail || typeof IntersectionObserver === 'undefined')
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '320px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [thumbnail]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    setState('loading');
    const staging = document.createElement('canvas');
    drawFlyer(staging, flyer, thumbnail)
      .then(() => {
        const canvas = ref.current;
        if (!canvas || !active) return;
        canvas.width = staging.width;
        canvas.height = staging.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(staging, 0, 0);
        setState('ready');
      })
      .catch(() => {
        if (active) setState('error');
      });
    return () => {
      active = false;
    };
  }, [flyer, thumbnail, visible]);
  const [w, h] = formats[flyer.format];
  return (
    <div className={styles.art} style={{ aspectRatio: w + '/' + h }}>
      <canvas
        ref={ref}
        role="img"
        aria-label={flyer.title + ' preview'}
        data-state={state}
      />
      {state === 'error' && (
        <span role="alert">
          Image unavailable. Choose another photo or reload.
        </span>
      )}
    </div>
  );
}

export function Card({
  flyer,
  draft = false,
}: {
  flyer: Flyer;
  draft?: boolean;
}) {
  return (
    <Link
      href={QUICK_PATH + '?design=' + flyer.id + (draft ? '&draft=1' : '')}
      prefetch={false}
      className={styles.card}
      aria-label={(draft ? 'Resume ' : 'Customize ') + flyer.title}
    >
      <div className={styles.cardPhoto}>
        <Preview flyer={flyer} thumbnail />
      </div>
      <div className={styles.caption}>
        <div>
          <strong>{flyer.title}</strong>
          <span>
            {draft
              ? 'Saved on this browser'
              : flyer.industry + ' · ' + flyer.group}
          </span>
        </div>
        <span className={styles.open}>
          <ArrowRight size={17} />
        </span>
      </div>
    </Link>
  );
}

export function useFlyerCurrency(scope: string) {
  const [currency, setCurrency] = useState<Currency>('INR');
  useEffect(() => {
    try {
      setCurrency(
        localStorage.getItem('quick-currency:' + scope) === 'USD'
          ? 'USD'
          : 'INR',
      );
    } catch {
      /* Private browsing may restrict storage. */
    }
  }, [scope]);
  function changeCurrency(next: Currency) {
    setCurrency(next);
    try {
      localStorage.setItem('quick-currency:' + scope, next);
    } catch {
      /* Keep the preference for the current visit. */
    }
  }
  return { currency, changeCurrency };
}

export function QuickStart({ scope }: { scope: string }) {
  const { currency } = useFlyerCurrency(scope);
  const picks = useMemo(
    () =>
      ['dum-biryani', 'weekly-offers', 'daily-menu'].map((id) => {
        const entry = catalog.find((t) => t.id === id)!;
        return startFlyer(
          entry,
          entry.industry === 'Restaurant' ? 'Tamarind Kitchen' : 'Mogra Foods',
          currency,
        );
      }),
    [currency],
  );
  return (
    <section className={styles.root} aria-label="Quick Create">
      <div className={styles.top}>
        <div>
          <h2>Quick Create</h2>
          <p>Pick a design, change the prices and share your flyer.</p>
        </div>
        <Link href={QUICK_PATH} className={styles.primary}>
          All 60 templates <ArrowRight size={16} />
        </Link>
      </div>
      <div className={styles.grid}>
        {picks.map((f) => (
          <Card key={f.id} flyer={f} />
        ))}
      </div>
    </section>
  );
}
