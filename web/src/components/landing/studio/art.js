import { catalog } from './catalog';
export const rooms = ['Restaurant', 'Café', 'Grocery'];
export const locations = ['Restaurant counter', 'Café menu board', 'Grocery produce aisle'];
const sources = [
  'LayoutDashboard',
  'Monitor',
  'Folder',
  'ListVideo',
  'CalendarDays',
  'BarChart3',
  'Settings',
];
export function paint(w, h, fn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  fn(ctx, w, h);
  return canvas;
}
const fonts = {};
export async function loadFonts() {
  const css = getComputedStyle(document.documentElement);
  await Promise.all(
    ['DM', 'Fraunces', 'Sora'].map((name) => {
      fonts[name] = css.getPropertyValue('--font-' + name.toLowerCase()).trim() || 'sans-serif';
      return document.fonts.load('600 20px ' + fonts[name]);
    }),
  );
}
function tools(c) {
  function box(x, y, w, h, color, r = 0, border = '', width = 1.5) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    c.fillStyle = color;
    c.fill();
    if (border) {
      c.lineWidth = width;
      c.strokeStyle = border;
      c.stroke();
    }
  }
  function text(s, x, y, font, color, limit = 1200) {
    c.fillStyle = color;
    c.font = font.replace(/ (DM|Fraunces|Sora)$/, (_, name) => ' ' + fonts[name]);
    c.fillText(s, x, y, limit);
  }
  function dot(x, y, r, color) {
    box(x - r, y - r, 2 * r, 2 * r, color, r);
  }
  return { box, text, dot };
}
export function menu(media, id, num) {
  const [name, time, pic, title, bg] = catalog[id].slots[num];
  const copy = [
    [
      ['Breakfast', 'All morning'],
      ['Lunch', 'Specials'],
      ['Dinner', 'Menu'],
    ],
    [
      ['Café', 'Latte'],
      ['Lunch', 'Break'],
      ['Fresh', 'Pastries'],
    ],
    [
      ['Fresh', 'Oranges'],
      ['Berry', 'Season'],
      ['Weekend', 'Offers'],
    ],
  ][id][num];
  return paint(800, 450, (c) => {
    const { box, text } = tools(c);
    box(0, 0, 800, 450, bg);
    const p = media[pic],
      m = Math.min(p.width, p.height);
    c.drawImage(p, (p.width - m) / 2, (p.height - m) / 2, m, m, 321, 0, 479, 450);
    const fade = c.createLinearGradient(290, 0, 518, 0);
    fade.addColorStop(0.13, bg);
    fade.addColorStop(1, bg + '00');
    box(285, 0, 240, 450, fade);
    c.letterSpacing = '5px';
    text(['KITCHEN', 'COFFEE BAR', 'MARKET'][id], 48, 75, '700 27px DM', '#ffdc9e', 316);
    c.letterSpacing = '-3px';
    text(copy[0], 40, 194, '510 101px Fraunces', '#fff8ea', 358);
    text(copy[1], 40, 285, '510 101px Fraunces', '#fff8ea', 358);
    box(48, 325, 78, 4, '#ffeead');
    c.letterSpacing = '0px';
    text(time, 46, 395, '550 38px DM', '#ffe7ac');
  });
}
export function workspace(boards, media, selected, phase, updating = false, offline = false) {
  return paint(1650, 828, (c, w, h) => {
    const { box, text, dot } = tools(c);
    const ink = '#15382f',
      soft = '#65756d',
      white = '#ffffff',
      green = '#0d654c',
      line = '#dee3df';
    const font = (sz, weight = 550) => weight + ' ' + sz + 'px DM';
    box(0, 0, w, h, '#f7f9f7');
    box(0, 0, 299, h, '#133b31');
    c.fillStyle = '#9fe3b8';
    c.beginPath();
    c.moveTo(38, 54);
    c.lineTo(56, 54);
    c.lineTo(77, 83);
    c.lineTo(67, 97);
    c.fill();
    c.fillStyle = '#fffef1';
    c.beginPath();
    c.moveTo(58, 83);
    c.lineTo(79, 54);
    c.lineTo(98, 54);
    c.lineTo(67, 97);
    c.fill();
    c.letterSpacing = '-2px';
    text('Vizora', 108, 93, '700 52px Sora', white);
    c.letterSpacing = '0px';
    const side = ['Overview', 'Devices', 'Content', 'Playlists', 'Schedules', 'Analytics', 'Settings'];
    for (let i = 0; i < side.length; i++) {
      const y = 150 + 79 * i;
      if (i === (updating ? 4 : phase === 4 ? 5 : 0)) box(22, y, 255, 64, '#336453', 14);
      c.drawImage(media[sources[i]], 45, y + 15, 34, 34);
      text(side[i], 97, y + 43, font(29, 510), i === 0 ? white : '#d9e9e0');
    }
    dot(65, 758, 25, '#ebe8cc');
    text('JD', 49, 766, font(24, 700), ink);
    text('Jamie', 108, 767, font(28, 600), white);
    text(updating ? 'Schedules' : phase === 4 ? 'Analytics' : 'Overview', 356, 97, font(54, 710), ink);
    const success = phase === 4;
    box(1114, 48, 318, 58, '#e0f2e6', 29);
    dot(1146, 77, 9, offline ? '#af4a26' : '#179861');
    text(offline ? '2 screens online' : '3 screens online', 1170, 87, font(29, 650), green);
    c.drawImage(media.Bell, 1468, 55, 41, 41);
    dot(1566, 76, 32, '#e9e5d6');
    text('JD', 1547, 86, font(27, 690), ink);
    box(354, 151, 1247, 2, line);
    if (updating) {
      text('Restaurant counter', 355, 222, font(37, 690), ink);
      text('Local time', 1442, 222, font(28), soft);
      for (let i = 0; i < 3; i++) {
        const y = 259 + i * 131,
          slot = catalog[0].slots[i];
        box(
          355,
          y,
          1245,
          113,
          i === 1 ? '#e3f3e7' : white,
          18,
          i === 1 ? '#278362' : line,
          i === 1 ? 4 : 2,
        );
        c.save();
        c.beginPath();
        c.roundRect(378, y + 15, 150, 83, 8);
        c.clip();
        c.drawImage(boards[0][i], 378, y + 15, 150, 83);
        c.restore();
        text(slot[3], 559, y + 67, font(34, 650), ink);
        text(slot[1], 920, y + 67, font(32, 570), soft);
        dot(1350, y + 56, 9, i === 0 ? '#148659' : '#8eaa9c');
        text(
          i === 0 ? 'Playing' : i === 1 ? 'Up next' : 'Scheduled',
          1380,
          y + 67,
          font(30, 600),
          i === 1 ? green : soft,
        );
      }
      box(355, 675, 1245, 92, '#153f34', 15);
      c.drawImage(media.CalendarClock, 384, 698, 42, 42);
      text('Lunch menu scheduled', 450, 733, font(35, 645), white);
      text('11:00 am', 1415, 732, font(32, 560), '#eafad6');
      return;
    }
    if (success) {
      text('Recent playback', 355, 222, font(37, 690), ink);
      text('Sample activity', 1380, 222, font(28), soft);
      for (let i = 0; i < 3; i++) {
        const y = 259 + i * 131,
          slot = catalog[i].slots[selected[i]];
        box(355, y, 1245, 113, white, 18, line, 2);
        c.save();
        c.beginPath();
        c.roundRect(378, y + 15, 150, 83, 8);
        c.clip();
        c.drawImage(boards[i][selected[i]], 378, y + 15, 150, 83);
        c.restore();
        text(locations[i], 559, y + 51, font(31, 680), ink);
        text(slot[3], 559, y + 86, font(26, 490), soft);
        text(['Mon, 11:01 am', 'Mon, 3:01 pm', 'Wed, 8:01 am'][i], 1023, y + 67, font(28), soft);
        dot(1350, y + 56, 9, '#148659');
        text('Reported', 1380, y + 67, font(30, 600), green);
      }
      box(355, 675, 1245, 92, '#e1f3e4', 15);
      text('All three players reported playback', 388, 733, font(33, 600), green);
      return;
    }
    text('Your screens', 357, 223, font(36, 680), ink);
    text('All locations', 1388, 221, font(28, 570), soft);
    for (let i = 0; i < 3; i++) {
      const x = 355 + i * 423,
        slot = catalog[i].slots[selected[i]];
      const chosen = phase === i + 1;
      box(x, 259, 396, 363, white, 24, chosen ? '#28a171' : line, chosen ? 6 : 2.6);
      c.save();
      c.beginPath();
      c.roundRect(x + 13, 272, 370, 207, 13);
      c.clip();
      c.drawImage(boards[i][selected[i]], x + 13, 272, 370, 207);
      c.restore();
      text(rooms[i], x + 25, 537, font(37, 685), ink);
      text(offline && i === 1 ? 'Offline' : slot[3], x + 25, 585, font(29), soft);
      dot(x + 353, 524, 15, '#ddf7e7');
      dot(x + 353, 524, 9, offline && i === 1 ? '#b5532d' : '#119860');
    }
    box(354, 657, 1242, 114, success ? '#e3f3e6' : '#fff', 19, line, 2);
    box(380, 679, 70, 70, '#205a46', 15);
    c.drawImage(media[updating ? 'CalendarClock' : 'CheckCircle2'], 394, 693, 42, 42);
    const title = updating ? 'Schedule selected' : success ? 'Playback reported' : 'Screen activity';
    const info = offline
      ? 'Café offline   /   New playback unconfirmed'
      : updating
        ? 'Restaurant counter   /   Lunch starts at 11 am'
        : phase > 0 && phase < 4
          ? locations[phase - 1] + '   /   ' + catalog[phase - 1].slots[selected[phase - 1]][3]
          : 'All three players have checked in';
    text(title, 477, 709, font(31, 670), ink);
    text(info, 477, 747, font(27.5, 500), soft, 800);
    text('Demo data', 1420, 725, font(25), soft);
  });
}
