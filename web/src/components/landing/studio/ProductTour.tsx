import {
  ArrowLeft,
  ArrowRight,
  Check,
  Coffee,
  LayoutDashboard,
  Pause,
  Play,
  PlayCircle,
  RotateCcw,
  ShoppingBasket,
  Utensils,
  X,
} from 'lucide-react';
import VizoraMark from '@/components/VizoraMark';
import { useEffect, useRef, useState } from 'react';
import { mountTour } from './tour';
export type PreviewState = { selections: number[]; offline: boolean; touched: boolean };
export default function ProductTour({ preview }: { preview: PreviewState }) {
  const container = useRef<HTMLDivElement>(null);
  const state = useRef(preview);
  const tour = useRef<ReturnType<typeof mountTour> | null>(null);
  // The server renders the buttons before mountTour attaches their native handlers.
  const [controlsReady, setControlsReady] = useState(false);
  useEffect(() => {
    state.current = preview;
    tour.current?.queue();
  }, [preview]);
  useEffect(() => {
    if (
      !container.current ||
      typeof IntersectionObserver === 'undefined' ||
      typeof ResizeObserver === 'undefined'
    )
      return;
    const api = mountTour(container.current, state);
    tour.current = api;
    setControlsReady(true);
    return () => {
      tour.current = null;
      api.dispose();
    };
  }, []);
  return (
    <div ref={container}>
      <section className="hero wrap" aria-label="Manage your screens">
        <div className="pitch">
          <div className="eyebrow">
            <i></i>Digital signage software
          </div>
          <h1>
            Manage every <br />
            screen from <br />
            <em>one place.</em>
          </h1>
          <p>
            Update menus, offers and announcements by location. Check which screens are online and see
            what played.
          </p>
          <div className="heroactions">
            <a className="btn" href="/register">
              Start free <ArrowRight size={20} strokeWidth={1.85} aria-hidden="true" />
            </a>
            <button className="btn line tour" disabled={!controlsReady}>
              <PlayCircle size={20} strokeWidth={1.85} aria-hidden="true" /> Watch the tour
            </button>
          </div>
          <small>
            <Check size={20} strokeWidth={1.85} aria-hidden="true" /> 30 days free <span>·</span> No
            credit card required
          </small>
        </div>
        <div className="visual">
          <div className="slot">
            <div className="view" data-view="0">
              <div className="poster"></div>
              <canvas
                className="world"
                role="img"
                aria-label="A simulated Vizora workspace connected to menu boards inside a restaurant, a café and a grocery store."
              ></canvas>
            </div>
          </div>
          <div className="switcher" role="group" aria-label="Explore the 3D demo">
            <button className="still circle" aria-label="Pause motion" disabled={!controlsReady}>
              <Pause size={20} strokeWidth={1.85} aria-hidden="true" />
              <Play size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <span></span>
            <button data-viewid="0" aria-pressed="true" disabled={!controlsReady}>
              <LayoutDashboard size={20} strokeWidth={1.85} aria-hidden="true" /> Overview
            </button>
            <button data-viewid="1" aria-pressed="false" disabled={!controlsReady}>
              <Utensils size={20} strokeWidth={1.85} aria-hidden="true" /> Restaurant
            </button>
            <button data-viewid="2" aria-pressed="false" disabled={!controlsReady}>
              <Coffee size={20} strokeWidth={1.85} aria-hidden="true" /> Café
            </button>
            <button data-viewid="3" aria-pressed="false" disabled={!controlsReady}>
              <ShoppingBasket size={20} strokeWidth={1.85} aria-hidden="true" /> Grocery
            </button>
          </div>
        </div>
      </section>
      <dialog className="theater" aria-label="Guided 3D tour">
        <div className="movieHead">
          <b>
            <VizoraMark />
            Vizora
          </b>
          <span>Product tour &nbsp; / &nbsp; Sample data</span>
          <button className="close circle" aria-label="Close tour">
            <X size={20} strokeWidth={1.85} aria-hidden="true" />
          </button>
        </div>
        <div className="movie"></div>
        <div className="movieFoot">
          <div aria-live="polite">
            <small></small>
            <h3></h3>
            <p></p>
          </div>
          <div className="playback">
            <button className="prev circle" aria-label="Previous scene">
              <ArrowLeft size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <button className="play circle" aria-label="Pause tour">
              <Pause size={20} strokeWidth={1.85} aria-hidden="true" />
              <Play size={20} strokeWidth={1.85} aria-hidden="true" />
              <RotateCcw size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
            <button className="next circle" aria-label="Next scene">
              <ArrowRight size={20} strokeWidth={1.85} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="progress">
          <i></i>
        </div>
      </dialog>
    </div>
  );
}
