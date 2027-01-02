import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const mount = document.getElementById('barn3dMount');
if (mount) {
  // 1. 场景、相机与渲染器
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c1a14);
  scene.fog = new THREE.FogExp2(0x0c1a14, 0.0085);

  const camera = new THREE.PerspectiveCamera(42, mount.clientWidth / Math.max(mount.clientHeight, 360), 0.5, 260);
  camera.position.set(24, 17, 26);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(mount.clientWidth || 860, mount.clientHeight || 420);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  mount.innerHTML = '';
  mount.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 6;
  controls.maxDistance = 88;
  controls.target.set(0, 1.8, 0);

  // 2. 光照（自然日光 + 柔和天光 + 仓内暖光）
  const hemiLight = new THREE.HemisphereLight(0xdff7e8, 0x1d3b22, 0.95);
  scene.add(hemiLight);

  const sun = new THREE.DirectionalLight(0xfff5db, 1.35);
  sun.position.set(28, 42, 22);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -40;
  sun.shadow.camera.right = 40;
  sun.shadow.camera.top = 40;
  sun.shadow.camera.bottom = -40;
  scene.add(sun);

  // 3. 周围绿地、草坡、土路与树木（缩小视图可见完整真实鸡场周边）
  const groundGeo = new THREE.PlaneGeometry(220, 220, 32, 32);
  const posAttr = groundGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const gx = posAttr.getX(i), gy = posAttr.getY(i);
    const dist = Math.hypot(gx, gy);
    // 鸡舍周围保持平整，远处缓缓起伏成绿丘
    const hill = dist > 22 ? (Math.sin(gx * 0.07) * Math.cos(gy * 0.07) * 2.8 + Math.min((dist - 22) * 0.08, 4.5)) : 0;
    posAttr.setZ(i, hill);
  }
  groundGeo.computeVertexNormals();
  const groundMat = new THREE.MeshStandardMaterial({ color: 0x2f5e2e, roughness: 0.95 });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // 鸡舍外围碎石/泥土硬化场地与进场道路
  const yard = new THREE.Mesh(
    new THREE.PlaneGeometry(34, 18),
    new THREE.MeshStandardMaterial({ color: 0x5d5a4c, roughness: 0.92 })
  );
  yard.rotation.x = -Math.PI / 2;
  yard.position.y = 0.03;
  yard.receiveShadow = true;
  scene.add(yard);

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(5.5, 60),
    new THREE.MeshStandardMaterial({ color: 0x6b6656, roughness: 0.95 })
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.025, 38);
  road.receiveShadow = true;
  scene.add(road);

  // 饲料塔（银灰色圆柱+锥顶）
  const siloGroup = new THREE.Group();
  const siloBody = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 5.2, 18), new THREE.MeshStandardMaterial({ color: 0xb8c5c0, metalness: 0.45, roughness: 0.4 }));
  siloBody.position.y = 3.2;
  siloBody.castShadow = true;
  const siloTop = new THREE.Mesh(new THREE.ConeGeometry(1.5, 1.4, 18), new THREE.MeshStandardMaterial({ color: 0x94a39e, metalness: 0.5, roughness: 0.35 }));
  siloTop.position.y = 6.5;
  const siloLegs = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.35, 1.2, 6, 1, true), new THREE.MeshStandardMaterial({ color: 0x475550, wireframe: true }));
  siloLegs.position.y = 0.6;
  siloGroup.add(siloBody, siloTop, siloLegs);
  siloGroup.position.set(-15.5, 0, -4.5);
  scene.add(siloGroup);

  // 周围 3D 树木
  function createTree(x, z, scale = 1) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.8, 7), new THREE.MeshStandardMaterial({ color: 0x5c3d28, roughness: 0.9 }));
    trunk.position.y = 0.9;
    trunk.castShadow = true;
    const crown1 = new THREE.Mesh(new THREE.ConeGeometry(1.4, 2.8, 8), new THREE.MeshStandardMaterial({ color: 0x24592c, roughness: 0.85 }));
    crown1.position.y = 2.6;
    crown1.castShadow = true;
    const crown2 = new THREE.Mesh(new THREE.ConeGeometry(1.05, 2.2, 8), new THREE.MeshStandardMaterial({ color: 0x2f7337, roughness: 0.85 }));
    crown2.position.y = 3.9;
    crown2.castShadow = true;
    g.add(trunk, crown1, crown2);
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    scene.add(g);
  }
  const treeCoords = [
    [-22, -14, 1.2], [-18, -19, 1.0], [-8, -18, 1.3], [4, -20, 1.15], [16, -17, 1.25], [24, -12, 1.1],
    [25, 2, 1.2], [23, 14, 1.05], [14, 18, 1.3], [-14, 17, 1.1], [-23, 12, 1.25], [-25, -2, 1.0],
    [-32, -8, 1.5], [32, -6, 1.45], [28, 22, 1.35], [-28, 22, 1.4]
  ];
  treeCoords.forEach(([tx, tz, sc]) => createTree(tx, tz, sc));

  // 4. 单个大仓主体（长 24m × 宽 10m，内部分 A / B / C / D 四个区域）
  const BARN_L = 24, BARN_W = 10, WALL_H = 3.6;
  const barnGroup = new THREE.Group();
  scene.add(barnGroup);

  // 仓内混凝土地板 + 垫料质感
  const barnFloor = new THREE.Mesh(
    new THREE.BoxGeometry(BARN_L, 0.2, BARN_W),
    new THREE.MeshStandardMaterial({ color: 0x2a3129, roughness: 0.9 })
  );
  barnFloor.position.y = 0.1;
  barnFloor.receiveShadow = true;
  barnGroup.add(barnFloor);

  // 四区地面分区色块（A绿 / B蓝 / C黄 / D红）
  const ZONE_META = [
    { id: 0, name: 'A区', x: -9, color: 0x34d399, sick: 0, total: 14 },
    { id: 1, name: 'B区', x: -3, color: 0x38bdf8, sick: 1, total: 14 },
    { id: 2, name: 'C区', x: 3,  color: 0xfbbf24, sick: 4, total: 15 },
    { id: 3, name: 'D区', x: 9,  color: 0xf87171, sick: 7, total: 15 }
  ];

  const zoneMeshes = [];
  ZONE_META.forEach((z) => {
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, BARN_W - 0.8),
      new THREE.MeshStandardMaterial({ color: z.color, transparent: true, opacity: 0.16, roughness: 0.8 })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(z.x, 0.22, 0);
    pad.userData = { zoneId: z.id };
    barnGroup.add(pad);
    zoneMeshes.push(pad);

    // 区域分割线
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(5.6, BARN_W - 0.8)),
      new THREE.LineBasicMaterial({ color: z.color, transparent: true, opacity: 0.75 })
    );
    border.rotation.x = -Math.PI / 2;
    border.position.set(z.x, 0.24, 0);
    barnGroup.add(border);

    // 悬挂声纹麦克风探头
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6), new THREE.MeshBasicMaterial({ color: 0xd7f45a }));
    wire.position.set(z.x, WALL_H - 0.5, 0);
    const mic = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 12), new THREE.MeshStandardMaterial({ color: z.color, emissive: z.color, emissiveIntensity: 0.6 }));
    mic.position.set(z.x, WALL_H - 1.25, 0);
    barnGroup.add(wire, mic);
  });

  // 水线与料线（贯穿大仓）
  [-2.2, 2.2].forEach((lz) => {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, BARN_L - 1.2, 8), new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.5 }));
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(0, 0.55, lz);
    barnGroup.add(pipe);
  });

  // 半透明矮墙 + 钢结构立柱（方便放大看清仓内）
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xdce6df, transparent: true, opacity: 0.34, roughness: 0.5, side: THREE.DoubleSide });
  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L, WALL_H), wallMat);
  backWall.position.set(0, WALL_H / 2, -BARN_W / 2);
  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L, WALL_H * 0.45), wallMat);
  frontWall.position.set(0, WALL_H * 0.225, BARN_W / 2);
  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(BARN_W, WALL_H), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-BARN_L / 2, WALL_H / 2, 0);
  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(BARN_W, WALL_H), wallMat);
  rightWall.rotation.y = Math.PI / 2;
  rightWall.position.set(BARN_L / 2, WALL_H / 2, 0);
  barnGroup.add(backWall, frontWall, leftWall, rightWall);

  // 钢架立柱
  const colMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.6, roughness: 0.35 });
  for (let i = -2; i <= 2; i++) {
    const cx = i * 6;
    [-BARN_W / 2, BARN_W / 2].forEach((cz) => {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.22, WALL_H, 0.22), colMat);
      col.position.set(cx, WALL_H / 2, cz);
      barnGroup.add(col);
    });
  }

  // 人字形屋顶（严格闭合 /\ 坡顶 + 屋脊梁 + 左右山墙三角，放大靠近时自动渐隐透明）
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b5e7a, metalness: 0.35, roughness: 0.45, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
  const ridgeRise = 2.2;
  const halfSpan = BARN_W / 2 + 0.35;
  const roofSlopeW = Math.hypot(halfSpan, ridgeRise);
  const roofAngle = Math.atan2(ridgeRise, halfSpan);
  const roofL = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L + 0.6, roofSlopeW), roofMat);
  roofL.rotation.x = -Math.PI / 2 - roofAngle;
  roofL.position.set(0, WALL_H + ridgeRise / 2, -halfSpan / 2);
  const roofR = new THREE.Mesh(new THREE.PlaneGeometry(BARN_L + 0.6, roofSlopeW), roofMat);
  roofR.rotation.x = -Math.PI / 2 + roofAngle;
  roofR.position.set(0, WALL_H + ridgeRise / 2, halfSpan / 2);
  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(BARN_L + 0.6, 0.16, 0.18), colMat);
  ridgeBeam.position.set(0, WALL_H + ridgeRise, 0);

  // 左右两侧山墙三角形封闭
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-BARN_W / 2, 0);
  gableShape.lineTo(BARN_W / 2, 0);
  gableShape.lineTo(0, ridgeRise);
  gableShape.closePath();
  const gableGeo = new THREE.ShapeGeometry(gableShape);
  const gableL = new THREE.Mesh(gableGeo, wallMat);
  gableL.rotation.y = Math.PI / 2;
  gableL.position.set(-BARN_L / 2, WALL_H, 0);
  const gableR = new THREE.Mesh(gableGeo, wallMat);
  gableR.rotation.y = Math.PI / 2;
  gableR.position.set(BARN_L / 2, WALL_H, 0);

  barnGroup.add(roofL, roofR, ridgeBeam, gableL, gableR);

  // 左侧山墙 3 台旋转排风机
  const fanBlades = [];
  [-3, 0, 3].forEach((fz) => {
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.08, 8, 20), new THREE.MeshStandardMaterial({ color: 0x38bdf8, metalness: 0.6 }));
    frame.rotation.y = Math.PI / 2;
    frame.position.set(-BARN_L / 2 - 0.06, 1.8, fz);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.3, 0.22), new THREE.MeshStandardMaterial({ color: 0xe2e8f0 }));
    blade.position.set(-BARN_L / 2 - 0.08, 1.8, fz);
    barnGroup.add(frame, blade);
    fanBlades.push(blade);
  });

  // 5. 仓内 3D 鸡群（健康鸡为白色，病鸡为醒目发光红色 + 脚底红脉冲圈！）
  const chickens = [];
  const sickRings = [];
  const healthyMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  const sickMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.55, roughness: 0.45 });
  const combMat = new THREE.MeshStandardMaterial({ color: 0xdc2626 });
  const beakMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b });

  function createChicken(x, z, isSick) {
    const g = new THREE.Group();
    const mat = isSick ? sickMat : healthyMat;
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), mat);
    body.scale.set(1.25, 0.9, 0.85);
    body.position.y = 0.34;
    body.castShadow = true;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), mat);
    head.position.set(0.28, 0.54, 0);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.14, 6), beakMat);
    beak.rotation.z = -Math.PI / 2;
    beak.position.set(0.42, 0.53, 0);
    const comb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.04), combMat);
    comb.position.set(0.27, 0.68, 0);
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 6), mat);
    tail.rotation.z = Math.PI * 0.35;
    tail.position.set(-0.34, 0.46, 0);

    g.add(body, head, beak, comb, tail);
    g.position.set(x, 0.2, z);
    g.rotation.y = Math.random() * Math.PI * 2;
    barnGroup.add(g);

    if (isSick) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.32, 0.44, 18),
        new THREE.MeshBasicMaterial({ color: 0xf87171, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, 0.25, z);
      barnGroup.add(ring);
      sickRings.push({ mesh: ring, phase: Math.random() * Math.PI * 2 });
    }
    chickens.push({ group: g, baseY: 0.2, phase: Math.random() * Math.PI * 2, isSick });
  }

  ZONE_META.forEach((z) => {
    for (let i = 0; i < z.total; i++) {
      const cx = z.x + (Math.random() - 0.5) * 4.8;
      const cz = (Math.random() - 0.5) * (BARN_W - 2.2);
      createChicken(cx, cz, i < z.sick);
    }
  });

  // 6. 仓内与场区 3 位真实感 3D 农民（草帽/工帽 + 农装背带裤 + 手持平板巡检）
  const farmers = [];
  function createFarmer(x, z, rotY, shirtColor = 0x2563eb) {
    const f = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.7 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e3a2f, roughness: 0.85 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.75 });
    const hatMat = new THREE.MeshStandardMaterial({ color: 0xd4a359, roughness: 0.8 });

    // 双腿
    [-0.14, 0.14].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.10, 0.85, 8), pantsMat);
      leg.position.set(lx, 0.43, 0);
      leg.castShadow = true;
      f.add(leg);
    });
    // 躯干
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.22, 0.72, 10), shirtMat);
    torso.position.y = 1.18;
    torso.castShadow = true;
    f.add(torso);
    // 头部 + 草帽
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.20, 12, 10), skinMat);
    head.position.y = 1.72;
    const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 14), hatMat);
    hatBrim.position.y = 1.88;
    const hatTop = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.16, 12), hatMat);
    hatTop.position.y = 1.98;
    f.add(head, hatBrim, hatTop);
    // 手臂 + 巡检平板
    const armL = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.56, 8), shirtMat);
    armL.position.set(-0.30, 1.15, 0.12);
    armL.rotation.x = -0.6;
    const armR = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.56, 8), shirtMat);
    armR.position.set(0.30, 1.15, 0.12);
    armR.rotation.x = -0.6;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.24), new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, emissiveIntensity: 0.45 }));
    pad.position.set(0, 1.12, 0.36);
    pad.rotation.x = 0.45;
    f.add(armL, armR, pad);

    f.position.set(x, 0.2, z);
    f.rotation.y = rotY;
    scene.add(f);
    farmers.push({ group: f, baseX: x, baseZ: z, phase: Math.random() * Math.PI * 2 });
  }
  // 农民1：在 D区 检查红色病鸡；农民2：在 C区 巡查水线；农民3：在仓外绿地入口巡视
  createFarmer(8.4, 1.4, -0.8, 0x2563eb);
  createFarmer(2.2, -1.6, 0.6, 0x16a34a);
  createFarmer(-1.5, 7.6, 3.1, 0xd97706);

  // 7. 平滑相机过渡（预设视角 & 点击四区联动）
  let camGoal = null;
  function flyTo(pos, target) {
    camGoal = { pos: new THREE.Vector3(...pos), target: new THREE.Vector3(...target) };
  }

  function selectZone(idx, triggerBelow) {
    const z = ZONE_META[idx] || ZONE_META[3];
    flyTo([z.x + 2.5, 6.2, 8.5], [z.x, 0.8, 0]);
    document.querySelectorAll('#barnZoneList .bz-item').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.zone) === idx);
    });
    if (triggerBelow) {
      const btn = document.querySelector(`.zone-focus button[data-zone-index="${idx}"]`);
      if (btn) btn.click();
    }
  }

  document.querySelectorAll('#barnViewToggle button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      document.querySelectorAll('#barnViewToggle button').forEach((b) => b.classList.toggle('active', b === btn));
      if (mode === 'overview') flyTo([38, 28, 42], [0, 1.2, 0]);      // 缩小看周围绿地全貌
      else if (mode === 'inside') flyTo([9, 6.5, 9.2], [7, 0.8, 0]);  // 放大直看D区病鸡与农民
      else flyTo([24, 17, 26], [0, 1.8, 0]);                          // 3D大仓默认透视
    });
  });

  document.querySelectorAll('#barnZoneList .bz-item').forEach((el) => {
    el.addEventListener('click', () => selectZone(Number(el.dataset.zone || 0), true));
  });

  // 点击 3D 场景中的区域地板
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  renderer.domElement.addEventListener('click', (ev) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(zoneMeshes);
    if (hits.length > 0 && typeof hits[0].object.userData.zoneId === 'number') {
      selectZone(hits[0].object.userData.zoneId, true);
    }
  });

  // 8. 动画循环（根据相机距离自动渐隐屋顶 + 鸡群啄食 + 病鸡红圈脉冲 + 风机旋转）
  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    if (camGoal) {
      camera.position.lerp(camGoal.pos, 0.08);
      controls.target.lerp(camGoal.target, 0.08);
      if (camera.position.distanceTo(camGoal.pos) < 0.25) camGoal = null;
    }
    controls.update();

    // 放大靠近大仓时自动透明屋顶，缩小远离时恢复完整屋顶看绿地全景
    const dist = camera.position.distanceTo(controls.target);
    const targetRoofOp = THREE.MathUtils.clamp((dist - 15) / 22, 0.06, 0.84);
    roofMat.opacity += (targetRoofOp - roofMat.opacity) * 0.1;

    fanBlades.forEach((b) => { b.rotation.x += 0.18; });

    chickens.forEach((c) => {
      const bob = c.isSick ? Math.sin(t * 2.2 + c.phase) * 0.02 : Math.abs(Math.sin(t * 4.2 + c.phase)) * 0.04;
      c.group.position.y = c.baseY + bob;
    });

    sickRings.forEach((r) => {
      const s = 0.85 + ((t * 1.4 + r.phase) % 1) * 0.75;
      r.mesh.scale.set(s, s, 1);
      r.mesh.material.opacity = 1 - ((t * 1.4 + r.phase) % 1);
    });

    farmers.forEach((f) => {
      f.group.rotation.y += Math.sin(t * 0.8 + f.phase) * 0.0025;
    });

    renderer.render(scene, camera);
  }
  animate();

  // 自适应窗口缩放
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      const w = mount.clientWidth || 860, h = mount.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    }).observe(mount);
  }
}
