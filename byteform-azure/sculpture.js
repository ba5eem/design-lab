const TAU = 2 * Math.PI;
const SECTIONS = 312;
const LANES = 9;
const CLOCK = Math.PI / 180;

export function parameters(seed) {
  const on = (bit) => (seed >> bit) & 1;
  return [1.89 + .28 * on(7), on(6), .64 + .35 * on(5),
    1.35 + 1.0 * on(4), .65 + .42 * on(3), .80 + .50 * on(2),
    20 + 21 * on(1), .0 + 1 * on(0)];
}

function fillShape(target, values, sections, lanes) {
  const [radius, lobes, fold, twist, width, depth] = values;
  for (let i = 0; i <= sections; i++) {
    const u = i / sections;
    const t = u * TAU;
    const angle = 2 * t;
    const a0 = 3 * t;
    const a1 = 5 * t;
    const waveX = (1 - lobes) * Math.cos(a0) + lobes * Math.cos(a1);
    const waveY = (1 - lobes) * Math.sin(a0) + lobes * Math.sin(a1);
    const waveDX = -(1 - lobes) * 3 * Math.sin(a0) - lobes * 5 * Math.sin(a1);
    const waveDY = (1 - lobes) * 3 * Math.cos(a0) + lobes * 5 * Math.cos(a1);
    const rx = Math.cos(angle);
    const ry = Math.sin(angle);
    const bulge = radius + fold * waveX;
    const derivative = fold * waveDX;
    const tx = derivative * rx - 2 * bulge * ry;
    const ty = derivative * ry + 2 * bulge * rx;
    const tz = depth * waveDY;
    const length = Math.hypot(tx, ty, tz);
    const nx = tx / length;
    const ny = ty / length;
    const nz = tz / length;
    const radialDot = rx * nx + ry * ny;
    const sx = rx - radialDot * nx;
    const sy = ry - radialDot * ny;
    const sz = -radialDot * nz;
    const sideLength = Math.hypot(sx, sy, sz);
    const bx = (ny * sz - nz * sy) / sideLength;
    const by = (nz * sx - nx * sz) / sideLength;
    const bz = (nx * sy - ny * sx) / sideLength;
    const tilt = t * 2 + waveY * twist;
    const a = Math.cos(tilt) / sideLength;
    const b = Math.sin(tilt);
    const cx = bulge * rx;
    const cy = bulge * ry;
    const cz = depth * waveY;
    const widthBias = 1 + .17 * (waveX * .969 - waveY * .247);

    for (let j = 0; j <= lanes; j++) {
      const lane = j / lanes - .5;
      const l = lane * width * widthBias;
      const ridge = .14 * Math.cos(lane * Math.PI) * (waveY * .362 + waveX * .932);
      const offset = (i * (lanes + 1) + j) * 3;
      target[offset] = cx + (a * sx + b * bx) * l + nx * ridge;
      target[offset + 1] = cy + (a * sy + b * by) * l + ny * ridge;
      target[offset + 2] = cz + (a * sz + b * bz) * l + nz * ridge;
    }
  }
}

const vertexShader = `
varying vec2 vPattern;
varying vec3 vNormal;
varying vec3 vEye;

void main(){
  vec4 cameraPoint = modelViewMatrix * vec4(position, 1.0);
  vPattern = uv;
  vNormal = normalize(normalMatrix * normal);
  vEye = -cameraPoint.xyz;
  gl_Position = projectionMatrix * cameraPoint;
}
`;

const fragmentShader = `
varying vec2 vPattern;
varying vec3 vNormal;
varying vec3 vEye;
uniform float ribs;
uniform float polarity;

void main(){
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = normalize(vEye);
  vec3 key = normalize(vec3(-.5,.72,.62));
  vec3 fill = normalize(vec3(.75,-.25,.4));
  float shade = max(0.0,dot(key,n)) * .72 + max(0.0,dot(fill,n)) * .28;
  float gloss = pow(max(0.0,dot(n,normalize(key+v))),19.0);
  float rim = pow(1.0-abs(dot(n,v)),3.0);
  float ribbon = vPattern.y;
  float edge = min(ribbon, 1.0-ribbon);

  float repeat = sin(vPattern.x * ribs * 6.283185);
  float hatch = smoothstep(-.18 - fwidth(repeat), -.18 + fwidth(repeat), repeat);
  vec3 citron = vec3(.89,1.0,.18);
  vec3 flame = vec3(1.0,.31,.16);
  vec3 cream = vec3(1.0,.99,.76);
  vec3 ink = vec3(.11,.13,.025);
  vec3 body = mix(citron,flame,polarity);
  float span = smoothstep(.10,.13,ribbon) * (1.0-smoothstep(.83,.86,ribbon));
  vec3 color = mix(cream,body,span);
  float thread = smoothstep(.015,.025,edge) * (1.0-smoothstep(.042,.054,edge));
  color = mix(color,ink,thread * .92);
  color = mix(color,ink,(1.0-hatch) * span * .93);
  color *= .48 + .60 * shade;
  color += gloss * vec3(.46,.43,.27) + rim * vec3(.15,.20,.24);
  gl_FragColor = vec4(color,1.0);
}
`;

export function makeWebGL(T, canvas) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setClearColor(0x000000, 0);
  const world = new T.Scene();
  const camera = new T.PerspectiveCamera(34, 1, .1, 90);
  const geometry = new T.BufferGeometry();
  const positions = new Float32Array((SECTIONS + 1) * (LANES + 1) * 3);
  const uv = new Float32Array((SECTIONS + 1) * (LANES + 1) * 2);
  const indices = [];

  for (let s = 0; s <= SECTIONS; s++) {
    for (let r = 0; r <= LANES; r++) {
      const a = s * (LANES + 1) + r;
      uv[a * 2] = s / SECTIONS;
      uv[a * 2 + 1] = r / LANES;
      if (s === SECTIONS || r === LANES) continue;
      const b = a + LANES + 1;
      indices.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }

  geometry.setIndex(indices);
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  const material = new T.ShaderMaterial({
    uniforms: { ribs: { value: 41 }, polarity: { value: 0 } },
    vertexShader, fragmentShader, side: T.DoubleSide,
  });
  const object = new T.Mesh(geometry, material);
  object.frustumCulled = false;
  world.add(object);

  return {
    resize(w, h) {
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(1_400_000 / (w * h))));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.position.z = 12.9 * Math.max(1, 1 / camera.aspect);
      camera.updateProjectionMatrix();
    },
    draw(values, angle, lift, reshape) {
      if (reshape) {
        fillShape(positions, values, SECTIONS, LANES);
        geometry.attributes.position.needsUpdate = true;
        geometry.computeVertexNormals();
        material.uniforms.ribs.value = values[6];
        material.uniforms.polarity.value = values[7];
      }
      object.rotation.set(.29 + lift, angle, -21 * CLOCK, 'ZYX');
      renderer.render(world, camera);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}

export function makeCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const sections = 194;
  const lanes = 4;
  const data = new Float32Array((sections + 1) * (lanes + 1) * 3);
  const screen = new Float32Array(data.length);
  let w = 1;
  let h = 1;

  return {
    resize(width, height) {
      w = width;
      h = height;
      canvas.width = width;
      canvas.height = height;
    },
    draw(values, angle, lift, reshape) {
      if (reshape) fillShape(data, values, sections, lanes);
      const tilt = .29 + lift;
      const ay = Math.cos(angle);
      const by = Math.sin(angle);
      const ax = Math.cos(tilt);
      const bx = Math.sin(tilt);
      const az = Math.cos(-21 * CLOCK);
      const bz = Math.sin(-21 * CLOCK);
      const scale = Math.min(w, h) / 7.8;

      for (let i = 0; i < data.length; i += 3) {
        const x1 = data[i] * ay + data[i + 2] * by;
        const z1 = data[i + 2] * ay - data[i] * by;
        const y1 = data[i + 1] * ax - z1 * bx;
        const z2 = z1 * ax + data[i + 1] * bx;
        const p = scale * 12 / (12 - z2);
        screen[i] = w * .5 + (x1 * az - y1 * bz) * p;
        screen[i + 1] = h * .5 - (x1 * bz + y1 * az) * p;
        screen[i + 2] = z2;
      }

      const faces = [];
      for (let s = 0; s < sections; s++) {
        for (let j = 0; j < lanes; j++) {
          const a = (s * (lanes + 1) + j) * 3;
          const b = a + (lanes + 1) * 3;
          faces.push({a,b,edge: j === 0 || j === lanes - 1, light: Math.sin(s / sections * TAU * values[6]) > -.18, z: (screen[a+2]+screen[b+5]) / 2});
        }
      }
      faces.sort((a,b)=>a.z-b.z);
      ctx.clearRect(0, 0, w, h);
      for (const {a,b,edge,light,z} of faces) {
        ctx.beginPath();
        ctx.moveTo(screen[a],screen[a+1]);
        ctx.lineTo(screen[b],screen[b+1]);
        ctx.lineTo(screen[b+3],screen[b+4]);
        ctx.lineTo(screen[a+3],screen[a+4]);
        ctx.closePath();
        ctx.fillStyle = edge ? '#f0efba' : light ? (values[7] > .5 ? '#ff6f48' : '#d9ea3b') : '#23250a';
        ctx.globalAlpha = .84 + .06 * Math.sin(z);
        ctx.fill();
        ctx.strokeStyle = ctx.fillStyle;
        ctx.lineWidth = .55;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
  };
}
