import { flyerSurfaces } from '@/theme/palette.js';
import { asset, Flyer, formats, palettes, price } from './catalog';

type Context = CanvasRenderingContext2D;
const photoCache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(src: string) {
  const cached = photoCache.get(src);
  if (cached) return cached;
  const image = new Image();
  image.src = src;
  const pending = image
    .decode()
    .then(() => image)
    .catch(() => {
      photoCache.delete(src);
      throw new Error(
        'Unable to load the flyer image. Try another photo or reload.',
      );
    });
  // Keep only the small bundled photos. Customer uploads belong to the editor.
  if (src.startsWith('/')) photoCache.set(src, pending);
  return pending;
}
export async function resizeUpload(file: File, logo: boolean) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  ) {
    throw new Error('Choose a PNG, JPG or WebP image up to 10 MB.');
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const scale = Math.min(
      1,
      (logo ? 360 : 1600) / Math.max(image.width, image.height),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot resize images.');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(logo ? 'image/png' : 'image/webp', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function font(ctx: Context, size: number, style: string) {
  ctx.font =
    style +
    ' ' +
    size +
    'px ' +
    (style.includes('italic') ? 'Georgia, serif' : 'Arial, sans-serif');
}
function label(
  ctx: Context,
  text: string,
  x: number,
  y: number,
  width: number,
  size: number,
  color: string,
  style = 'bold',
  center = false,
) {
  if (!text.trim()) return;
  font(ctx, size, style);
  const naturalWidth = ctx.measureText(text).width;
  if (naturalWidth > width) font(ctx, (size * width) / naturalWidth, style);
  ctx.fillStyle = color;
  ctx.textAlign = center ? 'center' : 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, center ? x + width / 2 : x, y, width);
}
function headline(
  ctx: Context,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  ink: string,
  style: string,
  center = false,
) {
  const words = text.trim().split(/\s+/);
  // Prefer balanced lines over squeezing long product names into one line.
  const candidates = [
    [text.trim()],
    ...words
      .slice(1)
      .map((_, i) => [
        words.slice(0, i + 1).join(' '),
        words.slice(i + 1).join(' '),
      ]),
  ];
  font(ctx, 100, style);
  function fit(lines: string[]) {
    const widths = lines.map((s) => ctx.measureText(s).width);
    return Math.min(
      (100 * w) / Math.max(1, ...widths),
      h / lines.length,
      w * 0.24,
    );
  }
  const lines = candidates.sort((a, b) => fit(b) - fit(a))[0];
  const size = fit(lines);
  lines.forEach((line, i) =>
    label(
      ctx,
      line,
      x,
      y + (i - (lines.length - 1) / 2) * size,
      w,
      size,
      ink,
      style,
      center,
    ),
  );
}
function panel(
  ctx: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
function photo(
  ctx: Context,
  image: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number | number[] = 0,
) {
  const factor = Math.max(w / image.width, h / image.height);
  const sw = w / factor,
    sh = h / factor;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.clip();
  ctx.drawImage(
    image,
    (image.width - sw) / 2,
    (image.height - sh) / 2,
    sw,
    sh,
    x,
    y,
    w,
    h,
  );
  ctx.restore();
}
function ornament(
  ctx: Context,
  x: number,
  y: number,
  r: number,
  color: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = r * 0.06;
  for (let i = 0; i < 10; i++) {
    ctx.rotate(Math.PI / 5);
    ctx.beginPath();
    ctx.ellipse(0, -r * 0.52, r * 0.2, r * 0.48, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// All designs use a 1,000-unit artboard. Editor, gallery, download and player
// render the same geometry at different resolutions, without capturing the DOM.
export async function drawFlyer(
  canvas: HTMLCanvasElement,
  flyer: Flyer,
  thumbnail = false,
) {
  const [width, height] = formats[flyer.format];
  const wide = flyer.format === 'TV';
  const h = (1000 * height) / width;
  const [paper, ink, accent, contrast] = palettes[flyer.palette];
  const { items, layout, brand, line, title, currency } = flyer;
  const [images, logo] = await Promise.all([
    Promise.all(items.map((row) => loadImage(row.image || asset(row.photo)))),
    flyer.logo ? loadImage(flyer.logo) : undefined,
  ]);
  canvas.width = thumbnail ? 600 : width;
  canvas.height = thumbnail ? Math.round(h * 0.6) : height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser cannot render this flyer.');
  ctx.scale(canvas.width / 1000, canvas.height / h);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, 1000, h);
  const mark = (
    x: number,
    y: number,
    w: number,
    color: string = ink,
    scale = 1,
  ) => {
    const r = 21 * scale;
    if (logo) {
      panel(
        ctx,
        x,
        y - r * 1.4,
        r * 2.8,
        r * 2.8,
        r * 0.35,
        flyerSurfaces.logoPaper,
      );
      const ratio = (2.4 * r) / Math.max(logo.width, logo.height);
      const lw = logo.width * ratio,
        lh = logo.height * ratio;
      ctx.drawImage(logo, x + 1.4 * r - lw / 2, y - lh / 2, lw, lh);
    } else ornament(ctx, x + r, y, r, color);
    label(
      ctx,
      brand.trim().toUpperCase(),
      x + r * 3.4,
      y,
      w - r * 3.4,
      23 * scale,
      color,
    );
  };
  if (layout === 'tiles') {
    const stacked = flyer.format === 'Poster';
    const header = wide ? 147 : stacked ? 340 : 258;
    panel(ctx, 0, 0, 1000, header, 0, accent);
    mark(40, header * 0.25, wide ? 415 : 890, contrast, wide ? 0.85 : 1.45);
    label(
      ctx,
      title,
      40,
      header * 0.69,
      wide ? 560 : 920,
      wide ? 60 : 94,
      contrast,
      'italic bold',
    );
    if (wide) label(ctx, line, 635, header * 0.6, 330, 30, contrast);
    else label(ctx, line, 40, h - 50, 920, 43, ink, 'bold', true);
    const n = items.length;
    const cardW = (940 - (n - 1) * 20) / n;
    const cardH = (h - header - 140) / n;
    items.forEach((row, i) => {
      if (stacked) {
        const y = header + 18 + i * cardH;
        photo(ctx, images[i], 35, y, 330, cardH - 22, 30);
        label(
          ctx,
          row.name,
          405,
          y + cardH * 0.34,
          545,
          68,
          ink,
          'italic bold',
        );
        label(ctx, price(row, currency), 405, y + cardH * 0.62, 555, 73, ink);
      } else {
        const x = 30 + i * (cardW + 20);
        const picH = wide ? 222 : 410;
        const top = header + (wide ? 24 : 35);
        photo(ctx, images[i], x, top, cardW, picH, 20);
        label(
          ctx,
          row.name,
          x,
          top + picH + (wide ? 41 : 54),
          cardW,
          wide ? 38 : 52,
          ink,
          'bold',
          true,
        );
        label(
          ctx,
          price(row, currency),
          x,
          top + picH + (wide ? 109 : 138),
          cardW,
          wide ? 56 : 64,
          ink,
          'bold',
          true,
        );
      }
    });
    return;
  }
  if (layout === 'menu') {
    const tall = flyer.format === 'Poster';
    const x = 52,
      w = wide ? 515 : 896;
    const top = wide ? 0 : tall ? 690 : 260;
    if (wide) photo(ctx, images[0], 607, 32, 359, h - 64, [180, 180, 14, 14]);
    else photo(ctx, images[0], 40, 32, 920, top - 32, 35);
    mark(x, top + (wide ? 58 : 80), w, ink, wide ? 1 : 1.4);
    label(
      ctx,
      title,
      x,
      top + (wide ? 140 : 192),
      w,
      wide ? 76 : 108,
      ink,
      'italic bold',
    );
    const start = top + (wide ? 199 : 270),
      end = h - (wide ? 82 : 118);
    const pitch = (end - start) / items.length;
    items.forEach((row, i) => {
      const y = start + (i + 0.5) * pitch;
      if (i) panel(ctx, x, y - pitch / 2, w, 2, 0, ink + '44');
      label(
        ctx,
        row.name,
        x,
        y,
        w * 0.55,
        Math.min(pitch * 0.6, wide ? 37 : 67),
        ink,
        '500',
      );
      label(
        ctx,
        price(row, currency),
        x + w * 0.59,
        y,
        w * 0.41,
        Math.min(pitch * 0.6, wide ? 36 : 63),
        ink,
      );
    });
    panel(ctx, x, end + 8, w, 2, 0, ink + '66');
    label(ctx, line, x, h - (wide ? 37 : 53), w, wide ? 24 : 38, ink, '500');
    return;
  }
  const image = images[0];
  const full = layout === 'cover';
  let color: string = ink;
  if (full) {
    photo(ctx, image, 0, 0, 1000, h);
    const shadow = wide
      ? ctx.createLinearGradient(0, 0, 970, 0)
      : ctx.createLinearGradient(0, h * 0.26, 0, h);
    if (wide) {
      shadow.addColorStop(0, flyerSurfaces.shadeStart);
      shadow.addColorStop(0.43, flyerSurfaces.shadeMiddle);
      shadow.addColorStop(1, flyerSurfaces.shadeEnd);
    } else {
      shadow.addColorStop(0, flyerSurfaces.fadeStart);
      shadow.addColorStop(0.48, flyerSurfaces.fadeMiddle);
      shadow.addColorStop(1, flyerSurfaces.fadeEnd);
    }
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 1000, h);
    color = flyerSurfaces.photoInk;
  } else if (wide) {
    switch (layout) {
      case 'arch':
        photo(ctx, image, 513, 29, 453, h - 58, [228, 228, 18, 18]);
        break;
      case 'round':
        photo(ctx, image, 492, -23, 580, h + 46, 290);
        break;
      case 'split':
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(562, 0);
        ctx.lineTo(1000, 0);
        ctx.lineTo(1000, h);
        ctx.lineTo(462, h);
        ctx.closePath();
        ctx.clip();
        photo(ctx, image, 461, 0, 539, h);
        ctx.restore();
        break;
      case 'print':
        ctx.save();
        ctx.translate(750, 275);
        ctx.rotate(0.059);
        panel(ctx, -218, -232, 436, 467, 5, flyerSurfaces.frame);
        photo(ctx, image, -205, -219, 410, 417);
        ctx.restore();
        ornament(ctx, 539, 485, 50, accent);
        break;
      case 'sun':
        ornament(ctx, 246, 12, 94, ink + '30');
        ctx.save();
        ctx.translate(246, 282);
        ctx.rotate(-0.12);
        panel(ctx, -217, -219, 434, 438, 218, accent);
        photo(ctx, image, -203, -205, 406, 410, 203);
        ctx.restore();
        break;
    }
  } else {
    const pad = layout === 'split' ? 0 : 42;
    const end = h * 0.48;
    const round = layout === 'arch' || layout === 'round';
    photo(
      ctx,
      image,
      pad,
      pad,
      1000 - 2 * pad,
      end - pad,
      round
        ? [end * 0.4, end * 0.4, 20, 20]
        : layout === 'sun'
          ? end * 0.42
          : 12,
    );
  }
  const x = wide ? (layout === 'sun' ? 512 : 48) : 58;
  const w = wide ? (full ? 523 : 427) : 884;
  const start = wide ? 0 : h * 0.49,
    space = h - start;
  const scale = wide ? 1 : flyer.format === 'Square' ? 1.25 : 1.8;
  const bold = layout === 'split' || layout === 'sun';
  mark(x, start + space * 0.118, w, color, scale);
  headline(
    ctx,
    bold ? title.toUpperCase() : title,
    x,
    start + space * 0.422,
    w,
    space * 0.36,
    color,
    bold ? '900' : 'italic bold',
  );
  label(ctx, line, x, start + space * 0.674, w, 31 * scale, color);
  const value = price(items[0], currency);
  const size = 66 * scale;
  font(ctx, size, 'bold');
  const bar = Math.min(w, ctx.measureText(value).width + size * 0.73);
  const barH = Math.min(size * 1.32, space * 0.175);
  const barY = start + space * 0.856;
  panel(ctx, x, barY - barH / 2, bar, barH, bold ? 10 : barH * 0.5, accent);
  label(
    ctx,
    value,
    x + size * 0.27,
    barY + 1,
    bar - size * 0.54,
    Math.min(size, barH * 0.76),
    contrast,
    'bold',
    true,
  );
  if (layout === 'round' || layout === 'print') {
    ctx.fillStyle = accent;
    for (let i = 0; i < 1000; i += 38) {
      ctx.beginPath();
      ctx.moveTo(i, h);
      ctx.lineTo(i + 19, h - 17);
      ctx.lineTo(i + 38, h);
      ctx.fill();
    }
  }
}

export async function exportImage(flyer: Flyer) {
  const canvas = document.createElement('canvas');
  await drawFlyer(canvas, flyer);
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Could not encode the flyer.'));
        return;
      }
      resolve(
        new File([blob], flyer.id + '-' + flyer.format.toLowerCase() + '.png', {
          type: 'image/png',
        }),
      );
    }, 'image/png');
  });
}
