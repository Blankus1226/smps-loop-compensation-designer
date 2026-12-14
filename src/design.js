/* 设计总流程：参数 → 工作点 → （内环）→ 外环被控对象 → 自动/手动补偿 → RC/数字实现 → 环路与裕度 */
(function (G) {
'use strict';
const PS = G.PS, C = PS.C, TAU = 2 * Math.PI;

PS.MODES = { vmc: '电压模式 VMC', pcmc: '峰值电流模式 PCMC', acm: '平均电流模式 ACM', coti: '电流型 COT', cotr: '纹波型 COT' };
PS.TOPOS = { buck: 'Buck', boost: 'Boost', buckboost: 'Buck-Boost（反相）' };

PS.DEFAULTS = {
  name: '', topo: 'buck', mode: 'vmc', impl: 'analog', family: 'opamp',
  VinMin: 10, Vin: 12, VinMax: 14, Vo: 5, IoMin: 0.3, Io: 3, IoMax: 3,
  fs: 500e3, L: 4.7e-6, RL: 10e-3, C: 44e-6, Rc: 5e-3, Ron: 15e-3, Dmax: 0.92,
  Vref: 0.8, Vm: 1.0, Ri: 0.1, seRatio: 0.5, R1: 10e3, gm: 1e-3, RbOta: 10e3, Vcmax: 5,
  compType: 'auto', method: 'kfactor', fcAuto: true, fc: 30e3, pm: 60,
  fciAuto: true, fci: 50e3, pmi: 60, Rci: 10e3,
  roundE: true, eR: 96, eC: 24,   // 圆整系列：电阻 / 电容
  adcBits: 12, adcFs: 3.3, fclk: 200e6, tcRatio: 1.0, dacBits: 12, dacFs: 3.3, disc: 'tustin',
  stepFrom: 0.5, stepTo: 1.0, tol: 1.0,
  manual: false, m: { type: 3, fz1: 2e3, fz2: 5e3, fp1: 60e3, fp2: 250e3 },
};

PS.PRESETS = [
  { name: '12V→5V Buck · 电压模式 Type III（模拟运放）', p: {} },
  { name: '5V→12V Boost · 峰值电流模式（OTA）', p: { topo: 'boost', mode: 'pcmc', family: 'ota', VinMin: 4.5, Vin: 5, VinMax: 5.5, Vo: 12, IoMin: 0.1, Io: 1, IoMax: 1, fs: 400e3, L: 10e-6, RL: 15e-3, C: 66e-6, Rc: 3e-3, Ron: 20e-3, Ri: 0.25, compType: 'auto' } },
  { name: '12V→−5V Buck-Boost · 数字电压模式', p: { topo: 'buckboost', mode: 'vmc', impl: 'digital', VinMin: 10, Vin: 12, VinMax: 14, Vo: 5, IoMin: 0.2, Io: 2, IoMax: 2, fs: 200e3, L: 22e-6, RL: 20e-3, C: 220e-6, Rc: 10e-3, Ron: 20e-3 } },
  { name: '12V→1.2V Buck · 纹波型 COT（D-CAP 类）', p: { topo: 'buck', mode: 'cotr', VinMin: 10, Vin: 12, VinMax: 14, Vo: 1.2, IoMin: 0.5, Io: 6, IoMax: 6, fs: 500e3, L: 1e-6, RL: 3e-3, C: 220e-6, Rc: 6e-3, Ron: 8e-3, Vref: 0.6, compType: 'auto' } },
  { name: '48V→12V Buck · 平均电流模式（双环）', p: { topo: 'buck', mode: 'acm', VinMin: 36, Vin: 48, VinMax: 60, Vo: 12, IoMin: 0.5, Io: 5, IoMax: 5, fs: 200e3, L: 33e-6, RL: 15e-3, C: 100e-6, Rc: 5e-3, Ron: 20e-3, Ri: 0.1, Vm: 2 } },
  { name: '12V→3.3V Buck · 数字峰值电流模式', p: { topo: 'buck', mode: 'pcmc', impl: 'digital', VinMin: 9, Vin: 12, VinMax: 15, Vo: 3.3, IoMin: 0.3, Io: 4, IoMax: 4, fs: 300e3, L: 4.7e-6, RL: 8e-3, C: 150e-6, Rc: 4e-3, Ron: 12e-3, Ri: 0.15 } },
];
PS.preset = i => Object.assign(PS.clone(PS.DEFAULTS), PS.clone(PS.PRESETS[i].p), { name: PS.PRESETS[i].name });

// 表单、导入、直接调用设计函数共用同一套数值规则。
const zeroAllowed = new Set(['RL', 'Ron', 'Rc', 'IoMin', 'tcRatio', 'seRatio', 'stepFrom', 'stepTo']);
PS.validNumber = function (key, v) {
  if (!Number.isFinite(v) || v < 0 || (v === 0 && !zeroAllowed.has(key))) return false;
  if (key === 'Dmax') return v <= 1;
  if (key === 'adcBits' || key === 'dacBits') return Number.isInteger(v) && v <= 31;
  if (key === 'eR' || key === 'eC') return !!PS.E_SERIES[v];
  return true;
};
const choices = {
  mode: Object.keys(PS.MODES), topo: Object.keys(PS.TOPOS), impl: ['analog', 'digital'],
  family: ['opamp', 'ota', 'digital'], disc: ['tustin', 'mpz'], method: ['kfactor', 'classic'],
  compType: ['auto', 'none', 1, 2, 3, '1', '2', '3'],
};
PS.validateParams = function (P) {
  for (const [k, def] of Object.entries(PS.DEFAULTS)) {
    const v = P[k];
    if (choices[k] ? !choices[k].includes(v) : typeof def === 'number' ? !PS.validNumber(k, v) : typeof v !== typeof def)
      return '参数 ' + k + ' 无效';
  }
  if (!P.m || ![1, 2, 3].includes(P.m.type) ||
      !['fz1', 'fz2', 'fp1', 'fp2'].every(k => PS.validNumber(k, P.m[k]))) return '手动微调参数无效';
  if (P.compType === 'none' && P.mode !== 'cotr') return '无误差放大器仅适用于纹波型 COT';
  if (P.impl === 'digital') {
    if (P.Vref > P.adcFs) return '采样目标电压不能超过 ADC 满量程';
    if ((!P.fcAuto && P.fc >= P.fs / 2) || (P.mode === 'acm' && !P.fciAuto && P.fci >= P.fs / 2))
      return '数字补偿器的穿越频率必须低于 Nyquist 频率 fs/2';
    if (Math.round(P.fclk / P.fs) > 2147483647) return 'PWM 周期计数超出 int32 范围';
  } else if (P.Vref >= P.Vo && P.compType !== 'none') return '模拟反馈分压要求 Vref 小于输出电压 |Vo|';
  return '';
};

// 只接收已知配置字段。先构造并校验完整副本，避免导入失败时破坏正在编辑的设计。
PS.importParams = function (input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      !Object.keys(PS.DEFAULTS).some(k => k !== 'name' && Object.hasOwn(input, k)))
    throw new Error('未找到设计参数');
  const P = PS.clone(PS.DEFAULTS);
  for (const k of Object.keys(P)) {
    if (!Object.hasOwn(input, k)) continue;
    if (k !== 'm') P[k] = input[k];
    else {
      if (!input.m || typeof input.m !== 'object' || Array.isArray(input.m)) throw new Error('手动微调参数无效');
      for (const key of Object.keys(P.m)) if (Object.hasOwn(input.m, key)) P.m[key] = input.m[key];
    }
  }
  const error = PS.validateParams(P);
  if (error) throw new Error(error);
  return P;
};

// 数字链路参数；采样点在 PWM 周期起点前 tc 处，新值在周期起点装载
PS.digParams = function (P, op) {
  const Npwm = Math.max(16, Math.round(P.fclk / P.fs)), tc = P.tcRatio / P.fs;
  return {
    Npwm, tc, Kadc: (Math.pow(2, P.adcBits) - 1) / P.adcFs, Kdac: P.dacFs / (Math.pow(2, P.dacBits) - 1),
    Td: tc + op.D / P.fs, adcMax: Math.pow(2, P.adcBits) - 1, dacMax: Math.pow(2, P.dacBits) - 1,
  };
};
PS.mkCtx = function (P, op, base) {
  const ctx = { P, op, H: P.Vref / P.Vo, Ts: 1 / P.fs, mode: P.mode, impl: P.impl, dig: PS.digParams(P, op) };
  ctx.Se = base && base.Se !== undefined ? base.Se : P.seRatio * op.Sf;
  if (base) { ctx.Gci = base.Gci; ctx.Gdi = base.Gdi; }
  return ctx;
};

// 标称点始终参与限幅。不可达工况没有可用的 RHPZ，不能用占空比占位值参与设计。
PS.worstRhpz = function (P, op) {
  if (P.topo === 'buck') return Infinity;
  let limit = op.frhpz;
  for (const vin of [P.VinMin, P.Vin, P.VinMax]) {
    for (const io of [P.IoMin, P.Io, P.IoMax]) {
      const w = PS.opPoint(P, vin, io);
      if (w.ok) limit = Math.min(limit, w.frhpz);
    }
  }
  return limit;
};
PS.autoFc = function (P, op, fci, frhpz = PS.worstRhpz(P, op)) {
  const div = P.impl === 'digital' || P.mode === 'cotr' ? 20 : 10;
  const limit = Math.min(P.fs / div, frhpz / 5, P.mode === 'acm' ? fci / 5 : Infinity);
  // 只向下取两位有效数字。3·f0 是期望下限，不能覆盖开关频率或 RHPZ 约束。
  const unit = Math.pow(10, Math.floor(Math.log10(limit)) - 1);
  return Math.min(limit, Math.floor(limit / unit + 1e-10) * unit);
};
PS.autoFci = function (P, op) {
  const dig = P.impl === 'digital';
  return PS.nice(Math.max(P.fs / (dig ? 20 : 10), Math.min(op.f0 * 3, P.fs / (dig ? 8 : 5))));
};

PS.design = function (Pin) {
  const P = { ...PS.DEFAULTS, ...Pin }, R = { P, warn: [], info: [] };
  if (P.m && typeof P.m === 'object' && !Array.isArray(P.m)) P.m = { ...PS.DEFAULTS.m, ...P.m };
  if (P.topo !== 'buck' && P.mode === 'cotr') { P.mode = 'coti'; R.warn.push('纹波型 COT 仅适用于 Buck，已改为电流型 COT'); }
  if ((P.mode === 'coti' || P.mode === 'cotr') && P.impl === 'digital') { P.impl = 'analog'; R.warn.push('COT 为模拟控制方式，不提供数字实现，已切换为模拟'); }
  if (P.impl === 'digital') P.family = 'digital';
  else if (P.family === 'digital') P.family = 'opamp';
  const error = PS.validateParams(P);
  if (error) { R.fatal = error; return R; }
  const op = R.op = PS.opPoint(P, P.Vin, P.Io);
  if (!op.ok) { R.fatal = op.err; return R; }
  const ctx = R.ctx = PS.mkCtx(P, op), dig = P.impl === 'digital', dg = ctx.dig;
  const limits = dig ? PS.digInit(R) : null;
  R.fmax = dig ? P.fs / 2 : (P.mode === 'pcmc' ? P.fs * 0.97 : P.fs);
  R.fmin = Math.min(op.f0, P.fs / 1000) / 20;

  // ---------- ACM 内环 ----------
  if (P.mode === 'acm') {
    const fci = R.fci = P.fciAuto ? PS.autoFci(P, op) : P.fci;
    if (fci < 2.5 * op.f0) R.warn.push('电流内环 fci = ' + PS.fmt(fci, 'Hz') + ' 接近 LC 谐振 f0 = ' + PS.fmt(op.f0, 'Hz') + '，内环增益在谐振处有峰，可能多次穿越');
    const Pi = s => PS.innerPlant(ctx, s);
    const kd = PS.kfactor(Pi, fci, P.pmi, { type: 2, family: 'opamp', fpMax: dig ? 0.45 * P.fs : 0 });
    R.inner = { kd, fc: fci, plant: Pi };
    if (dig) {
      const dc = PS.discretize(kd.cp, ctx.Ts, P.disc, fci);
      let qz;
      try { qz = PS.quantize(dc, { eMax: dg.adcMax, uMax: limits.uimax }); }
      catch (e) { R.fatal = '电流内环：' + e.message; return R; }
      R.inner.dc = dc; R.inner.qz = qz;
      ctx.Gdi = s => PS.dEval(qz, s, ctx.Ts);
    } else {
      const rz = PS.realize(kd.cp, 'opamp', { R1: P.Rci, round: P.roundE, eR: P.eR, eC: P.eC, Rb: false });
      R.inner.rz = rz;
      ctx.Gci = s => PS.compEval(rz.cpReal, s);
    }
    const gi = dig ? ctx.Gdi : ctx.Gci;
    R.inner.T = s => C.mul(Pi(s), gi(s));
    R.inner.mg = PS.margins(R.inner.T, R.fmin, R.fmax);
    kd.warn.forEach(w => R.warn.push('电流内环：' + w));
  }

  // ---------- 外环 ----------
  const Pl = R.Pl = s => PS.plantP(ctx, s);
  const kin = R.kin = dig ? dg.Kadc * ctx.H : 1;          // 数字：vo → ADC 码
  const Pd = R.Pd = s => C.sc(Pl(s), kin);                // 设计用对象（数字为 码/码）
  R.frhpzWorst = PS.worstRhpz(P, op);
  const fc = R.fcTarget = P.fcAuto ? PS.autoFc(P, op, R.fci || P.fs, R.frhpzWorst) : P.fc;
  if (P.mode === 'vmc' && fc < 3 * op.f0) R.warn.push('目标 fc 低于 3 倍 LC 谐振频率，可能多次穿越 0 dB，请检查各工况下的 Bode 图');
  const fam = P.family === 'ota' ? 'ota' : 'opamp', H0 = ctx.H;
  if (P.mode === 'cotr' && P.compType === 'none') {
    R.noLoop = true;
  } else {
    let kd;
    const opt = { type: P.compType, family: fam, H0, fpMax: dig ? 0.45 * P.fs : 0 };
    if (P.manual) kd = PS.manualComp(Pd, fc, P.m, { family: fam, H0 });
    else if (P.method === 'classic' && P.mode === 'vmc' && fam === 'opamp' && !dig) kd = PS.classic3(Pd, fc, op, P);
    else kd = PS.kfactor(Pd, fc, P.pm, opt);
    R.kd = kd; kd.warn.forEach(w => R.warn.push(w));
    if (P.method === 'classic' && !(P.mode === 'vmc' && fam === 'opamp' && !dig) && !P.manual) R.info.push('经典放置法只用于模拟运放 VMC，已改用 K 因子法');
    if (dig) {
      R.dc = PS.discretize(kd.cp, ctx.Ts, P.disc, fc);
      try { R.qz = PS.quantize(R.dc, { eMax: dg.adcMax, uMax: limits.umax }); }
      catch (e) { R.fatal = '电压外环：' + e.message; return R; }
      R.gcIdeal = s => PS.compEval(kd.cp, s);                     // s 域原型（码/码）
      R.gcPlot = s => PS.dEval(R.qz, s, ctx.Ts);
      R.gcFloat = s => PS.dEval(R.dc, s, ctx.Ts);
      R.gc = s => C.sc(R.gcPlot(s), kin);                          // vc/(−vo)
    } else {
      R.rz = PS.realize(kd.cp, fam, { R1: P.R1, Vref: P.Vref, Vo: P.Vo, gm: P.gm, Rb_ota: P.RbOta, round: P.roundE, eR: P.eR, eC: P.eC });
      R.gcIdeal = s => PS.compEval(kd.cp, s);
      R.gcPlot = s => PS.compEval(R.rz.cpReal, s);
      R.gc = R.gcPlot;
      if (R.rz.bad) { R.fatal = '无法实现正值 RC 元件，请调低零点或调高对应极点'; return R; }
    }
    R.T = s => C.mul(Pd(s), R.gcPlot(s));
    R.Tideal = s => C.mul(Pd(s), R.gcIdeal(s));
    R.mg = PS.margins(R.T, R.fmin, R.fmax);
  }
  PS.checks(R);
  return R;
};

})(typeof window !== 'undefined' ? window : globalThis);
