import { makeCanvas, makeWebGL, parameters } from './sculpture.js';

const defaultSeed = 0xA6;
const bits = ['Diameter', 'Lobes', 'Fold', 'Twist', 'Width', 'Depth', 'Ribs', 'Ink'];
const stage = document.querySelector('#stage');
const originalCanvas = document.querySelector('#object');
const panel = document.querySelector('#switches');
const deck = document.querySelector('#deck');
const hex = document.querySelector('#hex');
const binary = document.querySelector('#binary');
const live = document.querySelector('#live');
const pauseButton = document.querySelector('#pause');
const copy = document.querySelector('#copy');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function readSeed() {
  const match = /^#([\da-f]{2})$/i.exec(location.hash);
  return match ? Number.parseInt(match[1], 16) : defaultSeed;
}

let seed = readSeed();
let current = parameters(seed);
let target = current.slice();
let rotation = -.29;
let lift = -.10;
let frame = 0;
let last = 0;
let engine;
let dragging;
let showMotion = !reduced.matches;
let reshaping = true;
let copyTimer;

const switches = bits.map((name, index) => {
  const bit = 7 - index;
  const button = document.createElement('button');
  button.className = 'bit';
  button.type = 'button';
  button.setAttribute('aria-label', `Bit ${bit}, ${name}`);
  const number = document.createElement('span');
  number.className = 'bit-number';
  number.textContent = bit;
  const label = document.createElement('span');
  label.textContent = name;
  const value = document.createElement('span');
  value.className = 'bit-value';
  value.setAttribute('aria-hidden', 'true');
  button.append(number, label, value);
  button.addEventListener('click', () => update(seed ^ (1 << bit)));
  panel.append(button);
  return { bit, button, value };
});

function seedHex(n) {
  return n.toString(16).toUpperCase().padStart(2, '0');
}

function update(next, record = true) {
  seed = next;
  const state = seedHex(seed);
  target = parameters(seed);
  if (record) history.replaceState(null, '', '#' + state);
  hex.value = '0x' + state;
  binary.value = seed.toString(2).padStart(8, '0');
  for (const { bit, button, value } of switches) {
    const on = Boolean(seed & (1 << bit));
    button.setAttribute('aria-pressed', String(on));
    value.textContent = on ? '1' : '0';
  }
  schedule();
}

function schedule() {
  if (!frame && !document.hidden && engine) frame = requestAnimationFrame(draw);
}

function draw(time) {
  frame = 0;
  const delta = Math.min((time - (last || time)) / 1000, .05);
  last = time;
  const blend = reduced.matches ? 1 : 1 - Math.exp(-delta * 10);
  let changing = false;
  for (let i = 0; i < current.length; i++) {
    const difference = target[i] - current[i];
    if (!difference) continue;
    reshaping = true;
    if (Math.abs(difference) > .004) {
      current[i] += difference * blend;
      changing = current[i] !== target[i] || changing;
    } else {
      current[i] = target[i];
    }
  }
  if (showMotion && !dragging) rotation += delta * .24;
  engine.draw(current, rotation, lift, reshaping);
  reshaping = false;
  if (changing || (showMotion && !dragging)) schedule();
  else last = 0;
}

function setMotion(enabled) {
  showMotion = enabled;
  pauseButton.textContent = showMotion ? 'Pause' : 'Rotate';
  pauseButton.setAttribute('aria-label', showMotion ? 'Pause rotation' : 'Start rotation');
  schedule();
}

function resize() {
  const rect = stage.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    engine.resize(Math.round(rect.width), Math.round(rect.height));
    schedule();
  }
}

document.querySelector('#shuffle').addEventListener('click', () => {
  const delta = 1 + Math.floor(Math.random() * 255);
  update((seed + delta) % 256);
});
pauseButton.addEventListener('click', () => setMotion(!showMotion));
reduced.addEventListener('change', () => setMotion(!reduced.matches));
document.addEventListener('visibilitychange', () => {
  last = 0;
  if (document.hidden) {
    cancelAnimationFrame(frame);
    frame = 0;
  } else schedule();
});
window.addEventListener('hashchange', () => update(readSeed(), false));

copy.addEventListener('click', async () => {
  const link = new URL(location.href);
  link.hash = seedHex(seed);
  try {
    await navigator.clipboard.writeText(link.href);
    copy.textContent = 'Copied';
    live.textContent = 'Link copied for seed ' + seedHex(seed);
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copy.textContent = 'Copy link'; }, 1400);
  } catch {
    history.replaceState(null, '', link.hash);
    live.textContent = 'Copy the URL from your address bar.';
    copy.textContent = 'Copy URL above';
  }
});

stage.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || dragging) return;
  dragging = { id: event.pointerId, x: event.clientX, y: event.clientY };
  stage.setPointerCapture(event.pointerId);
  stage.classList.add('dragging');
});

stage.addEventListener('pointermove', (event) => {
  if (!dragging || dragging.id !== event.pointerId) return;
  rotation += (event.clientX - dragging.x) * .012;
  lift = Math.min(1.3, Math.max(-1.3, lift + (event.clientY - dragging.y) * .009));
  dragging.x = event.clientX;
  dragging.y = event.clientY;
  schedule();
});

function release(event) {
  if (dragging?.id !== event.pointerId) return;
  dragging = undefined;
  stage.classList.remove('dragging');
  schedule();
}

for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(name, release);

stage.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: [-.16, 0], ArrowRight: [.16, 0], ArrowUp: [0, -.12], ArrowDown: [0, .12] }[event.key];
  if (!step) return;
  event.preventDefault();
  rotation += step[0];
  lift = Math.min(1.3, Math.max(-1.3, lift + step[1]));
  schedule();
});

panel.hidden = false;
deck.hidden = false;
stage.tabIndex = 0;
update(seed, false);
setMotion(showMotion);

try {
  const T = await import('./vendor/three.module.min.js');
  engine = makeWebGL(T, originalCanvas);
  stage.dataset.renderer = 'three';
} catch {
  const replacement = document.createElement('canvas');
  replacement.setAttribute('aria-hidden', 'true');
  replacement.id = originalCanvas.id;
  originalCanvas.replaceWith(replacement);
  engine = makeCanvas(replacement);
  if (engine) stage.dataset.renderer = 'canvas2d';
}
if (engine) {
  resize();
  new ResizeObserver(resize).observe(stage);
}
