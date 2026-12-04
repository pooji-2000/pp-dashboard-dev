/**
 * Independent acceptance checklist transcribed from Power Plant Dashboard Data,
 * sections 1–9 and "Useful additional displays for every plant".
 * Original upload: Power_Plant_Dashboard_Data_1792379900245.docx.
 * See README.md for source mapping and limits. Do not derive this from the API.
 */
export const commonMetrics = {
  'active-power': 'MW',
  'reactive-power': 'MVar',
  'generation-today': 'MWh',
  'generation-period': 'MWh',
  'export-period': 'MWh',
  'auxiliary-energy': 'MWh',
  'grid-import': 'MWh',
  'units-running-now': 'units',
  'units-available': 'units',
  'plant-factor': '%',
  availability: '%',
  'monthly-target': 'MWh',
  'target-achievement': '%',
};

const thermalMetrics = {
  'auxiliary-power': 'MW', 'grid-import-power': 'MW', 'auxiliary-ratio': '%',
  'synchronized-hours': 'h',
};
const hydroMetrics = {
  'water-level': 'm', 'water-flow': 'm³/s', trips: 'count',
  'outage-duration': 'h', 'lost-energy': 'MWh',
};
const engineMetrics = {
  'fuel-cover': 'h', 'specific-fuel': 'kg/MWh', 'heat-rate': 'kJ/kWh',
  'engine-operating-hours': 'h', trips: 'count', 'outage-duration': 'h',
};
const unitPowerEnergy = { power: 'MW', reactive: 'MVar', generation: 'MWh' };
const thermalUnit = { ...unitPowerEnergy, status: 'h' };
const hydroUnit = {
  power: 'kW', reactive: 'kVar', generation: 'MWh', hours: 'h', temperature: '°C',
};
const engineUnit = {
  ...unitPowerEnergy, hours: 'h', temperature: '°C', exhaust: '°C', lube: 'bar',
};

export type PlantRequirement = {
  section: number;
  id: string;
  name: string;
  technology: string;
  country: string;
  capacityMW: number;
  units: string[];
  site: Record<string, string>;
  unit: Record<string, string>;
};

export const plantRequirements: PlantRequirement[] = [
  {
    section: 1, id: 'yugadhanavi', name: 'Yugadhanavi', technology: 'Thermal', country: 'Sri Lanka',
    capacityMW: 300,
    units: ['GT01', 'GT02', 'ST'],
    site: { ...thermalMetrics, 'hfo-use': 'L', 'lfo-use': 'L', 'hfo-stock': 'm³', 'lfo-stock': 'm³' },
    unit: thermalUnit,
  },
  {
    section: 2, id: 'sobadhanavi', name: 'Sobadhanavi', technology: 'Thermal', country: 'Sri Lanka',
    capacityMW: 350,
    units: ['GT01', 'ST'],
    site: {
      ...thermalMetrics, 'gt-lfo-use': 'm³', 'boiler-lfo-use': 'm³',
      'lfo-stock': 'm³', 'dm-water-stock': 'm³', 'dm-water-use': 'm³',
    },
    unit: thermalUnit,
  },
  {
    section: 3, id: 'pawandanavi', name: 'Pawandanavi Wind', technology: 'Wind', country: 'Sri Lanka',
    capacityMW: 10,
    units: Array.from({ length: 12 }, (_, i) => `PD${String(i + 1).padStart(2, '0')}`),
    site: {
      'wind-speed': 'm/s', 'wind-direction': '°', 'turbines-running': 'units',
      'turbines-available': 'units', 'operating-hours': 'h', 'stopped-hours': 'h',
      faults: 'count', 'feeder-trips': 'count', 'bearing-temperature-live': '°C',
      'gearbox-temperature-live': '°C', 'vibration-period': 'sensor',
    },
    unit: { power: 'kW', reactive: 'kVar', generation: 'MWh', hours: 'h', stopped: 'h', bearing: '°C', vibration: 'sensor' },
  },
  {
    section: 4, id: 'assupiniella', name: 'Assupiniella Mini Hydro', technology: 'Mini hydro', country: 'Sri Lanka',
    capacityMW: 4,
    units: ['Unit01', 'Unit02'], site: hydroMetrics, unit: hydroUnit,
  },
  {
    section: 5, id: 'belihuloya', name: 'Belihuloya Mini Hydro', technology: 'Mini hydro', country: 'Sri Lanka',
    capacityMW: 2.2,
    units: ['Unit01', 'Unit02'], site: hydroMetrics, unit: hydroUnit,
  },
  {
    section: 6, id: 'makari-gad', name: 'Makari Gad Mini Hydro', technology: 'Mini hydro', country: 'Nepal',
    capacityMW: 10,
    units: ['Unit01', 'Unit02'],
    site: { ...hydroMetrics, 'net-head': 'm', 'unit-operating-hours': 'h' }, unit: hydroUnit,
  },
  {
    section: 7, id: 'raj-lanka', name: 'Raj Lanka', technology: 'Engine', country: 'Bangladesh',
    capacityMW: 52.2,
    units: Array.from({ length: 6 }, (_, i) => `Engine-${String(i + 1).padStart(2, '0')}`),
    site: { ...engineMetrics, 'fuel-use': 'kg', 'fuel-stock': 'm³' }, unit: engineUnit,
  },
  {
    section: 8, id: 'lakdhanavi-bangla', name: 'Lakdhanavi Bangla', technology: 'Engine', country: 'Bangladesh',
    capacityMW: 52.2,
    units: Array.from({ length: 6 }, (_, i) => `Engine-${String(i + 1).padStart(2, '0')}`),
    site: { ...engineMetrics, 'fuel-use': 'kg', 'fuel-stock': 'm³' }, unit: engineUnit,
  },
  {
    section: 9, id: 'feni-lanka', name: 'Feni Lanka', technology: 'Engine', country: 'Bangladesh',
    capacityMW: 114,
    units: Array.from({ length: 7 }, (_, i) => `DG${String(i + 1).padStart(2, '0')}`),
    site: {
      ...engineMetrics, 'engine-fuel-use': 'm³', 'boiler-fuel-use': 'm³',
      'hfo-stock': 'm³', 'boiler-fuel-stock': 'm³', 'contractual-outage-energy': 'MWh',
    },
    unit: engineUnit,
  },
];
