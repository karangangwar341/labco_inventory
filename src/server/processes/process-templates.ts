export interface ProcessFieldConfig {
  cycleNo: boolean;
  cartridgeNo: boolean;
  cartridgeExpiry: boolean;
  receiptTime: boolean;
  startTime: boolean;
  sterilizeTime: boolean;
  endTime: boolean;
  outTime: boolean;
  temperature: boolean;
  sterilizationDuration: boolean;
  errorNote: boolean;
  validationCode: boolean;
  validationPhoto: boolean;
  issuedQtyColumn: boolean;
  signatures: boolean;
  itemTypePresets: string[];
}

export const DEFAULT_FIELD_CONFIG: ProcessFieldConfig = {
  cycleNo: true,
  cartridgeNo: false,
  cartridgeExpiry: false,
  receiptTime: false,
  startTime: true,
  sterilizeTime: false,
  endTime: true,
  outTime: false,
  temperature: false,
  sterilizationDuration: false,
  errorNote: false,
  validationCode: true,
  validationPhoto: true,
  issuedQtyColumn: false,
  signatures: true,
  itemTypePresets: ['Drum', 'Tray', 'Instrument Set'],
};

export interface ProcessStarterTemplate {
  key: 'STEAM' | 'PLASMA' | 'ETO' | 'EXCHANGE';
  name: string;
  code: string;
  description: string;
  tracksInventory: boolean;
  fieldConfig: ProcessFieldConfig;
}

export const PROCESS_STARTER_TEMPLATES: ProcessStarterTemplate[] = [
  {
    key: 'STEAM',
    name: 'Steam Sterilization',
    code: 'STEAM',
    description:
      'Autoclave / Steam load register tracking departments, wrapped items, cycle temperature, duration, error codes, biological/chemical validation, and wrapping sheet consumption.',
    tracksInventory: true,
    fieldConfig: {
      cycleNo: true,
      cartridgeNo: false,
      cartridgeExpiry: false,
      receiptTime: false,
      startTime: true,
      sterilizeTime: false,
      endTime: true,
      outTime: false,
      temperature: true,
      sterilizationDuration: true,
      errorNote: true,
      validationCode: true,
      validationPhoto: true,
      issuedQtyColumn: false,
      signatures: true,
      itemTypePresets: [
        'Drum',
        'Tray',
        'Instrument Set',
        'Implant Box',
        'BI Test',
        'PCD Test',
        'Bowie & Dick Test',
      ],
    },
  },
  {
    key: 'PLASMA',
    name: 'Plasma Sterilization',
    code: 'PLASMA',
    description:
      'Low-temperature plasma sterilizer register tracking cartridge batch/expiry, receipt and out times, sterilize/cycle timings, and Class-4/BI/PCD indicator validation.',
    tracksInventory: true,
    fieldConfig: {
      cycleNo: true,
      cartridgeNo: true,
      cartridgeExpiry: true,
      receiptTime: true,
      startTime: false,
      sterilizeTime: true,
      endTime: true,
      outTime: true,
      temperature: false,
      sterilizationDuration: false,
      errorNote: false,
      validationCode: true,
      validationPhoto: true,
      issuedQtyColumn: false,
      signatures: true,
      itemTypePresets: [
        'Lap Instrument',
        'BI Test',
        'Chemical Indicator',
        'PCD Test',
        'Instrument Set',
      ],
    },
  },
  {
    key: 'ETO',
    name: 'ETO Sterilization',
    code: 'ETO',
    description:
      'Ethylene oxide sterilizer register with cartridge number/expiry tracking, multi-department loads, start/end and aeration out times, and Class-5 EO indicator verification.',
    tracksInventory: true,
    fieldConfig: {
      cycleNo: true,
      cartridgeNo: true,
      cartridgeExpiry: true,
      receiptTime: true,
      startTime: true,
      sterilizeTime: false,
      endTime: true,
      outTime: true,
      temperature: false,
      sterilizationDuration: false,
      errorNote: false,
      validationCode: true,
      validationPhoto: true,
      issuedQtyColumn: false,
      signatures: true,
      itemTypePresets: [
        'Lap Instrument',
        'Ortho/Neuro Item',
        'Trauma OT Item',
        'BI Test',
        'PCD Test',
        'Chemical Indicator',
      ],
    },
  },
  {
    key: 'EXCHANGE',
    name: 'Exchange Book',
    code: 'EXCHANGE',
    description:
      'CSSD / Ward exchange register recording received and issued drums, trays, instrument boxes, and lab instruments without deducting consumables unless rules are configured.',
    tracksInventory: false,
    fieldConfig: {
      cycleNo: true,
      cartridgeNo: false,
      cartridgeExpiry: false,
      receiptTime: false,
      startTime: false,
      sterilizeTime: false,
      endTime: false,
      outTime: false,
      temperature: false,
      sterilizationDuration: false,
      errorNote: false,
      validationCode: false,
      validationPhoto: false,
      issuedQtyColumn: true,
      signatures: true,
      itemTypePresets: ['Tray', 'Drum', 'Lab Instrument', 'Instrument box'],
    },
  },
];

export function normalizeItemType(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeProcessCode(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

export function normalizeFieldConfig(raw: unknown): ProcessFieldConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_FIELD_CONFIG, itemTypePresets: [...DEFAULT_FIELD_CONFIG.itemTypePresets] };
  }
  const obj = raw as Record<string, unknown>;
  const bool = (key: keyof Omit<ProcessFieldConfig, 'itemTypePresets'>): boolean =>
    typeof obj[key] === 'boolean' ? (obj[key] as boolean) : DEFAULT_FIELD_CONFIG[key];

  const presets = Array.isArray(obj.itemTypePresets)
    ? Array.from(
        new Set(
          obj.itemTypePresets
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ).slice(0, 50)
    : [...DEFAULT_FIELD_CONFIG.itemTypePresets];

  return {
    cycleNo: bool('cycleNo'),
    cartridgeNo: bool('cartridgeNo'),
    cartridgeExpiry: bool('cartridgeExpiry'),
    receiptTime: bool('receiptTime'),
    startTime: bool('startTime'),
    sterilizeTime: bool('sterilizeTime'),
    endTime: bool('endTime'),
    outTime: bool('outTime'),
    temperature: bool('temperature'),
    sterilizationDuration: bool('sterilizationDuration'),
    errorNote: bool('errorNote'),
    validationCode: bool('validationCode'),
    validationPhoto: bool('validationPhoto'),
    issuedQtyColumn: bool('issuedQtyColumn'),
    signatures: bool('signatures'),
    itemTypePresets: presets,
  };
}
