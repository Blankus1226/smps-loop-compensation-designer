// 独立解析式、矩阵对照和边界条件。只依赖 Node.js。
const assert = require('node:assert/strict');
const PS = require('./load')(), C = PS.C;
const near = (x, y, tol = 1e-8) => assert.ok(Math.abs(x - y) <= tol * Math.max(1, Math.abs(y)), x + ' ≠ ' + y);

// T=K/(1+s/ω)^3，−180° 在 √3·ω 处，|T|=K/8。K=16 时相位穿越早于 fc。
for (const k of [4, 8, 16]) {
  const mg = PS.margins(s => {
    const p = C.lin(s, 2 * Math.PI * 1000);
    return C.div(C.of(k), C.mul(p, C.mul(p, p)));
  }, 10, 1e5);
  near(mg.gm, PS.dB(8 / k), 0.001);
  near(mg.fgm, Math.sqrt(3) * 1000, 0.0001);
}
// 纯延时叠加幅值斜率，−540° 比 −180° 更接近单位增益。
const delayed = PS.margins(s => C.sc(C.exp(C.sc(s, -0.001)), 1400 * 2 * Math.PI / s.im), 10, 2000);
near(delayed.fgm, 1500, 0.0001);
near(delayed.gm, PS.dB(1500 / 1400), 0.001);
const rising = PS.margins(s => C.sc(C.exp(C.sc(s, 0.001)), 0.5), 10, 900);
near(rising.fgm, 500, 0.0001);
near(rising.gm, PS.dB(2));
assert.equal(PS.margins(() => C.ONE, 1, 100).gm, Infinity);
console.log('PASS 增益裕度正负号、反向穿越、多次穿越和无穿越');

let comparisons = 0;
for (const i of [0, 1, 2]) {
  const base = PS.preset(i), op = PS.opPoint(base, base.Vin, base.Io);
  if (i === 0) near(PS.Gvd(op, base, C.ZERO).Gvd.re, base.Vin * op.R / (op.R + op.Rs));
  else near(C.abs(PS.Gvd(op, base, C.of(2 * Math.PI * op.frhpz)).Gvd), 0);
  for (const mode of ['vmc', 'acm', 'pcmc', 'coti', 'cotr']) {
    if (mode === 'cotr' && i !== 0) continue;
    for (const impl of mode.startsWith('cot') ? ['analog'] : ['analog', 'digital']) {
      const R = PS.design({ ...base, mode, impl });
      assert.ok(!R.fatal, R.fatal);
      assert.ok(R.fcTarget <= R.P.fs / (impl === 'digital' ? 20 : 10));
      assert.ok(R.fcTarget <= R.frhpzWorst / 5);
      if (R.inner) assert.ok(R.fcTarget <= R.fci / 5);
      for (const f of PS.logspace(R.fmin, 0.99 * R.fmax, 32)) {
        const s = C.jw(f), w = PS.rows(R.op, R.P, s), { r3, kvc } = PS.law(R.ctx, s);
        for (const closed of [false, true]) {
          if (closed) r3[1] = C.add(r3[1], C.mul(kvc, R.gc(s)));
          const [x, y] = PS.solveC([w.r1, w.r2, r3], [[C.ZERO, C.ZERO, kvc], [C.ZERO, w.io2, C.ZERO]]);
          const v = PS.solve(R.op, R.P, s, r3, kvc);
          [v.iL, v.vo, v.d, v.Zo].forEach((actual, j) => {
            const ref = j < 3 ? x[j] : C.neg(y[1]);
            near(actual.re, ref.re);
            near(actual.im, ref.im);
            comparisons++;
          });
        }
      }
    }
  }
}
console.log('PASS 开环、闭环与高斯消元对照 ' + comparisons + ' 个复数，直流增益、RHPZ 和 fc 约束');

const highLC = PS.design({ L: 1e-6, C: 10e-6, fs: 497e3 });
assert.ok(highLC.fcTarget <= 49700);
assert.ok(highLC.warn.some(x => x.includes('LC')));
const unreachable = PS.design({ ...PS.preset(1), VinMin: 1 });
assert.ok(!unreachable.fatal && unreachable.warn.some(x => x.includes('不可达')));
const corners = PS.sweep(unreachable);
near(unreachable.frhpzWorst, Math.min(...corners.filter(r => !r.err).map(r => r.op.frhpz)));
near(corners.find(r => r.worst).pmMin, Math.min(...corners.filter(r => !r.err).map(r => r.pmMin)));
console.log('PASS 排除不可达工况并提示，按最小 PM 标记最差工况');

for (const [s, v] of [['4.7uH', 4.7e-6], ['2.2 µF', 2.2e-6], ['10kΩ', 1e4], ['1,200 Hz', 1200], ['3e-6', 3e-6]]) {
  near(PS.parseSI(s), v, 1e-13);
}
for (const s of ['10uBAD', '1.2.3', '1e-', '4,7', '', '1e400']) assert.ok(Number.isNaN(PS.parseSI(s)));
assert.ok(Number.isNaN(PS.parseSI('10uF', 'H')));
for (const p of [null, [], {}, { L: -1 }, { fs: 0 }, { Vref: 5 }, { adcBits: 12.3 }, { mode: 'unknown' },
  { eR: 30 }, { m: null }, { manual: true, m: { fp1: 'bad' } }, { impl: 'digital', fcAuto: false, fc: 250e3 }]) {
  assert.throws(() => PS.importParams(p));
}
const legacy = PS.importParams({ ...PS.preset(1), m: { type: 2 }, _ver: 1, _other: 1 });
assert.ok(legacy.m.fp1 > 0 && !('_other' in legacy));
assert.ok(!PS.design({ RL: 0, Rc: 0, Ron: 0, seRatio: 0 }).fatal);
assert.ok(PS.design({ manual: true, m: { fz1: 1e5, fp1: 1e5 } }).fatal);
console.log('PASS SI 单位、JSON 导入、物理边界与不可能实现的 RC 参数');

// 用已知 PWM 跳变隔离测试装载时序，保持对象、控制值和观测窗口不变。
{
  const sim = require('./load')();
  const R = sim.design({ impl: 'digital', fcAuto: false, fc: 20000 });
  const pwm = Math.round(sim.digInit(R).u0);
  const warm = Math.round(10 * R.P.fs / R.mg.fc);
  const at = delay => {
    let count = 0;
    sim.FixedCtrl = () => ({ step: () => pwm + (count++ >= warm ? 20 : 0) });
    R.ctx.dig.tc = delay / R.P.fs;
    return sim.simulate(R).rec.iL.filter((_, i) => i % 40 === 20);
  };
  const immediate = at(0), single = at(1), double = at(2);
  assert.ok(immediate[0] > single[0] + 0.1);
  assert.ok(single[1] > double[1] + 0.1);
  near(immediate[0], double[2], 0.002);
}
console.log('PASS 零延时、单周期和双周期 PWM 装载时序');
