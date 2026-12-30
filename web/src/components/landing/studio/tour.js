import media from './media';

// One WebGL context follows the camera from the hero into the modal.
// Keep frame-rate updates off the React render path.
export function mountTour(root, state) {
  const controller = new AbortController();
  const { signal } = controller;
  const listen = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const $ = (q) => root.querySelector(q),
    $$ = (q) => [...root.querySelectorAll(q)];
  const pressed = (sel, i) => $$(sel).forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
  const dialog = $('dialog'),
    frame = $('.view'),
    canvas = $('canvas'),
    slot = $('.slot');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const steps = [
    [
      0,
      'One dashboard, three locations',
      'Follow a restaurant, a café and a grocery store through their schedules.',
    ],
    [
      0,
      'Set the restaurant schedule',
      'The lunch playlist starts at 11 am on the restaurant counter screen.',
    ],
    [
      1,
      'Breakfast gives way to lunch',
      'At 11 am, the restaurant switches menus. The other screens keep their own schedules.',
    ],
    [2, 'The café changes at 3 pm', 'The afternoon pastry display replaces the café’s lunch offer.'],
    [
      3,
      'Wednesday brings a new offer',
      'The grocery store replaces its citrus promotion with this week’s berry picks.',
    ],
    [
      4,
      'Check what played',
      'Each player reports playback to Vizora. Review all three screens together.',
    ],
  ];
  const original = [0, 0, 0],
    after = [1, 2, 1],
    dur = 4;
  let view = 0,
    paused = reduce.matches,
    playing = false,
    at = 0,
    clock = 0,
    step = -1,
    active = true,
    last = 0,
    raf = 0,
    draw = null,
    x = 0,
    y = 0,
    savedView = 0;
  const motion = $('.still');
  function motionLabel() {
    motion.setAttribute('aria-label', paused ? 'Play motion' : 'Pause motion');
  }
  motionLabel();
  function queue() {
    if (!signal.aborted && !raf && !document.hidden && (active || dialog.open))
      raf = requestAnimationFrame(tick);
  }
  function configure(v) {
    view = v;
    frame.dataset.view = String(v);
    pressed('[data-viewid]', v);
    queue();
  }
  function tourUI() {
    const i = Math.min(steps.length - 1, Math.floor(at / dur)),
      end = at >= steps.length * dur;
    if (i !== step) {
      step = i;
      configure(steps[i][0]);
      frame.dataset.view = String(4 + i);
      $('.movieFoot small').textContent = 'Scene ' + (i + 1) + ' of ' + steps.length;
      $('.movieFoot h3').textContent = steps[i][1];
      $('.movieFoot p').textContent = steps[i][2];
      $('.prev').disabled = i === 0;
      $('.next').disabled = i === steps.length - 1;
    }
    if (end) playing = false;
    const play = $('.play');
    const mode = end ? 'end' : playing ? 'run' : 'stop';
    if (play.dataset.state !== mode) {
      play.dataset.state = mode;
      play.setAttribute('aria-label', end ? 'Replay tour' : playing ? 'Pause tour' : 'Play tour');
    }
    $('.progress i').style.width = (100 * at) / (dur * steps.length) + '%';
  }
  function jump(pos) {
    at = Math.max(0, Math.min(pos, steps.length * dur));
    tourUI();
    queue();
  }
  function toggle() {
    if (at >= steps.length * dur) at = 0;
    playing = !playing;
    tourUI();
    queue();
  }
  $('.tour').onclick = () => {
    savedView = view;
    step = -1;
    at = 0;
    playing = !reduce.matches;
    x = y = 0;
    dialog.showModal();
    $('.movie').append(frame);
    tourUI();
    queue();
  };
  $('.close').onclick = () => dialog.close();
  listen(dialog, 'close', () => {
    if (signal.aborted) return;
    slot.append(frame);
    playing = false;
    configure(savedView);
    last = 0;
    queue();
  });
  $('.prev').onclick = () => jump((step - 1) * dur);
  $('.next').onclick = () => jump((step + 1) * dur);
  $('.play').onclick = toggle;
  dialog.onkeydown = (ev) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    jump(Math.min(steps.length - 1, step + (ev.key === 'ArrowLeft' ? -1 : 1)) * dur);
  };
  motion.onclick = () => {
    paused = !paused;
    motionLabel();
    last = 0;
    queue();
  };
  listen(reduce, 'change', () => {
    paused = reduce.matches;
    if (paused) playing = false;
    motionLabel();
    tourUIIfOpen();
    queue();
  });
  function tourUIIfOpen() {
    if (dialog.open) tourUI();
  }
  $$('[data-viewid]').forEach((b) => (b.onclick = () => configure(+b.dataset.viewid)));
  frame.onpointermove = (e) => {
    if (paused || e.pointerType === 'touch' || dialog.open) return;
    const r = frame.getBoundingClientRect();
    x = (2 * (e.clientX - r.left)) / r.width - 1;
    y = (2 * (e.clientY - r.top)) / r.height - 1;
    queue();
  };
  frame.onpointerleave = () => {
    x = y = 0;
    queue();
  };
  function tick(t) {
    raf = 0;
    const dt = last ? Math.min(0.067, (t - last) / 1000) : 0.016;
    last = t;
    const running = dialog.open ? playing : !paused;
    if (running) clock += dt;
    if (dialog.open && playing) jump(Math.min(steps.length * dur, at + dt));

    const auto = dialog.open;
    const { selections, offline, touched } = state.current;
    let slots = [1, 0, 0];
    if (auto) {
      const ready = reduce.matches || (!playing && at === step * dur) || at - step * dur > 1.67;
      slots = original.map((m, i) => (step > i + 2 || (step === i + 2 && ready) ? after[i] : m));
      if (step === 3 && !ready) slots[1] = 1;
    } else if (touched) {
      slots = selections;
    } else if (!reduce.matches || !paused) {
      const phase = Math.floor(clock / 6) % 6;
      if (phase >= 1 && phase < 4) slots[0] = 2;
      if (phase >= 2 && phase < 5) slots[1] = 2;
      if (phase >= 3) slots[2] = 1;
    }
    if (draw)
      draw({
        dt,
        clock,
        view,
        slots,
        reduced: !running,
        x,
        y,
        updating: auto && step === 1,
        offline: !auto && offline,
      });
    if (running && (draw || dialog.open)) queue();
  }
  const ob = new IntersectionObserver(
    (e) => {
      active = e[0].isIntersecting;
      last = 0;
      queue();
    },
    { rootMargin: '90px' },
  );
  ob.observe(slot);

  const resize = new ResizeObserver(queue);
  resize.observe(frame);
  listen(document, 'visibilitychange', () => {
    last = 0;
    queue();
  });
  function poster() {
    draw = null;
    root.classList.remove('ready');
    root.classList.add('static');
  }
  listen(canvas, 'webglcontextlost', (event) => {
    event.preventDefault();
    poster();
  });
  listen(canvas, 'webglcontextrestored', () => {
    if (render) {
      draw = render;
      root.classList.remove('static');
      root.classList.add('ready');
      queue();
    }
  });
  let render;
  import('./scene')
    .then(({ stage }) => (signal.aborted ? null : stage(canvas, media, signal)))
    .then((run) => {
      if (!run) return;
      if (signal.aborted) {
        run.dispose();
        return;
      }
      render = draw = run;
      if (raf) cancelAnimationFrame(raf);
      tick(performance.now());
      root.classList.add('ready');
    })
    .catch(() => {
      if (!signal.aborted) poster();
    });
  return {
    queue,
    dispose() {
      controller.abort();
      ob.disconnect();
      resize.disconnect();
      cancelAnimationFrame(raf);
      if (dialog.open) dialog.close();
      if (frame.parentElement !== slot) slot.append(frame);
      render?.dispose();
      root.classList.remove('ready', 'static');
      for (const item of $$('button')) item.onclick = null;
      dialog.onkeydown = null;
      frame.onpointermove = frame.onpointerleave = null;
    },
  };
}
