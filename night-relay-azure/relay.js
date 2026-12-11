import { createSound } from './audio.js';

const nodes = [
  { name: 'Antenna', x: .234, y: .453, color: '#6de6ff' },
  { name: 'Prism', x: .347, y: .615, color: '#eaa1ff' },
  { name: 'Clock', x: .498, y: .432, color: '#ffe3a2' },
  { name: 'Coil', x: .651, y: .594, color: '#b9ff98' },
  { name: 'Furnace', x: .772, y: .473, color: '#ff9d88' },
];

const board = document.querySelector('#board');
const canvas = document.querySelector('#scene');
const transcript = document.querySelector('#transcript');
const meter = document.querySelector('#meter');
const media = matchMedia('(prefers-reduced-motion: reduce)');
const sound = createSound();
const soundButton = document.querySelector('#sound');
const reset = document.querySelector('#reset');
const connections = new Map();
let source = null;
let signal = null;
let engine = null;
let frame = 0;
let inView = !document.hidden;
let enabled = false;
let soundPending = false;

const buttons = nodes.map((node, i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'station';
  button.setAttribute('aria-pressed', 'false');
  button.style.setProperty('--x', 100 * node.x);
  button.style.setProperty('--y', 100 * node.y);
  button.style.setProperty('--signal', node.color);
  const label = document.createElement('span');
  label.textContent = node.name;
  button.append(label);
  button.addEventListener('click', () => select(i));
  document.querySelector('#stations').append(button);
  return button;
});

function cancelSelection() {
  if (source !== null) buttons[source].setAttribute('aria-pressed', 'false');
  source = null;
}

function select(i) {
  if (source === null) {
    source = i;
    buttons[i].setAttribute('aria-pressed', 'true');
    transcript.textContent = `${nodes[i].name} is calling. Choose a destination.`;
    sound.pulse(i, .4);
  } else if (source === i) {
    cancelSelection();
    transcript.textContent = 'Call cancelled';
  } else {
    const from = source;
    const key = [from, i].sort().join('-');
    const known = connections.has(key);
    if (!known) connections.set(key, { key, from, to: i });
    signal = { key, from, to: i, started: performance.now(), heard: false };
    cancelSelection();
    meter.textContent = `${connections.size} / 10 routes`;
    transcript.textContent = connections.size === 10
      ? 'All routes connected. The night network is awake.'
      : `${nodes[from].name} → ${nodes[i].name} · ${known ? 'Signal repeated' : 'Route opened'}`;
    sound.pulse(from, .72);
  }
  requestDraw();
}

function requestDraw() {
  if (!frame && inView) frame = requestAnimationFrame(draw);
}

function draw(time) {
  frame = 0;
  if (!inView) return;
  let progress = 1;
  if (signal && !media.matches) {
    progress = Math.min(1, (time - signal.started) / 1000);
  }
  if (signal && progress >= 1 && !signal.heard) {
    signal.heard = true;
    sound.pulse(signal.to, .62);
  }
  engine?.draw(time, progress, source, signal, connections);
  if (!media.matches && engine?.ambient) requestDraw();
  else if (signal && !media.matches && progress < 1) requestDraw();
}

reset.hidden = false;
reset.addEventListener('click', () => {
  cancelSelection();
  connections.clear();
  signal = null;
  meter.textContent = '0 / 10 routes';
  transcript.textContent = 'Routes cleared';
  requestDraw();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && source !== null) {
    cancelSelection();
    transcript.textContent = 'Call cancelled';
    requestDraw();
  }
});

soundButton.hidden = !sound.supported;
soundButton.addEventListener('click', async () => {
  if (soundPending) return;
  soundPending = true;
  enabled = await sound.setEnabled(!enabled);
  soundPending = false;
  soundButton.setAttribute('aria-pressed', String(enabled));
  soundButton.textContent = enabled ? 'Sound on' : 'Sound off';
  if (enabled) sound.pulse(2, .45);
});

media.addEventListener('change', requestDraw);
document.addEventListener('visibilitychange', () => {
  inView = !document.hidden;
  if (inView) requestDraw();
  else {
    cancelAnimationFrame(frame);
    frame = 0;
  }
});

function points(from, to, width, height) {
  const a = nodes[from];
  const b = nodes[to];
  const x = a.x * width;
  const y = a.y * height;
  const endX = b.x * width;
  const endY = b.y * height;
  const bend = Math.abs(endX - x) * .13 + height * .062;
  const direction = (from + to) % 2 ? -1 : 1;
  return { x, y, cx: (x + endX) / 2, cy: (y + endY) / 2 + bend * direction, endX, endY };
}

function at(p, t) {
  const m = 1 - t;
  return {
    x: m * m * p.x + 2 * m * t * p.cx + t * t * p.endX,
    y: m * m * p.y + 2 * m * t * p.cy + t * t * p.endY,
  };
}

function makeFallback(target) {
  const context = target.getContext('2d');
  if (!context) return null;
  let w = 1;
  let h = 1;

  return {
    ambient: false,
    resize(width, height) {
      w = width;
      h = height;
      target.width = width;
      target.height = height;
    },
    draw(time, progress, selected, current, routes) {
      context.clearRect(0, 0, w, h);
      for (const route of routes.values()) {
        const path = points(route.from, route.to, w, h);
        context.beginPath();
        context.moveTo(path.x, path.y);
        context.quadraticCurveTo(path.cx, path.cy, path.endX, path.endY);
        context.globalAlpha = route.key === current?.key ? .65 : .30;
        context.strokeStyle = nodes[route.to].color;
        context.lineWidth = 2;
        context.stroke();
      }
      if (current && progress < 1) {
        const p = at(points(current.from, current.to, w, h), progress);
        context.globalAlpha = 1;
        context.fillStyle = nodes[current.to].color;
        context.beginPath();
        context.arc(p.x, p.y, 5, 0, 2 * Math.PI);
        context.fill();
      }
    },
  };
}

function makeScene(T, target) {
  const renderer = new T.WebGLRenderer({
    canvas: target, alpha: true, antialias: true, powerPreference: 'low-power',
  });
  renderer.setClearColor(0x050614, 0);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(0, 1, 0, -1, .1, 900);
  camera.position.z = 400;

  let w = 1;
  let h = 1;
  let lastTime = 0;
  const routes3d = new Map();
  const lampTextureCanvas = document.createElement('canvas');
  lampTextureCanvas.width = 64;
  lampTextureCanvas.height = 64;
  const lampContext = lampTextureCanvas.getContext('2d');
  const gradient = lampContext.createRadialGradient(32, 32, 2, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(255,255,255,.85)');
  gradient.addColorStop(.25, 'rgba(255,255,255,.31)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  lampContext.fillStyle = gradient;
  lampContext.fillRect(0, 0, 64, 64);
  const lampTexture = new T.CanvasTexture(lampTextureCanvas);
  function lamp(color) {
    return new T.Sprite(new T.SpriteMaterial({
      color, map: lampTexture, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    }));
  }

  const bounce = {
    relayLight: { value: new T.Color() },
    relayPosition: { value: new T.Vector2(.5, .5) },
    relayGain: { value: 0 },
  };
  const artwork = new T.Mesh(new T.PlaneGeometry(1, 1));
  artwork.visible = false;
  scene.add(artwork);
  new T.TextureLoader().load('./assets/switchyard.webp', (texture) => {
    texture.colorSpace = T.SRGBColorSpace;
    artwork.material.dispose();
    artwork.material = new T.MeshBasicMaterial({ map: texture, toneMapped: false });
    artwork.material.onBeforeCompile = (program) => {
      Object.assign(program.uniforms, bounce);
      program.fragmentShader = program.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform vec3 relayLight;
          uniform vec2 relayPosition;
          uniform float relayGain;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec2 delta = (vMapUv - relayPosition) * vec2(1.3, 1.0);
          float falloff = exp(-dot(delta, delta) * 105.0) * relayGain;
          float surface = max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b);
          diffuseColor.rgb += relayLight * falloff * (0.038 + surface * 0.48);`);
    };
    artwork.visible = true;
    requestDraw();
  }, undefined, () => { artwork.visible = false; });

  const ring = new T.TorusGeometry(1, .026, 6, 42);
  const orbs = nodes.map((node) => {
    const group = new T.Group();
    const halo = lamp(node.color);
    const orbital = new T.Mesh(ring, new T.MeshBasicMaterial({
      color: node.color, transparent: true, opacity: .55, depthWrite: false, blending: T.AdditiveBlending,
    }));
    const satellite = new T.Mesh(new T.OctahedronGeometry(2.2), new T.MeshBasicMaterial({ color: node.color }));
    group.add(halo, orbital, satellite);
    scene.add(group);
    return { group, halo, orbital, satellite };
  });

  const head = new T.Mesh(new T.OctahedronGeometry(5.5), new T.MeshBasicMaterial({ color: 0xffffff }));
  const headGlow = lamp('#ffffff');
  head.add(headGlow);
  scene.add(head);
  const trail = Array.from({ length: 11 }, (_, i) => {
    const bead = lamp('#ffffff');
    bead.scale.setScalar(27 - i * 1.6);
    scene.add(bead);
    return bead;
  });

  const dustCoords = new Float32Array(75 * 3);
  const dust0 = Array.from({ length: 75 }, (_, i) => ({
    x: ((i * 337 + 11) % 977) / 977,
    y: ((i * 647 + 37) % 991) / 991,
    phase: ((i * 117) % 197) / 197,
  }));
  const dustGeometry = new T.BufferGeometry();
  dustGeometry.setAttribute('position', new T.BufferAttribute(dustCoords, 3));
  const dust = new T.Points(dustGeometry, new T.PointsMaterial({
    color: 0xa3a5ff, transparent: true, opacity: .46, size: 2.3, sizeAttenuation: false, depthWrite: false,
  }));
  dust.frustumCulled = false;
  scene.add(dust);

  function growRoute(route) {
    const p = points(route.from, route.to, w, h);
    const curve = new T.QuadraticBezierCurve3(
      new T.Vector3(p.x, -p.y, 4),
      new T.Vector3(p.cx, -p.cy, 18),
      new T.Vector3(p.endX, -p.endY, 4),
    );
    const geometry = new T.TubeGeometry(curve, 48, 1.28, 6, false);
    const glow = new T.Mesh(geometry, new T.MeshBasicMaterial({
      color: nodes[route.to].color, opacity: .34, transparent: true, depthWrite: false,
      blending: T.AdditiveBlending,
    }));
    scene.add(glow);
    routes3d.set(route.key, glow);
    return glow;
  }

  function clearRoute(key, mesh) {
    mesh.geometry.dispose();
    mesh.material.dispose();
    scene.remove(mesh);
    routes3d.delete(key);
  }

  return {
    ambient: true,
    resize(width, height) {
      w = width;
      h = height;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5, Math.sqrt(1_600_000 / (w * h))));
      renderer.setSize(w, h, false);
      camera.right = w;
      camera.bottom = -h;
      camera.updateProjectionMatrix();
      artwork.scale.set(w, h, 1);
      artwork.position.set(w / 2, -h / 2, -2);
      for (const [key, mesh] of routes3d) clearRoute(key, mesh);
    },
    draw(time, progress, selected, current, routes) {
      if (!media.matches && time - lastTime < 25) return;
      lastTime = time;
      const t = media.matches ? 0 : time * .001;
      for (const [key, mesh] of routes3d) if (!routes.has(key)) clearRoute(key, mesh);
      for (const route of routes.values()) {
        const mesh = routes3d.get(route.key) ?? growRoute(route);
        mesh.material.opacity = route.key === current?.key ? .55 : .29;
      }
      orbs.forEach(({ group, halo, orbital, satellite }, i) => {
        const node = nodes[i];
        const alive = i === selected || (i === current?.to && progress >= 1);
        const angle = t * .9 + i * 2.4;
        const scale = Math.max(14, w * .012);
        group.position.set(node.x * w, -node.y * h, 22);
        halo.scale.setScalar(scale * (alive ? 6.8 : 4.5));
        halo.material.opacity = (alive ? .95 : .49) + .09 * Math.sin(t * 2 + i);
        orbital.scale.setScalar(scale);
        orbital.rotation.set(.74, Math.sin(angle) * .52, i * .44);
        satellite.position.set(Math.cos(angle) * scale, Math.sin(angle) * scale * .57, 4);
      });
      for (const [i, d] of dust0.entries()) {
        dustCoords[i * 3] = w * d.x + Math.sin(t * .38 + d.phase * 6) * 19;
        dustCoords[i * 3 + 1] = -h * ((d.y - t * .009 + 100) % 1);
        dustCoords[i * 3 + 2] = 6 + d.phase * 9;
      }
      dustGeometry.attributes.position.needsUpdate = true;
      head.visible = Boolean(current && progress < 1);
      const traveling = head.visible ? at(points(current.from, current.to, w, h), progress) : null;
      const lit = selected ?? current?.to;
      if (lit !== undefined && lit !== null) {
        bounce.relayLight.value.set(nodes[lit].color);
        bounce.relayPosition.value.set(
          traveling ? traveling.x / w : nodes[lit].x,
          1 - (traveling ? traveling.y / h : nodes[lit].y),
        );
        bounce.relayGain.value = traveling ? 1.8 : 1.0;
      } else {
        bounce.relayGain.value = 0;
      }
      trail.forEach((bead, index) => {
        bead.visible = head.visible && progress > index * .023;
        if (!bead.visible) return;
        const p = at(points(current.from, current.to, w, h), progress - index * .023);
        bead.position.set(p.x, -p.y, 22);
        bead.material.color.set(nodes[current.to].color);
        bead.material.opacity = .88 - .062 * index;
      });
      if (head.visible) {
        head.position.set(traveling.x, -traveling.y, 25);
        head.rotation.set(t * 6, t * 5, t * 3);
        headGlow.scale.setScalar(90);
        headGlow.material.color.set(nodes[current.to].color);
      }
      renderer.render(scene, camera);
    },
  };
}

function resize() {
  const bounds = board.getBoundingClientRect();
  if (bounds.width && bounds.height) engine?.resize(Math.round(bounds.width), Math.round(bounds.height));
  requestDraw();
}

try {
  const T = await import('./vendor/three.module.min.js');
  engine = makeScene(T, canvas);
  canvas.dataset.renderer = 'three';
} catch {
  const replacement = document.createElement('canvas');
  replacement.setAttribute('aria-hidden', 'true');
  replacement.id = canvas.id;
  canvas.replaceWith(replacement);
  engine = makeFallback(replacement);
  replacement.dataset.renderer = 'canvas2d';
}
resize();
new ResizeObserver(resize).observe(board);
