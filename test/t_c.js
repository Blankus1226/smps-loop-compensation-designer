// 逐拍比较实际编译的 C 控制器和 BigInt 仿真。CC 可指定 GCC 或 Clang。
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const PS = require('./load')();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smps-ctrl-'));
const exe = path.join(tmp, process.platform === 'win32' ? 'ctrl.exe' : 'ctrl');
const cases = [PS.preset(2), PS.preset(5), { ...PS.preset(4), impl: 'digital' },
  { ...PS.preset(2), disc: 'mpz', fclk: 210.6e6 }, { ...PS.preset(5), adcBits: 24, dacBits: 24 }];
try {
  for (const P of cases) {
    const R = PS.design(P);
    assert.ok(!R.fatal, R.fatal);
    const ini = PS.digInit(R), max = R.ctx.dig.adcMax;
    const seq = [0, 12, -42, 0, max, max, -max, -max, 0,
      ...Array.from({ length: 200 }, (_, i) => Math.round(max * Math.sin(i * 1.7)))];
    const cv = PS.FixedCtrl(R.qz, ini.umin, ini.umax, ini.u0);
    const ci = R.inner && PS.FixedCtrl(R.inner.qz, ini.uimin, ini.uimax, ini.ui0);
    const expected = seq.map(e => {
      const u = cv.step(e);
      return ci ? ci.step(u - Math.abs(e)) : u;
    });
    const program = [
      R.code, '#include <stdio.h>', 'int main(void) {',
      '  cv_t cv; cv_init(&cv, ' + Math.round(ini.u0) + ');',
      ci ? '  ci_t ci; ci_init(&ci, ' + Math.round(ini.ui0) + ');' : '',
      '  int32_t seq[] = {' + seq.join(',') + '};',
      '  for (int i = 0; i < ' + seq.length + '; ++i) {',
      '    int32_t e = seq[i], u = cv_step(&cv, e);',
      ci ? '    u = ci_step(&ci, u - (e < 0 ? -e : e));' : '',
      '    printf("%ld\\n", (long)u);',
      '  }', '  return 0;', '}',
    ].join('\n');
    fs.writeFileSync(path.join(tmp, 'ctrl.c'), program);
    execFileSync(process.env.CC || 'gcc', ['-std=c11', '-O2', '-Wall', '-Werror', '-ftrapv', 'ctrl.c', '-o', exe], { cwd: tmp });
    const actual = execFileSync(exe, [], { encoding: 'utf8' }).trim().split(/\s+/).map(Number);
    assert.deepEqual(actual, expected);
    console.log('PASS', P.mode, P.disc, P.adcBits + ' bit', actual.length + ' 个采样点');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
