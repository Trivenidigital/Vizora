'use client';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Coffee,
  HelpCircle,
  LayoutDashboard,
  Mail,
  Menu,
  MonitorPlay,
  MonitorSmartphone,
  Play,
  Plus,
  ShieldCheck,
  ShoppingBasket,
  ShoppingCart,
  Utensils,
  WifiOff,
  X,
} from 'lucide-react';
import VizoraMark from '@/components/VizoraMark';
import { useState, useEffect, useRef } from 'react';
import { anchorProps } from '../shared';
import ProductTour from './ProductTour';
import media from './media';
import { catalog, amount } from './catalog';
import { LANDING_PRICES, priceLabel } from '@/lib/landing-prices';

const locations = ['Restaurant counter', 'Café menu board', 'Grocery produce aisle'];
const image = (key: string) => ({ backgroundImage: 'url(' + media[key as keyof typeof media] + ')' });

export default function Homepage() {
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null),
    nav = useRef<HTMLElement>(null),
    toggle = useRef<HTMLButtonElement>(null);
  const [venue, setVenue] = useState(0);
  const [annual, setAnnual] = useState(false);
  const [pricing, setPricing] = useState(LANDING_PRICES.US);
  const manual = useRef(false);
  const [preview, setPreview] = useState({
    selections: catalog.map((item) => item.first),
    offline: false,
    touched: false,
  });
  const { selections, offline } = preview;
  const [, time, pic, title, tint, ...lines] = catalog[venue].slots[selections[venue]];
  function choose(index: number) {
    setVenue(index);
    setPreview({ ...preview, touched: true });
  }
  function selectSlot(index: number) {
    setPreview({
      ...preview,
      selections: selections.map((old, i) => (venue === i ? index : old)),
      touched: true,
    });
  }
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/geo-pricing', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!manual.current && data && !controller.signal.aborted) setPricing(data);
      })
      .catch(() => {
        /* US pricing is available without geolocation. */
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const close = (except?: Element | null) => {
      nav.current?.querySelectorAll('details').forEach((d) => {
        if (d !== except) d.open = false;
      });
      if (!except) setOpen(false);
    };
    function click(e: MouseEvent) {
      if (!(e.target instanceof Element) || toggle.current?.contains(e.target)) return;
      close(e.target.closest('nav summary')?.closest('details'));
    }
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        const focus = nav.current?.querySelector<HTMLElement>('details[open] summary');
        if (toggle.current?.getAttribute('aria-expanded') === 'true') toggle.current.focus();
        else focus?.focus();
        close();
      }
    }
    function leave(e: FocusEvent) {
      if (!bar.current?.contains(e.target as Node)) close();
    }
    document.addEventListener('click', click);
    document.addEventListener('keydown', key);
    document.addEventListener('focusin', leave);
    return () => {
      document.removeEventListener('click', click);
      document.removeEventListener('keydown', key);
      document.removeEventListener('focusin', leave);
    };
  }, []);
  return (
    <div className="vz-home" id="top" data-venue={venue}>
      <header>
        <div className="wrap bar" ref={bar}>
          <a {...anchorProps('top')} className="logo">
            <VizoraMark />
            Vizora
          </a>
          <nav ref={nav} id="nav" className={open ? 'open' : ''} aria-label="Primary">
            <details>
              <summary>
                Product <ChevronDown size={20} strokeWidth={1.85} aria-hidden="true" />
              </summary>
              <div>
                <a {...anchorProps('features')}>
                  <LayoutDashboard size={20} strokeWidth={1.85} aria-hidden="true" /> Features
                </a>
                <a {...anchorProps('schedule')}>
                  <CalendarClock size={20} strokeWidth={1.85} aria-hidden="true" /> Try the dashboard
                </a>
                <a {...anchorProps('setup')}>
                  <MonitorPlay size={20} strokeWidth={1.85} aria-hidden="true" /> How it works
                </a>
              </div>
            </details>
            <details>
              <summary>
                Solutions <ChevronDown size={20} strokeWidth={1.85} aria-hidden="true" />
              </summary>
              <div>
                <a {...anchorProps('schedule', () => choose(0))} data-show={0}>
                  <Utensils size={20} strokeWidth={1.85} aria-hidden="true" /> Restaurants
                </a>
                <a {...anchorProps('schedule', () => choose(1))} data-show={1}>
                  <Coffee size={20} strokeWidth={1.85} aria-hidden="true" /> Cafés
                </a>
                <a {...anchorProps('schedule', () => choose(2))} data-show={2}>
                  <ShoppingCart size={20} strokeWidth={1.85} aria-hidden="true" /> Grocery stores
                </a>
              </div>
            </details>
            <a {...anchorProps('pricing')}>Pricing</a>
            <details>
              <summary>
                Resources <ChevronDown size={20} strokeWidth={1.85} aria-hidden="true" />
              </summary>
              <div>
                <a {...anchorProps('faq')}>
                  <HelpCircle size={20} strokeWidth={1.85} aria-hidden="true" /> Common questions
                </a>
                <a href="mailto:support@vizora.cloud">
                  <Mail size={20} strokeWidth={1.85} aria-hidden="true" /> Contact support
                </a>
                <a href="/sla">
                  <ShieldCheck size={20} strokeWidth={1.85} aria-hidden="true" /> Service levels
                </a>
              </div>
            </details>
          </nav>
          <div className="account">
            <a className="login" href="/login">
              Log in
            </a>
            <a className="btn" href="/register">
              Start free <ArrowUpRight size={20} strokeWidth={1.85} aria-hidden="true" />
            </a>
            <button
              className="toggle"
              aria-label="Toggle navigation"
              aria-controls="nav"
              ref={toggle}
              onClick={() => setOpen(!open)}
              aria-expanded={open}
            >
              <Menu size={20} strokeWidth={1.85} aria-hidden="true" />
              <X size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>
      <main id="main-content">
        <ProductTour preview={preview} />
        <section aria-label="How it works" id="setup" className="setup">
          <div className="wrap path">
            <article>
              <div>
                <MonitorSmartphone size={20} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div>
                <h3>Connect your screens</h3>
                <p>Install the player and enter its pairing code.</p>
              </div>
            </article>
            <article>
              <div>
                <CalendarClock size={20} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div>
                <h3>Choose a playlist</h3>
                <p>Assign content to each screen or group.</p>
              </div>
            </article>
            <article>
              <div>
                <Activity size={20} strokeWidth={1.85} aria-hidden="true" />
              </div>
              <div>
                <h3>Check playback</h3>
                <p>Review player activity from your dashboard.</p>
              </div>
            </article>
          </div>
        </section>
        <section aria-label="Interactive schedule demo" className="wrap experiment" id="schedule">
          <div className="center">
            <div className="eyebrow">Interactive demo</div>
            <h2>
              What’s on <em>your screens?</em>
            </h2>
            <p>Choose a location and preview its playlist at different times.</p>
          </div>
          <div className="tabs" role="group" aria-label="Demo location">
            <button data-show="0" aria-pressed={venue === 0} onClick={() => choose(0)}>
              <Utensils size={20} strokeWidth={1.85} aria-hidden="true" /> Restaurants
            </button>
            <button data-show="1" aria-pressed={venue === 1} onClick={() => choose(1)}>
              <Coffee size={20} strokeWidth={1.85} aria-hidden="true" /> Cafés
            </button>
            <button data-show="2" aria-pressed={venue === 2} onClick={() => choose(2)}>
              <ShoppingBasket size={20} strokeWidth={1.85} aria-hidden="true" /> Grocery stores
            </button>
          </div>
          <div className="desk">
            <div className="scene" style={image('room' + venue)}>
              <div className="tele">
                <div className="photo" style={image(pic)}></div>
                <div
                  className="screen"
                  aria-live="polite"
                  style={{ background: 'linear-gradient(128deg,' + tint + ',#141b1b)' }}
                >
                  <h3>{title}</h3>
                  {lines.map((row) => (
                    <p key={row[0]}>
                      {row[0]}
                      <b>{amount(row, pricing.currency === 'INR')}</b>
                    </p>
                  ))}
                </div>
              </div>
            </div>
            <div className="sched">
              <div className="shead">
                <CalendarClock size={20} strokeWidth={1.85} aria-hidden="true" />
                <b>Screen schedule</b>
                <small>Demo</small>
              </div>
              <p className="screenName">
                {locations[venue]} · {venue === 2 ? 'This week' : 'Local time'}
              </p>
              <div className="times" role="group" aria-label="Preview a schedule">
                {catalog[venue].slots.map(([period, when, photo], i) => (
                  <button
                    key={period}
                    aria-pressed={selections[venue] === i}
                    onClick={() => selectSlot(i)}
                  >
                    <i style={image(photo)} />
                    <span>
                      {period}
                      <small>{when}</small>
                    </span>
                    <Play size={20} strokeWidth={1.85} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <div className="report">
                <CheckCircle2 size={20} strokeWidth={1.85} aria-hidden="true" />
                <span>
                  {offline && venue === 1
                    ? 'Café offline · Preview only'
                    : 'Scheduled preview · ' + time}
                </span>
              </div>
            </div>
          </div>
        </section>
        <section aria-label="Device activity" id="features" className="night">
          <div className="wrap">
            <div className="explain">
              <div className="eyebrow">Screen management</div>
              <h2>
                Know what played.
                <br />
                <em>See what needs attention.</em>
              </h2>
              <p>
                A player can keep showing cached content during an outage. Check the last report before
                assuming a new offer is on screen.
              </p>
              <button
                className="btn line outage"
                onClick={() => setPreview({ ...preview, touched: true, offline: !offline })}
              >
                <WifiOff size={20} strokeWidth={1.85} aria-hidden="true" />{' '}
                {offline ? 'Reconnect café screen' : 'Simulate an outage'}
              </button>
            </div>
            <div className="panel">
              <div>
                <b>Device activity</b>
                <small>Sample data</small>
              </div>
              <div className="devices">
                {catalog.map((entry, i) => {
                  const lost = offline && i === 1;
                  const slot = entry.slots[selections[i]];
                  return (
                    <div key={locations[i]} className={lost ? 'offline' : ''}>
                      <i style={image(slot[2])} />
                      <strong>
                        {locations[i]}
                        <small>
                          {lost ? 'Last check-in 12 min ago' : slot[3] + ' · Playback reported'}
                        </small>
                      </strong>
                      <em>{lost ? 'Offline' : 'Online'}</em>
                    </div>
                  );
                })}
              </div>
              <p className={offline ? 'latest warn' : 'latest'} aria-live="polite">
                {offline
                  ? 'Café offline. The player may still show cached content. New playback is unconfirmed.'
                  : 'All three players have reported playback.'}
              </p>
            </div>
          </div>
        </section>
        <section aria-label="Pricing" id="pricing" className="wrap pricing">
          <div className="center">
            <h2>
              Simple pricing <em>per screen.</em>
            </h2>
            <p>Try Vizora on up to five screens for 30 days. No credit card required.</p>
            <div className="options">
              <div className="billing" role="group" aria-label="Billing cycle">
                <button aria-pressed={!annual} onClick={() => setAnnual(false)}>
                  Monthly
                </button>
                <button aria-pressed={annual} onClick={() => setAnnual(true)}>
                  Annual
                </button>
              </div>
              <label>
                <select
                  aria-label="Currency"
                  value={pricing.currency}
                  onChange={(e) => {
                    manual.current = true;
                    setPricing(LANDING_PRICES[e.target.value === 'INR' ? 'IN' : 'US']);
                  }}
                >
                  <option>USD</option>
                  <option>INR</option>
                </select>
                <ChevronDown size={20} strokeWidth={1.85} aria-hidden="true" />
              </label>
            </div>
          </div>
          <div className="plans">
            <article>
              <h3>Free trial</h3>
              <strong id="free">{priceLabel(pricing, 0)}</strong>
              <p>For 30 days</p>
              <ul>
                <li>Up to 5 screens</li>
                <li>Content library</li>
                <li>Playlist management</li>
                <li>1 GB storage</li>
              </ul>
              <a className="btn" href="/register">
                Start free
              </a>
            </article>
            <article>
              <h3>Basic</h3>
              <strong id="basic">
                {priceLabel(pricing, pricing.basic[annual ? 'annual' : 'monthly'])}
              </strong>
              <p className="term">
                Per screen per month
                {annual && ' · ' + priceLabel(pricing, pricing.basic.annual * 12) + ' billed annually'}
              </p>
              <ul>
                <li>Up to 50 screens</li>
                <li>Analytics dashboard</li>
                <li>Device groups</li>
                <li>25 GB storage</li>
              </ul>
              <a className="btn" href="/register">
                Get started
              </a>
            </article>
            <article className="night">
              <h3>Pro</h3>
              <strong id="pro">{priceLabel(pricing, pricing.pro[annual ? 'annual' : 'monthly'])}</strong>
              <p className="term">
                Per screen per month
                {annual && ' · ' + priceLabel(pricing, pricing.pro.annual * 12) + ' billed annually'}
              </p>
              <ul>
                <li>Up to 100 screens</li>
                <li>All Basic features</li>
                <li>API access</li>
                <li>100 GB storage</li>
              </ul>
              <a className="btn" href="/register">
                Get started <ArrowRight size={20} strokeWidth={1.85} aria-hidden="true" />
              </a>
            </article>
            <article>
              <h3>Enterprise</h3>
              <strong>Custom</strong>
              <p>For large deployments</p>
              <ul>
                <li>Unlimited screens</li>
                <li>Volume pricing</li>
                <li>Priority support</li>
                <li>99.9% uptime SLA</li>
              </ul>
              <a className="btn" href="mailto:sales@vizora.cloud">
                Contact sales
              </a>
            </article>
          </div>
        </section>
        <section aria-label="Common questions" id="faq">
          <div className="wrap questions">
            <div>
              <h2>
                Common
                <br /> questions
              </h2>
              <a href="mailto:support@vizora.cloud">
                Contact support <ArrowUpRight size={20} strokeWidth={1.85} aria-hidden="true" />
              </a>
            </div>
            <div>
              <details open>
                <summary>
                  What do I need to get started? <Plus size={20} strokeWidth={1.85} aria-hidden="true" />
                </summary>
                <p>
                  Install the Vizora player on Android TV, Windows, macOS or Linux. Enter its pairing
                  code in your dashboard, then assign a playlist.
                </p>
              </details>
              <details>
                <summary>
                  What if a screen goes offline? <Plus size={20} strokeWidth={1.85} aria-hidden="true" />
                </summary>
                <p>
                  The player can show the last playlist it has cached. When it reconnects, it checks for
                  content updates. You can see when each screen last checked in from your dashboard.
                </p>
              </details>
              <details>
                <summary>
                  Can each store show different offers?{' '}
                  <Plus size={20} strokeWidth={1.85} aria-hidden="true" />
                </summary>
                <p>
                  Yes. Assign a different playlist to each location’s screens. Use the interactive demo
                  to explore how different menus and offers look.
                </p>
              </details>
              <details>
                <summary>
                  Can my team manage screens together?{' '}
                  <Plus size={20} strokeWidth={1.85} aria-hidden="true" />
                </summary>
                <p>
                  Invite teammates as admins, managers or viewers to control who can make changes. The
                  audit log records who changed what and when.
                </p>
              </details>
              <details>
                <summary>
                  How does the free trial work? <Plus size={20} strokeWidth={1.85} aria-hidden="true" />
                </summary>
                <p>
                  Use up to five screens for 30 days without a credit card. Paid plans are priced per
                  screen, with monthly and annual billing options.
                </p>
              </details>
            </div>
          </div>
        </section>
        <section aria-label="Start a free trial" id="start" className="final night center">
          <div className="wrap">
            <h2>
              Bring your screens <em>together.</em>
            </h2>
            <p>Connect up to five screens in your 30-day trial.</p>
            <div>
              <a className="btn" href="/register">
                Start free <ArrowRight size={20} strokeWidth={1.85} aria-hidden="true" />
              </a>
              <a className="btn line" href="mailto:sales@vizora.cloud?subject=Vizora%20demo%20request">
                Book a Demo <ArrowUpRight size={20} strokeWidth={1.85} aria-hidden="true" />
              </a>
            </div>
          </div>
        </section>
      </main>
      <footer className="night">
        <div className="wrap">
          <div className="links">
            <div>
              <a className="logo" {...anchorProps('top')}>
                <VizoraMark />
                Vizora
              </a>
              <p>Digital signage software.</p>
              <a href="mailto:support@vizora.cloud">support@vizora.cloud</a>
            </div>
            <div>
              <b>Product</b>
              <a {...anchorProps('features')}>Features</a>
              <a {...anchorProps('schedule')}>Scheduling demo</a>
              <a {...anchorProps('pricing')}>Pricing</a>
            </div>
            <div>
              <b>Solutions</b>
              <a {...anchorProps('schedule', () => choose(0))} data-show={0}>
                Restaurants
              </a>
              <a {...anchorProps('schedule', () => choose(1))} data-show={1}>
                Cafés
              </a>
              <a {...anchorProps('schedule', () => choose(2))} data-show={2}>
                Grocery stores
              </a>
            </div>
            <div>
              <b>Resources</b>
              <a {...anchorProps('faq')}>FAQs</a>
              <a href="/dashboard">Dashboard</a>
              <a href="mailto:sales@vizora.cloud">Contact sales</a>
            </div>
          </div>
          <div className="legal">
            <span>© Vizora</span>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="/refund">Refunds</a>
            <a href="/sla">SLA</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
