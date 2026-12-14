# SMPS Loop Compensation Designer

An offline tool for designing and learning feedback-loop compensation for switching power supplies (Buck / Boost / Buck-Boost). It covers voltage mode, peak/average current mode, COT and digital control, with automatic compensator design, Bode / transient analysis, and LTspice / PSIM / C-code export. It also includes an interactive course on loop compensation theory.

Everything ships as a single, dependency-free HTML file (pure JavaScript). There are also Windows desktop builds: an Electron portable exe and a lighter pywebview + PyInstaller exe. The UI is in Chinese; abbreviations such as fc, PM and RHPZ are kept in English and have hover tooltips.

![Design view](docs/screenshots/design_buck.png)

## Features

**Power stage (CCM averaged small-signal model)**
- Buck, Boost, inverting Buck-Boost, with inductor DCR, MOSFET Rds(on) and capacitor ESR.
- DCM boundary warning.
- Operating-point sweep over Vin × Io (min/nom/max), with fc / PM / GM per point and the worst-case phase margin highlighted.

**Control modes**
- Voltage mode (VMC)
- Peak current mode (PCMC, Ridley model with exact sampling gain He(s))
- Average current mode (ACM, inner current loop + outer voltage loop)
- Current-mode and ripple-based COT (Jian Li models, including the ESR stability criterion)

**Compensators**
- Op-amp Type I / II / III, OTA (gm) Type II / III.
- Pole/zero frequencies and RC values, rounded to selectable E6–E192 series (defaults E96 for R and E24 for C). The loop is recomputed with the rounded values.
- SVG schematic with annotated component values.

**Digital compensation**
- Redesign approach: s-domain design including the digital delay, then discretization (Tustin with prewarping, or matched pole-zero).
- ADC resolution, DPWM resolution and computation delay are modelled.
- Outputs floating-point and int32 fixed-point coefficients (automatic Q format) and portable fixed-point C code with anti-windup. Quantized coefficients are re-evaluated on the Bode plot.

**Automatic design**
- Venable K-factor method with automatic Type selection and fc recommendation (fs, RHPZ and digital-delay limits).
- Classic Type III placement for VMC.
- Manual fine-tuning of poles, zeros and gain with live updates.

**Analysis**
- Bode plots of plant, compensator and loop gain, with fc / PM / GM markers and hover readout.
- Load-step transient from a cycle-by-cycle switching simulation, overlaid with the small-signal prediction (numerical inverse Laplace).

**Export**
- Design parameters as JSON (import/export), Bode plots as PNG.
- LTspice averaged-model netlist (.ac loop measurement) and switching-level transient netlist.
- PSIM parameter file and s-domain coefficients.
- C code.

**Learning mode**
- Interactive lessons cover signals & systems basics, Laplace / z-transforms, Bode asymptotes, Nyquist, averaging, PM/GM, K-factor, RHP zero, subharmonic oscillation and slope compensation, COT, sampling / ZOH / quantization, every compensator type (Type I/II/III, OTA, PI, PID, 2P2Z/3P3Z).
- Each lesson has sliders with live Bode plots, step-by-step calculations using the current values, a table explaining the role of each pole/zero, and review questions.
- Four complete worked design examples that can be loaded into the designer.
- A reference table of 21 typical controller ICs, plus a check of the tool's formulas against the TPS54560 datasheet example.

## Screenshots

| Dark theme | Learning mode |
|---|---|
| ![](docs/screenshots/design_dark.png) | ![](docs/screenshots/learn_ex1.png) |
| Operating-point sweep | Load-step transient |
| ![](docs/screenshots/sweep.png) | ![](docs/screenshots/step.png) |

## Quick start

Download from [Releases](../../releases). None of them needs installation or network access.

| File | Notes |
|---|---|
| `smps-loop-compensation-designer.html` | Open in any modern browser |
| `smps-loop-compensation-designer-<version>-electron-portable.exe` | Electron desktop app (~100 MB, bundles Chromium) |
| `smps-loop-compensation-designer.exe` | pywebview desktop app (~15 MB, uses the system WebView2) |

The desktop builds add native "Save as" dialogs and open local datasheets from a `数据手册\` folder next to the exe.

To build from source:

```bash
python build.py        # inline src/*.css and src/*.js into dist/<name>.html
npm install            # Electron + electron-builder
npm start              # run the Electron app
npm run dist           # package the Electron portable exe into release/
python build.py exe    # package the pywebview exe (requires pywebview, pyinstaller)
```

## Project layout

```
src/            JavaScript modules, CSS and the HTML template
  core.js       complex math, linear solver, E-series rounding
  model.js      DC operating point and CCM averaged small-signal model
  loops.js      modulator laws, plant and inner-loop transfer functions per control mode
  comp.js       compensators: K-factor / classic placement, RC realization
  digital.js    discretization, quantization, C code generation
  design.js     overall design pipeline
  sim.js        cycle-by-cycle switching simulation
  netlist.js    LTspice averaged netlist, PSIM, JSON export
  netsw.js      LTspice switching-level transient netlist
  learn*.js     learning-mode lessons
  ui_*.js       user interface
electron/       Electron desktop shell (main process + preload bridge)
app.py          pywebview desktop shell (native save dialogs)
build.py        build script
test/           Node.js and Python verification scripts
```

## Tests

```bash
npm test                # analytic, regression, switching simulation and lesson checks
node test/t_c.js        # compile C controllers and compare to JS (GCC, or set CC)
python build.py         # refresh the HTML before the UI checks
python test/t_ui.py     # headless Edge UI checks
python test/t_spice.py avg  # LTspice frequency response
python test/t_spice.py sw   # LTspice switching transients
```

Set `EDGE_EXE` and `LTSPICE_EXE` to override the Windows paths used by the UI and circuit tests. The optional screenshot script `shots.py` has its own browser path.

Gain margin uses the negative-real-axis crossing closest to 0 dB within the scanned range. The displayed crossover and phase margin use the last downward unity-gain crossing. The sweep also reports the minimum phase margin across crossings. Inspect the full response in cases with multiple crossings.

For ripple-based COT, large load steps can cause repeated comparator triggers. Compare the switching waveforms directly in this case. The LTspice switching netlist loads the controller on the next PWM edge. Use the built-in simulation or averaged model for zero or multi-cycle delays.

## Disclaimer

This tool is for design exploration and education. Always verify a compensation design with simulation and bench measurements before using it in hardware.

## License

[MIT](LICENSE)
