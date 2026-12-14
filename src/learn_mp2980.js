/* 学习：MP2980 四开关升降压控制器（OTA 接地型补偿；19.5 V 输出，输入 6～36 V 可调）
   芯片参数摘自 MP2980 数据手册 Rev.1.0：gm 1220 µA/V、AEA 300 V/V、GCS 200 mV/V 均为典型值（手册注明未量产测试）。
   手册没有说明内部有无斜坡补偿，也没有用 COT 一词；本课按"降压导通时间、升压关断时间由 Vin/Vo 决定"建模
   （Jian Li 电流型 COT 模型，Buck 用 Ton，Boost 用 Toff），属于推断。升降压过渡区手册未给小信号模型与切换门限，本课只给提示 */
(function (G) {
'use strict';
const PS = G.PS, C = PS.C, TAU = 2 * Math.PI, Lr = PS.Learn, Ls = PS.Ls, F = Lr.F, K = Lr.K, c = Lr.col, hz = Lr.hz, V = Lr.v, num = Lr.num;
const dB = x => (20 * Math.log10(Math.abs(x))).toFixed(1) + ' dB', deg = x => x.toFixed(1) + '°', ph = z => C.arg(z) * 180 / Math.PI;
// 固定参数：芯片典型值 + 例题电路（91k/2.4k 分压，4.7 µH，400 kHz）。TR：Vo/Vin 或 Vin/Vo 超过它时提示进入升降压过渡区（假设值）
const U = { gm: 1220e-6, Aea: 300, gcs: 0.2, Vref: 0.5, R1: 91e3, R2: 2.4e3, fs: 400e3, L: 4.7e-6, TR: 0.9 };
U.Ro = U.Aea / U.gm; U.Vo = U.Vref * (1 + U.R1 / U.R2); U.H = U.R2 / (U.R1 + U.R2);

PS.CHIPS.push(['MP2980', 'MP2980.pdf', 'https://www.monolithicpower.com/en/mp2980.html', '四开关同步 Buck-Boost 控制器', 'pcmc',
  'OTA，gm 1220 µA/V（典型），AEA 300 V/V；Vref 0.5 V（I²C 可调 0.3～2.047 V）', '200 / 300 / 400 / 600 kHz；启动 6～36 V，工作 5～36 V',
  'Buck 区谷值电流、Boost 区峰值电流；COMP 经 GCS = 0.2 衰减后作电流阈值；COMP 对地接 R13 串 C12、并 C14；Boost 区有 RHPZ', 'mp2980', 'bB']);

/* 环路模型。电流律 Ri·iL = Hcot(s)·vc，Ri = Rs/GCS；输出节点 Zp = R ∥ (Resr + 1/sCb) ∥ 1/sCc（Cb 主电容，Cc 陶瓷）。
   功率级用平均模型的电感、输出两行（与 model.js 相同），Boost 区自动带出 RHPZ。
   Zc = Ro ∥ (R13 + 1/sC12) ∥ 1/sC14；Gc = H·gm·Zc（= vc/(−vo)）；T = P·Gc；闭环输出阻抗由 vc = −Gc·vo 代入第三行求得 */
function model(v, k) {
  const Vo = U.Vo, boost = v.Vin < Vo, Ri = v.Rs / U.gcs, Co = v.Cb + v.Cc;
  const P = Object.assign(PS.clone(PS.DEFAULTS), { topo: boost ? 'boost' : 'buck', Vin: v.Vin, Vo, Io: v.Io, fs: U.fs, L: U.L, C: Co, Rc: v.Resr, Dmax: 0.99 });
  const op = PS.opPoint(P, v.Vin, v.Io), R = op.R, Tx = boost ? op.Dp / U.fs : op.Ton;
  const trans = boost ? v.Vin / Vo > U.TR : Vo / v.Vin > U.TR;
  const Zp = s => C.inv(C.addr(C.add(C.inv(C.addr(C.inv(C.sc(s, v.Cb)), v.Resr)), C.sc(s, v.Cc)), 1 / R));
  const A = (s, r3) => { const z = Zp(s); return [[C.addr(C.sc(s, U.L), op.Rs), C.of(op.bv), C.of(-op.a)], [C.sc(z, -op.bi), C.ONE, C.sc(z, op.b2)], r3]; };
  const Pl = s => PS.solveC(A(s, [C.of(Ri), C.ZERO, C.ZERO]), [[C.ZERO, C.ZERO, PS.Hcot(s, Tx)]])[0][1];
  const Zc = s => C.inv(C.add(C.addr(C.sc(s, k.C14), 1 / U.Ro), C.div(C.sc(s, k.C12), C.addr(C.sc(s, k.R13 * k.C12), 1))));
  const gc = s => C.sc(Zc(s), U.H * U.gm), T = s => C.mul(Pl(s), gc(s));
  const Zcl = s => C.neg(PS.solveC(A(s, [C.of(Ri), C.mul(PS.Hcot(s, Tx), gc(s)), C.ZERO]), [[C.ZERO, C.neg(Zp(s)), C.ZERO]])[0][1]);
  return { op, R, Ri, Co, boost, trans, Tx, Zp, Pl, gc, T, Zcl };
}
/* 推荐值：fc = min(目标, fs/10, Boost 时 fRHPZ/5)；fp2 = min(fESR, fs/2)，用来抵消 ESR 零点（电解电容 fESR 常低于 fc，也照样对消）；
   fz = min(fc/5, fp2/2)，保证零点在高频极点之下；R13 按平台增益估算后，按实际 |T(fc)| = 1 迭代修正；R 圆整 E96、C 圆整 E24 */
function recommend(v, m0) {
  const op = m0.op, lim = Math.min(U.fs / 10, m0.boost ? op.frhpz / 5 : Infinity), fc = Math.min(v.fct, lim), s = C.jw(fc);
  const fesr = 1 / (TAU * v.Resr * v.Cb), fp2 = Math.min(fesr, U.fs / 2), fz = Math.min(fc / 5, fp2 / 2);
  const caps = R13 => { R13 = Math.min(Math.max(R13, 100), 2e6); return { R13, C12: 1 / (TAU * R13 * fz), C14: 1 / (TAU * R13 * fp2) }; };
  let k = caps(1 / (C.abs(m0.Pl(s)) * U.H * U.gm));
  for (let i = 0; i < 10; i++) k = caps(k.R13 / C.abs(model(v, k).T(s)));
  return { R13: PS.roundE(k.R13, 96), C12: PS.roundE(k.C12, 24), C14: PS.roundE(k.C14, 24), R13x: k.R13, fc, lim, fesr, fp2, fz };
}

Lr.add({ id: 'mp2980', group: '典型控制器芯片', title: 'MP2980 实例：19.5 V 输出的 OTA 补偿（电解电容、可调输入）', pre: ['chips', 'cmt2'],
  kw: 'MP2980 MPS 升降压 四开关 OTA 接地型补偿 GCS 谷值电流 峰值电流 R13 C12 C14 电解电容 ESR RHPZ',
  html: `${F('T(s) = [R2/(R1+R2)] · gm · Zc(s) · (GCS/Rs) · Gvi(s) · Hcot(s)')}${F('Zc(s) = Ro ∥ [R13 + 1/(s·C12)] ∥ 1/(s·C14)，Ro = AEA/gm ≈ 246 kΩ；　Zp(s) = R ∥ [Resr + 1/(s·Cb)] ∥ 1/(s·Cc)')}
  ${F('Buck：Gvi = Zp；　Boost：Gvi ≈ (D′R/2)·(1 + s·Resr·Cb)(1 − s/ω<sub>RHPZ</sub>)/(1 + s·R·Co/2)，ω<sub>RHPZ</sub> = R·D′²/L')}
  ${K('MP2980 的误差放大器是 OTA，补偿网络从 COMP 接到地：R13 串 C12，再并 C14。COMP 电压先经 <strong>GCS = 0.2</strong> 缩小到 1/5 再作为电流阈值，相当于采样电阻放大成 Ri = Rs/GCS。输出用铝电解电容时 ESR 零点常在几 kHz，低于 fc，此时 fc 附近的对象增益由 ESR 决定，|P| ≈ Resr/Ri，C14 的作用就变成抵消这个零点。原理图中的 Rc、Cc、Cp 依次对应手册的 R13、C12、C14。')}`,
  talk: `<p>本课电路：<b>91 kΩ/2.4 kΩ 分压（19.46 V），4.7 µH，400 kHz</b>。输入电压、负载、采样电阻、输出电容（主电容容量与 ESR、陶瓷电容）都可以调。默认主电容取 470 µF 铝电解电容（ESR 50 mΩ）。Vin 高于 Vo 时芯片工作在降压区，低于 Vo 时工作在升压区，模型自动切换。</p>
  <p><b>补偿器。</b>OTA 输出电流流入 COMP 对地的阻抗 Zc。Zc 由芯片内部的 Ro 和外接的 R13、C12、C14 组成：低频极点 1/(2π·Ro·C12) 提供高直流增益；零点 1/(2π·R13·C12) 在 fc 处补回相位；高频极点 1/(2π·R13·C14) 抵消 ESR 零点并衰减开关纹波。零点与高频极点之间是平台，高度 H·gm·R13。</p>
  <p><b>电解电容带来的变化。</b>ESR 零点 f<sub>ESR</sub> = 1/(2π·Resr·Cb)。470 µF、50 mΩ 时约 6.8 kHz，低于常用的 fc。f<sub>ESR</sub> 以上，输出阻抗近似等于 Resr，对象变成平的，增益 ≈ Resr/Ri，相位回到 0° 附近。这时 fc 由 ESR 决定，而不再由容量决定。补偿器在 f<sub>ESR</sub> 处放 C14 极点，把环路斜率拉回 −20 dB/dec，相位裕量通常很充裕。代价是 ESR 随温度变化很大：低温下 ESR 可能增大数倍，fc 会跟着升高。所以要按最低工作温度下的 ESR 核算一遍。</p>
  <p><b>升压区。</b>Vin 低于 19.5 V 时出现右半平面零点 f<sub>RHPZ</sub> = R·D′²/(2πL)，fc 必须低于它的 1/5。推荐值会自动按 min(fs/10, f<sub>RHPZ</sub>/5) 限制 fc。最低输入、满载是最坏工况。</p>
  <p><b>局限。</b>gm、AEA、GCS 只有典型值，下方用环路增益 ±30% 估计容差。手册没有说明内部有无斜坡补偿，Hcot 是按控制方式推断的模型。Vin 接近 19.5 V 时芯片进入升降压过渡区（每周期四管都动作，频率降为 40%），手册没有给出这一区的小信号模型和切换门限；本课在 Vo/Vin 或 Vin/Vo 超过 ${U.TR} 时给出提示，此时的结果只作参考。</p>`,
  sl: [{ k: 'use', l: '补偿元件', opts: [['rec', '推荐值（按目标 fc 计算）'], ['man', '手动（用下方 R13、C12、C14 滑杆）']], v: 'rec' },
    { k: 'fct', l: '目标 fc（推荐值用）', a: 1e3, b: 40e3, v: 15e3, log: true, u: 'Hz' },
    { k: 'Vin', l: '输入电压 Vin', a: 6, b: 36, v: 26, u: 'V', fmt: x => x.toFixed(1) + ' V' },
    { k: 'Io', l: '负载电流 Io', a: 0.3, b: 10, v: 5, log: true, u: 'A' }, { k: 'Rs', l: '采样电阻 RSENS1', a: 2e-3, b: 10e-3, v: 3e-3, log: true, u: 'Ω' },
    { k: 'Cb', l: '主输出电容（电解 / 聚合物）', a: 10e-6, b: 4.7e-3, v: 470e-6, log: true, u: 'F' },
    { k: 'Resr', l: '主电容 ESR', a: 1e-3, b: 500e-3, v: 50e-3, log: true, u: 'Ω' },
    { k: 'Cc', l: '陶瓷电容（降容后）', a: 1e-6, b: 200e-6, v: 20e-6, log: true, u: 'F' },
    { k: 'R13', l: 'R13（手动）', a: 500, b: 500e3, v: 22e3, log: true, u: 'Ω' }, { k: 'C12', l: 'C12（手动）', a: 100e-12, b: 2.2e-6, v: 10e-9, log: true, u: 'F' },
    { k: 'C14', l: 'C14（手动）', a: 10e-12, b: 220e-9, v: 1e-9, log: true, u: 'F' }],
  plotTitle: 'MP2980 开环增益 T(s)',
  calc(v) {
    const m0 = model(v, v), op = m0.op;
    if (!op.ok) return { series: [], info: op.err + '。Vin 与 Vo 太接近时芯片工作在升降压过渡区，本模型不覆盖。' };
    const rec = recommend(v, m0), k = v.use === 'rec' ? rec : { R13: v.R13, C12: v.C12, C14: v.C14 };
    const m = model(v, k), fmax = U.fs * 0.97, mg = PS.margins(m.T, 10, fmax);
    const tol = [0.7, 1.3].map(a => PS.margins(s => C.sc(m.T(s), a), 10, fmax));
    const Co = m.Co, Dp = op.Dp, T0 = U.H * U.gm * U.Ro * (m.boost ? m.R * Dp / 2 : m.R) / m.Ri;
    const fr = { pLo: 1 / (TAU * U.Ro * k.C12), z: 1 / (TAU * k.R13 * k.C12), pHi: 1 / (TAU * k.R13 * k.C14), out: (m.boost ? 2 : 1) / (TAU * m.R * Co),
      esr: rec.fesr, cer: Co / (TAU * v.Resr * v.Cb * v.Cc), cot: 1 / (2 * m.Tx), rhpz: m.boost ? op.frhpz : Infinity };
    const f = PS.logspace(10, fmax, 500);
    const sch = PS.schem('ota2', { Rt: PS.fmt(U.R1, 'Ω'), Rb: PS.fmt(U.R2, 'Ω'), Rc: PS.fmt(k.R13, 'Ω'), Cc: PS.fmt(k.C12, 'F'), Cp: PS.fmt(k.C14, 'F') });
    // 小信号负载阶跃（+ΔI 使输出下跌），高频极限取 0（陶瓷电容短路）
    const dI = Math.min(2, op.Io), tw = mg.pm > 0 && isFinite(mg.fc) ? Math.min(40 / mg.fc, 5e-3) : 2e-3;
    const st = PS.stepFromZ(m.Zcl, 0, tw, 2 * U.fs), t = [], y = [];
    for (let i = 0; i <= 500; i++) { const tt = tw * i / 500; t.push(tt); y.push(-dI * PS.stepAt(st, tt)); }
    const dv = Math.max(...y.map(Math.abs)), mode = m.boost ? '升压区' : '降压区';
    const warn = (m.trans ? ` 当前 ${m.boost ? 'Vin/Vo' : 'Vo/Vin'} = ${(m.boost ? v.Vin / U.Vo : U.Vo / v.Vin).toFixed(2)}，芯片很可能已进入升降压过渡区，结果只作参考。` : '')
      + (mg.fc > U.fs / 10 ? ' fc 已超过 fs/10。' : '') + (m.boost && mg.fc > fr.rhpz / 5 ? ' fc 已超过 fRHPZ/5。' : '') + (mg.pm < 45 ? ' PM 低于 45°。' : '')
      + (v.use === 'rec' && rec.fc < v.fct ? ` 目标 fc 已按 ${m.boost ? 'min(fs/10, fRHPZ/5)' : 'fs/10'} 限制为 ${hz(rec.fc)}。` : '');
    return { f0: 10, f1: fmax, mg, sch,
      vlines: [{ x: fr.out, label: 'f负载' }, { x: fr.z, label: 'fz' }, { x: fr.pHi, label: 'fp2' }, { x: fr.esr, label: 'fESR' }, { x: U.fs / 10, label: 'fs/10' }].concat(m.boost ? [{ x: fr.rhpz, label: 'RHPZ' }] : []),
      series: [{ name: '开环 T', fn: m.T, color: c(1) }, { name: '对象 P = vo/vc', fn: m.Pl, color: c(2), dash: true, width: 1.6 }, { name: '补偿器 Gc = H·gm·Zc', fn: m.gc, color: c(3) }],
      extra: [{ title: '补偿器 Gc 单独的 Bode 图', note: '低频平台 H·gm·Ro，fp1～fz 之间 −20 dB/dec，fz～fp2 之间平台 H·gm·R13，fp2 以上再次 −20 dB/dec。',
          cfg: Ls.bcfg([{ name: 'Gc = H·gm·Zc', fn: m.gc, color: c(3) }], f, { vlines: [{ x: fr.pLo, label: 'fp1' }, { x: fr.z, label: 'fz' }, { x: fr.pHi, label: 'fp2' }], height: 300 }) },
        { title: '输出阻抗：开环 Zp 与闭环 Zcl', note: 'f<sub>ESR</sub> 以上 Zp 近似等于 ESR，闭环在 fc 以下把它压低 |1+T| 倍。',
          cfg: Ls.bcfg([{ name: '开环 Zp', fn: m.Zp, color: c(2), dash: true, width: 1.6 }, { name: '闭环 Zcl', fn: m.Zcl, color: c(1) }], f, { vlines: [{ x: fr.esr, label: 'fESR' }].concat(isFinite(mg.fc) ? [{ x: mg.fc, label: 'fc' }] : []), height: 300 }) },
        { title: '负载阶跃 ' + PS.fmt(dI, 'A') + '（小信号）', note: '最大偏差 ' + V(dv, 'V') + '；ESR 瞬时压降 ΔI·Resr∥… 约 ' + V(dI * C.abs(m.Zp(C.jw(Math.max(fr.esr * 3, 1e3)))), 'V') + '（f<sub>ESR</sub> 以上的 |Zp| × ΔI）',
          cfg: Ls.tcfg([{ name: 'Δvo', color: c(1), width: 2.2, x: t, y }], { label: 'Δvo (V)', hlines: [0] }) }],
      info: `${mode}，D = ${op.D.toFixed(3)}。R13 = ${V(k.R13, 'Ω')}，C12 = ${V(k.C12, 'F')}，C14 = ${V(k.C14, 'F')}（${v.use === 'rec' ? '推荐值' : '手动'}）。fc = ${hz(mg.fc)}，PM = ${PS.fmtNum(mg.pm, 1)}°，GM = ${isFinite(mg.gm) ? mg.gm.toFixed(1) + ' dB' : '∞'}。`
        + `环路增益 ±30% 时：fc ${hz(tol[0].fc)}～${hz(tol[1].fc)}，PM ${PS.fmtNum(Math.min(tol[0].pm, tol[1].pm), 1)}°～${PS.fmtNum(Math.max(tol[0].pm, tol[1].pm), 1)}°。` + warn,
      m, op, k, rec, fr, T0, tol, mgx: mg, Co, dv };
  },
  steps(v, r) {
    if (!r.m) return [{ t: '工况无效', r: r.info || '' }];
    const op = r.op, m = r.m, mg = r.mgx, k = r.k, fr = r.fr, Co = r.Co, H = U.H, rec = r.rec, bst = m.boost, st = [];
    const at = f => isFinite(f) ? C.jw(f) : null, s0 = at(mg.fc), phP = s0 ? ph(m.Pl(s0)) : NaN, phG = s0 ? ph(m.gc(s0)) : NaN;
    st.push('已知：' + V(v.Vin, 'V') + ' → ' + V(U.Vo, 'V') + '，Io = ' + V(op.Io, 'A') + '（R = ' + V(m.R, 'Ω') + '），fs = ' + hz(U.fs) + '，L = ' + V(U.L, 'H') + '，Rs = ' + V(v.Rs, 'Ω')
      + '，主电容 ' + V(v.Cb, 'F') + ' / ESR ' + V(v.Resr, 'Ω') + ' + 陶瓷 ' + V(v.Cc, 'F'));
    st.push('第 1 步：工作区、分压比与等效采样电阻');
    st.push({ t: '工作区', f: bst ? 'Vin < Vo → 升压区，D = 1 − Vin/Vo（含损耗修正）' : 'Vin > Vo → 降压区，D = Vo/Vin（含损耗修正）', r: (bst ? '升压' : '降压') + '，D = ' + op.D.toFixed(3) + (m.trans ? '（接近升降压过渡区）' : '') });
    st.push({ t: '分压比', f: 'H = R2/(R1+R2) = Vref/Vo', r: num(H) });
    st.push({ t: '等效采样电阻', f: 'Ri = Rs/GCS', r: V(m.Ri, 'Ω') + '（GCS = 0.2）' });
    st.push({ t: '直流增益', f: bst ? 'T0 = H·gm·Ro·(D′R/2)/Ri' : 'T0 = H·gm·Ro·R/Ri', r: num(r.T0) + '（' + dB(r.T0) + '）' });
    st.push('第 2 步：功率级特征频率');
    st.push({ t: '输出极点', f: bst ? 'f<sub>out</sub> = 2/(2π·R·Co)' : 'f<sub>out</sub> = 1/(2π·R·Co)', r: hz(fr.out) + '（Co = ' + V(Co, 'F') + '）' });
    st.push({ t: 'ESR 零点', f: 'f<sub>ESR</sub> = 1/(2π·Resr·Cb)', r: '<b>' + hz(fr.esr) + '</b>', n: fr.esr < (isFinite(mg.fc) ? mg.fc : v.fct) ? 'ESR 零点低于 fc：fc 附近输出阻抗由 ESR 主导，|P| ≈ Resr/Ri（降压），相位接近 0°。这是电解电容的典型情况。' : 'ESR 零点高于 fc：fc 附近输出阻抗由容量主导，|P| ≈ 1/(2π·Ri·Co·f)。' });
    st.push({ t: '陶瓷电容与 ESR 形成的极点', f: 'f = (Cb + Cc)/(2π·Resr·Cb·Cc)', r: hz(fr.cer), n: '陶瓷电容越大，这个极点越低，会抵消一部分 ESR 零点的相位超前。' });
    if (bst) st.push({ t: '右半平面零点', f: 'f<sub>RHPZ</sub> = R·D′²/(2πL)', r: '<b>' + hz(fr.rhpz) + '</b>，fc 上限 f<sub>RHPZ</sub>/5 = ' + hz(fr.rhpz / 5) });
    st.push({ t: '采样双极点', f: bst ? '1/(2·Toff)，Toff = D′/fs' : '1/(2·Ton)，Ton = D/fs', r: hz(fr.cot) });
    st.push('第 3 步：选 fc，算 R13');
    st.push({ t: 'fc', f: 'fc = min(目标, fs/10' + (bst ? ', f<sub>RHPZ</sub>/5' : '') + ')', r: hz(rec.fc) + '（目标 ' + hz(v.fct) + '，上限 ' + hz(rec.lim) + '）' });
    st.push({ t: '对象增益', r: '|P(fc)| = ' + dB(C.abs(m.Pl(C.jw(rec.fc)))) + (fr.esr < rec.fc ? '（≈ Resr/Ri = ' + dB(v.Resr / m.Ri * (bst ? op.Dp : 1)) + '）' : '') });
    st.push({ t: 'R13', f: '平台估算 R13 ≈ 1/(|P(fc)|·H·gm)，再按 |T(fc)| = 1 迭代', r: '<b>' + V(rec.R13, 'Ω') + '</b>（E96；未圆整 ' + V(rec.R13x, 'Ω') + '）' });
    st.push('第 4 步：C14 抵消 ESR 零点，C12 放零点');
    st.push({ t: '高频极点', f: 'f<sub>p2</sub> = min(f<sub>ESR</sub>, fs/2)', r: hz(rec.fp2) + ' → C14 = 1/(2π·R13·f<sub>p2</sub>) = <b>' + V(rec.C14, 'F') + '</b>（E24）', n: fr.esr < rec.fc ? '电解电容的 ESR 零点低于 fc，C14 极点也随之放到 fc 以下，用来对消 ESR 零点。此时 C14 会比全陶瓷方案大一到两个数量级。' : '' });
    st.push({ t: '零点', f: 'f<sub>z</sub> = min(fc/5, f<sub>p2</sub>/2)', r: hz(rec.fz) + ' → C12 = 1/(2π·R13·f<sub>z</sub>) = <b>' + V(rec.C12, 'F') + '</b>（E24）', n: '零点要低于高频极点，否则补偿器在两者之间没有平台，形状失效。' });
    st.push('第 5 步：用当前元件核算（' + (v.use === 'rec' ? '推荐值' : '手动值') + '：R13 = ' + V(k.R13, 'Ω') + '，C12 = ' + V(k.C12, 'F') + '，C14 = ' + V(k.C14, 'F') + '）');
    st.push({ t: '补偿器三个特征频率', r: 'fp1 = ' + hz(fr.pLo) + '，fz = ' + hz(fr.z) + '，fp2 = ' + hz(fr.pHi) + (fr.z >= fr.pHi ? '（fz 已高于 fp2，补偿器形状失效）' : '') });
    st.push({ t: '穿越频率', r: '<b>' + hz(mg.fc) + '</b>' + (isFinite(mg.fc) ? '（fs/' + (U.fs / mg.fc).toFixed(0) + '）' : '') });
    st.push({ t: 'fc 处相位', f: '∠T = ∠P + ∠Gc', r: deg(phP) + ' + (' + deg(phG) + ') = ' + deg(phP + phG) });
    st.push({ t: '相位裕量', f: 'PM = 180° + ∠T(fc)', r: '<b>' + PS.fmtNum(mg.pm, 1) + '°</b>' });
    st.push({ t: '增益裕量', r: isFinite(mg.gm) ? mg.gm.toFixed(1) + ' dB（在 ' + hz(mg.fgm) + '）' : '∞', n: '依赖采样双极点模型，只作估算。' });
    st.push({ t: '负载阶跃 ' + PS.fmt(Math.min(2, op.Io), 'A'), r: '最大偏差 ' + V(r.dv, 'V'), n: '电解电容方案的跌落主要由 ΔI·Resr 决定，加大陶瓷电容可以压低阶跃瞬间的尖峰。' });
    st.push('第 6 步：容差');
    st.push({ t: '环路增益 −30% / +30%', r: 'fc ' + hz(r.tol[0].fc) + ' / ' + hz(r.tol[1].fc) + '，PM ' + PS.fmtNum(r.tol[0].pm, 1) + '° / ' + PS.fmtNum(r.tol[1].pm, 1) + '°', n: 'gm、AEA、GCS 只有典型值。电解电容的 ESR 还随温度变化，低温下可能增大数倍：fc 跟着升高，要把 ESR 滑杆拉到低温值再核算一次。' });
    return st;
  },
  rolesTitle: '每个极零点 / 元件的作用（当前值）',
  roles: (v, r) => {
    if (!r || !r.fr) return { head: ['元件', '作用'], rows: [] };
    const fr = r.fr, fc = r.mgx.fc, at = (f, s) => isFinite(fc) && isFinite(f) ? (s * Math.atan(fc / f) * 180 / Math.PI).toFixed(1) + '°' : '—';
    const rows = [
      ['低频极点 fp1', hz(fr.pLo), at(fr.pLo, -1), '芯片内 Ro 与 C12', '近似积分，提供 300 V/V 的直流增益，减小稳态误差', '不单独设计；C12 定了它就定了'],
      ['输出极点', hz(fr.out), at(fr.out, -1), '负载 R 与 Co', '功率级主极点，随负载移动', '电流模式下 fc 与它基本无关'],
      ['零点 fz', hz(fr.z), at(fr.z, 1), 'R13 与 C12', '在 fc 之前补回相位', '太高：PM 不足；高于 fp2 时补偿器形状失效；太低：C12 大，瞬态恢复慢'],
      ['R13（平台增益）', 'H·gm·R13 = ' + dB(U.H * U.gm * r.k.R13), '—', '目标 fc', '决定穿越频率', '太大：fc 过高；太小：带宽低，负载阶跃跌落大'],
      ['高频极点 fp2', hz(fr.pHi), at(fr.pHi, -1), 'R13 与 C14', '抵消 ESR 零点，衰减 COMP 上的开关纹波', '离 ESR 零点太远：环路在高频变平或在 fc 处多吃相位'],
      ['ESR 零点', hz(fr.esr), at(fr.esr, 1), '主电容 ESR 与容量', '电解电容时常低于 fc，使 fc 附近对象增益 ≈ Resr/Ri、相位接近 0°', 'ESR 随温度变化大，低温下 fc 会升高'],
      ['陶瓷 + ESR 极点', hz(fr.cer), at(fr.cer, -1), 'Resr 与 Cb、Cc', '陶瓷电容旁路掉 ESR，恢复 −20 dB/dec', '陶瓷电容加多时它会下移到 fc 附近，吃掉相位'],
      ['采样双极点', hz(fr.cot), isFinite(fc) ? ph(PS.Hcot(C.jw(fc), r.m.Tx)).toFixed(1) + '°' : '—', r.m.boost ? 'Toff = D′/fs' : 'Ton = D/fs', '电流环每周期采样一次带来的相移', 'fc 推到 fs/5 以上时不能忽略']];
    if (r.m.boost) rows.splice(2, 0, ['右半平面零点', hz(fr.rhpz), at(fr.rhpz, -1), 'R·D′²/L', '升压区固有，增益上升而相位滞后', 'fc 超过 fRHPZ/5 时 PM 迅速下降，补偿器无法抵消']);
    return { head: ['极零点 / 元件', '位置（当前值）', 'fc 处相移', '由谁决定', '作用', '放错的后果'], rows };
  },
  quiz: [['主电容从 100 µF 聚合物（24 mΩ）换成 470 µF 电解（50 mΩ），ESR 零点和 C14 怎么变？', 'ESR 零点从 66 kHz 降到约 6.8 kHz，落到 fc 以下。fc 附近对象增益变成 Resr/Ri，基本是平的。C14 要跟着把极点放到 6.8 kHz 附近对消它，所以 R13·C14 时间常数增大约 10 倍（推荐值：聚合物 5.62 kΩ·430 pF ≈ 2.4 µs，电解 24.3 kΩ·1 nF ≈ 24 µs）。'],
    ['电解电容的 ESR 在 −20 °C 时增大到 3 倍，环路会怎样？', 'fc 附近对象增益 ≈ Resr/Ri，也增大约 3 倍（+9.5 dB），fc 升高到 2～3 倍（默认推荐值 14.6 kHz → 37 kHz，PM 79° → 52°），逼近 fs/10；ESR 零点同时下移，与 C14 极点不再对齐。所以要按最低温度下的 ESR 核算。'],
    ['把 Vin 拖到 12 V，推荐的 fc 为什么变低了？', '进入升压区后出现右半平面零点 R·D′²/(2πL)。12 V→19.5 V、5 A 时 D′ ≈ 0.6，fRHPZ 约 48 kHz，推荐值把 fc 限制在它的 1/5 以内，同时 fs/10 仍然适用。'],
    ['GCS = 0.2 在环路里起什么作用？换成 5 mΩ 采样电阻，R13 要怎么改？', 'COMP 电压先缩小到 1/5 再作电流阈值，等效采样电阻 Ri = Rs/GCS，环路增益与 1/Rs 成正比。Rs 从 3 mΩ 改到 5 mΩ，增益降为 3/5；要保持 fc 不变，R13 × 5/3，C12、C14 × 3/5，零极点频率不变。']],
  refs: ['MPS, MP2980 数据手册 Rev.1.0（2023-11）：Electrical Characteristics（gm、AEA、GCS）、Application Information 式 (26)～(33)、Figure 14 典型应用电路',
    'Jian Li, F. C. Lee, "New Modeling Approach and Equivalent Circuit Representation for Current-Mode Control", IEEE TPEL, 2010（电流型 COT 采样双极点）'],
});
})(typeof window !== 'undefined' ? window : globalThis);
