import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { paint } from './art';
const pi = Math.PI;
let seed = 30;
const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
export function surface(image) {
  const m = new T.CanvasTexture(image);
  m.colorSpace = T.SRGBColorSpace;
  m.anisotropy = 6;
  return m;
}
const materials = new Map();
export function resetMaterials() {
  seed = 30;
  materials.clear();
}
function mat(k) {
  if (typeof k !== 'string') return k;
  if (!materials.has(k)) {
    const metal = ['#be9252', '#bcb4a5', '#513723'].includes(k);
    materials.set(
      k,
      new T.MeshStandardMaterial({
        color: k,
        metalness: metal ? 0.39 : 0.02,
        roughness: metal ? 0.36 : 0.72,
      }),
    );
  }
  return materials.get(k);
}
export function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  parent.add(g);
  g.position.set(x, y, z);
  return g;
}
export function mesh(p, geometry, m, x = 0, y = 0, z = 0) {
  const a = new T.Mesh(geometry, mat(m));
  a.position.set(x, y, z);
  p.add(a);
  return a;
}
export const box = (p, w, h, d, x, y, z, m, r = 0) =>
  mesh(p, r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d), m, x, y, z);
const drum = (p, r, t, h, x, y, z, m, n = 24) => mesh(p, new T.CylinderGeometry(r, t, h, n), m, x, y, z);
function ball(p, x, y, z, w, h, d, m) {
  const b = mesh(p, new T.SphereGeometry(1, 12, 9), m, x, y, z);
  b.scale.set(w, h, d);
  return b;
}
export const plane = (p, w, h, x, y, z, m) => mesh(p, new T.PlaneGeometry(w, h), m, x, y, z);
export function basic(map, options = {}) {
  return new T.MeshBasicMaterial({ map, ...options });
}
export function curvedSurface(parent, w, h, z, m, r) {
  const a = new T.Shape();
  a.moveTo(-w / 2 + r, -h / 2);
  a.lineTo(w / 2 - r, -h / 2);
  a.absarc(w / 2 - r, -h / 2 + r, r, -pi / 2, 0);
  a.lineTo(w / 2, h / 2 - r);
  a.absarc(w / 2 - r, h / 2 - r, r, 0, pi / 2);
  a.lineTo(-w / 2 + r, h / 2);
  a.absarc(-w / 2 + r, h / 2 - r, r, pi / 2, pi);
  a.lineTo(-w / 2, -h / 2 + r);
  a.absarc(-w / 2 + r, -h / 2 + r, r, pi, pi * 1.5);
  const geo = new T.ShapeGeometry(a, 8);
  const { uv, position: q } = geo.attributes;
  for (let k = 0; k < q.count; k++) uv.setXY(k, q.getX(k) / w + 0.5, q.getY(k) / h + 0.5);
  return mesh(parent, geo, m, 0, 0, z);
}
const feather = surface(
  paint(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 126);
    for (const [t, a] of [
      [0, 1],
      [0.33, 0.89],
      [0.61, 0.42],
      [0.85, 0.08],
      [1, 0],
    ])
      g.addColorStop(t, 'rgba(44,26,9,' + a + ')');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  }),
);
export function shade(p, w, h, x, y, z, opacity) {
  const b = plane(p, w, h, x, y, z, basic(feather, { transparent: true, depthWrite: false, opacity }));
  b.rotation.x = -pi / 2;
  return b;
}
const glow = new T.MeshBasicMaterial({ color: 0xffdd8e });
const wood = '#764322',
  brass = '#be9252',
  paper = '#fff2d3',
  pine = '#164636';
const lumber = surface(
  paint(512, 256, (c, w, h) => {
    c.fillStyle = '#b47742';
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 830; i++) {
      const y = rand() * h;
      c.strokeStyle = rand() > 0.5 ? '#683a1723' : '#fff1d926';
      c.lineWidth = 0.35 + rand() * 1.5;
      c.beginPath();
      c.moveTo(0, y);
      c.bezierCurveTo(118, y + rand() * 12 - 6, 287, y - rand() * 10, w, y + rand() * 6);
      c.stroke();
    }
  }),
);
const oak = new T.MeshStandardMaterial({ map: lumber });
function plant(p, x, y, z, k) {
  const g = group(p, x, y, z);
  g.scale.setScalar(k);
  const clay = k > 1.25 ? '#b46b42' : '#dcc791';
  drum(g, 0.183, 0.14, 0.352, 0, 0.174, 0, clay);
  drum(g, 0.192, 0.187, 0.049, 0, 0.344, 0, clay);
  drum(g, 0.17, 0.17, 0.012, 0, 0.369, 0, '#412817');
  shade(g, 0.8, 0.67, 0, 0.008, 0, 0.67);
  const tall = k > 1.25;
  const count = tall ? 13 : 21;
  for (let i = 0; i < count; i++) {
    const a = i * 2.399,
      spread = rand() * 0.5 + 0.36;
    const pivot = group(g, 0, 0.33, 0);
    pivot.rotation.set(0, a, (0.29 + (i / count) * 0.64) * (tall ? 0.66 : 1), 'YXZ');
    const h = (tall ? 0.79 : 0.43) * (1 - (0.58 * i) / count) + 0.1 * rand();
    drum(pivot, 0.005, 0.012, h, 0, h / 2, 0, '#667036', 6);
    for (let j = 0; j < (tall ? 8 : 3); j++) {
      const from = h * (1 - 0.085 * j);
      const b = group(pivot, 0, from, 0);
      b.rotation.y = j % 2 ? 1.47 : -1.47;
      b.rotation.z = (j ? 1 : 0.3) * spread + 0.14 * rand();
      const len = (0.22 + 0.205 * rand()) * (tall ? 0.72 : 1);
      const geo = new T.PlaneGeometry(1, 1, 4, 7),
        pos = geo.attributes.position;
      for (let r = 0; r < pos.count; r++) {
        const u = pos.getX(r) * 2,
          v = pos.getY(r) + 0.5;
        const w = len * (tall ? 0.248 : 0.207) * Math.sin(v * pi) ** 0.86;
        pos.setXYZ(
          r,
          u * w,
          len * (v - 0.13 * v * v),
          len * (0.065 * Math.abs(u) * Math.sin(v * pi) - 0.52 * v * v),
        );
      }
      geo.computeVertexNormals();
      const m = mat(
        ['#315e28', '#829437', '#476b26', '#254f21', '#568238', '#355723'][Math.floor(rand() * 6)],
      );
      m.side = T.DoubleSide;
      mesh(b, geo, m);
    }
  }
}
function pendant(g, x, z, k) {
  const y = 2.23;
  drum(g, 0.013, 0.013, 0.71, x, y + 0.38, z, '#302920');
  drum(g, 0.05, 0.05, 0.15, x, y + 0.08, z, brass);
  if (k === 1) {
    ball(g, x, y - 0.06, z, 0.133, 0.154, 0.133, glow);
    return;
  }
  drum(g, 0.064, 0.19, 0.145, x, y, z, pine);
  drum(g, 0.197, 0.198, 0.017, x, y - 0.077, z, brass);
  ball(g, x, y - 0.095, z, 0.092, 0.068, 0.092, glow);
}
function stool(p, x, z, k) {
  const g = group(p, x, 0.015, z);
  shade(g, 0.73, 0.61, 0, 0, 0, 0.44);
  for (const t of [-1, 1])
    for (const q of [-1, 1]) {
      const leg = drum(g, 0.018, 0.016, 0.548, t * 0.125, 0.276, q * 0.125, brass, 9);
      leg.rotation.z = 0.101 * t;
      leg.rotation.x = -0.101 * q;
    }
  mesh(g, new T.TorusGeometry(0.193, 0.014, 7, 24), brass, 0, 0.189, 0).rotation.x = pi / 2;
  drum(g, 0.215, 0.202, 0.041, 0, 0.55, 0, wood);
  drum(g, 0.216, 0.211, 0.077, 0, 0.602, 0, k ? '#63794a' : '#a94a27');
}
function counter(g, k) {
  box(g, 3.27, 0.81, 0.67, 0, 0.427, 0.27, k ? '#844c27' : pine, 0.055);
  for (let i = 0; i < 42; i++)
    box(g, 0.054, 0.74, 0.044, -1.553 + i * 0.0757, 0.434, 0.611, k ? oak : '#296652');
  box(g, 3.38, 0.104, 0.78, 0, 0.872, 0.277, k ? paper : oak, 0.036);
  box(g, 3.1, 0.025, 0.022, 0, 0.804, 0.645, glow);
  box(g, 3.1, 0.037, 0.031, 0, 0.089, 0.636, brass);
  shade(g, 5, 1.6, 0, 0.01, 0.36, 0.38);
  for (const x of [-0.82, 0, 0.82]) stool(g, x, 1.047, k);
  // Point of sale terminal
  box(g, 0.29, 0.02, 0.21, 0.77, 0.95, 0.39, '#382e26');
  drum(g, 0.032, 0.032, 0.145, 0.77, 1.014, 0.39, '#312d24');
  box(g, 0.408, 0.275, 0.045, 0.77, 1.16, 0.41, '#292a24', 0.015).rotation.x = -0.27;
  box(g, 0.371, 0.228, 0.009, 0.77, 1.17, 0.44, '#344540').rotation.x = -0.27;
  plant(g, 1.37, 0.94, 0.259, 0.49);
  if (!k) {
    for (let i = 0; i < 4; i++) {
      const x = -1.36 + i * 0.147;
      drum(g, 0.06, 0.055, 0.23, x, 1.045, 0.26, i % 2 ? '#6a4414' : '#433321');
      drum(g, 0.022, 0.038, 0.117, x, 1.21, 0.26, '#583514');
      drum(g, 0.059, 0.059, 0.083, x, 1.05, 0.26, paper);
      drum(g, 0.027, 0.027, 0.045, x, 1.26, 0.26, brass);
    }
    for (let j = 0; j < 5; j++) drum(g, 0.162, 0.124, 0.032, -0.44, 0.94 + j * 0.031, 0.27, paper);
  } else {
    const glass = new T.MeshStandardMaterial({
      color: '#daf6f7',
      transparent: true,
      opacity: 0.14,
      roughness: 0.16,
      depthWrite: false,
    });
    box(g, 1.155, 0.492, 0.51, -0.83, 1.169, 0.307, glass);
    for (const x of [-1.4, -0.26])
      for (const z of [0.06, 0.554]) box(g, 0.019, 0.502, 0.019, x, 1.17, z, brass);
    for (const j of [0, 1, 2]) {
      box(g, 1.193, 0.022, 0.535, -0.83, 0.95 + j * 0.23, 0.304, j === 2 ? brass : oak);
      if (j < 2)
        for (let i = 0; i < 5; i++) {
          const x = -1.276 + i * 0.223;
          ball(g, x, 1.038 + 0.228 * j, 0.352, 0.112, 0.075, 0.134, i % 2 ? '#e8a04d' : '#ca6724');
          ball(g, x, 1.049 + 0.228 * j, 0.35, 0.047, 0.079, 0.132, '#f3bc62');
        }
    }
    for (let i = 0; i < 4; i++) drum(g, 0.081, 0.065, 0.085, 0.035, 0.976 + i * 0.063, 0.33, paper);
  }
}
function produce(g) {
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.847;
    box(g, 0.82, 0.654, 0.98, x, 0.36, 0.412, oak, 0.022);
    for (let j = 0; j < 3; j++) box(g, 0.804, 0.153, 0.05, x, 0.167 + j * 0.183, 0.91, oak);
    box(g, 0.81, 0.286, 0.044, x, 0.755, 0.899, wood);
    for (let j = 0; j < 2; j++) {
      const row = group(g, x, 0.712 + j * 0.241, 0.68 - j * 0.56);
      row.rotation.x = 0.21;
      box(row, 0.836, 0.08, 0.58, 0, 0.01, 0, oak);
      for (const t of [-1, 1]) {
        box(row, 0.834, 0.185, 0.035, 0, 0.103, t * 0.283, oak);
        box(row, 0.04, 0.22, 0.571, t * 0.393, 0.123, 0, oak);
      }
      for (let k = 0; k < 21; k++) {
        const col = [
          '#ed9d0b',
          '#8da831',
          '#c73514',
          '#f2c514',
          '#729630',
          '#d4521f',
          '#e6b52b',
          '#658e26',
        ][i + j * 4];
        const a = k < 12 ? (k % 4) * 0.184 - 0.27 : (k % 3) * 0.184 - 0.185;
        const b = k < 12 ? Math.floor(k / 4) * 0.163 - 0.165 : Math.floor((k - 12) / 3) * 0.142 - 0.143;
        const y = (k < 12 ? 0.172 : 0.295) + 0.02 * rand();
        ball(row, a, y, b, 0.096, 0.092, 0.098, col);
        if (k % 4 === 1) ball(row, a + 0.022, y + 0.083, b, 0.053, 0.022, 0.024, '#33562b');
      }
    }
    box(g, 0.4, 0.15, 0.03, x, 0.68, 1.006, '#2b3928');
    box(g, 0.26, 0.024, 0.007, x, 0.69, 1.027, paper);
  }
  shade(g, 5, 1.73, 0, 0.01, 0.45, 0.47);
}
function combine(g) {
  const parts = new Map();
  g.updateWorldMatrix(true, true);
  const inv = g.matrixWorld.clone().invert();
  g.traverse((o) => {
    if (!o.isMesh) return;
    let geom = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    geom.applyMatrix4(new T.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const mat = o.material;
    if (!parts.has(mat)) parts.set(mat, []);
    parts.get(mat).push(geom);
    o.geometry.dispose();
  });
  g.clear();
  for (const [m, items] of parts) {
    const ob = mesh(g, mergeGeometries(items), m);
    ob.castShadow = !m.transparent && !m.isMeshBasicMaterial;
    ob.receiveShadow = ob.castShadow;
    for (const a of items) a.dispose();
  }
}
export function buildShop(parent, k, back, img) {
  const g = group(parent);
  box(g, 4.36, 0.19, 2.96, 0, -0.21, 0, '#ceb997', 0.09);
  box(g, 4.47, 0.207, 3.04, 0, -0.091, 0, '#fff3d9', 0.1);
  shade(g, 6.8, 5.1, 0.18, -0.34, 0.07, 0.38);
  shade(g, 5.81, 4.6, 0, -0.32, 0.04, 0.53);
  box(g, 4.086, 2.84, 0.235, 0, 1.422, -1.15, oak, 0.052);
  plane(g, 4, 2.78, 0, 1.41, -1.022, basic(surface(back)));
  for (const s of [-1, 1]) {
    box(g, 0.082, 2.827, 0.343, s * 2.002, 1.424, -1.016, oak);
    box(g, 0.059, 2.761, 0.135, s * 1.291, 1.407, -0.977, wood);
    for (let j = 0; j < 4; j++) box(g, 0.68, 0.036, 0.164, s * 1.642, 0.629 + j * 0.541, -0.961, oak);
  }
  box(g, 4.22, 0.182, 0.876, 0, k === 2 ? 3.024 : 2.891, -0.89, oak, 0.054);
  box(g, 4.063, 0.042, 0.04, 0, k === 2 ? 2.92 : 2.79, -0.5, glow);
  if (k === 2) {
    for (let i = 0; i < 17; i++) {
      const m = i % 2 ? '#fbefcd' : '#33734b',
        x = -1.985 + i * 0.248;
      box(g, 0.249, 0.08, 0.71, x, 3.074, -0.437, m).rotation.x = 0.409;
      box(g, 0.249, 0.124, 0.059, x, 2.877, -0.119, m);
      drum(g, 0.124, 0.124, 0.058, x, 2.813, -0.119, m).rotation.x = pi / 2;
    }
    produce(g);
  } else {
    for (const s of [-1, 1]) pendant(g, s * 1.652, -0.404, k);
    counter(g, k);
  }
  plant(g, -1.814, 0.027, 0.797, k === 1 ? 1.16 : 0.88);
  plant(g, 1.85, 0.022, 0.082, k === 0 ? 1.375 : 1.008);
  const y = k === 2 ? 1.871 : 1.958;
  box(g, 2.47, 1.435, 0.153, 0, y, -0.89, '#20201c', 0.052);
  box(g, 2.435, 1.392, 0.071, 0, y, -0.801, '#090f0e', 0.032);
  const screen = basic(img);
  plane(g, 2.358, 1.326, 0, y, -0.757, screen);
  combine(g);
  return screen;
}
