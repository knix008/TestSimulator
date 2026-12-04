// The analysis systems, boundary conditions and result quantities. The user interface (toolbox,
// outline, details, ribbon, result lists) is drawn from these tables; the solver reads the same
// keys (crates/sim-core). Labels: i18n keys sys.<id>, bc.<id>, set.<key>, res.<key>.

export const GROUPS = [
  { id: 'structural', icon: 'simStatic' },
  { id: 'dynamics', icon: 'simModal' },
  { id: 'thermal', icon: 'simThermal' },
  { id: 'fluid', icon: 'simFluid' },
  { id: 'electromagnetic', icon: 'simMagnetic' },
  { id: 'acoustic', icon: 'simAcoustic' },
  { id: 'optimization', icon: 'simTopology' },
];

// Setting field: [key, type, default, unit kind | options, min, max, step]
const num = (key, def, kind = 'ratio', min = -1e30, max = 1e30, step = 1) => ({ key, type: 'number', def, kind, min, max, step });
const int = (key, def, min, max) => ({ key, type: 'number', def, kind: 'count', min, max, step: 1, integer: true });
const sel = (key, def, options) => ({ key, type: 'select', def, options });
const bool = (key, def) => ({ key, type: 'bool', def });
const vec = (key, def, kind) => ({ key, type: 'vector', def, kind });
const table = (key, def, cols) => ({ key, type: 'table', def, cols });

const STRUCT_BCS = ['fixed', 'displacement', 'frictionless', 'symmetry', 'cyclic', 'elastic', 'remoteDisplacement', 'bushing', 'force', 'pressure', 'moment', 'bearing', 'remoteForce', 'pointMass', 'gravity', 'acceleration', 'rotation', 'thermal'];
const SUPPORTS = ['fixed', 'displacement', 'frictionless', 'symmetry', 'cyclic', 'elastic', 'remoteDisplacement', 'bushing'];
// Vibration analyses: the supports and point masses (they change the frequencies).
const VIBRATION_BCS = [...SUPPORTS, 'pointMass'];
// Static analyses also take bolt pretension.
const STATIC_BCS = [...STRUCT_BCS, 'boltPretension'];
const THERMAL_BCS = ['temperature', 'convection', 'heatFlux', 'heatFlow', 'radiation', 'surfaceRadiation', 'heatGeneration', 'heatPower', 'bodyTemperature'];

export const SYSTEMS = {
  static: {
    group: 'structural', icon: 'simStatic', analysis: 'static', bcs: STATIC_BCS, contacts: true,
    settings: [num('referenceTemperature', 22, 'temperature', -273, 5000, 1), int('loadSteps', 1, 1, 100),
      // Adaptive refinement: solve, estimate the stress error, refine the worst elements, again.
      bool('adaptive', false), { ...int('adaptiveSteps', 3, 1, 10), if: 'adaptive' }, { ...num('adaptiveTarget', 0.05, 'ratio', 0.0001, 1, 0.01), if: 'adaptive' }, { ...num('adaptiveFraction', 0.3, 'ratio', 0.02, 1, 0.05), if: 'adaptive' }],
    results: ['displacement', 'ux', 'uy', 'uz', 'vonMises', 'principal1', 'principal2', 'principal3', 'maxShear', 'intensity', 'sx', 'sy', 'sz', 'sxy', 'syz', 'szx', 'strain', 'safety', 'failure', 'errorIndicator'],
    outputs: ['maxDisplacement', 'maxVonMises', 'minSafety', 'mass', 'estimatedError'],
  },
  // A fine mesh of a box region driven by a coarse solution of the whole model on its cut faces.
  submodel: {
    group: 'structural', icon: 'simSubmodel', analysis: 'submodel', bcs: ['fixed', 'pressure', 'force', 'gravity', 'acceleration', 'rotation'],
    settings: [vec('regionCenter', [0, 0, 0], 'length'), vec('regionSize', [0.04, 0.04, 0.04], 'length'), num('globalSize', 0, 'length', 0, 1e6, 0.001)],
    results: ['displacement', 'vonMises', 'principal1', 'principal3', 'maxShear', 'sx', 'sy', 'sz', 'strain', 'safety'],
    outputs: ['maxVonMises', 'globalMaxVonMises', 'maxDisplacement', 'minSafety'],
  },
  fatigue: {
    group: 'structural', icon: 'simFatigue', analysis: 'static', fixed: { fatigue: true }, bcs: STATIC_BCS, contacts: true,
    settings: [
      sel('method', 'stressLife', ['stressLife', 'strainLife']),
      sel('loading', 'fullyReversed', ['fullyReversed', 'zeroBased', 'ratio', 'history']), num('ratio', -1, 'ratio', -1, 1, 0.1),
      { ...table('loadHistory', [[0, 0], [1, 1], [2, -0.6], [3, 0.8], [4, -1], [5, 0.3], [6, 0]], [['time', 'time'], ['factor', 'ratio']]), if: 'loading=history' },
      sel('meanTheory', 'goodman', ['goodman', 'soderberg', 'gerber', 'none']), sel('stressMeasure', 'vonMises', ['vonMises', 'maxPrincipal']),
      num('loadScale', 1, 'ratio', 0, 1000, 0.1), num('designLife', 1e6, 'life', 1, 1e12, 1e5),
    ],
    results: ['life', 'damage', 'fatigueSafety', 'vonMises', 'displacement'],
    outputs: ['minLife', 'maxVonMises', 'maxDisplacement'],
  },
  nonlinear: {
    group: 'structural', icon: 'simNonlinear', analysis: 'nonlinear', bcs: STATIC_BCS, contacts: true,
    settings: [int('steps', 10, 1, 200), bool('plasticity', true), bool('largeDeflection', false), int('maxIterations', 25, 3, 100), num('tolerance', 0.005, 'ratio', 1e-5, 0.1, 0.001),
      bool('creep', false), { ...num('creepTime', 3.6e6, 'time', 1, 1e10, 3600), if: 'creep' }, { ...int('creepSteps', 20, 1, 1000), if: 'creep' },
      // Arc length: past limit points (buckling, snap-through, collapse), with an imperfection in the first buckling mode.
      bool('arcLength', false), { ...num('imperfection', 0.001, 'length', 0, 10, 0.0001), if: 'arcLength' }, { ...int('arcSteps', 100, 5, 5000), if: 'arcLength' }],
    results: ['displacement', 'ux', 'uy', 'uz', 'vonMises', 'plasticStrain', 'creepStrain', 'principal1', 'principal3', 'strain', 'safety'],
    outputs: ['maxDisplacement', 'maxVonMises', 'maxPlasticStrain', 'maxCreepStrain', 'limitLoadFactor'],
  },
  topology: {
    group: 'optimization', icon: 'simTopology', analysis: 'topology', bcs: ['fixed', 'force', 'pressure'],
    settings: [sel('body', '', '$bodies'), num('volumeFraction', 0.4, 'ratio', 0.05, 0.95, 0.05), int('iterations', 40, 1, 300), num('penalty', 3, 'ratio', 1, 5, 0.5), num('filterRadius', 1.5, 'ratio', 1, 4, 0.1), int('resolution', 40, 8, 120), num('threshold', 0.5, 'ratio', 0.05, 0.95, 0.05)],
    results: ['density'],
    outputs: ['compliance', 'keptFraction'],
  },
  modal: {
    group: 'dynamics', icon: 'simModal', analysis: 'modal', bcs: VIBRATION_BCS, contacts: true,
    settings: [int('modes', 6, 1, 40)],
    results: ['mode'],
    outputs: ['frequency1', 'frequency2', 'mass'],
  },
  // Rotordynamics: a shaft of beams with disks and bearings; whirl frequencies against the spin (Campbell).
  rotor: {
    group: 'dynamics', icon: 'simRotor', analysis: 'rotor', bcs: ['fixed', 'displacement', 'disk', 'rotorBearing'], contacts: false,
    settings: [num('speedMax', 30000, 'ratio', 1, 1e6, 1000), int('speeds', 21, 2, 200), int('modes', 8, 1, 30), num('damping', 0, 'ratio', 0, 0.5, 0.005)],
    results: ['mode'],
    outputs: ['frequency1', 'criticalSpeed1', 'mass'],
  },
  buckling: {
    group: 'structural', icon: 'simBuckling', analysis: 'buckling', bcs: STRUCT_BCS, contacts: false,
    settings: [int('modes', 4, 1, 20)],
    results: ['bucklingMode', 'vonMises', 'displacement'],
    outputs: ['loadFactor1'],
  },
  harmonic: {
    group: 'dynamics', icon: 'simHarmonic', analysis: 'harmonic', bcs: STRUCT_BCS, contacts: true,
    settings: [num('fmin', 0, 'frequency', 0, 1e6, 10), num('fmax', 500, 'frequency', 0, 1e6, 10), int('points', 100, 5, 2000), num('damping', 0.02, 'ratio', 0, 0.5, 0.005), int('modes', 12, 1, 60)],
    results: ['displacement', 'vonMises', 'harmonicAnimation'],
    outputs: ['peakFrequency', 'maxDisplacement', 'maxVonMises'],
  },
  transient: {
    group: 'dynamics', icon: 'simTransient', analysis: 'transient', bcs: STRUCT_BCS, contacts: true,
    settings: [num('endTime', 0.1, 'time', 1e-6, 1e4, 0.01), int('steps', 100, 2, 5000), num('alpha', 0, 'ratio', 0, 1e4, 1), num('beta', 0, 'ratio', 0, 1, 1e-5), int('frames', 30, 2, 120), table('history', [[0, 0], [0.01, 1], [0.1, 1]], [['time', 'time'], ['factor', 'ratio']])],
    results: ['displacement', 'vonMises', 'maxVonMises', 'transientAnimation'],
    outputs: ['maxDisplacement', 'maxVonMises'],
  },
  spectrum: {
    group: 'dynamics', icon: 'simSpectrum', analysis: 'spectrum', bcs: VIBRATION_BCS, contacts: true,
    settings: [int('modes', 12, 1, 60), vec('direction', [0, 0, 1], 'ratio'), sel('combination', 'srss', ['srss', 'cqc']), { ...num('damping', 0.05, 'ratio', 0, 0.5, 0.005), if: 'combination=cqc' }, table('spectrum', [[1, 2], [10, 20], [30, 20], [100, 5]], [['frequency', 'frequency'], ['acceleration', 'acceleration']])],
    results: ['displacement', 'vonMises'],
    outputs: ['maxDisplacement', 'maxVonMises'],
  },
  random: {
    group: 'dynamics', icon: 'simRandom', analysis: 'random', bcs: VIBRATION_BCS, contacts: true,
    settings: [int('modes', 12, 1, 60), num('damping', 0.02, 'ratio', 0, 0.5, 0.005), vec('direction', [0, 0, 1], 'ratio'), bool('crossTerms', true), table('psd', [[20, 0.01], [80, 0.04], [350, 0.04], [2000, 0.007]], [['frequency', 'frequency'], ['psd', 'psd']])],
    results: ['displacement', 'vonMises'],
    outputs: ['maxDisplacement', 'maxVonMises'],
  },
  explicit: {
    group: 'dynamics', icon: 'simExplicit', analysis: 'explicit', bcs: ['fixed', 'velocity', 'wall', 'gravity'], contacts: true, linearOnly: true,
    settings: [num('endTime', 0.002, 'time', 1e-7, 1, 0.0005), bool('plasticity', true), bool('bodyContact', true), { ...num('contactFriction', 0, 'ratio', 0, 2, 0.05), if: 'bodyContact' }, num('erosionStrain', 0, 'ratio', 0, 10, 0.05), int('frames', 40, 2, 200), num('timeStepFactor', 0.6, 'ratio', 0.05, 0.9, 0.05), num('targetTimeStep', 0, 'time', 0, 1, 1e-7)],
    results: ['displacement', 'vonMises', 'explicitAnimation'],
    outputs: ['maxDisplacement', 'maxVonMises'],
  },
  rigid: {
    group: 'dynamics', icon: 'simRigid', analysis: 'rigid', bcs: ['joint', 'spring', 'gravity', 'velocity', 'angularVelocity', 'force', 'moment'], linearOnly: true,
    settings: [num('endTime', 1, 'time', 1e-4, 1e4, 0.1), int('frames', 60, 2, 400), num('timeStep', 0, 'time', 0, 1, 1e-4)],
    results: ['rigidAnimation', 'displacement', 'rigidSpeed'],
    outputs: ['maxDisplacement', 'mass'],
  },
  thermal: {
    group: 'thermal', icon: 'simThermal', analysis: 'thermal', bcs: THERMAL_BCS,
    settings: [],
    results: ['temperature', 'flux'],
    outputs: ['maxTemperature', 'minTemperature'],
  },
  thermalTransient: {
    group: 'thermal', icon: 'simThermalTransient', analysis: 'thermalTransient', bcs: THERMAL_BCS,
    settings: [num('endTime', 60, 'time', 1e-6, 1e7, 10), int('steps', 60, 1, 5000), num('initialTemperature', 22, 'temperature', -273, 5000, 1), int('frames', 30, 2, 120)],
    results: ['temperature', 'flux', 'thermalAnimation', 'liquidFraction', 'liquidAnimation'],
    outputs: ['maxTemperature', 'moltenFraction'],
  },
  thermalStress: {
    group: 'thermal', icon: 'simThermalStress', analysis: 'thermalStress', bcs: [...THERMAL_BCS, ...SUPPORTS], contacts: false,
    settings: [num('referenceTemperature', 22, 'temperature', -273, 5000, 1)],
    results: ['temperatureCoupled', 'displacement', 'vonMises', 'principal1', 'safety'],
    outputs: ['maxTemperature', 'maxDisplacement', 'maxVonMises'],
  },
  fluid: {
    group: 'fluid', icon: 'simFluid', analysis: 'fluid', bcs: ['inlet', 'outlet', 'porous', 'rotatingZone', 'speciesRegion', 'heatPower', 'bodyTemperature'], enclosure: true,
    settings: [
      sel('flowType', 'external', ['external', 'internal']), sel('fluid', 'air', '$fluids'), vec('inletVelocity', [5, 0, 0], 'velocity'),
      sel('turbulence', 'kOmegaSST', ['laminar', 'kOmegaSST', 'kEpsilon', 'turbulent']), { ...num('turbulenceIntensity', 0.05, 'ratio', 0.0001, 1, 0.01), if: 'turbulence=kOmegaSST|kEpsilon' }, { ...num('viscosityRatio', 10, 'ratio', 0.01, 100000, 1), if: 'turbulence=kOmegaSST|kEpsilon' }, bool('steady', true), num('endTime', 1, 'time', 1e-4, 1e5, 0.1), int('maxSteps', 1500, 10, 200000),
      num('cellSize', 0, 'length', 0, 1e6, 1), int('maxCells', 60000, 1000, 2000000), bool('thermal', false), bool('buoyancy', true),
      num('inletTemperature', 22, 'temperature', -273, 2000, 1), num('initialTemperature', 22, 'temperature', -273, 2000, 1), vec('gravity', [0, 0, -9.80665], 'acceleration'),
      sel('xmin', 'inlet', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('xmax', 'outlet', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      sel('ymin', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('ymax', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      sel('zmin', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('zmax', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      int('streamlines', 12, 2, 40), num('referenceArea', 0, 'area', 0, 1e12, 1),
      // Particles carried by the flow from the inlets (one way: drag, gravity, buoyancy).
      bool('particles', false), { ...int('particleCount', 60, 1, 2000), if: 'particles' }, { ...num('particleDiameter', 0.0001, 'length', 1e-9, 0.1, 0.00001), if: 'particles' },
      { ...num('particleDensity', 2500, 'density', 0.01, 30000, 100), if: 'particles' }, { ...num('particleTime', 0, 'time', 0, 1e6, 1), if: 'particles' },
      // Species (fuel, oxygen, products in air) and eddy-dissipation combustion of one fuel.
      bool('species', false), { ...sel('fuel', 'methane', ['methane', 'propane', 'hydrogen', 'ethanol']), if: 'species' }, { ...bool('combustion', false), if: 'species' },
      { ...num('inletFuel', 0, 'ratio', 0, 1, 0.01), if: 'species' }, { ...num('schmidt', 0.7, 'ratio', 0.01, 100, 0.1), if: 'species' },
    ],
    results: ['speed', 'pressureCell', 'temperatureCell', 'vorticity', 'eddyViscosity', 'turbulentEnergy', 'dissipation', 'yPlus', 'fuelFraction', 'oxygenFraction', 'productFraction', 'reactionRate', 'surfacePressure', 'surfaceTemperature', 'streamlines', 'particles'],
    outputs: ['drag', 'lift', 'cd', 'maxSpeed', 'maxFluidTemperature', 'pressureDrop', 'torque', 'porousPressureDrop', 'particlesEscaped', 'particlesDeposited', 'meanResidence'],
  },
  // Gas dynamics: an ideal gas at a free-stream Mach number (external) or between total-pressure / velocity
  // inlets and static-pressure outlets (internal); shocks, expansion, choking.
  compressible: {
    group: 'fluid', icon: 'simCompressible', analysis: 'compressible', bcs: ['inlet', 'pressureInlet', 'outlet'], enclosure: true,
    settings: [
      sel('flowType', 'external', ['external', 'internal']), { ...num('mach', 2, 'ratio', 0, 20, 0.1), if: 'flowType=external' }, { ...num('angle', 0, 'angle', -90, 90, 1), if: 'flowType=external' },
      num('pressure', 101325, 'pressure', 1, 1e9, 1000), num('temperature', 20, 'temperature', -270, 5000, 5), num('gamma', 1.4, 'ratio', 1.01, 3, 0.01), num('gasConstant', 287.05, 'ratio', 1, 1e5, 1),
      bool('viscous', false), bool('steady', true), { ...num('endTime', 0.01, 'time', 1e-9, 1e4, 0.001), if: '!steady' }, { ...int('maxSteps', 1500, 10, 200000), if: 'steady' },
      num('cfl', 0.5, 'ratio', 0.05, 1, 0.05), num('cellSize', 0, 'length', 0, 1e6, 1), int('maxCells', 60000, 1000, 2000000), int('streamlines', 12, 2, 40), num('referenceArea', 0, 'area', 0, 1e12, 1),
    ],
    results: ['machCell', 'pressureCell', 'densityCell', 'temperatureCell', 'speed', 'surfacePressure', 'surfaceMach', 'streamlines'],
    outputs: ['maxMach', 'drag', 'cd', 'wallPressure', 'massFlow', 'maxSpeed'],
  },
  fsi: {
    group: 'fluid', icon: 'simFsi', analysis: 'fsi', bcs: ['inlet', 'outlet', 'fixed', 'displacement', 'frictionless', 'elastic', 'force', 'gravity'], enclosure: true, linearOnly: false,
    settings: [
      sel('flowType', 'external', ['external', 'internal']), sel('fluid', 'air', '$fluids'), vec('inletVelocity', [20, 0, 0], 'velocity'),
      sel('turbulence', 'kOmegaSST', ['laminar', 'kOmegaSST', 'kEpsilon', 'turbulent']), { ...num('turbulenceIntensity', 0.05, 'ratio', 0.0001, 1, 0.01), if: 'turbulence=kOmegaSST|kEpsilon' }, { ...num('viscosityRatio', 10, 'ratio', 0.01, 100000, 1), if: 'turbulence=kOmegaSST|kEpsilon' }, int('maxSteps', 600, 10, 200000), num('cellSize', 0, 'length', 0, 1e6, 1), int('maxCells', 60000, 1000, 2000000),
      sel('xmin', 'inlet', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('xmax', 'outlet', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      sel('ymin', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('ymax', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      sel('zmin', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']), sel('zmax', 'slip', ['inlet', 'outlet', 'slip', 'wall', 'opening']),
      num('pressureScale', 1, 'ratio', 0, 1e6, 0.5), int('streamlines', 12, 2, 40),
      // Two-way: the flow around the deformed bodies, round after round, until the displacement settles.
      sel('coupling', 'oneWay', ['oneWay', 'twoWay']), { ...int('couplingIterations', 8, 1, 50), if: 'coupling=twoWay' }, { ...num('couplingTolerance', 0.02, 'ratio', 1e-5, 0.5, 0.005), if: 'coupling=twoWay' },
    ],
    results: ['displacement', 'vonMises', 'fluidPressure', 'speed', 'pressureCell', 'eddyViscosity', 'streamlines', 'safety'],
    outputs: ['maxDisplacement', 'maxVonMises', 'drag', 'maxSpeed'],
  },
  // Free surface (volume of fluid): a liquid and a gas in a tank body, the liquid starting in the bodies
  // under a liquid-region condition; open faces of the tank (outlets) let the air in and out.
  freeSurface: {
    group: 'fluid', icon: 'simFreeSurface', analysis: 'freeSurface', bcs: ['liquidRegion', 'outlet'], enclosure: false,
    settings: [
      sel('fluidBody', '', '$bodies'), sel('liquid', 'water', '$fluids'), sel('gas', 'air', '$fluids'), num('endTime', 0.5, 'time', 1e-4, 1e4, 0.1), int('frames', 30, 2, 200),
      vec('gravity', [0, 0, -9.80665], 'acceleration'), num('cellSize', 0, 'length', 0, 1e6, 1), int('maxCells', 60000, 1000, 2000000),
    ],
    results: ['liquidSurface', 'volumeFraction', 'speed', 'pressureCell'],
    outputs: ['liquidVolume', 'volumeError', 'maxSpeed'],
  },
  electrostatic: {
    group: 'electromagnetic', icon: 'simElectric', analysis: 'electrostatic', bcs: ['voltage', 'charge', 'surfaceCharge'], enclosure: true,
    settings: [num('airPermittivity', 1, 'ratio', 1, 100, 0.1)],
    results: ['potential', 'efield', 'sliceField', 'slicePotential'],
    outputs: ['capacitance', 'maxField', 'energy'],
  },
  conduction: {
    group: 'electromagnetic', icon: 'simCurrent', analysis: 'conduction', bcs: ['voltage', 'current', ...THERMAL_BCS.filter((b) => b !== 'heatGeneration' && b !== 'heatPower')],
    settings: [bool('coupleThermal', false)],
    results: ['potential', 'currentDensity', 'joule', 'temperatureJoule'],
    outputs: ['resistance', 'power', 'maxCurrentDensity', 'maxTemperature'],
  },
  magnetostatic: {
    group: 'electromagnetic', icon: 'simMagnetic', analysis: 'magnetostatic', bcs: ['coil', 'magnet'], enclosure: true, linearOnly: true,
    // Nonlinear: materials with a B-H curve (Newton iterations); off: their constant permeability.
    settings: [bool('nonlinear', true), int('maxIterations', 30, 1, 200)],
    results: ['fluxDensity', 'fieldStrength', 'relPermeability', 'coilCurrent', 'sliceFlux'],
    outputs: ['inductance', 'maxFlux', 'energy', 'force'],
  },
  // Eddy currents at a frequency (coil currents are amplitudes); a sweep reports R, L and losses over frequency.
  magneticHarmonic: {
    group: 'electromagnetic', icon: 'simMagneticHarmonic', analysis: 'magneticHarmonic', bcs: ['coil', 'magnet', 'lamination'], enclosure: true, linearOnly: true,
    settings: [num('frequency', 50, 'frequency', 1e-3, 1e7, 10), bool('sweep', false), { ...num('fmin', 10, 'frequency', 1e-3, 1e7, 10), if: 'sweep' }, { ...num('fmax', 1000, 'frequency', 1e-3, 1e7, 100), if: 'sweep' }, { ...int('points', 8, 2, 200), if: 'sweep' }, bool('nonlinear', true), int('maxIterations', 30, 1, 200)],
    results: ['fluxDensity', 'fluxAnimation', 'eddyCurrent', 'lossDensity', 'totalCurrent', 'fieldStrength', 'relPermeability', 'sliceFlux'],
    outputs: ['eddyLoss', 'acResistance', 'inductance', 'maxFlux', 'force'],
  },
  // Time stepping (backward Euler) with the coils' current following a waveform; Newton per step on B-H curves.
  magneticTransient: {
    group: 'electromagnetic', icon: 'simMagneticTransient', analysis: 'magneticTransient', bcs: ['coil', 'magnet', 'lamination'], enclosure: true, linearOnly: true,
    settings: [num('endTime', 0.02, 'time', 1e-7, 1e4, 0.005), int('steps', 40, 1, 2000), sel('waveform', 'step', ['step', 'ramp', 'sine']), { ...num('rampTime', 0.005, 'time', 1e-9, 1e4, 0.001), if: 'waveform=ramp' }, { ...num('frequency', 50, 'frequency', 1e-3, 1e7, 10), if: 'waveform=sine' }, int('frames', 30, 2, 200), bool('nonlinear', true), int('maxIterations', 30, 1, 200)],
    results: ['fluxDensity', 'fluxAnimation', 'eddyCurrent', 'lossDensity', 'totalCurrent', 'fieldStrength', 'relPermeability', 'sliceFlux'],
    outputs: ['eddyLoss', 'inductance', 'maxFlux', 'force'],
  },
  // Piezoelectric: displacement and potential coupled in the ceramic bodies (electrodes on faces; the
  // poling axis per body). Static, modes (electrodes shorted or open) and a frequency sweep (admittance).
  piezoStatic: {
    group: 'electromagnetic', icon: 'simPiezo', analysis: 'piezoStatic', bcs: ['voltage', 'electrode', 'polarization', ...STATIC_BCS.filter((b) => b !== 'thermal' && b !== 'boltPretension')], contacts: true,
    settings: [],
    results: ['displacement', 'vonMises', 'potential', 'efield', 'electricDisplacement'],
    outputs: ['maxDisplacement', 'maxVonMises', 'sensorVoltage', 'electrodeCharge', 'capacitance', 'maxField'],
  },
  piezoModal: {
    group: 'electromagnetic', icon: 'simPiezoModal', analysis: 'piezoModal', bcs: ['voltage', 'electrode', 'polarization', ...VIBRATION_BCS], contacts: true,
    settings: [int('modes', 6, 1, 40)],
    results: ['mode', 'modePotential'],
    outputs: ['frequency1', 'frequency2', 'coupling1', 'mass'],
  },
  piezoHarmonic: {
    group: 'electromagnetic', icon: 'simPiezoHarmonic', analysis: 'piezoHarmonic', bcs: ['voltage', 'electrode', 'polarization', ...STRUCT_BCS.filter((b) => b !== 'thermal')], contacts: true,
    settings: [num('fmin', 1000, 'frequency', 0, 1e9, 100), num('fmax', 100000, 'frequency', 0, 1e9, 1000), int('points', 200, 5, 4000), num('damping', 0.01, 'ratio', 0, 0.5, 0.005), int('modes', 12, 1, 60)],
    results: ['displacement', 'vonMises', 'harmonicAnimation', 'potential', 'efield'],
    outputs: ['resonanceFrequency', 'antiresonanceFrequency', 'capacitance', 'peakFrequency', 'maxDisplacement'],
  },
  acousticModal: {
    group: 'acoustic', icon: 'simAcoustic', analysis: 'acousticModal', bcs: ['acPressure'],
    settings: [int('modes', 8, 1, 40)],
    results: ['acousticMode'],
    outputs: ['frequency1', 'frequency2'],
  },
  // Structure–acoustic coupling: elastic bodies and the fluid bodies (a material with a sound speed) on one
  // mesh; the walls' motion drives the sound and the sound loads the walls. Modes and a frequency sweep.
  vibroAcousticModal: {
    group: 'acoustic', icon: 'simVibroAcoustic', analysis: 'vibroAcousticModal', bcs: [...VIBRATION_BCS, 'acPressure'], contacts: false,
    settings: [int('modes', 12, 1, 60), int('fluidModes', 12, 1, 60)],
    results: ['mode', 'modePressure'],
    outputs: ['frequency1', 'frequency2', 'mass'],
  },
  vibroAcousticHarmonic: {
    group: 'acoustic', icon: 'simVibroAcousticHarmonic', analysis: 'vibroAcousticHarmonic', bcs: [...STRUCT_BCS.filter((b) => b !== 'thermal'), 'acVelocity', 'acPressure', 'absorbing'], contacts: false,
    settings: [num('fmin', 20, 'frequency', 0, 1e7, 10), num('fmax', 2000, 'frequency', 0, 1e7, 100), int('points', 200, 5, 4000), num('damping', 0.01, 'ratio', 0, 0.5, 0.005), num('acousticLoss', 0.01, 'ratio', 0, 0.5, 0.005), int('modes', 12, 1, 60), int('fluidModes', 12, 1, 60)],
    results: ['displacement', 'vonMises', 'harmonicAnimation', 'spl', 'acousticPressure'],
    outputs: ['peakFrequency', 'maxDisplacement', 'maxSpl'],
  },
  acousticHarmonic: {
    group: 'acoustic', icon: 'simAcousticHarmonic', analysis: 'acousticHarmonic', bcs: ['acVelocity', 'acPressure', 'absorbing'],
    settings: [num('fmin', 20, 'frequency', 1, 1e5, 10), num('fmax', 1000, 'frequency', 1, 1e5, 10), int('points', 60, 2, 400), num('damping', 0.01, 'ratio', 0, 0.5, 0.005)],
    results: ['spl', 'acousticPressure'],
    outputs: ['maxSpl'],
  },
};

export const SYSTEM_IDS = Object.keys(SYSTEMS);

// Boundary condition: target faces | bodies | none; fields like the settings (SI defaults).
export const BCS = {
  fixed: { icon: 'bcFixed', target: 'faces', cat: 'support', fields: [] },
  displacement: { icon: 'bcDisplacement', target: 'faces', cat: 'support', fields: [{ key: 'x', type: 'optional', def: 0, kind: 'displacement' }, { key: 'y', type: 'optional', def: null, kind: 'displacement' }, { key: 'z', type: 'optional', def: null, kind: 'displacement' }] },
  frictionless: { icon: 'bcFrictionless', target: 'faces', cat: 'support', fields: [] },
  // A symmetry plane of the model: the faces keep their normal displacement zero (half or quarter models).
  symmetry: { icon: 'bcSymmetry', target: 'faces', cat: 'support', fields: [] },
  // Cyclic symmetry: one sector of N about an axis; the faces are its two cut faces.
  cyclic: { icon: 'bcCyclic', target: 'faces', cat: 'support', fields: [int('sectors', 8, 2, 720), vec('axis', [0, 0, 1], 'ratio'), vec('origin', [0, 0, 0], 'length')] },
  // Springs between two bodies: faces of the first and of the second body, their centroids joined.
  bushing: { icon: 'bcBushing', target: 'faces', cat: 'support', fields: [vec('springStiffness', [1e6, 1e6, 1e6], 'springRate'), vec('rotationalStiffness', [0, 0, 0], 'moment')] },
  // A mass carried by faces (a motor, an instrument), at their centroid or a given point.
  pointMass: { icon: 'bcPointMass', target: 'faces', cat: 'load', fields: [num('mass', 1, 'mass', 0, 1e9, 0.1), bool('atCentroid', true), { ...vec('location', [0, 0, 0], 'length'), if: '!atCentroid' }, vec('inertia', [0, 0, 0], 'ratio')] },
  elastic: { icon: 'bcElastic', target: 'faces', cat: 'support', fields: [num('stiffness', 1e9, 'stiffness', 0, 1e20, 1e8)] },
  force: { icon: 'bcForce', target: 'faces', cat: 'load', fields: [vec('vector', [0, 0, -1000], 'force')] },
  remoteForce: { icon: 'bcRemoteForce', target: 'faces', cat: 'load', fields: [sel('behavior', 'deformable', ['deformable', 'rigid']), bool('atCentroid', false), { ...vec('point', [0, 0, 0], 'length'), if: '!atCentroid' }, vec('vector', [0, 0, -1000], 'force'), vec('moment', [0, 0, 0], 'moment')] },
  remoteDisplacement: { icon: 'bcRemoteDisplacement', target: 'faces', cat: 'support', fields: [bool('atCentroid', true), { ...vec('point', [0, 0, 0], 'length'), if: '!atCentroid' }, { key: 'x', type: 'optional', def: 0, kind: 'displacement' }, { key: 'y', type: 'optional', def: 0, kind: 'displacement' }, { key: 'z', type: 'optional', def: 0, kind: 'displacement' }, { key: 'rx', type: 'optional', def: 0, kind: 'angle' }, { key: 'ry', type: 'optional', def: 0, kind: 'angle' }, { key: 'rz', type: 'optional', def: 0, kind: 'angle' }] },
  boltPretension: { icon: 'bcBolt', target: 'bodies', cat: 'load', fields: [sel('mode', 'force', ['force', 'adjustment']), { ...num('force', 10000, 'force', 0, 1e9, 500), if: 'mode=force' }, { ...num('adjustment', 1e-4, 'displacement', -1, 1, 1e-5), if: 'mode=adjustment' }, vec('axis', [0, 0, 1], 'ratio')] },
  pressure: { icon: 'bcPressure', target: 'faces', cat: 'load', fields: [num('value', 1e6, 'pressure', -1e12, 1e12, 1e5)] },
  moment: { icon: 'bcMoment', target: 'faces', cat: 'load', fields: [vec('vector', [0, 0, 10], 'moment')] },
  bearing: { icon: 'bcBearing', target: 'faces', cat: 'load', fields: [vec('vector', [0, 0, -1000], 'force')] },
  gravity: { icon: 'bcGravity', target: 'none', cat: 'load', fields: [vec('vector', [0, 0, -9.80665], 'acceleration')] },
  acceleration: { icon: 'bcAcceleration', target: 'none', cat: 'load', fields: [vec('vector', [9.80665, 0, 0], 'acceleration')] },
  rotation: { icon: 'bcRotation', target: 'bodies', cat: 'load', fields: [vec('axis', [0, 0, 1], 'ratio'), vec('origin', [0, 0, 0], 'length'), num('omega', 100, 'angular', -1e6, 1e6, 10)] },
  thermal: { icon: 'bcThermalCondition', target: 'none', cat: 'load', fields: [num('value', 100, 'temperature', -273, 5000, 10)] },
  velocity: { icon: 'bcVelocity', target: 'bodies', cat: 'load', fields: [vec('vector', [0, 0, -5], 'velocity')] },
  angularVelocity: { icon: 'bcRotation', target: 'bodies', cat: 'load', fields: [vec('vector', [0, 0, 10], 'angular')] },
  disk: { icon: 'bcDisk', target: 'faces', cat: 'load', fields: [num('mass', 10, 'mass', 0, 1e6, 0.5), num('ip', 0.1, 'ratio', 0, 1e6, 0.01), num('id', 0.05, 'ratio', 0, 1e6, 0.01)] },
  rotorBearing: { icon: 'bcRotorBearing', target: 'faces', cat: 'support', fields: [num('stiffness', 1e8, 'springRate', 0, 1e13, 1e6), num('axialStiffness', 1e6, 'springRate', 0, 1e13, 1e5), num('damping', 0, 'dampingCoef', 0, 1e9, 100)] },
  joint: { icon: 'bcJoint', target: 'bodies', cat: 'support', fields: [sel('joint', 'revolute', ['revolute', 'spherical', 'fixed']), vec('point', [0, 0, 0], 'length'), { ...vec('axis', [0, 1, 0], 'ratio'), if: 'joint=revolute' }] },
  spring: { icon: 'bcSpring', target: 'bodies', cat: 'load', fields: [vec('pointA', [0, 0, 0], 'length'), vec('pointB', [0, 0, 0.1], 'length'), num('stiffness', 1e4, 'springRate', 0, 1e12, 1000), num('damping', 0, 'dampingCoef', 0, 1e9, 10), bool('initialLength', true), { ...num('length', 0.1, 'length', 0, 1e3, 0.001), if: '!initialLength' }] },
  wall: { icon: 'bcWall', target: 'none', cat: 'support', fields: [vec('point', [0, 0, 0], 'length'), vec('normal', [0, 0, 1], 'ratio'), num('friction', 0, 'ratio', 0, 2, 0.05)] },
  temperature: { icon: 'bcTemperature', target: 'faces', cat: 'thermal', fields: [num('value', 100, 'temperature', -273, 5000, 5)] },
  convection: { icon: 'bcConvection', target: 'faces', cat: 'thermal', fields: [num('h', 20, 'htc', 0, 1e7, 5), num('ambient', 22, 'temperature', -273, 5000, 1)] },
  heatFlux: { icon: 'bcHeatFlux', target: 'faces', cat: 'thermal', fields: [num('value', 1000, 'heatFlux', -1e12, 1e12, 100)] },
  heatFlow: { icon: 'bcHeatFlow', target: 'faces', cat: 'thermal', fields: [num('value', 10, 'power', -1e9, 1e9, 1)] },
  radiation: { icon: 'bcRadiation', target: 'faces', cat: 'thermal', fields: [num('emissivity', 0.8, 'ratio', 0, 1, 0.05), num('ambient', 22, 'temperature', -273, 5000, 1)] },
  // Surface-to-surface radiation: all such faces form one enclosure exchanging heat by view factors; what
  // a face does not see of the others goes to the ambient.
  surfaceRadiation: { icon: 'bcSurfaceRadiation', target: 'faces', cat: 'thermal', fields: [num('emissivity', 0.8, 'ratio', 0, 1, 0.05), num('ambient', 22, 'temperature', -273, 5000, 1)] },
  heatGeneration: { icon: 'bcHeatGeneration', target: 'bodies', cat: 'thermal', fields: [num('value', 1e6, 'heatGen', -1e15, 1e15, 1e5)] },
  heatPower: { icon: 'bcHeatPower', target: 'bodies', cat: 'thermal', fields: [num('value', 5, 'power', -1e9, 1e9, 1)] },
  bodyTemperature: { icon: 'bcBodyTemperature', target: 'bodies', cat: 'thermal', fields: [num('value', 80, 'temperature', -273, 5000, 5)] },
  voltage: { icon: 'bcVoltage', target: 'faces|bodies', cat: 'electric', fields: [num('value', 10, 'voltage', -1e9, 1e9, 1)] },
  current: { icon: 'bcCurrent', target: 'faces', cat: 'electric', fields: [num('value', 1, 'current', -1e9, 1e9, 0.1)] },
  charge: { icon: 'bcCharge', target: 'bodies', cat: 'electric', fields: [num('value', 1e-6, 'charge', -1e9, 1e9, 1e-7)] },
  surfaceCharge: { icon: 'bcSurfaceCharge', target: 'faces', cat: 'electric', fields: [num('value', 1e-6, 'surfaceCharge', -1e9, 1e9, 1e-7)] },
  // Piezoelectric: a floating electrode (one unknown potential; its total charge, 0 = open circuit) and the
  // poling direction of bodies.
  electrode: { icon: 'bcElectrode', target: 'faces', cat: 'electric', fields: [num('charge', 0, 'electricCharge', -1e3, 1e3, 1e-9)] },
  polarization: { icon: 'bcPolarization', target: 'bodies', cat: 'electric', fields: [vec('direction', [0, 0, 1], 'ratio')] },
  coil: { icon: 'bcCoil', target: 'bodies', cat: 'magnetic', fields: [num('current', 1, 'current', -1e9, 1e9, 0.5), int('turns', 100, 1, 1e7), sel('kind', 'loop', ['loop', 'straight']), vec('axis', [0, 0, 1], 'ratio'), vec('direction', [0, 0, 1], 'ratio')] },
  magnet: { icon: 'bcMagnet', target: 'bodies', cat: 'magnetic', fields: [num('remanence', 1.2, 'flux', 0, 5, 0.05), vec('direction', [0, 0, 1], 'ratio')] },
  // Laminated cores: no eddy currents in these bodies (their permeability and B-H curve still count).
  lamination: { icon: 'bcLamination', target: 'bodies', cat: 'magnetic', fields: [] },
  acVelocity: { icon: 'bcAcVelocity', target: 'faces', cat: 'acoustic', solverType: 'velocity', fields: [num('value', 1e-3, 'velocity', -1e3, 1e3, 1e-4)] },
  acPressure: { icon: 'bcAcPressure', target: 'faces', cat: 'acoustic', solverType: 'pressure', fields: [num('value', 0, 'acousticPressure', -1e9, 1e9, 1)] },
  absorbing: { icon: 'bcAbsorbing', target: 'faces', cat: 'acoustic', fields: [num('impedance', 420, 'impedance', 1, 1e9, 10)] },
  inlet: { icon: 'bcInlet', target: 'faces', cat: 'fluid', fields: [bool('useVector', false), { ...num('speed', 1, 'velocity', -1e3, 1e3, 0.1), if: '!useVector' }, { ...vec('vector', [1, 0, 0], 'velocity'), if: 'useVector' }, num('temperature', 22, 'temperature', -273, 2000, 1), { ...num('fuelFraction', 0, 'ratio', 0, 1, 0.01), ifSystem: 'species' }] },
  outlet: { icon: 'bcOutlet', target: 'faces', cat: 'fluid', fields: [] },
  // Compressible flow: a reservoir's total pressure and temperature behind a face.
  pressureInlet: { icon: 'bcPressureInlet', target: 'faces', cat: 'fluid', fields: [num('totalPressure', 200000, 'pressure', 1, 1e10, 10000), num('totalTemperature', 20, 'temperature', -270, 5000, 5)] },
  // A porous zone (filter, packed bed, heat-exchanger core): the body's volume is fluid with a Darcy–
  // Forchheimer resistance — permeability K (m²) and inertial resistance C₂ (1/m).
  porous: { icon: 'bcPorous', target: 'bodies', cat: 'fluid', fields: [num('permeability', 1e-9, 'ratio', 1e-20, 1, 1e-10), num('inertial', 0, 'ratio', 0, 1e9, 100)] },
  // A rotating zone (moving reference frame): the body's volume is fluid seen from a frame turning about
  // the axis through the origin; walls inside it (blades) turn with it. Speed in rpm.
  rotatingZone: { icon: 'bcRotatingZone', target: 'bodies', cat: 'fluid', fields: [num('rpm', 1000, 'ratio', -1e6, 1e6, 100), vec('axis', [0, 0, 1], 'ratio'), vec('origin', [0, 0, 0], 'length')] },
  // Free surface: where the liquid is at the start.
  liquidRegion: { icon: 'bcLiquidRegion', target: 'bodies', cat: 'fluid', fields: [] },
  // Species: where fuel is at the start (its mass fraction in these bodies' volume, the rest air).
  speciesRegion: { icon: 'bcSpeciesRegion', target: 'bodies', cat: 'fluid', fields: [num('fuelFraction', 1, 'ratio', 0, 1, 0.05)] },
};

export const BC_CATS = ['support', 'load', 'thermal', 'electric', 'magnetic', 'acoustic', 'fluid'];

// Result quantity: where its values are and what kind. source: result | fatigue | mode | buckling | thermal |
// fluid (grid) | slice | special.
const q = (source, field, kind, extra = {}) => ({ source, field, kind, ...extra });
export const RESULTS = {
  displacement: q('result', 'displacement', 'displacement', { deform: true }),
  ux: q('result', 'ux', 'displacement', { deform: true, signed: true }),
  uy: q('result', 'uy', 'displacement', { deform: true, signed: true }),
  uz: q('result', 'uz', 'displacement', { deform: true, signed: true }),
  vonMises: q('result', 'vonMises', 'stress', { deform: true }),
  principal1: q('result', 'principal1', 'stress', { deform: true, signed: true }),
  principal2: q('result', 'principal2', 'stress', { deform: true, signed: true }),
  principal3: q('result', 'principal3', 'stress', { deform: true, signed: true }),
  maxShear: q('result', 'maxShear', 'stress', { deform: true }),
  intensity: q('result', 'intensity', 'stress', { deform: true }),
  sx: q('result', 'sx', 'stress', { deform: true, signed: true }),
  sy: q('result', 'sy', 'stress', { deform: true, signed: true }),
  sz: q('result', 'sz', 'stress', { deform: true, signed: true }),
  sxy: q('result', 'sxy', 'stress', { deform: true, signed: true }),
  syz: q('result', 'syz', 'stress', { deform: true, signed: true }),
  szx: q('result', 'szx', 'stress', { deform: true, signed: true }),
  strain: q('result', 'strain', 'strain', { deform: true }),
  safety: q('result', 'safety', 'ratio', { deform: true, reverse: true }),
  // Composite shells: the largest Tsai–Wu inverse reserve factor of the plies (1 = failure).
  failure: q('result', 'failure', 'ratio', { deform: true }),
  plasticStrain: q('result', 'plasticStrain', 'strain', { deform: true }),
  creepStrain: q('result', 'creepStrain', 'strain', { deform: true }),
  maxVonMises: q('transientMax', 'maxVonMises', 'stress', { deform: false }),
  life: q('fatigue', 'life', 'life', { log: true, reverse: true }),
  damage: q('fatigue', 'damage', 'ratio', { log: true }),
  fatigueSafety: q('fatigue', 'safety', 'ratio', { reverse: true }),
  mode: q('mode', 'field', 'ratio', { deform: true, animate: true }),
  bucklingMode: q('buckling', 'field', 'ratio', { deform: true, animate: true }),
  harmonicAnimation: q('harmonic', 'total', 'displacement', { deform: true, animate: true }),
  transientAnimation: q('frames', 'vonMises', 'stress', { deform: true, animate: true }),
  explicitAnimation: q('explicitFrames', 'vonMises', 'stress', { deform: true, animate: true }),
  rigidAnimation: q('rigidFrames', 'displacement', 'displacement', { deform: true, animate: true }),
  rigidSpeed: q('result', 'rigidSpeed', 'velocity', { deform: true }),
  thermalAnimation: q('thermalFrames', 'temperature', 'temperature', { animate: true }),
  // Phase change: the liquid fraction at the end and over time (materials with a latent heat).
  liquidFraction: q('result', 'liquidFraction', 'ratio'),
  liquidAnimation: q('thermalFrames', 'liquid', 'ratio', { animate: true }),
  temperature: q('result', 'temperature', 'temperature'),
  flux: q('result', 'flux', 'heatFlux', { vector: 'fluxVector' }),
  temperatureCoupled: q('thermal', 'temperature', 'temperature'),
  density: q('topology', 'density', 'ratio'),
  speed: q('fluid', 'speed', 'velocity'),
  pressureCell: q('fluid', 'pressure', 'pressure', { signed: true }),
  temperatureCell: q('fluid', 'temperature', 'temperature'),
  vorticity: q('fluid', 'vorticity', 'angular'),
  // Turbulence (turb.rs): ν_t/ν, k, ε and the wall cells' y⁺.
  eddyViscosity: q('fluid', 'eddyViscosity', 'ratio'),
  turbulentEnergy: q('fluid', 'turbulentEnergy', 'turbEnergy'),
  dissipation: q('fluid', 'dissipation', 'dissipation'),
  yPlus: q('fluid', 'yPlus', 'ratio'),
  // Species (species.rs): mass fractions and the fuel burned.
  fuelFraction: q('fluid', 'fuel', 'ratio'),
  oxygenFraction: q('fluid', 'oxygen', 'ratio'),
  productFraction: q('fluid', 'products', 'ratio'),
  reactionRate: q('fluid', 'reaction', 'reactionRate'),
  surfacePressure: q('result', 'pressure', 'pressure', { signed: true }),
  fluidPressure: q('result', 'fluidPressure', 'pressure', { signed: true, deform: true }),
  surfaceTemperature: q('result', 'temperature', 'temperature'),
  streamlines: q('streamlines', 'speed', 'velocity'),
  machCell: q('fluid', 'mach', 'ratio'),
  densityCell: q('fluid', 'density', 'density'),
  surfaceMach: q('result', 'mach', 'ratio'),
  potential: q('result', 'potential', 'voltage'),
  efield: q('result', 'field', 'efield', { vector: 'fieldVector' }),
  // Piezoelectric: the electric displacement |D| and each mode's potential.
  electricDisplacement: q('result', 'electricDisplacement', 'surfaceCharge'),
  modePotential: q('mode', 'potential', 'voltage', { deform: true, animate: true }),
  sliceField: q('slice', 'field', 'efield'),
  slicePotential: q('slice', 'potential', 'voltage'),
  currentDensity: q('result', 'currentDensity', 'currentDensity', { vector: 'currentVector' }),
  joule: q('result', 'joule', 'jouleDensity'),
  temperatureJoule: q('result', 'temperature', 'temperature'),
  fluxDensity: q('result', 'flux', 'flux', { vector: 'fluxVector' }),
  fieldStrength: q('result', 'fieldStrength', 'hfield'),
  coilCurrent: q('result', 'currentDensity', 'currentDensity'),
  relPermeability: q('result', 'permeability', 'ratio'),
  sliceFlux: q('slice', 'flux', 'flux'),
  fluxAnimation: q('magFrames', 'flux', 'flux', { animate: true }),
  eddyCurrent: q('result', 'eddy', 'currentDensity'),
  lossDensity: q('result', 'loss', 'jouleDensity'),
  totalCurrent: q('result', 'currentDensity', 'currentDensity'),
  acousticMode: q('mode', 'field', 'ratio', { signed: true }),
  // A coupled mode's pressure (relative to its largest; the structure shows the shape).
  modePressure: q('mode', 'pressure', 'ratio', { signed: true, deform: true, animate: true }),
  spl: q('result', 'spl', 'spl'),
  acousticPressure: q('result', 'pressure', 'acousticPressure'),
  // Particle paths (coloured by speed) and the free surface over time.
  particles: q('particles', 'speed', 'velocity'),
  liquidSurface: q('vofFrames', 'alpha', 'ratio', { animate: true }),
  volumeFraction: q('fluid', 'alpha', 'ratio'),
  // Adaptive refinement: the element error density over the mean energy density (1 = average).
  errorIndicator: q('result', 'error', 'ratio', { deform: true }),
  // A user's formula over the nodal results (sim/expr.js); its unit kind is the user's choice.
  expression: q('expression', null, 'ratio', { deform: true, signed: true }),
};

/** Unit kinds a user expression can be shown in. */
export const EXPRESSION_KINDS = ['ratio', 'displacement', 'stress', 'strain', 'temperature', 'heatFlux', 'velocity', 'pressure', 'force', 'voltage', 'efield', 'flux', 'currentDensity', 'energy', 'length', 'angle'];

/** Whether a field shows for an object: `if` is "key" (truthy), "!key" (falsy) or "key=value". */
/** Conditions that take a multiplier per load step (the loads, prescribed displacements, the body temperature). */
export const STEPPED_BCS = ['displacement', 'remoteDisplacement', 'force', 'pressure', 'moment', 'bearing', 'remoteForce', 'gravity', 'acceleration', 'rotation', 'thermal'];

/** Load steps of a system (1 when it has none). */
export const loadStepsOf = (sys) => (sys?.type === 'static' ? Math.max(1, Math.min(100, Math.round(sys.settings?.loadSteps ?? 1))) : 1);

/** The multiplier of a condition in load step k (1-based), as the solver reads it: the entry for the step, the last entry for later steps, else 1. */
export function stepFactorOf(bc, k) {
  const a = Array.isArray(bc?.stepFactors) ? bc.stepFactors : [];
  if (!a.length) return 1;
  const v = k - 1 < a.length ? a[k - 1] : a.at(-1);
  return Number.isFinite(v) ? v : 1;
}

export function fieldShown(f, obj) {
  if (!f.if) return true;
  const neg = f.if.startsWith('!');
  const cond = neg ? f.if.slice(1) : f.if;
  const [key, want] = cond.split('=');
  const v = obj?.[key];
  const on = want === undefined ? Boolean(v) : want.split('|').includes(String(v));
  return neg ? !on : on;
}

/** Default settings of a system type. */
export function defaultSettings(type) {
  const out = {};
  for (const f of SYSTEMS[type]?.settings ?? []) out[f.key] = structuredClone(f.def);
  return out;
}

export function defaultBc(type) {
  const out = { type };
  for (const f of BCS[type]?.fields ?? []) out[f.key] = structuredClone(f.def);
  return out;
}

/** Dependent systems made from another (their loads copied, the schematic links them). */
export const FOLLOW_UPS = {
  static: ['buckling', 'fatigue', 'nonlinear', 'topology', 'modal', 'submodel'],
  modal: ['harmonic', 'spectrum', 'random', 'transient', 'rotor'],
  rigid: ['explicit', 'modal'],
  thermal: ['thermalStress', 'thermalTransient'],
  conduction: ['thermal'],
  fluid: ['thermal', 'fsi', 'compressible', 'freeSurface'],
  acousticModal: ['acousticHarmonic', 'vibroAcousticModal'],
  vibroAcousticModal: ['vibroAcousticHarmonic'],
  piezoStatic: ['piezoModal', 'piezoHarmonic'],
  piezoModal: ['piezoHarmonic'],
  magnetostatic: ['magneticHarmonic', 'magneticTransient'],
};
