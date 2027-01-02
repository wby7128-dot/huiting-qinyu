import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* =====================================================================
   听见农场 · 3D 数字孪生鸡场大仓（夜景实拍风格）
   - 白墙 + 蓝色墙裙 + 低坡人字屋顶 + 百叶长窗透出暖光 + 山墙蓝门/雨棚/编号牌
   - 仓内 4 个正方形鸡栏（A/B/C/D）沿长度排布，一侧留通长过道直通山墙大门
   - 3D 鸡群（病鸡发红 + 脉冲红圈）、3 位 3D 农民（过道巡检 / 栏内核查 / 门口值守）
   - 远看：完整大仓 + 绿地 + 道路 + 料塔 + 星空；拉近：屋顶与墙体自动渐隐看仓内
   ===================================================================== */

const mount = document.getElementById('barn3dMount');

if (mount) {
  // ---------------- 基础尺寸（2×2 四个正方形鸡栏 + 中央通长主过道：左 A/B | 中央过道 | 右 C/D） ----------------
  const S = 7.2;          // 正方形鸡栏边长
  const GAP = 1.2;        // 同侧前后鸡栏间距
  const AISLE = 3.2;      // 中央通长主过道宽度（居中 z = 0）
  const M = 0.8;          // 栏与外墙边距
  const BARN_L = 2 * S + GAP + 2 * M;               // 17.2（沿过道方向）
  const BARN_W = 2 * S + AISLE + 2 * M;             // 19.2（左右两侧各一列正方形栏）
  const WALL_H = 3.2;
  const RIDGE = 2.2;                                // 屋脊抬高（低坡人字屋面）
  const AISLE_Z = 0;                                // 中央过道居中 z = 0
  const LEFT_Z = -(AISLE / 2 + S / 2);              // 左侧列中心 z（A区 / B区）
  const RIGHT_Z = +(AISLE / 2 + S / 2);             // 右侧列中心 z（C区 / D区）
  const FAR_X = +(S / 2 + GAP / 2);                 // 靠里侧行中心 x（A区 / C区）
  const NEAR_X = -(S / 2 + GAP / 2);                // 靠门侧行中心 x（B区 / D区）

  const ZONES = [
    { name: 'A区', color: 0x34d399, css: '#34d399', sick: 0,  total: 30, x: FAR_X,  z: LEFT_Z  },
    { name: 'B区', color: 0x38bdf8, css: '#38bdf8', sick: 2,  total: 30, x: NEAR_X, z: LEFT_Z  },
    { name: 'C区', color: 0xfbbf24, css: '#fbbf24', sick: 6,  total: 30, x: FAR_X,  z: RIGHT_Z },
    { name: 'D区', color: 0xf87171, css: '#f87171', sick: 10, total: 30, x: NEAR_X, z: RIGHT_Z }
  ];

  // ---------------- 场景 / 相机 / 渲染器 ----------------
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0d1d40, 70, 210);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.3, 500);
  camera.position.set(-28, 15, 22);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  mount.innerHTML = '';
  mount.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 4;
  controls.maxDistance = 150;
  controls.target.set(0, 2, 0);

  function resize() {
    const w = mount.clientWidth || window.innerWidth;
    const h = mount.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }
  resize();
  window.addEventListener('resize', resize);

  // ---------------- 小工具 ----------------
  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  const fadeMats = []; // 随镜头距离渐隐的外壳材质
  function fadeable(mat, base = mat.opacity ?? 1) {
    mat.transparent = true;
    mat.userData.baseOpacity = base;
    fadeMats.push(mat);
    return mat;
  }

  // ---------------- 夜空 + 星星 ----------------
  const skyTex = canvasTex(4, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#040a1f');
    gr.addColorStop(0.45, '#0b1c4a');
    gr.addColorStop(0.5, '#15306a');
    gr.addColorStop(1, '#0a1530');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(300, 32, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false, depthWrite: false })
  );
  scene.add(sky);

  const starPos = [];
  for (let i = 0; i < 900; i++) {
    const th = Math.random() * Math.PI * 2;
    const ph = Math.random() * Math.PI * 0.42;
    const r = 280;
    starPos.push(r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph) + 10, r * Math.sin(ph) * Math.sin(th));
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xdbe7ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }));
  scene.add(stars);

  // ---------------- 光照（月光 + 天光 + 仓内暖光 + 墙灯） ----------------
  scene.add(new THREE.HemisphereLight(0x7b93d6, 0x16261a, 0.75));
  const moon = new THREE.DirectionalLight(0xc3d4ff, 0.9);
  moon.position.set(-35, 45, 30);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  Object.assign(moon.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 140 });
  moon.shadow.bias = -0.0005;
  scene.add(moon);

  // ---------------- 地面：草地 / 混凝土散水 / 湿润道路 ----------------
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.MeshStandardMaterial({ color: 0x1f4a24, roughness: 0.95 }));
  grass.rotation.x = -Math.PI / 2;
  grass.receiveShadow = true;
  scene.add(grass);

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x9aa4af, roughness: 0.55, metalness: 0.05 });
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x7b8592, roughness: 0.28, metalness: 0.18 });
  function groundPlane(w, d, x, z, mat, y = 0.02) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  }
  groundPlane(BARN_L + 3, BARN_W + 3, 0, 0, concreteMat);                                  // 散水
  const roadFrontZ = BARN_W / 2 + 1.5 + 2 + 3;
  groundPlane(BARN_L + 60, 6, 6, roadFrontZ, roadMat, 0.03);                               // 前方主路
  const roadSideX = -BARN_L / 2 - 1.5 - 2 - 3;
  groundPlane(6, 60, roadSideX, -12 + roadFrontZ / 2, roadMat, 0.031);                     // 山墙侧道路
  groundPlane(2.2, 2.4, -BARN_L / 2 - 2.6, AISLE_Z, concreteMat, 0.025);                   // 门前小路

  // 路沿石
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xc7ced6, roughness: 0.7 });
  [roadFrontZ - 3.05, roadFrontZ + 3.05].forEach((cz) => {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(BARN_L + 60, 0.12, 0.12), curbMat);
    curb.position.set(6, 0.06, cz);
    scene.add(curb);
  });

  // ---------------- 远处树林剪影 + 料塔 ----------------
  const treeDark = new THREE.MeshStandardMaterial({ color: 0x0f2a18, roughness: 1 });
  const treeMid = new THREE.MeshStandardMaterial({ color: 0x163a22, roughness: 1 });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2d2118 });
  const coneGeo = new THREE.ConeGeometry(1, 1, 8);
  const trunkGeo = new THREE.CylinderGeometry(0.15, 0.22, 1, 6);
  function tree(x, z, s) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, trunkMat); trunk.scale.set(s, 1.6 * s, s); trunk.position.y = 0.8 * s;
    const c1 = new THREE.Mesh(coneGeo, treeDark); c1.scale.set(1.8 * s, 3.2 * s, 1.8 * s); c1.position.y = 2.8 * s;
    const c2 = new THREE.Mesh(coneGeo, treeMid); c2.scale.set(1.3 * s, 2.6 * s, 1.3 * s); c2.position.y = 4.2 * s;
    c1.castShadow = c2.castShadow = true;
    g.add(trunk, c1, c2);
    g.position.set(x, 0, z);
    scene.add(g);
  }
  for (let i = 0; i < 70; i++) {
    const a = (i / 70) * Math.PI * 2 + Math.random() * 0.05;
    const r = 55 + Math.random() * 35;
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.8 - 8;
    if (z > 18 && Math.abs(x) < 60) continue; // 镜头前方留空
    tree(x, z, 1 + Math.random() * 0.9);
  }
  for (let i = 0; i < 18; i++) tree(-BARN_L / 2 - 14 - Math.random() * 10, -20 + i * 2.2, 0.9 + Math.random() * 0.4);

  const siloMat = new THREE.MeshStandardMaterial({ color: 0xb9c4cc, metalness: 0.6, roughness: 0.35 });
  function silo(x, z) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 5, 24), siloMat); body.position.y = 4.2;
    const top = new THREE.Mesh(new THREE.ConeGeometry(1.35, 1.2, 24), siloMat); top.position.y = 7.3;
    const hopper = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.4, 24), siloMat); hopper.rotation.x = Math.PI; hopper.position.y = 1.0;
    body.castShadow = top.castShadow = true;
    g.add(body, top, hopper);
    for (let k = 0; k < 4; k++) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.8, 0.12), siloMat);
      leg.position.set(Math.cos(k * Math.PI / 2 + 0.78) * 1.1, 0.9, Math.sin(k * Math.PI / 2 + 0.78) * 1.1);
      g.add(leg);
    }
    g.position.set(x, 0, z);
    scene.add(g);
  }
  silo(BARN_L / 2 + 4, -2.5);
  silo(BARN_L / 2 + 7.2, -2.5);

  // ---------------- 大仓外壳 ----------------
  const barn = new THREE.Group();
  scene.add(barn);

  const wallMat = fadeable(new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.25, metalness: 0.15, depthWrite: false }), 0.22);
  const skirtMat = fadeable(new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.45, depthWrite: false }), 0.42);
  const trimMat = fadeable(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4, metalness: 0.45 }), 0.72);
  const roofMat = fadeable(new THREE.MeshStandardMaterial({ color: 0x93c5fd, roughness: 0.2, metalness: 0.35, side: THREE.DoubleSide, depthWrite: false }), 0.20);
  const gableMat = fadeable(new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.25, side: THREE.DoubleSide, depthWrite: false }), 0.20);

  function box(w, h, d, mat, x, y, z, shadow = true) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = shadow; m.receiveShadow = true;
    barn.add(m);
    return m;
  }

  // 四面墙
  const T = 0.2;
  box(BARN_L, WALL_H, T, wallMat, 0, WALL_H / 2, -BARN_W / 2);
  box(BARN_L, WALL_H, T, wallMat, 0, WALL_H / 2, BARN_W / 2);
  box(T, WALL_H, BARN_W, wallMat, -BARN_L / 2, WALL_H / 2, 0);
  box(T, WALL_H, BARN_W, wallMat, BARN_L / 2, WALL_H / 2, 0);
  // 蓝色墙裙
  const SK = 0.55;
  box(BARN_L + 0.06, SK, T + 0.06, skirtMat, 0, SK / 2, -BARN_W / 2, false);
  box(BARN_L + 0.06, SK, T + 0.06, skirtMat, 0, SK / 2, BARN_W / 2, false);
  box(T + 0.06, SK, BARN_W + 0.06, skirtMat, -BARN_L / 2, SK / 2, 0, false);
  box(T + 0.06, SK, BARN_W + 0.06, skirtMat, BARN_L / 2, SK / 2, 0, false);
  // 檐口深色压条
  box(BARN_L + 0.1, 0.14, T + 0.1, trimMat, 0, WALL_H - 0.07, -BARN_W / 2, false);
  box(BARN_L + 0.1, 0.14, T + 0.1, trimMat, 0, WALL_H - 0.07, BARN_W / 2, false);

  // 山墙三角
  const gShape = new THREE.Shape();
  gShape.moveTo(-BARN_W / 2, 0); gShape.lineTo(BARN_W / 2, 0); gShape.lineTo(0, RIDGE); gShape.closePath();
  const gGeo = new THREE.ShapeGeometry(gShape);
  [-BARN_L / 2, BARN_L / 2].forEach((gx) => {
    const g = new THREE.Mesh(gGeo, gableMat);
    g.rotation.y = Math.PI / 2;
    g.position.set(gx, WALL_H, 0);
    barn.add(g);
  });

  // 低坡人字屋面（带挑檐）
  const OH = 0.55;
  const k = RIDGE / (BARN_W / 2);
  const half = BARN_W / 2 + OH;
  const slopeLen = Math.hypot(half, half * k);
  const roofCY = WALL_H + RIDGE - (k * half) / 2;
  const ang = Math.atan(k);
  const roofBack = box(BARN_L + OH * 2, 0.08, slopeLen, roofMat, 0, roofCY, -half / 2);
  roofBack.rotation.x = -ang;
  const roofFront = box(BARN_L + OH * 2, 0.08, slopeLen, roofMat, 0, roofCY, half / 2);
  roofFront.rotation.x = ang;
  box(BARN_L + OH * 2, 0.12, 0.22, trimMat, 0, WALL_H + RIDGE + 0.04, 0, false); // 屋脊盖板
  // 山墙封檐板（沿屋面斜边）
  [-1, 1].forEach((side) => {
    [-1, 1].forEach((zs) => {
      const fascia = box(0.08, 0.22, slopeLen, trimMat, side * (BARN_L / 2 + OH), roofCY - 0.06, zs * half / 2, false);
      fascia.rotation.x = zs * ang;
    });
  });

  // ---------------- 百叶长窗（暖光透出） ----------------
  const winTex = canvasTex(256, 96, (g, w, h) => {
    g.fillStyle = '#1f2630'; g.fillRect(0, 0, w, h);
    for (let y = 6; y < 58; y += 6) {
      g.fillStyle = '#a3adb8'; g.fillRect(4, y, w - 8, 3);
      g.fillStyle = '#4b5563'; g.fillRect(4, y + 3, w - 8, 3);
    }
    const gr = g.createLinearGradient(0, 58, 0, h);
    gr.addColorStop(0, '#ffe2a8'); gr.addColorStop(1, '#e08a35');
    g.fillStyle = gr; g.fillRect(4, 58, w - 8, h - 62);
    g.fillStyle = 'rgba(110,60,20,0.55)';
    for (let i = 0; i < 26; i++) {
      g.beginPath();
      g.ellipse(10 + Math.random() * (w - 20), 80 + Math.random() * 8, 5, 3, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = '#d7dde3'; g.lineWidth = 5; g.strokeRect(2, 2, w - 4, h - 4);
    g.fillStyle = '#d7dde3';
    [w / 3, (2 * w) / 3].forEach((x) => g.fillRect(x - 2, 0, 4, h));
  });
  const winMat = fadeable(new THREE.MeshBasicMaterial({ map: winTex, side: THREE.DoubleSide, depthWrite: false }), 0.32);
  const winGeo = new THREE.PlaneGeometry(2.5, 0.92);
  function addWindow(x, y, z, rotY) {
    const m = new THREE.Mesh(winGeo, winMat);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    barn.add(m);
  }
  for (let x = -BARN_L / 2 + 1.7; x < BARN_L / 2 - 1.2; x += 3.05) {
    addWindow(x, 1.6, BARN_W / 2 + T / 2 + 0.02, 0);
    addWindow(x, 1.6, -BARN_W / 2 - T / 2 - 0.02, Math.PI);
  }
  addWindow(-BARN_L / 2 - T / 2 - 0.02, 1.6, -1.6, -Math.PI / 2); // 山墙门旁小窗

  // ---------------- 山墙大门 + 雨棚 + 门灯 + 编号牌 ----------------
  const doorTex = canvasTex(128, 170, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h);
    gr.addColorStop(0, '#2b4fb8'); gr.addColorStop(1, '#173178');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#9fb6ea'; g.lineWidth = 3;
    g.strokeRect(6, 6, w / 2 - 9, h - 12); g.strokeRect(w / 2 + 3, 6, w / 2 - 9, h - 12);
    g.fillStyle = '#dbe4f5'; g.fillRect(w / 2 - 10, h / 2, 5, 16); g.fillRect(w / 2 + 5, h / 2, 5, 16);
  });
  const doorMat = fadeable(new THREE.MeshStandardMaterial({ map: doorTex, roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide, depthWrite: false }), 0.45);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.4), doorMat);
  door.rotation.y = -Math.PI / 2;
  door.position.set(-BARN_L / 2 - T / 2 - 0.03, 1.2, AISLE_Z);
  barn.add(door);
  box(0.9, 0.1, 2.5, trimMat, -BARN_L / 2 - 0.5, 2.62, AISLE_Z, true);
  const doorLamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.5), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  doorLamp.position.set(-BARN_L / 2 - 0.55, 2.55, AISLE_Z);
  barn.add(doorLamp);
  const doorLight = new THREE.PointLight(0xfff1d6, 22, 9, 2);
  doorLight.position.set(-BARN_L / 2 - 0.9, 2.4, AISLE_Z);
  scene.add(doorLight);

  const signTex = canvasTex(128, 128, (g) => {
    g.fillStyle = '#1e2f7a'; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.stroke();
    g.fillStyle = '#ffffff'; g.font = 'bold 56px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('03', 64, 68);
  });
  const sign = new THREE.Mesh(new THREE.CircleGeometry(0.42, 32), fadeable(new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })));
  sign.rotation.y = -Math.PI / 2;
  sign.position.set(-BARN_L / 2 - T / 2 - 0.04, WALL_H + 0.85, 0);
  barn.add(sign);

  // ---------------- 墙灯 + 墙面光斑 ----------------
  const splashTex = canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, 8, 2, w / 2, 30, h * 0.9);
    gr.addColorStop(0, 'rgba(255,255,255,0.85)');
    gr.addColorStop(0.35, 'rgba(230,238,255,0.35)');
    gr.addColorStop(1, 'rgba(230,238,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const splashMat = fadeable(new THREE.MeshBasicMaterial({ map: splashTex, blending: THREE.AdditiveBlending, depthWrite: false }), 0.9);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let x = -BARN_L / 2 + 3; x < BARN_L / 2; x += 5) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.22), lampMat);
    lamp.position.set(x, WALL_H - 0.25, BARN_W / 2 + 0.22);
    barn.add(lamp);
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.0), splashMat);
    sp.position.set(x, WALL_H - 1.75, BARN_W / 2 + T / 2 + 0.04);
    barn.add(sp);
  }
  [-10, 0, 10].forEach((x) => {
    const pl = new THREE.PointLight(0xe8eeff, 26, 16, 2);
    pl.position.set(x, WALL_H - 0.2, BARN_W / 2 + 1.0);
    scene.add(pl);
  });

  // ---------------- 仓内：地面 / 主过道 / 四个正方形鸡栏 ----------------
  const floor = new THREE.Mesh(new THREE.BoxGeometry(BARN_L - T, 0.1, BARN_W - T), new THREE.MeshStandardMaterial({ color: 0x5f6771, roughness: 0.85 }));
  floor.position.y = 0.05;
  floor.receiveShadow = true;
  barn.add(floor);

  const aisle = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L - 0.6, AISLE), new THREE.MeshStandardMaterial({ color: 0xa7b0ba, roughness: 0.6 }));
  aisle.rotation.x = -Math.PI / 2;
  aisle.position.set(0, 0.111, AISLE_Z);
  aisle.receiveShadow = true;
  barn.add(aisle);
  // 过道黄色引导线
  const guide = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L - 1, 0.06), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  guide.rotation.x = -Math.PI / 2;
  guide.position.set(0, 0.115, AISLE_Z);
  barn.add(guide);

  const litterMat = new THREE.MeshStandardMaterial({ color: 0x9a7b52, roughness: 1 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.6, roughness: 0.35 });
  const postGeo = new THREE.BoxGeometry(0.07, 0.75, 0.07);
  const pads = [];
  const zoneLabels = [];

  function labelTex(z) {
    return canvasTex(320, 96, (g, w, h) => {
      g.fillStyle = 'rgba(8,18,14,0.88)';
      g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 18); g.fill();
      g.strokeStyle = z.css; g.lineWidth = 5; g.stroke();
      g.fillStyle = '#f3f9e9'; g.font = 'bold 40px "Microsoft YaHei"'; g.textBaseline = 'middle';
      g.fillText(z.name, 22, h / 2);
      g.fillStyle = z.css; g.font = 'bold 30px "Microsoft YaHei"';
      g.fillText(z.sick ? `病鸡 ${z.sick} 只` : '全部健康', 130, h / 2 + 2);
    });
  }

  ZONES.forEach((z, idx) => {
    // 垫料
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(S, S), litterMat);
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(z.x, 0.112, z.z);
    pad.receiveShadow = true;
    pad.userData.zoneId = idx;
    barn.add(pad);
    pads.push(pad);
    // 区域色彩叠层 + 边框
    const tint = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshBasicMaterial({ color: z.color, transparent: true, opacity: 0.13, depthWrite: false }));
    tint.rotation.x = -Math.PI / 2;
    tint.position.set(z.x, 0.115, z.z);
    barn.add(tint);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(S, S)), new THREE.LineBasicMaterial({ color: z.color }));
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(z.x, 0.12, z.z);
    barn.add(edge);

    // 围栏：立柱 + 两道横栏（顶栏用分区色）
    const topRailMat = new THREE.MeshStandardMaterial({ color: z.color, emissive: z.color, emissiveIntensity: 0.25, roughness: 0.4 });
    const h2 = S / 2;
    for (let p = -h2; p <= h2 + 0.01; p += S / 4) {
      [[p, -h2], [p, h2], [-h2, p], [h2, p]].forEach(([dx, dz]) => {
        const post = new THREE.Mesh(postGeo, railMat);
        post.position.set(z.x + dx, 0.48, z.z + dz);
        barn.add(post);
      });
    }
    [[S, 0.05, 0.05, 0, -h2], [S, 0.05, 0.05, 0, h2], [0.05, 0.05, S, -h2, 0], [0.05, 0.05, S, h2, 0]].forEach(([w, hh, d, dx, dz]) => {
      const low = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), railMat);
      low.position.set(z.x + dx, 0.45, z.z + dz);
      const top = new THREE.Mesh(new THREE.BoxGeometry(w, hh * 1.4, d * 1.4), topRailMat);
      top.position.set(z.x + dx, 0.84, z.z + dz);
      barn.add(low, top);
    });

    // 栏内料线 + 水线
    [-1.6, 1.6].forEach((dz, j) => {
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, S - 0.8, 8), railMat);
      line.rotation.z = Math.PI / 2;
      line.position.set(z.x, j ? 0.42 : 0.32, z.z + dz);
      barn.add(line);
      for (let f = -2.6; f <= 2.6; f += 1.3) {
        const pan = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.12, 0.08, 12), new THREE.MeshStandardMaterial({ color: j ? 0xdc2626 : 0xf59e0b }));
        pan.position.set(z.x + f, 0.16, z.z + dz);
        barn.add(pan);
      }
    });

    // 吊装声纹麦克风
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.2, 6), new THREE.MeshBasicMaterial({ color: 0xd7f45a }));
    wire.position.set(z.x, WALL_H + 0.2, z.z);
    const mic = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 14), new THREE.MeshStandardMaterial({ color: z.color, emissive: z.color, emissiveIntensity: 0.9 }));
    mic.position.set(z.x, WALL_H - 0.45, z.z);
    barn.add(wire, mic);

    // 仓内暖光
    const warm = new THREE.PointLight(0xffd59a, 14, 10, 2);
    warm.position.set(z.x, WALL_H - 0.3, z.z + 1);
    scene.add(warm);

    // 悬浮标签（拉近才显示）
    const lbl = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex(z), depthTest: false, transparent: true, opacity: 0 }));
    lbl.scale.set(3.3, 1, 1);
    lbl.position.set(z.x, 2.6, z.z);
    lbl.renderOrder = 10;
    barn.add(lbl);
    zoneLabels.push(lbl);
  });

  // ---------------- 3D 鸡群 ----------------
  const chickenGeo = {
    body: new THREE.SphereGeometry(0.2, 10, 8),
    head: new THREE.SphereGeometry(0.1, 8, 8),
    beak: new THREE.ConeGeometry(0.035, 0.1, 6),
    comb: new THREE.BoxGeometry(0.09, 0.06, 0.03),
    tail: new THREE.ConeGeometry(0.08, 0.16, 6),
    ring: new THREE.RingGeometry(0.26, 0.36, 20)
  };
  const healthyMat = new THREE.MeshStandardMaterial({ color: 0xf5f5f0, roughness: 0.7 });
  const sickMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xb91c1c, emissiveIntensity: 0.7, roughness: 0.5 });
  const combMat = new THREE.MeshStandardMaterial({ color: 0xdc2626 });
  const beakMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b });
  const chickens = [];

  function makeChicken(zone, sick) {
    const g = new THREE.Group();
    const mat = sick ? sickMat : healthyMat;
    const body = new THREE.Mesh(chickenGeo.body, mat); body.scale.set(1.3, 0.95, 0.9); body.position.y = 0.24; body.castShadow = true;
    const head = new THREE.Mesh(chickenGeo.head, mat); head.position.set(0.22, 0.4, 0);
    const beak = new THREE.Mesh(chickenGeo.beak, beakMat); beak.rotation.z = -Math.PI / 2; beak.position.set(0.33, 0.39, 0);
    const comb = new THREE.Mesh(chickenGeo.comb, combMat); comb.position.set(0.21, 0.51, 0);
    const tail = new THREE.Mesh(chickenGeo.tail, mat); tail.rotation.z = Math.PI * 0.35; tail.position.set(-0.27, 0.33, 0);
    g.add(body, head, beak, comb, tail);
    const lim = S / 2 - 0.45;
    const x = zone.x + (Math.random() * 2 - 1) * lim;
    const z = zone.z + (Math.random() * 2 - 1) * lim;
    g.position.set(x, 0.11, z);
    g.rotation.y = Math.random() * Math.PI * 2;
    if (sick) { g.rotation.z = 0.12; head.position.y = 0.33; }
    barn.add(g);
    let ring = null;
    if (sick) {
      ring = new THREE.Mesh(chickenGeo.ring, new THREE.MeshBasicMaterial({ color: 0xff4d4d, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.13, z);
      barn.add(ring);
    }
    chickens.push({
      g, ring, sick, zone, lim,
      tx: x, tz: z, wait: Math.random() * 3,
      phase: Math.random() * 10, speed: 0.35 + Math.random() * 0.3
    });
  }
  ZONES.forEach((z) => { for (let i = 0; i < z.total; i++) makeChicken(z, i < z.sick); });

  // ---------------- 3D 农民 ----------------
  const farmers = [];
  function makeFarmer(x, z, shirt, mode, extra = {}) {
    const f = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xe8b48c, roughness: 0.7 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x1f3b5c, roughness: 0.85 });
    const shirtM = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.75 });
    const boots = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6 });
    const hatM = new THREE.MeshStandardMaterial({ color: 0xd9ac62, roughness: 0.85 });

    const legs = [];
    [-0.12, 0.12].forEach((lx) => {
      const hip = new THREE.Group(); hip.position.set(lx, 0.86, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.085, 0.78, 8), pants); leg.position.y = -0.39; leg.castShadow = true;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.28), boots); boot.position.set(0, -0.8, 0.04);
      hip.add(leg, boot); f.add(hip); legs.push(hip);
    });
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.66, 12), shirtM); torso.position.y = 1.18; torso.castShadow = true;
    const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.205, 0.4, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xf97316, side: THREE.DoubleSide }));
    vest.position.y = 1.24;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.08, 8), skin); neck.position.y = 1.55;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 12), skin); head.position.y = 1.72; head.castShadow = true;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.03, 18), hatM); brim.position.y = 1.85;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.15, 14), hatM); crown.position.y = 1.93;
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.06), new THREE.MeshStandardMaterial({ color: 0xe0f2fe }));
    mask.position.set(0, 1.66, 0.15);
    f.add(torso, vest, neck, head, brim, crown, mask);

    const arms = [];
    [-0.29, 0.29].forEach((ax) => {
      const sh = new THREE.Group(); sh.position.set(ax, 1.45, 0);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.58, 8), shirtM); arm.position.y = -0.29;
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), skin); hand.position.y = -0.6;
      sh.add(arm, hand); f.add(sh); arms.push(sh);
    });
    if (mode !== 'walk') {
      arms.forEach((a) => { a.rotation.x = -0.9; });
      const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.02, 0.22), new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x38bdf8, emissiveIntensity: 0.9 }));
      tablet.position.set(0, 1.05, 0.42); tablet.rotation.x = -0.5;
      f.add(tablet);
    }
    f.position.set(x, 0.11, z);
    f.rotation.y = extra.rot || 0;
    scene.add(f);
    farmers.push({ f, legs, arms, mode, phase: Math.random() * 6, dir: 1, ...extra });
  }
  // 中央过道巡检员（沿中央主过道来回巡检）
  makeFarmer(-BARN_L / 2 + 2.2, AISLE_Z, 0x2563eb, 'walk', { minX: -BARN_L / 2 + 1.8, maxX: BARN_L / 2 - 1.8 });
  // D区核查员（站在病鸡旁）
  makeFarmer(ZONES[3].x - 1.2, ZONES[3].z - 0.8, 0x16a34a, 'inspect', { rot: 0.9 });
  // 门口值守员
  makeFarmer(-BARN_L / 2 - 2.6, AISLE_Z - 1.8, 0xb45309, 'idle', { rot: 1.2 });

  // ---------------- 镜头预设 / 交互 ----------------
  let camGoal = null;
  function flyTo(pos, target) { camGoal = { pos: new THREE.Vector3(...pos), target: new THREE.Vector3(...target) }; }
  const VIEWS = {
    '3d': [[-28, 15, 22], [0, 1.8, 0]],
    inside: [[-18, 22, 0.01], [0, 0.4, 0]],
    overview: [[-64, 46, 60], [0, 1, 0]]
  };
  function setActive(sel, el) { document.querySelectorAll(sel).forEach((b) => b.classList.toggle('active', b === el)); }

  function focusZone(idx) {
    const z = ZONES[idx];
    if (!z) return;
    flyTo([z.x - 3.5, 8.5, z.z + 9.5], [z.x, 0.4, z.z]);
    const btn = document.querySelector(`#barnZoneList .bz-item[data-zone="${idx}"]`);
    if (btn) setActive('#barnZoneList .bz-item', btn);
  }

  document.querySelectorAll('#barnViewToggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = VIEWS[btn.dataset.mode] || VIEWS['3d'];
      flyTo(v[0], v[1]);
      setActive('#barnViewToggle button', btn);
    });
  });
  document.querySelectorAll('#barnZoneList .bz-item').forEach((btn) => {
    btn.addEventListener('click', () => focusZone(Number(btn.dataset.zone || 0)));
  });

  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  let downAt = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 5) return;
    const r = renderer.domElement.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
    const hit = ray.intersectObjects(pads)[0];
    if (hit) focusZone(hit.object.userData.zoneId);
  });
  controls.addEventListener('start', () => { camGoal = null; });

  // ---------------- 动画循环 ----------------
  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    if (camGoal) {
      camera.position.lerp(camGoal.pos, 0.07);
      controls.target.lerp(camGoal.target, 0.07);
      if (camera.position.distanceTo(camGoal.pos) < 0.15) camGoal = null;
    }
    controls.update();

    // 全程保持透明玻璃大仓，拉近时屋顶进一步隐去方便无遮挡看仓内
    const dist = camera.position.distanceTo(controls.target);
    const fade = THREE.MathUtils.clamp((dist - 12) / 16, 0, 1);
    fadeMats.forEach((m) => {
      const isShell = m === roofMat || m === gableMat;
      const minScale = isShell ? 0.12 : 0.45;
      m.opacity = m.userData.baseOpacity * (minScale + (1 - minScale) * fade);
      m.depthWrite = false;
      m.visible = m.opacity > 0.01;
    });
    zoneLabels.forEach((l) => { l.material.opacity = 0.92; l.visible = true; });

    // 鸡群：健康鸡在栏内慢走啄食，病鸡蜷缩 + 红圈脉冲
    chickens.forEach((c) => {
      if (c.sick) {
        c.g.position.y = 0.11 + Math.sin(t * 1.5 + c.phase) * 0.008;
        const p = (t * 0.9 + c.phase) % 1;
        c.ring.scale.setScalar(0.8 + p * 1.1);
        c.ring.material.opacity = (1 - p) * 0.9;
        return;
      }
      const dx = c.tx - c.g.position.x, dz = c.tz - c.g.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.05) {
        const step = Math.min(d, c.speed * dt);
        c.g.position.x += (dx / d) * step;
        c.g.position.z += (dz / d) * step;
        c.g.rotation.y = Math.atan2(-dz, dx);
        c.g.position.y = 0.11 + Math.abs(Math.sin(t * 12 + c.phase)) * 0.03;
      } else {
        c.g.position.y = 0.11;
        c.g.children[1].position.y = 0.4 - Math.max(0, Math.sin(t * 5 + c.phase)) * 0.14; // 低头啄食
        c.wait -= dt;
        if (c.wait <= 0) {
          c.wait = 1.5 + Math.random() * 4;
          c.tx = THREE.MathUtils.clamp(c.g.position.x + (Math.random() * 2 - 1) * 1.6, c.zone.x - c.lim, c.zone.x + c.lim);
          c.tz = THREE.MathUtils.clamp(c.g.position.z + (Math.random() * 2 - 1) * 1.6, c.zone.z - c.lim, c.zone.z + c.lim);
        }
      }
    });

    // 农民
    farmers.forEach((p) => {
      if (p.mode === 'walk') {
        p.f.position.x += p.dir * 1.1 * dt;
        if (p.f.position.x > p.maxX) p.dir = -1;
        if (p.f.position.x < p.minX) p.dir = 1;
        p.f.rotation.y = Math.atan2(p.dir, 0);
        const sw = Math.sin(t * 6.5) * 0.5;
        p.legs[0].rotation.x = sw; p.legs[1].rotation.x = -sw;
        p.arms[0].rotation.x = -sw * 0.8; p.arms[1].rotation.x = sw * 0.8;
        p.f.position.y = 0.11 + Math.abs(Math.cos(t * 6.5)) * 0.03;
      } else if (p.mode === 'inspect') {
        p.f.rotation.y = p.rot + Math.sin(t * 0.6 + p.phase) * 0.35;
      } else {
        p.f.rotation.y = p.rot + Math.sin(t * 0.35 + p.phase) * 0.6;
      }
    });

    stars.material.opacity = 0.7 + Math.sin(t * 0.8) * 0.15;
    renderer.render(scene, camera);
  }
  animate();

  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(mount);
}
