import * as T from 'three';
import { catalog } from './catalog';
import { menu, workspace, paint, loadFonts } from './art';
import {
  resetMaterials,
  group,
  box,
  mesh,
  surface,
  basic,
  curvedSurface,
  buildShop,
  shade,
} from './models';
const V = (...args) => new T.Vector3(...args);
const clamp = (x) => Math.max(0, Math.min(1, x));
const mix = T.MathUtils.lerp;
export async function stage(canvas, images, signal) {
  const pics = {};
  await Promise.all([
    ...Object.entries(images)
      .filter(([k]) => !k.startsWith('room'))
      .map(async ([k, v]) => {
        const im = new Image();
        im.src = v;
        await im.decode();
        pics[k] = im;
      }),
    loadFonts(),
  ]);

  if (signal.aborted) return;
  resetMaterials();

  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  if (!gl) throw Error('3D is unavailable');
  const renderer = new T.WebGLRenderer({ canvas, context: gl, antialias: true, alpha: true });
  const camera = new T.OrthographicCamera(-8, 8, 5.74, -5.74, 0.1, 112),
    world = new T.Scene();
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  world.add(new T.HemisphereLight(0xfff9ec, 0x946b42, 1.37));
  for (const [x, y, z, col, power] of [
    [-5, 8, 4, 0xfff9ea, 2.12],
    [3, 5, -6, 0xffdcc1, 1.72],
    [6, 2, 5, 0xf2fffc, 0.67],
  ]) {
    const l = new T.DirectionalLight(col, power);
    l.position.set(x, y, z).multiplyScalar(3);
    world.add(l);
    if (x === -5) {
      l.castShadow = true;
      l.shadow.mapSize.set(2048, 2048);
      Object.assign(l.shadow.camera, { left: -10, right: 10, bottom: -7, top: 7, near: 1, far: 65 });
      l.shadow.camera.updateProjectionMatrix();
      l.shadow.normalBias = 0.014;
      l.shadow.bias = -0.00045;
    }
  }
  const posters = catalog.map((c, j) => c.slots.map((_, m) => menu(pics, j, m)));
  const maps = posters.map((a) => a.map((p) => surface(p)));
  const dash = group(world, 0.16, 2.39, -1.93);
  const diag = basic(null);
  box(dash, 10.36, 5.29, 0.15, 0, 0, -0.097, '#849183', 0.073);
  box(dash, 10.36, 5.24, 0.129, 0, 0, -0.028, '#fffdf4', 0.061);
  curvedSurface(dash, 10.23, 5.132, 0.043, diag, 0.119);
  const dark = surface(
    paint(1024, 640, (c, w, h) => {
      c.filter = 'blur(32px)';
      c.fillStyle = '#745e4157';
      c.fillRect(77, 80, w - 154, h - 160);
    }),
  );
  const sh = curvedSurface(
    dash,
    12.07,
    6.99,
    -0.24,
    basic(dark, { transparent: true, depthWrite: false }),
    0.3,
  );
  sh.position.x = 0.17;
  sh.position.y = -0.23;
  const shops = [],
    links = [],
    points = [],
    screens = [];
  const sites = [
    [-5.0, -3.816, 0.49, 0.324],
    [0, -4.077, 3.52, -0.09],
    [5.08, -3.715, 0.46, -0.385],
  ];
  for (let i = 0; i < 3; i++) {
    const [x, y, z, yaw] = sites[i],
      s = group(world, x, y, z);
    s.rotation.y = yaw;
    shops.push(s);
    screens.push(buildShop(s, i, pics['wall' + i], maps[i][0]));
    const nodes = [
      V((i - 1) * 3.1, 0.17, -1.91),
      V((i - 1) * 3.17, -0.018, -1.9),
      V(x * 0.97, -0.09, z - 1.2),
      V(x, -1.94, z - 1.14),
    ];
    const path = new T.CatmullRomCurve3(nodes);
    const link = group(world);
    mesh(
      link,
      new T.TubeGeometry(path, 56, 0.018, 6, false),
      new T.MeshBasicMaterial({ color: 0x549573 }),
    );
    const point = group(link);
    mesh(point, new T.SphereGeometry(0.067, 18, 12), new T.MeshBasicMaterial({ color: 0x188452 }));
    mesh(
      point,
      new T.SphereGeometry(0.121, 18, 12),
      new T.MeshBasicMaterial({ color: 0x51c589, transparent: true, opacity: 0.215 }),
    );
    links.push(link);
    points.push({ point, path });
  }
  let key = '',
    pose = [0, 0, 0, 17.58, 0.264, -0.055],
    lookX = 0,
    lookY = 0;
  const cuts = screens.map((m, i) => {
    const prog = { value: 1 },
      previous = { value: m.map };
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { progress: prog, previous });
      shader.fragmentShader =
        'uniform sampler2D previous;uniform float progress;\n' +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          [
            '#include <map_fragment>',
            'float edge=progress*1.25-0.13;',
            'float d=edge-vMapUv.x;',
            'vec3 before=texture2D(previous,vMapUv).rgb;',
            'diffuseColor.rgb=mix(before,diffuseColor.rgb,smoothstep(-.058,.058,d));',
            'diffuseColor.rgb+=vec3(0.24,0.19,0.10)*exp(-abs(d)*45.);',
          ].join('\n'),
        );
    };
    return { prog, previous, start: -1 };
  });
  let lastW,
    lastH,
    from = [...pose],
    destination = '',
    travel = 0,
    shadowWait = 0;
  function draw({ dt, clock, view, slots, reduced, x, y, updating, offline }) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    if (w !== lastW || h !== lastH) {
      renderer.setPixelRatio(Math.min(2.5, Math.max(1.6, devicePixelRatio), 2160 / w));
      renderer.setSize(w, h, false);
      lastW = w;
      lastH = h;
    }
    const id = slots.join() + view + updating + offline;
    if (id !== key) {
      key = id;
      diag.map?.dispose();
      diag.map = surface(workspace(posters, pics, slots, view, updating, offline));
      diag.needsUpdate = true;
      screens.forEach((m, i) => {
        const next = maps[i][slots[i]];
        if (next !== m.map) {
          cuts[i].previous.value = m.map;
          cuts[i].start = clock;
          m.map = next;
        }
      });
    }
    for (const cut of cuts) cut.prog.value = reduced ? 1 : clamp((clock - cut.start) / 0.54);
    const t = clock;
    const f = reduced ? 1 : 1 - Math.exp(-dt * 4.7);
    lookX = mix(lookX, x, f);
    lookY = mix(lookY, y, f);
    const drift = Math.sin(t * 0.56);
    const site = sites[view - 1];
    const onDash = view === 4 || updating;
    const target = onDash
      ? [0.16, 2.39, -1.93, 11.65, 0.175, 0.148]
      : site
        ? [site[0], site[1] + 1.395, site[2], 6.02, 0.155, site[3] + 0.105]
        : [0, 0, 0, 17.58, 0.264, -0.055];
    if (destination !== target.join()) {
      destination = target.join();
      from = [...pose];
      travel = 0;
    }
    travel = reduced ? 1 : clamp(travel + dt * 0.933);
    const smooth = travel ** 3 * (travel * (travel * 6 - 15) + 10);
    pose = from.map((v, i) => mix(v, target[i], smooth));
    if (from[1] < -1 && target[1] < -1) pose[3] += 3 * Math.sin(smooth * Math.PI);
    if (from[1] > 1 && target[1] < -1) pose[3] += 6 * Math.sin(smooth * Math.PI);
    if (from[1] < -1 && target[1] > 1) pose[3] += 6 * Math.sin(smooth * Math.PI);
    const [a, b, z, width, tilt, pan] = pose;
    const focus = V(a, b, z);
    const az = pan + 0.065 * lookX + 0.041 * drift,
      el = tilt + lookY * 0.027 + 0.006 * Math.sin(t * 0.82);
    const cam = V(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    camera.position.copy(focus).addScaledVector(cam, 34);
    camera.lookAt(focus);
    camera.right = width * 0.5;
    camera.left = -camera.right;
    camera.top = (width * h) / (2 * w);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    dash.rotation.set(-0.169, 0.166 + 0.042 * drift, 0.026 + 0.006 * Math.cos(t * 0.65), 'YXZ');
    dash.position.y = 2.365 + 0.069 * drift + Math.max(0, -b) * 0.33;
    shops.forEach((room, i) => {
      const s = sites[i];
      const dx = s[0] - a;
      room.position.x =
        s[0] + Math.sign(dx) * clamp((Math.abs(dx) - 1) / 3) * clamp((-b - 0.1) / 2) * 2.93;
      room.position.y = s[1] + 0.033 * Math.sin(0.89 * t + i * 1.22) - Math.max(0, b) * 0.65;
      room.rotation.y = s[3] + 0.04 * Math.sin(0.49 * t + i);
      const { point, path } = points[i];
      links[i].visible = width > 12.5 && !onDash;
      point.visible = !(i === 1 && offline);
      point.position.copy(path.getPointAt((t * 0.53 + i * 0.327 + 0.19) % 1));
    });
    if (reduced || travel < 1 || shadowWait <= 0) {
      renderer.shadowMap.needsUpdate = true;
      shadowWait = 0.18;
    }
    shadowWait -= dt;
    renderer.render(world, camera);
  }
  draw.dispose = () => {
    const textures = new Set(maps.flat());
    world.traverse((obj) => {
      obj.geometry?.dispose();
      obj.shadow?.dispose();
      const material = obj.material;
      if (material?.map) textures.add(material.map);
      material?.dispose();
    });
    textures.forEach((texture) => texture.dispose());
    renderer.dispose();
    resetMaterials();
  };
  return draw;
}
