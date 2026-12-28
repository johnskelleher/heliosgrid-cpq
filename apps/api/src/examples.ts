import { Enquiry } from '@helios/engine';
import { VisualConfig } from './quotes';

export const seeds = [
    {
      customer: {
        name: 'Demo Buyer 01',
        company: 'Demo Warehouse 01',
        email: 'orders@buyer01.example',
        source: 'site-plan' as const,
      },
      enquiry: Enquiry.parse({
        segmentId: 'industrial',
        zipCode: '95131',
        roofType: 'flat_ballast',
        site: { craneAccess: true, gridUpgrade: false, cableRunM: 32 },
        lines: [
          { sku: 'PV-550M', qty: 184 },
          { sku: 'INV-100K', qty: 1 },
          { sku: 'MNT-FLAT', qty: 184 },
          { sku: 'BESS-215', qty: 1 },
          { sku: 'SVC-ENG', qty: 1 },
          { sku: 'SVC-INTER', qty: 1 },
        ],
        terms: { warrantyId: 'pro-10', discount: 0 },
      }),
      visual: VisualConfig.parse({ building: 'warehouse', roofWidthM: 42, roofLengthM: 24, setbackM: 1.5, sunHour: 13 }),
      notes: 'Sized from Sheet R-01 warehouse roof plan (42m × 24m). Includes 215 kWh BESS for peak-demand shaving.',
      status: 'draft' as const,
    },
    {
      customer: {
        name: 'Demo Buyer 02',
        company: 'Demo Distribution 02',
        email: 'orders@buyer02.example',
        source: 'direct' as const,
      },
      enquiry: Enquiry.parse({
        segmentId: 'epc',
        zipCode: '85043',
        roofType: 'pitched_metal',
        site: { craneAccess: true, gridUpgrade: true, cableRunM: 45 },
        lines: [
          { sku: 'PV-620B', qty: 420 },
          { sku: 'INV-100K', qty: 2 },
          { sku: 'MNT-METAL', qty: 420 },
          { sku: 'SVC-ENG', qty: 1 },
        ],
        terms: { warrantyId: 'std-5', discount: 0.18 },
      }),
      visual: VisualConfig.parse({ building: 'distribution', roofWidthM: 54, roofLengthM: 26, setbackM: 1.5, sunHour: 14 }),
      notes: 'Aggressive EPC partner bid — 18% negotiated discount pushes margin below 18% floor (demonstrates manager approval gate).',
      status: 'draft' as const,
    },
    {
      customer: {
        name: 'Demo Buyer 03',
        company: 'Demo Campus 03',
        email: 'orders@buyer03.example',
        source: 'mcp-agent' as const,
      },
      enquiry: Enquiry.parse({
        segmentId: 'reit',
        zipCode: '02116',
        roofType: 'flat_ballast',
        site: { craneAccess: true, gridUpgrade: false, cableRunM: 40 },
        lines: [
          { sku: 'PV-450A', qty: 240 },
          { sku: 'INV-125H', qty: 1 },
          { sku: 'MNT-FLAT', qty: 240 },
          { sku: 'BESS-215', qty: 1 },
          { sku: 'SVC-ENG', qty: 1 },
          { sku: 'SVC-INTER', qty: 1 },
        ],
        terms: { warrantyId: 'max-20', discount: 0.02 },
      }),
      visual: VisualConfig.parse({ building: 'campus', roofWidthM: 46, roofLengthM: 24, setbackM: 1.5, sunHour: 11 }),
      notes: 'Drafted via /mcp agent endpoint from incoming REIT portfolio RFQ.',
      createdBy: 'mcp-agent' as const,
      status: 'sent' as const,
    },
  ];
