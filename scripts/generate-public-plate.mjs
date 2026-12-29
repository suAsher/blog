// Draws the public front page: one B300 server, the cluster it stands in, and
// where each chapter belongs. Run `node scripts/generate-public-plate.mjs`; the
// result in auth/plate/parts is committed. auth/plate puts the chapters on it.
//
// 全部图形都在这里生成。硬件部分依据《B300 实测 01》的主机盘点（2 颗 CPU、8 个 CX-8 计算口、8 张 GPU、
// 2 颗机内 NVLink 交换芯片，每颗 CPU 靠近四张 GPU；交换机之间怎么接没有现场证据）和《B300 实测 02》
// （每口对应一张 GPU）。改图之前先改依据。软件各层和业务网是示意，图例里写明了。
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n = (x) => +x.toFixed(2);
const rect = (x, y, w, h, c, more = '') => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" class="${c}"${more}/>`;
const path = (d, c, more = '') => `<path d="${d}" class="${c}"${more}/>`;
const text = (x, y, s, c, more = '') => `<text x="${n(x)}" y="${n(y)}" class="${c}"${more}>${esc(s)}</text>`;
const LANES = [0, 1, 2, 3, 4, 5, 6, 7];

// 章名 → 图上的位置。按章名而不是章号对应：章号会随新章节移动，章名对不上时这一章落到图外那一行，绝不会标错地方。
const PLACE = {
  Kubernetes: 'sched',
  推理服务与智能体: 'infer',
  训练平台与分布式训练: 'train',
  'Docker 与容器': 'box',
  'Linux 与 Shell': 'os',
  'GPU、互联与 RDMA': 'gpu',
  '可观测性与 SRE': 'watch',
  '实测、交付与复盘': 'measure',
  网络与高可用: 'net',
  数据库与缓存: 'db',
  分布式系统与数据处理: 'dist',
};
// 三种大小，每种最多缩两档，以图里的单位计。
const SIZE = { wide: { l: [25, 22, 20], b: [20, 18, 16], m: [15, 14, 13] }, medium: { l: [19.5, 18, 16], b: [17, 15.5, 14], m: [14, 13, 12] } };

/** 图的零件。base 是固定的底图，按所属的位置分组；slots 是章名的位置；traces 是三条走法。k：wide、medium、narrow。
 * 远看是三块：朱色的梳子（GPU 和机内交换）、黑条（操作系统）、青色线束（计算口）。近看每个零件只标一次名字。 */
function parts(k) {
  const wide = k === 'wide',
    narrow = k === 'narrow',
    W = narrow ? 350 : wide ? 1280 : 920;
  const G = narrow ? 0 : wide ? 264 : 214,
    nx = narrow ? 1 : G + 14,
    names = narrow ? 0 : wide ? 90 : 78,
    pitch = narrow ? 41.5 : wide ? 80 : 55,
    pad = narrow ? 8 : 12;
  const l0 = nx + pad + names,
    w0 = pitch * 8,
    nr = l0 + w0 + pad,
    nw = nr - nx,
    lane = (i) => l0 + pitch * (i + 0.5),
    top = narrow ? 1 : 30;
  const base = narrow ? -164 : 0,
    Y = { inf: 59, tr: 99, ct: 132, os: 154, mem: 178 + base, cpu: 186 + base, port: 240 + base, wire: 268 + base, gpu: 318 + base, nv: 408 + base, end: 448 + base };
  const gw = pitch * 0.8,
    gh = 74,
    pw = narrow ? 18 : wide ? 26 : 20,
    wy = (i) => Y.wire + (7 - i) * 6,
    wx = (i) => lane(i) + pw / 2 + (wide ? 8 : 5),
    H = narrow ? Y.end + 2 : 530;
  const list = [],
    late = [],
    slots = [],
    put = (at, ...svg) => list.push([at, svg.join('')]);
  const name = (at, t, y) => put(at, text(nx + 14, y + 5, t, 'tick')),
    ix = nr + (wide ? 42 : 28),
    iw = wide ? 26 : 20;

  put('sheet', rect(nx, top, nw, Y.end - top, 'sheet'));
  if (!narrow) {
    // 软件各层，按作用范围画
    put('sched', path(`M${nx} 10H${W - 1}V${top + 6 * 61 + 26}M${nx + nw / 2} 10V${top}`, 'sch'));
    for (const a of [0, 4]) put('infer', rect(l0 + pitch * a + 4, Y.inf - 14, pitch * 4 - 8, 28, 'lay'));
    name('infer', '推理副本', Y.inf);
    for (const i of LANES) put('train', rect(l0 + pitch * i + 4, Y.tr - 14, pitch - 8, 28, 'lay'));
    name('train', '训练 rank', Y.tr);
    put('box', path(`M${l0 + 4} ${Y.ct - 9}V${Y.ct + 5}H${l0 + w0 - 4}V${Y.ct - 9}`, 'box'));
    put('os', rect(l0 + 4, Y.os - 7, w0 - 8, 14, 'base'));
    for (const [t, y] of [
      ['内存', Y.mem - 1],
      ['CPU', Y.cpu + 17],
      ['CX-8 网口', Y.port + 8],
      ['GPU', Y.gpu + 37],
      ['NVLink 交换', Y.nv + 12],
    ])
      name('gpu', t, y);
  }
  // 两颗 CPU 和各自的内存，中间是 CPU 之间的连接
  for (const a of [0, 4]) {
    const x = l0 + pitch * a + 4,
      w = pitch * 4 - 8;
    put('gpu', rect(x, Y.mem, w, 5, 'mem'), rect(x, Y.cpu, w, 32, 'cpu'));
    late.push(text(x + w / 2, Y.cpu + 21, narrow ? `CPU ${a / 4}` : String(a / 4), 'in on-cpu', ' text-anchor="middle"'));
  }
  put('gpu', path(`M${n(l0 + pitch * 4 - 4)} ${Y.cpu + 16}h8`, 'upi'));
  for (const i of LANES) {
    const x = lane(i);
    put(
      'gpu',
      path(`M${n(x)} ${Y.cpu + 32}V${Y.port}M${n(x)} ${Y.port + 16}V${Y.gpu}`, 'pcie'),
      path(`M${n(x + pw / 2)} ${Y.port + 8}H${n(wx(i))}V${wy(i)}H${narrow ? W : ix}`, 'net'),
    );
    late.push(rect(x - pw / 2, Y.port, pw, 16, 'port'));
    put('gpu', path(`M${n(x)} ${Y.gpu + gh}V${Y.nv + 4}`, 'nv'), rect(x - gw / 2, Y.gpu, gw, gh, 'gpu'), text(x, Y.gpu + gh / 2 + 8, i, 'no', ' text-anchor="middle"'));
  }
  // 机内交换：两颗芯片在同一条里，哪张卡接哪颗没有写明，线只画到这一条
  put('gpu', rect(l0 + pitch * 0.1, Y.nv, w0 - pitch * 0.2, 28, 'nvbar'), ...[2, 6].map((a) => rect(l0 + pitch * a - 34, Y.nv + 4, 68, 13, 'chip')));
  if (narrow) return { W, H, list, late, slots, traces: '' };

  // 计算网和另外七台。小图和大图同一个次序：CPU、网口、GPU、机内交换。斜杠和 8 是单线图的写法，表示这一根是八根
  const sx = ix + iw + (wide ? 52 : 38),
    sw = W - 8 - sx,
    sy = (j) => top + j * 61,
    u = (sw - 8) / 8,
    gx = (x, i) => x + 4 + u * (i + 0.5);
  put('gpu', rect(ix, top, iw, Y.end - top, 'ib'));
  for (let j = 0; j < 7; j++) {
    const y = sy(j),
      lx = (ix + iw + sx) / 2;
    put('sched', path(`M${W - 1} ${y + 26}H${sx + sw}`, 'sch'));
    put(
      'gpu',
      rect(sx, y, sw, 52, 'sheet'),
      rect(sx + 4, y + 5, sw / 2 - 5, 6, 'cpu-s'),
      rect(sx + sw / 2 + 1, y + 5, sw / 2 - 5, 6, 'cpu-s'),
      path(`M${ix + iw} ${y + 18}H${n(gx(sx, 7))}`, 'net eight'),
      path(`M${n(lx - 4)} ${y + 23}l8 -10`, 'net'),
      text(lx + 4, y + 35, '8', 'dim'),
      ...LANES.map(
        (i) =>
          rect(gx(sx, i) - u * 0.28, y + 15.5, u * 0.56, 5, 'port-s') +
          rect(gx(sx, i) - u * 0.4, y + 24, u * 0.8, 14, 'gpu') +
          path(`M${n(gx(sx, i))} ${y + 38}V${y + 42}`, 'nv thin'),
      ),
      rect(sx + 5, y + 41, sw - 10, 5, 'nvbar'),
    );
  }
  const nt = Y.end + 20;
  put('gpu', text(ix, nt, 'InfiniBand 计算网', 'in'), text(ix, nt + 19, '里面怎么接没有记录', 'dim'), text(ix, nt + 42, '右边另外七台，次序相同', 'dim'));
  // 业务网：从系统这一层出去，和计算口不是一张网。上面挂着数据系统
  const msY = Y.end + 15,
    bus = Y.end + 45,
    bx = nr - 5,
    d1 = l0 + 6,
    d2 = lane(3) + 6,
    hang = (d) => path(`M${n(d)} ${bus}V${bus + 26}H${n(d + 10)}M${n(d + 5)} ${bus}V${bus + 21}H${n(d + 10)}`, 'sto');
  put('net', path(`M${n(l0 + w0 - 4)} ${Y.os}H${n(bx)}V${bus}H${nx}`, 'net eth'));
  put('db', hang(d1));
  put('dist', hang(d2));
  // 章名的位置
  const L = G - 2,
    edge = (y, to = nx) => `M${G + 2} ${y}H${n(to)}`,
    px = nx + 6,
    taps = [Y.inf, Y.tr, Y.ct, Y.os, Y.cpu + 16, Y.port + 8, Y.gpu + 37, Y.nv + 12];
  put('watch', path(`M${px} ${Y.inf}V${Y.nv + 12}`, 'probe'), ...taps.map((y) => `<circle cx="${px}" cy="${y}" r="2.6" class="tap"/>`));
  put('measure', path(`M${nx} ${msY - 6}V${msY + 6}M${nr} ${msY - 6}V${msY + 6}M${nx} ${msY}H${nr}`, 'cal'));
  const slot = (at, x, y, o) => slots.push({ at, x: n(x), y, size: 'm', anchor: 'end', w: G, lead: '', ...o });
  slot('sched', L, 10, { lead: edge(10), hot: [nx, 4, W - nx, 12] });
  slot('infer', L, Y.inf, { size: 'b', lead: edge(Y.inf), hot: [l0, Y.inf - 18, w0, 36] });
  slot('train', L, Y.tr, { size: 'b', lead: edge(Y.tr), hot: [l0, Y.tr - 18, w0, 36] });
  slot('box', L, Y.ct, { lead: edge(Y.ct), hot: [l0, Y.ct - 13, w0, 22] });
  slot('os', L, Y.os + 3, { lead: edge(Y.os + 3), hot: [l0, Y.os - 11, w0, 22] });
  slot('gpu', L, Y.gpu + 6, { size: 'l', lead: edge(Y.gpu + 6), hot: [l0 - 2, Y.mem - 5, w0 + 4, Y.nv + 30 - Y.mem] });
  slot('watch', L, Y.nv + 12, { lead: edge(Y.nv + 12), hot: [nx + 1, Y.inf - 8, 11, Y.nv + 28 - Y.inf] });
  slot('measure', L, msY, { size: 'b', lead: edge(msY), hot: [nx - 3, msY - 10, nw + 6, 20] });
  slot('net', L, bus, { lead: edge(bus), hot: [nx - 3, bus - 5, nw + 3, 10] });
  slot('db', d1 + 18, bus + 24, { anchor: 'start', w: wide ? 220 : 150 });
  slot('dist', d2 + 18, bus + 24, { anchor: 'start', w: wide ? 300 : 220 });

  // 三条数据走法，用墨色重描
  const x4 = lane(4),
    up = (x, y, a = 6) => path(`M${n(x - a)} ${n(y + a * 1.6)}L${n(x)} ${n(y)}L${n(x + a)} ${n(y + a * 1.6)}Z`, 'tr-e'),
    down = (x, y, a = 5) => path(`M${n(x - a)} ${n(y - a * 1.6)}L${n(x)} ${n(y)}L${n(x + a)} ${n(y - a * 1.6)}Z`, 'tr-e'),
    dot = (x, y) => `<circle cx="${n(x)}" cy="${n(y)}" r="5" class="tr-s"/>`,
    tr = (d, c = '') => path(d, 'tr' + c, ' pathLength="100"'),
    g = (t, x) => `<g class="trace" data-t="${t}">${x}</g>`;
  const q = gx(sx, 0),
    qy = sy(2),
    mid = l0 + pitch * 4,
    m0 = mid - 16,
    m1 = mid + 16,
    h0 = Y.cpu + 5,
    h1 = Y.cpu + 27;
  // 跨机只测了一个口：右边写着 8 的那一根不涂黑，旁边另画一根细线，标明是其中一口
  const traces =
    g(
      'cross',
      tr(`M${n(lane(0))} ${Y.gpu}V${Y.port + 8}H${n(wx(0))}V${wy(0)}H${ix}`) +
        path(`M${ix} ${wy(0)}H${ix + iw / 2}V${qy + 13}H${ix + iw}`, 'tr un') +
        path(`M${ix + iw} ${qy + 13}H${n(q)}V${qy + 23}`, 'tr one', ' pathLength="100"') +
        text((ix + iw + sx) / 2 - 1, qy + 7, '1 口', 'one-n', ' text-anchor="middle"') +
        dot(lane(0), Y.gpu) +
        down(q, qy + 26, 3.4),
    ) +
    // 八张卡一起搬，每张卡的内存都在另一颗 CPU 那边，所以两边都要跨过去
    g(
      'far',
      tr(`M${n(m0)} ${Y.mem + 3}V${h0}H${n(lane(7))}`) +
        path(`M${n(m1)} ${h0 - 6}v12`, 'gap') +
        tr(`M${n(m1)} ${Y.mem + 3}V${h1}H${n(lane(0))}`) +
        LANES.map((i) => tr(`M${n(lane(i))} ${i < 4 ? h1 : h0}V${Y.gpu}`) + down(lane(i), Y.gpu)).join('') +
        dot(m0, Y.mem + 3) +
        dot(m1, Y.mem + 3),
    ) +
    // 经过哪一颗交换芯片没有记录：进了交换这一条就改用虚线，从两颗芯片下面过，不碰任何一颗
    g(
      'local',
      tr(`M${n(lane(0))} ${Y.gpu + gh}V${Y.nv + 4}`) +
        path(`M${n(lane(0))} ${Y.nv + 4}V${Y.nv + 23}H${n(x4)}V${Y.nv + 4}`, 'tr un') +
        tr(`M${n(x4)} ${Y.nv + 4}V${Y.gpu + gh}`) +
        dot(lane(0), Y.gpu + gh) +
        up(x4, Y.gpu + gh - 1),
    );
  return { W, H, list, late, slots, traces };
}

/** 单章页开头的一段：同一张图里这一章所在的那一截，本章的零件是实的，其余淡下去。没有位置的章返回空。 */
const CROP = {
  sched: [0, 130],
  infer: [30, 140],
  train: [44, 140],
  box: [72, 140],
  os: [92, 140],
  gpu: [166, 288],
  watch: [44, 260],
  measure: [336, 170],
  net: [352, 176],
  db: [360, 170],
  dist: [360, 170],
};
function band(title) {
  const at = PLACE[title];
  if (!at) return '';
  const p = parts('wide'),
    [y, h] = CROP[at],
    pick = (f) =>
      p.list
        .filter(([k]) => k !== 'sheet' && f(k))
        .map(([, x]) => x)
        .join(''),
    late = p.late.join(''),
    gpu = at === 'gpu',
    s = p.slots.find((x) => x.at === at);
  // 挂在业务网上的两章只有一个小钩子，旁边写上章名才看得出点亮的是哪一处
  const own = s.anchor === 'start' ? text(s.x, s.y + 5, title, 'in') : '';
  return `<svg class="plate band${h > 200 ? ' is-tall' : ''}" viewBox="278 ${y} 1002 ${h}" preserveAspectRatio="xMinYMid slice" role="img" aria-label="首页那张图里，${esc(title)}所在的一段">${p.list[0][1]}<g class="faint">${pick((k) => k !== at)}${gpu ? '' : late}</g>${pick((k) => k === at)}${own}${gpu ? late : ''}</svg>`;
}

// 现象一栏左边的断片：服务器自上而下切成六段，每段只画那一层。
function slice(key) {
  const p = 25,
    L = LANES.map((i) => 12 + p * i + p / 2),
    o = [rect(-2, -2, 232, 74, 'sheet')];
  if (key === '14') for (const a of [0, 4]) o.push(rect(16 + p * a, 26, p * 4 - 8, 18, 'lay on'));
  if (key === '13') for (const x of L) o.push(rect(x - 9, 26, 18, 18, 'lay on'));
  if (key === '07') o.push(path('M16 22V46H208V22', 'box'));
  if (key === 'port')
    for (const [i, x] of L.entries()) o.push(path(`M${x} -2V72`, 'pcie'), path(`M${x + 7} 20H${x + 11}V${66 - i * 4}H232`, 'net'), rect(x - 7, 13, 14, 14, 'port'));
  if (key === '12') {
    for (const x of L) o.push(rect(x - 9, 4, 18, 44, 'gpu'), path(`M${x} 46V60`, 'nv'));
    o.push(rect(15, 56, 195, 10, 'nvbar'));
  }
  if (key === '11') {
    o.push(path('M16 -2V72', 'probe'));
    for (const y of [12, 35, 58]) o.push(path(`M16 ${y}H208`, 'lead'), `<circle cx="16" cy="${y}" r="3.4" class="tap"/>`);
  }
  return `<svg class="slice" viewBox="0 0 228 70" aria-hidden="true">${o.join('')}</svg>`;
}

const out = fileURLToPath(new URL('../auth/plate/parts/', import.meta.url));
mkdirSync(out, { recursive: true });
const write = (name, text) => writeFileSync(out + name, text + '\n');
for (const k of ['wide', 'medium']) {
  const p = parts(k);
  write(`${k}.json`, JSON.stringify({ viewBox: `0 0 ${p.W} ${p.H}`, base: p.list.map((x) => x[1]).join(''), slots: p.slots, sizes: SIZE[k], traces: p.traces, late: p.late.join('') }, null, 1));
}
const phone = parts('narrow');
write('narrow.svg', `<svg class="plate plate-narrow" viewBox="0 0 ${phone.W} ${phone.H}" role="img" aria-label="一台 B300 服务器：两颗 CPU、八个网口、八张 GPU、两颗机内交换芯片">${phone.list.map((x) => x[1]).join('')}${phone.late.join('')}</svg>`);
write('place.json', JSON.stringify(PLACE, null, 1));
for (const title of Object.keys(PLACE)) write(`band-${PLACE[title]}.svg`, band(title));
for (const [name, key] of [['infer', '14'], ['train', '13'], ['box', '07'], ['port', 'port'], ['gpu', '12'], ['watch', '11']]) write(`slice-${name}.svg`, slice(key));
// The chapter about measuring is no part of the machine: two readings over a rule.
write('slice-measure.svg', `<svg class="slice" viewBox="0 0 228 70" aria-hidden="true"><rect x="-2" y="-2" width="232" height="74" class="sheet"/><rect x="16" y="8" width="192" height="10" class="lay"/><rect x="16" y="23" width="116" height="10" class="on-net"/><path d="M16 42V62M208 42V62M16 52H208" class="cal"/><path d="M40 48V56M64 48V56M88 48V56M112 45V59M136 48V56M160 48V56M184 48V56" class="cal thin"/></svg>`);
