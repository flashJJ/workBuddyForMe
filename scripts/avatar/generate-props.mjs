/**
 * 生成桌宠道具资产（项目自建，CC0-1.0）。
 *
 * 产物：apps/web/public/props/{teacup,bowl,book,table,phone,flower,cushion,lamp,pen,guitar,stool,microphone}.glb
 * 约定：Y 轴向上、单位米；茶杯原点在杯心，碗原点在碗底中心，书原点在书心；
 * 手持道具（phone/flower/pen/guitar/microphone）原点在握持中心，场景道具（table/cushion/lamp/stool）原点在底部中心。
 * 后续替换为外部 CC0 GLB 时只需覆盖同名文件并更新 manifest，不影响运行时。
 *
 * 用法：node scripts/avatar/generate-props.mjs [--only=microphone]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

// GLTFExporter 的二进制导出依赖 FileReader；Node 24 只有 Blob
class NodeFileReader {
  readAsArrayBuffer(blob) {
    blob
      .arrayBuffer()
      .then((buffer) => {
        this.result = buffer;
        this.onloadend?.({ target: this });
      })
      .catch((error) => this.onerror?.(error));
  }
}
globalThis.FileReader = NodeFileReader;

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '..', '..', 'apps', 'web', 'public', 'props');

function material(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.03, ...options });
}

function roundedBox(width, height, depth, radius, mat, segments = 4) {
  return new THREE.Mesh(new RoundedBoxGeometry(width, height, depth, segments, radius), mat);
}

function lathe(points, segments, mat) {
  return new THREE.Mesh(
    new THREE.LatheGeometry(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      segments,
    ),
    mat,
  );
}

/** 带内壁的杯子：外壁上升 → 越过杯沿 → 内壁下落 → 杯底 */
function teacup() {
  const group = new THREE.Group();
  group.name = 'prop-teacup';
  const ceramic = material(0xf4efe6, { roughness: 0.35, metalness: 0.02, side: THREE.DoubleSide });
  const tea = material(0x8a5a32, { roughness: 0.25 });

  const cup = lathe(
    [
      [0, 0],
      [0.03, 0],
      [0.034, 0.004],
      [0.041, 0.012],
      [0.047, 0.052],
      [0.048, 0.064],
      [0.045, 0.066],
      [0.042, 0.058],
      [0.036, 0.014],
      [0, 0.012],
    ],
    40,
    ceramic,
  );
  group.add(cup);

  const surface = new THREE.Mesh(new THREE.CircleGeometry(0.039, 40), tea);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.052;
  group.add(surface);

  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.006, 12, 28), ceramic);
  handle.position.set(-0.052, 0.036, 0);
  group.add(handle);
  return group;
}

function bowl() {
  const group = new THREE.Group();
  group.name = 'prop-bowl';
  const porcelain = material(0xe4ded2, { roughness: 0.42, side: THREE.DoubleSide });
  const soup = material(0xd9a05b, { roughness: 0.3 });

  const shell = lathe(
    [
      [0, 0],
      [0.026, 0],
      [0.03, 0.004],
      [0.058, 0.012],
      [0.08, 0.03],
      [0.088, 0.05],
      [0.089, 0.056],
      [0.085, 0.058],
      [0.08, 0.048],
      [0.07, 0.028],
      [0.03, 0.012],
      [0, 0.01],
    ],
    40,
    porcelain,
  );
  group.add(shell);

  const surface = new THREE.Mesh(new THREE.CircleGeometry(0.072, 40), soup);
  surface.rotation.x = -Math.PI / 2;
  surface.position.y = 0.038;
  group.add(surface);

  const foot = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.004, 10, 28), porcelain);
  foot.rotation.x = Math.PI / 2;
  foot.position.y = 0.002;
  group.add(foot);
  return group;
}

function book() {
  const group = new THREE.Group();
  group.name = 'prop-book';
  const coverMat = material(0x6b4f3a, { roughness: 0.55 });
  const pages = material(0xf2eadb, { roughness: 0.85 });
  const gilt = material(0xc9a25a, { roughness: 0.3, metalness: 0.45 });

  const back = roundedBox(0.12, 0.16, 0.008, 0.003, coverMat);
  back.position.z = -0.011;
  group.add(back);

  const block = roundedBox(0.112, 0.15, 0.016, 0.002, pages, 2);
  group.add(block);

  // 书脊：薄圆柱包住左侧
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.16, 16), coverMat);
  spine.position.set(-0.058, 0, -0.003);
  group.add(spine);

  // 封面枢轴放在书脊（左侧），运行时绕 Y 开合
  const coverPivot = new THREE.Group();
  coverPivot.name = 'book-cover';
  coverPivot.position.set(-0.06, 0, 0.012);
  const front = roundedBox(0.12, 0.16, 0.008, 0.003, coverMat);
  front.position.x = 0.06;
  coverPivot.add(front);
  const band = roundedBox(0.02, 0.16, 0.002, 0.001, gilt, 2);
  band.position.set(0.06, 0, 0.005);
  coverPivot.add(band);
  group.add(coverPivot);
  return group;
}

function table() {
  const group = new THREE.Group();
  group.name = 'prop-table';
  const wood = material(0x9a6f47, { roughness: 0.5 });
  const darkWood = material(0x6f4c30, { roughness: 0.55 });

  const top = roundedBox(0.42, 0.028, 0.28, 0.012, wood);
  top.position.y = 0.33;
  group.add(top);

  const legGeometry = new THREE.CylinderGeometry(0.013, 0.016, 0.33, 12);
  for (const [x, z] of [
    [-0.18, -0.11],
    [0.18, -0.11],
    [-0.18, 0.11],
    [0.18, 0.11],
  ]) {
    const leg = new THREE.Mesh(legGeometry, darkWood);
    leg.position.set(x, 0.165, z);
    group.add(leg);
  }

  // 横撑：两根细杆，避免四条腿悬空感
  const braceGeometry = new THREE.CylinderGeometry(0.006, 0.006, 0.36, 10);
  for (const z of [-0.11, 0.11]) {
    const brace = new THREE.Mesh(braceGeometry, darkWood);
    brace.rotation.z = Math.PI / 2;
    brace.position.set(0, 0.1, z);
    group.add(brace);
  }
  return group;
}

function phone() {
  const group = new THREE.Group();
  group.name = 'prop-phone';
  const body = material(0x2b3038, { roughness: 0.35, metalness: 0.2 });
  const screen = material(0x9fd8ff, {
    roughness: 0.2,
    metalness: 0.05,
    emissive: new THREE.Color(0x2a6a99),
    emissiveIntensity: 0.7,
  });
  const camera = material(0x11151a, { roughness: 0.25, metalness: 0.4 });

  const shell = roundedBox(0.072, 0.148, 0.009, 0.01, body);
  group.add(shell);
  const glass = roundedBox(0.064, 0.132, 0.002, 0.008, screen, 3);
  glass.position.z = 0.0055;
  group.add(glass);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.005, 16), camera);
  lens.position.set(0.02, 0.062, 0.0066);
  group.add(lens);
  return group;
}

function flower() {
  const group = new THREE.Group();
  group.name = 'prop-flower';
  const stemMat = material(0x4f7a3a, { roughness: 0.7 });
  const petalMat = material(0xf2a7b8, { roughness: 0.5, side: THREE.DoubleSide });
  const centerMat = material(0xf3cc5c, { roughness: 0.45 });
  const leafMat = material(0x5c8a44, { roughness: 0.75, side: THREE.DoubleSide });

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0045, 0.17, 10), stemMat);
  stem.position.y = 0.02;
  group.add(stem);

  for (const [side, y, angle] of [
    [-1, 0.005, 0.7],
    [1, -0.025, -0.6],
  ]) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.022, 14, 10), leafMat);
    leaf.scale.set(1.6, 0.28, 0.6);
    leaf.position.set(side * 0.024, y, 0);
    leaf.rotation.z = angle;
    group.add(leaf);
  }

  const head = new THREE.Group();
  head.position.y = 0.115;
  group.add(head);
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    const petal = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 10), petalMat);
    petal.scale.set(1.35, 0.4, 0.9);
    petal.position.set(Math.cos(angle) * 0.024, 0, Math.sin(angle) * 0.024);
    petal.rotation.y = -angle;
    head.add(petal);
  }
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.014, 14, 12), centerMat);
  head.add(core);
  return group;
}

function cushion() {
  const group = new THREE.Group();
  group.name = 'prop-cushion';
  const fabric = material(0xc98f7b, { roughness: 0.9 });
  const accent = material(0xa96f5c, { roughness: 0.9 });
  const body = roundedBox(0.34, 0.09, 0.32, 0.035, fabric, 5);
  body.position.y = 0.045;
  group.add(body);
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), accent);
  button.scale.y = 0.5;
  button.position.y = 0.092;
  group.add(button);
  return group;
}

function lamp() {
  const group = new THREE.Group();
  group.name = 'prop-lamp';
  const metal = material(0x4f555c, { roughness: 0.35, metalness: 0.55 });
  const shadeMat = material(0xf0d9a8, {
    roughness: 0.6,
    side: THREE.DoubleSide,
    emissive: new THREE.Color(0xf2c46b),
    emissiveIntensity: 0.35,
  });
  const bulbMat = material(0xffe6b0, {
    emissive: new THREE.Color(0xffcf7a),
    emissiveIntensity: 1.2,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.06, 0.014, 24), metal);
  base.position.y = 0.007;
  group.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.26, 12), metal);
  pole.position.y = 0.145;
  group.add(pole);

  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 10), metal);
  arm.rotation.z = Math.PI / 2.6;
  arm.position.set(0.045, 0.285, 0);
  group.add(arm);

  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.075, 0.085, 24, 1, true),
    shadeMat,
  );
  shade.position.set(0.095, 0.3, 0);
  group.add(shade);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 14, 12), bulbMat);
  bulb.position.set(0.095, 0.268, 0);
  group.add(bulb);
  return group;
}

function pen() {
  const group = new THREE.Group();
  group.name = 'prop-pen';
  const body = material(0x2f4f7a, { roughness: 0.3, metalness: 0.35 });
  const tip = material(0xd8c07a, { roughness: 0.25, metalness: 0.6 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.13, 12), body);
  barrel.rotation.z = Math.PI / 2;
  group.add(barrel);
  const nib = new THREE.Mesh(new THREE.ConeGeometry(0.004, 0.022, 12), tip);
  nib.rotation.z = -Math.PI / 2;
  nib.position.x = 0.076;
  group.add(nib);
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.014, 12), tip);
  cap.rotation.z = Math.PI / 2;
  cap.position.x = -0.065;
  group.add(cap);
  return group;
}

function guitar() {
  const group = new THREE.Group();
  group.name = 'prop-guitar';
  const wood = material(0xb07a45, { roughness: 0.45 });
  const dark = material(0x5c3a22, { roughness: 0.5 });
  const string = material(0xd8d8d8, { roughness: 0.2, metalness: 0.7 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 16), wood);
  body.scale.set(1, 1.25, 0.35);
  body.position.set(0, -0.1, 0);
  group.add(body);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(0.035, 20), dark);
  hole.position.set(0, -0.08, 0.046);
  group.add(hole);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.34, 12), dark);
  neck.position.set(0, 0.17, 0);
  group.add(neck);
  const head = roundedBox(0.05, 0.07, 0.018, 0.006, wood);
  head.position.set(0, 0.36, 0);
  group.add(head);

  for (let i = 0; i < 4; i += 1) {
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0008, 0.0008, 0.44, 6), string);
    wire.position.set(-0.012 + i * 0.008, 0.12, 0.047);
    group.add(wire);
  }
  return group;
}

function stool() {
  const group = new THREE.Group();
  group.name = 'prop-stool';
  const wood = material(0x9a6f47, { roughness: 0.5 });
  const darkWood = material(0x6f4c30, { roughness: 0.55 });
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.035, 24), wood);
  seat.position.y = 0.38;
  group.add(seat);
  const legGeometry = new THREE.CylinderGeometry(0.012, 0.015, 0.38, 10);
  for (const [x, z] of [
    [-0.1, -0.06],
    [0.1, -0.06],
    [-0.1, 0.06],
    [0.1, 0.06],
  ]) {
    const leg = new THREE.Mesh(legGeometry, darkWood);
    leg.position.set(x, 0.19, z);
    group.add(leg);
  }
  return group;
}

/** v6.0 M4：手持麦克风；原点在握持中心，头朝 +Y */
function microphone() {
  const group = new THREE.Group();
  group.name = 'prop-microphone';
  const body = material(0x2b3038, { roughness: 0.35, metalness: 0.25 });
  const grille = material(0xc9ccd2, { roughness: 0.3, metalness: 0.65 });
  const accent = material(0x9fd8ff, { roughness: 0.25, metalness: 0.1 });

  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.085, 18), body);
  handle.position.y = -0.012;
  group.add(handle);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.004, 10, 24), accent);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.032;
  group.add(ring);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.026, 20, 16), grille);
  head.scale.y = 1.15;
  head.position.y = 0.058;
  group.add(head);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.016, 0.012, 18), body);
  cap.position.y = 0.086;
  group.add(cap);
  return group;
}

/** v6.8：站立伏案桌；原点在底部中心，桌面高度 0.955m（与桌边手落点对齐） */
function desk() {
  const group = new THREE.Group();
  group.name = 'prop-desk';
  const wood = material(0x9a6f47, { roughness: 0.5 });
  const darkWood = material(0x6f4c30, { roughness: 0.55 });

  const top = roundedBox(0.62, 0.03, 0.32, 0.012, wood, 2);
  top.position.y = 0.94;
  group.add(top);

  const legGeometry = new THREE.CylinderGeometry(0.016, 0.02, 0.925, 8);
  for (const [x, z] of [
    [-0.26, -0.12],
    [0.26, -0.12],
    [-0.26, 0.12],
    [0.26, 0.12],
  ]) {
    const leg = new THREE.Mesh(legGeometry, darkWood);
    leg.position.set(x, 0.4625, z);
    group.add(leg);
  }

  const braceGeometry = new THREE.CylinderGeometry(0.007, 0.007, 0.52, 8);
  for (const z of [-0.12, 0.12]) {
    const brace = new THREE.Mesh(braceGeometry, darkWood);
    brace.rotation.z = Math.PI / 2;
    brace.position.set(0, 0.22, z);
    group.add(brace);
  }
  return group;
}

/** v6.8：桌面笔记本；原点在底座中心，屏幕朝局部 -Z，摆放时绕 Y 转 π 面向角色 */
function laptop() {
  const group = new THREE.Group();
  group.name = 'prop-laptop';
  const shell = material(0x3a404b, { roughness: 0.35, metalness: 0.25 });
  const keys = material(0x1d222a, { roughness: 0.5 });
  const screen = material(0x9fd8ff, {
    roughness: 0.2,
    metalness: 0.05,
    emissive: new THREE.Color(0x2a6a99),
    emissiveIntensity: 0.6,
  });

  const base = roundedBox(0.26, 0.014, 0.18, 0.008, shell, 1);
  base.position.y = 0.007;
  group.add(base);

  const keyboard = roundedBox(0.22, 0.002, 0.11, 0.002, keys, 1);
  keyboard.position.set(0, 0.015, 0.02);
  group.add(keyboard);

  const display = roundedBox(0.25, 0.16, 0.008, 0.006, shell, 2);
  display.position.set(0, 0.092, -0.1);
  display.rotation.x = -0.2;
  group.add(display);

  const glass = roundedBox(0.232, 0.142, 0.002, 0.004, screen, 1);
  glass.position.set(0, 0.092, -0.105);
  glass.rotation.x = -0.2;
  group.add(glass);
  return group;
}

/** v6.8：桌面纸张；原点在纸堆底部中心 */
function papers() {
  const group = new THREE.Group();
  group.name = 'prop-papers';
  const paper = material(0xf3f0e8, { roughness: 0.75 });
  const sheets = [
    { y: 0.001, rotation: 0.05 },
    { y: 0.003, rotation: -0.08 },
    { y: 0.005, rotation: 0.12 },
  ];
  for (const sheet of sheets) {
    const page = roundedBox(0.21, 0.002, 0.15, 0.002, paper, 1);
    page.position.y = sheet.y;
    page.rotation.y = sheet.rotation;
    group.add(page);
  }
  return group;
}

/** v6.10：马克杯；原点在杯底中心，握点在杯身中段 */
function mug() {
  const group = new THREE.Group();
  group.name = 'prop-mug';
  const ceramic = material(0xdde6ea, { roughness: 0.4 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.028, 0.09, 20), ceramic);
  body.position.y = 0.045;
  group.add(body);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.031, 0.003, 8, 20), ceramic);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.089;
  group.add(rim);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 8, 18), ceramic);
  handle.position.set(-0.036, 0.05, 0);
  group.add(handle);
  return group;
}

/** v6.10：水瓶；原点在瓶底，握点在瓶身中段 */
function bottle() {
  const group = new THREE.Group();
  group.name = 'prop-bottle';
  const plastic = material(0x7fb9cf, { roughness: 0.3, transparent: true, opacity: 0.86 });
  const cap = material(0x3d6d82, { roughness: 0.45 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.17, 18), plastic);
  body.position.y = 0.085;
  group.add(body);
  const shoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.034, 0.035, 18), plastic);
  shoulder.position.y = 0.187;
  group.add(shoulder);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.035, 14), plastic);
  neck.position.y = 0.221;
  group.add(neck);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.02, 14), cap);
  lid.position.y = 0.248;
  group.add(lid);
  return group;
}

/** v6.10：收起的伞；原点在手柄末端，握点在中段 */
function umbrella() {
  const group = new THREE.Group();
  group.name = 'prop-umbrella';
  const fabric = material(0x4f6f9e, { roughness: 0.55 });
  const shaft = material(0x8c8f96, { roughness: 0.35, metalness: 0.3 });
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.055, 0.44, 12), fabric);
  canopy.position.y = 0.31;
  group.add(canopy);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.55, 8), shaft);
  pole.position.y = 0.275;
  group.add(pole);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.03, 8), shaft);
  tip.position.y = 0.565;
  group.add(tip);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.007, 8, 16, Math.PI), material(0x6b4a33));
  handle.position.set(0.026, 0.026, 0);
  handle.rotation.z = Math.PI / 2;
  group.add(handle);
  return group;
}

/** v6.10：折扇；原点在扇柄末端，握点在扇根 */
function fan() {
  const group = new THREE.Group();
  group.name = 'prop-fan';
  const paper = material(0xf2e8d8, { roughness: 0.65, side: THREE.DoubleSide });
  const rib = material(0x8a6a4a, { roughness: 0.5 });
  const leaf = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.012, 0.28, 10, 1, true, 0, Math.PI), paper);
  leaf.rotation.z = Math.PI / 2;
  leaf.rotation.y = Math.PI / 2;
  leaf.position.set(0, 0.15, 0);
  group.add(leaf);
  const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.03, 8), rib);
  pivot.rotation.x = Math.PI / 2;
  group.add(pivot);
  return group;
}

/** v6.10：记事本；原点在书心 */
function notebook() {
  const group = new THREE.Group();
  group.name = 'prop-notebook';
  const cover = material(0x5b6f8a, { roughness: 0.55 });
  const pages = material(0xf6f2e8, { roughness: 0.8 });
  const shell = roundedBox(0.2, 0.012, 0.14, 0.004, cover, 1);
  group.add(shell);
  const block = roundedBox(0.19, 0.008, 0.132, 0.002, pages, 1);
  block.position.y = 0.008;
  group.add(block);
  const band = roundedBox(0.012, 0.02, 0.142, 0.002, material(0xc96a5a, { roughness: 0.5 }), 1);
  band.position.y = 0.006;
  group.add(band);
  return group;
}

/** v6.10：信件；原点在纸心 */
function letter() {
  const group = new THREE.Group();
  group.name = 'prop-letter';
  const paper = material(0xf7f3e6, { roughness: 0.75 });
  const seal = material(0xb04a3a, { roughness: 0.4 });
  const sheet = roundedBox(0.16, 0.002, 0.11, 0.001, paper, 1);
  group.add(sheet);
  const stamp = roundedBox(0.026, 0.001, 0.02, 0.001, seal, 1);
  stamp.position.set(0.055, 0.002, 0.035);
  group.add(stamp);
  return group;
}

/** v6.10：椅子；原点在底部中心，座高 0.45m */
function chair() {
  const group = new THREE.Group();
  group.name = 'prop-chair';
  const wood = material(0xa8794f, { roughness: 0.5 });
  const dark = material(0x6e4a2e, { roughness: 0.55 });
  const seat = roundedBox(0.42, 0.03, 0.42, 0.012, wood, 1);
  seat.position.y = 0.45;
  group.add(seat);
  const legGeometry = new THREE.CylinderGeometry(0.014, 0.017, 0.45, 8);
  for (const [x, z] of [
    [-0.17, -0.17],
    [0.17, -0.17],
    [-0.17, 0.17],
    [0.17, 0.17],
  ]) {
    const leg = new THREE.Mesh(legGeometry, dark);
    leg.position.set(x, 0.225, z);
    group.add(leg);
  }
  const postGeometry = new THREE.CylinderGeometry(0.013, 0.013, 0.5, 8);
  for (const x of [-0.17, 0.17]) {
    const post = new THREE.Mesh(postGeometry, dark);
    post.position.set(x, 0.66, -0.18);
    group.add(post);
  }
  const back = roundedBox(0.38, 0.2, 0.025, 0.01, wood, 1);
  back.position.set(0, 0.82, -0.18);
  group.add(back);
  return group;
}

/** v6.10：双人沙发；原点在底部中心，座高 0.42m（大件用平直几何控体积） */
function sofa() {
  const group = new THREE.Group();
  group.name = 'prop-sofa';
  const fabric = material(0x7d8fa0, { roughness: 0.7 });
  const cushion = material(0x93a5b4, { roughness: 0.75 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 0.8), fabric);
  base.position.y = 0.2;
  group.add(base);
  for (const x of [-0.35, 0.35]) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.14, 0.66), cushion);
    pad.position.set(x, 0.41, 0.02);
    group.add(pad);
  }
  const back = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 0.16), fabric);
  back.position.set(0, 0.58, -0.32);
  group.add(back);
  for (const x of [-0.68, 0.68]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.46, 0.8), fabric);
    arm.position.set(x, 0.38, 0);
    group.add(arm);
  }
  return group;
}

/** v6.10：书架；原点在底部中心，高 1.8m（层板/书用平直几何控体积） */
function bookshelf() {
  const group = new THREE.Group();
  group.name = 'prop-bookshelf';
  const wood = material(0x8a6444, { roughness: 0.55 });
  for (const x of [-0.435, 0.435]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.8, 0.3), wood);
    side.position.set(x, 0.9, 0);
    group.add(side);
  }
  for (const y of [0.03, 0.48, 0.93, 1.38, 1.78]) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.87, 0.03, 0.3), wood);
    shelf.position.set(0, y, 0);
    group.add(shelf);
  }
  const bookColors = [0xb05a4a, 0x4f7a8a, 0xc9a24a, 0x5e6f9a];
  let colorIndex = 0;
  for (const y of [0.48, 0.93, 1.38]) {
    for (const x of [-0.28, -0.06, 0.16]) {
      const book = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.26, 0.18), material(bookColors[colorIndex++ % bookColors.length], { roughness: 0.65 }));
      book.position.set(x, y + 0.145, 0.02);
      group.add(book);
    }
  }
  return group;
}

/** v6.10：白板（带 A 架）；原点在底部中心 */
function whiteboard() {
  const group = new THREE.Group();
  group.name = 'prop-whiteboard';
  const frame = material(0x9aa3ab, { roughness: 0.35, metalness: 0.25 });
  const board = material(0xf7f9fa, { roughness: 0.25 });
  const boardMesh = roundedBox(1.2, 0.9, 0.03, 0.008, board, 2);
  boardMesh.position.y = 1.02;
  group.add(boardMesh);
  for (const y of [0.57, 1.47]) {
    const bar = roundedBox(1.24, 0.05, 0.05, 0.01, frame, 1);
    bar.position.set(0, y, 0);
    group.add(bar);
  }
  const legGeometry = new THREE.CylinderGeometry(0.02, 0.024, 1.1, 8);
  for (const [x, z] of [
    [-0.5, 0.16],
    [0.5, 0.16],
    [-0.5, -0.16],
    [0.5, -0.16],
  ]) {
    const leg = new THREE.Mesh(legGeometry, frame);
    leg.position.set(x, 0.55, z);
    leg.rotation.x = z > 0 ? 0.16 : -0.16;
    group.add(leg);
  }
  return group;
}

/** v6.10：绿植；原点在花盆底部中心 */
function plant() {
  const group = new THREE.Group();
  group.name = 'prop-plant';
  const pot = material(0xb4705a, { roughness: 0.6 });
  const leaf = material(0x4f7a4a, { roughness: 0.7 });
  const potMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.1, 0.22, 16), pot);
  potMesh.position.y = 0.11;
  group.add(potMesh);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.02, 16), material(0x3b2c22));
  soil.position.y = 0.215;
  group.add(soil);
  const foliage = [
    { y: 0.36, r: 0.2, x: 0, z: 0 },
    { y: 0.5, r: 0.16, x: 0.08, z: 0.04 },
    { y: 0.5, r: 0.15, x: -0.09, z: -0.03 },
    { y: 0.62, r: 0.12, x: 0, z: 0 },
  ];
  for (const item of foliage) {
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(item.r, 0), leaf);
    blob.position.set(item.x, item.y, item.z);
    group.add(blob);
  }
  return group;
}

/** v6.10：地毯；原点在地面中心 */
function rug() {
  const group = new THREE.Group();
  group.name = 'prop-rug';
  const base = material(0x8d6b52, { roughness: 0.85 });
  const border = material(0xd8c3a5, { roughness: 0.8 });
  const under = roundedBox(1.86, 0.004, 1.26, 0.002, border, 1);
  under.position.y = 0.002;
  group.add(under);
  const top = roundedBox(1.8, 0.006, 1.2, 0.002, base, 1);
  top.position.y = 0.006;
  group.add(top);
  return group;
}

/** v6.10：投影幕（三脚架）；原点在底部中心 */
function projectorScreen() {
  const group = new THREE.Group();
  group.name = 'prop-projector-screen';
  const frame = material(0x6f767d, { roughness: 0.4, metalness: 0.3 });
  const cloth = material(0xf4f6f7, { roughness: 0.35, emissive: new THREE.Color(0x1c1f22), emissiveIntensity: 0.4 });
  const screen = roundedBox(1.6, 1.2, 0.02, 0.006, cloth, 1);
  screen.position.y = 1.15;
  group.add(screen);
  for (const y of [0.53, 1.77]) {
    const bar = roundedBox(1.66, 0.05, 0.05, 0.01, frame, 1);
    bar.position.set(0, y, 0);
    group.add(bar);
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.8, 8), frame);
  pole.position.y = 0.9;
  group.add(pole);
  const legGeometry = new THREE.CylinderGeometry(0.016, 0.02, 0.9, 8);
  for (const [x, z] of [
    [-0.3, 0.18],
    [0.3, 0.18],
    [0, -0.32],
  ]) {
    const leg = new THREE.Mesh(legGeometry, frame);
    leg.position.set(x, 0.43, z);
    leg.rotation.z = x === 0 ? 0 : x > 0 ? -0.28 : 0.28;
    leg.rotation.x = z > 0 ? -0.14 : 0.3;
    group.add(leg);
  }
  return group;
}

const PROP_FACTORIES = {
  teacup,
  bowl,
  book,
  table,
  phone,
  flower,
  cushion,
  lamp,
  pen,
  guitar,
  stool,
  microphone,
  desk,
  laptop,
  papers,
  mug,
  bottle,
  umbrella,
  fan,
  notebook,
  letter,
  chair,
  sofa,
  bookshelf,
  whiteboard,
  plant,
  rug,
  'projector-screen': projectorScreen,
};

async function exportGlb(name, object) {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(object, { binary: true });
  const buffer = Buffer.from(result);
  await writeFile(path.join(outDir, `${name}.glb`), buffer);
  console.log(`${name}.glb ${(buffer.byteLength / 1024).toFixed(1)} KB`);
}

await mkdir(outDir, { recursive: true });
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').filter(Boolean)) : null;
for (const [name, factory] of Object.entries(PROP_FACTORIES)) {
  if (only && !only.has(name)) continue;
  await exportGlb(name, factory());
}
