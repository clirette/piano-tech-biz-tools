import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_COMPANY_SETTINGS, CompanySettings, Estimate, Invoice } from '../../types';

// The invoice PDF is the second, independent renderer of a document. These tests
// guard the failure mode CLAUDE.md warns about: a section that renders on screen
// and silently vanishes from the export.
//
// jsPDF assigns its methods as own properties on each instance rather than on
// the prototype, so there is nothing to spy on there. Instead we wrap the
// constructor and patch each instance as it is built: `rect` records its
// arguments, and `save` is neutered so jsdom does not attempt a download.

const rectCalls: number[][] = [];
const textCalls: string[] = [];
/** [x, y, w, h] of each image drawn (no test company has a logo, so these are photos) */
const imageCalls: number[][] = [];

vi.mock('jspdf', async importOriginal => {
  const actual = await importOriginal<typeof import('jspdf')>();
  const Real = actual.default;

  class RecordingPdf extends Real {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(...args: any[]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      super(...(args as [any]));
      const realRect = this.rect.bind(this);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.rect = (...a: any[]) => {
        rectCalls.push(a as number[]);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (realRect as any)(...a);
      };
      const realText = this.text.bind(this);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.text = ((...a: any[]) => {
        textCalls.push(...[a[0]].flat().map(String));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return (realText as any)(...a);
      }) as typeof this.text;
      // Record images instead of decoding them, so tests can use placeholder
      // data URLs. Arguments: (data, format, x, y, w, h).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.addImage = ((...a: any[]) => {
        imageCalls.push(a.slice(2, 6).map(Number));
        return this;
      }) as typeof this.addImage;
      // `save` is overloaded (it can return a Promise), so cast rather than
      // try to satisfy both signatures with a stub.
      this.save = ((): RecordingPdf => this) as typeof this.save;
    }
  }

  return { ...actual, default: RecordingPdf, jsPDF: RecordingPdf };
});

const { generateEstimatePdf, generateInvoicePdf } = await import('../pdf');

const invoice: Invoice = {
  id: 'inv-1',
  invoiceNumber: 'INV-014',
  clientName: 'Sarah Chen',
  clientEmail: 'sarah@example.com',
  clientPhone: '(555) 019-4412',
  pianoMake: 'Steinway & Sons',
  pianoModel: 'M',
  pianoSerial: '412887',
  pianoLocation: 'Living room',
  date: '2026-08-24',
  dueDate: '2026-09-23',
  lineItems: [
    { id: 'li1', description: 'Standard tuning', type: 'labor', quantity: 1, unitPriceCents: 18500 },
  ],
  notes: 'Next service in 6 months.',
  status: 'sent',
  createdAt: '2026-08-24T10:00:00.000Z',
  updatedAt: '2026-08-24T10:00:00.000Z',
};

function companyWith(payment: Partial<CompanySettings['payment']>): CompanySettings {
  return {
    ...DEFAULT_COMPANY_SETTINGS,
    name: 'Lirette Piano Service',
    payment: {
      ...DEFAULT_COMPANY_SETTINGS.payment,
      acceptOnlineCard: true,
      onlineCardName: 'Venmo',
      onlineCardUrl: 'https://venmo.com/u/chase-tunes',
      ...payment,
    },
  };
}

/**
 * Rects that are QR modules rather than page furniture. A module is
 * PAYMENT_QR_SIZE / (count + 2*quietZone) points tall — under 3pt for any
 * symbol we draw — whereas table row fills are 15pt and up.
 */
function qrModuleRects() {
  return rectCalls.filter(call => {
    const h = Number(call[3]);
    return h > 0 && h < 5;
  });
}

beforeEach(() => {
  rectCalls.length = 0;
  textCalls.length = 0;
  imageCalls.length = 0;
});

describe('generateInvoicePdf — payment QR', () => {
  it('draws the QR modules when it is on', () => {
    generateInvoicePdf(invoice, companyWith({ showPaymentQr: true }));
    // A 29x29 symbol coalesced into horizontal runs is well over 50 rects.
    expect(qrModuleRects().length).toBeGreaterThan(50);
  });

  it('draws no QR modules when it is switched off', () => {
    generateInvoicePdf(invoice, companyWith({ showPaymentQr: false }));
    expect(qrModuleRects().length).toBe(0);
  });

  it('still draws the QR when showPaymentQr is absent (legacy settings)', () => {
    const company = companyWith({});
    delete (company.payment as { showPaymentQr?: boolean }).showPaymentQr;
    generateInvoicePdf(invoice, company);
    expect(qrModuleRects().length).toBeGreaterThan(50);
  });

  it('draws no QR when online card payment is off', () => {
    generateInvoicePdf(invoice, companyWith({ acceptOnlineCard: false }));
    expect(qrModuleRects().length).toBe(0);
  });

  it('draws no QR when there is no payment link', () => {
    generateInvoicePdf(invoice, companyWith({ onlineCardUrl: '' }));
    expect(qrModuleRects().length).toBe(0);
  });

  it('draws no QR, and does not throw, when the URL is too long to encode', () => {
    expect(() =>
      generateInvoicePdf(
        invoice,
        companyWith({ onlineCardUrl: 'https://x.co/' + 'y'.repeat(5000) }),
      ),
    ).not.toThrow();
    expect(qrModuleRects().length).toBe(0);
  });

  it('does not throw for an invoice with no payment methods at all', () => {
    expect(() =>
      generateInvoicePdf(invoice, {
        ...DEFAULT_COMPANY_SETTINGS,
        payment: { ...DEFAULT_COMPANY_SETTINGS.payment, acceptOnlineCard: false },
      }),
    ).not.toThrow();
  });

  it('keeps every QR module on the page for a long invoice', () => {
    const long: Invoice = {
      ...invoice,
      notes: 'Detail. '.repeat(120),
      lineItems: Array.from({ length: 20 }, (_, i) => ({
        id: `li${i}`,
        description: `Service item ${i}`,
        type: 'labor' as const,
        quantity: 1,
        unitPriceCents: 12000,
        lineNotes: 'Notes about this item that wrap onto more than one line.',
      })),
    };
    generateInvoicePdf(long, companyWith({ showPaymentQr: true }));

    // A letter page is 792pt tall. pdf.ts has no page-break handling, so this is
    // the guard that the QR block does not march off the bottom.
    const modules = qrModuleRects();
    expect(modules.length).toBeGreaterThan(50);
    for (const call of modules) {
      const y = Number(call[1]);
      const h = Number(call[3]);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + h).toBeLessThanOrEqual(792);
    }
  });
});

describe('generateInvoicePdf — multiple online payment methods', () => {
  /** Each QR paints one white PAYMENT_QR_SIZE (72pt) square as its ground. */
  function qrSymbolCount() {
    return rectCalls.filter(c => Number(c[2]) === 72 && Number(c[3]) === 72).length;
  }

  function companyWithMethods(methods: NonNullable<CompanySettings['payment']['onlineMethods']>) {
    return companyWith({ acceptCash: true, onlineMethods: methods });
  }

  const venmo = { id: 'v', name: 'Venmo', url: 'https://venmo.com/u/chase-tunes', instructions: '@chase-tunes' };
  const zelle = { id: 'z', name: 'Zelle', instructions: 'Send to (555) 555-0100\nMemo: invoice number' };
  const paypal = { id: 'p', name: 'PayPal', url: 'https://paypal.me/chasetunes' };

  it('lists every method on the Accepted line', () => {
    generateInvoicePdf(invoice, companyWithMethods([venmo, zelle, paypal]));
    expect(textCalls).toContain('Accepted: Cash, Venmo, Zelle, PayPal');
  });

  it('prints link labels, names, and every line of the instructions', () => {
    generateInvoicePdf(invoice, companyWithMethods([venmo, zelle]));
    expect(textCalls).toContain('Pay with Venmo');
    expect(textCalls).toContain('@chase-tunes');
    expect(textCalls).toContain('Zelle');
    expect(textCalls).toContain('Send to (555) 555-0100');
    expect(textCalls).toContain('Memo: invoice number');
  });

  it('draws one QR per method with a link, and none for instructions-only methods', () => {
    generateInvoicePdf(invoice, companyWithMethods([venmo, zelle, paypal]));
    expect(qrSymbolCount()).toBe(2);
  });

  it('respects a per-method QR opt-out', () => {
    generateInvoicePdf(invoice, companyWithMethods([venmo, { ...paypal, showQr: false }]));
    expect(qrSymbolCount()).toBe(1);
  });

  it('ignores the legacy fields once onlineMethods exists', () => {
    generateInvoicePdf(invoice, companyWithMethods([zelle]));
    expect(qrSymbolCount()).toBe(0);
    expect(textCalls.some(t => t.includes('venmo'))).toBe(false);
  });

  it('keeps many QRs and long instructions on the page of a long invoice', () => {
    const long: Invoice = {
      ...invoice,
      notes: 'Detail. '.repeat(120),
      lineItems: Array.from({ length: 20 }, (_, i) => ({
        id: `li${i}`,
        description: `Service item ${i}`,
        type: 'labor' as const,
        quantity: 1,
        unitPriceCents: 12000,
      })),
    };
    const methods = Array.from({ length: 5 }, (_, i) => ({
      id: `m${i}`,
      name: `Service ${i}`,
      url: `https://pay.example.com/${i}`,
      instructions: 'Some instructions that are long enough to wrap onto a second line in the PDF. '.repeat(2),
    }));
    generateInvoicePdf(long, companyWithMethods(methods));

    expect(qrSymbolCount()).toBe(5);
    for (const call of qrModuleRects()) {
      const y = Number(call[1]);
      const h = Number(call[3]);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y + h).toBeLessThanOrEqual(792);
    }
  });
});

describe('client block — organizations', () => {
  const org = {
    clientName: 'Riverside Country Club',
    clientType: 'organization' as const,
    clientContact: 'Dana Ruiz',
  };

  it('prints the organization name and an Attn line on the invoice', () => {
    generateInvoicePdf({ ...invoice, ...org }, companyWith({}));
    expect(textCalls).toContain('Riverside Country Club');
    expect(textCalls).toContain('Attn: Dana Ruiz');
  });

  it('prints the Attn line on the estimate', () => {
    const estimate: Estimate = {
      id: invoice.id,
      estimateNumber: 'EST-003',
      clientEmail: invoice.clientEmail,
      clientPhone: invoice.clientPhone,
      pianoMake: invoice.pianoMake,
      pianoModel: invoice.pianoModel,
      pianoSerial: invoice.pianoSerial,
      pianoLocation: invoice.pianoLocation,
      date: invoice.date,
      lineItems: invoice.lineItems,
      notes: invoice.notes,
      status: 'sent',
      createdAt: invoice.createdAt,
      updatedAt: invoice.updatedAt,
      ...org,
    };
    generateEstimatePdf(estimate, companyWith({}));
    expect(textCalls).toContain('Attn: Dana Ruiz');
  });

  it('prints no Attn line for an individual, even with a leftover contact', () => {
    generateInvoicePdf({ ...invoice, clientType: 'individual', clientContact: 'Dana Ruiz' }, companyWith({}));
    expect(textCalls.some(t => t.startsWith('Attn:'))).toBe(false);
  });
});

describe('generateInvoicePdf — line item photos', () => {
  const photo = (id: string, width = 1024, height = 768) => ({
    id,
    dataUrl: 'data:image/jpeg;base64,AAAA',
    width,
    height,
  });

  const withPhotos: Invoice = {
    ...invoice,
    lineItems: [
      { ...invoice.lineItems[0], photos: [photo('p1'), photo('p2', 768, 1024)] },
      { id: 'li2', description: 'Pitch raise', type: 'labor', quantity: 1, unitPriceCents: 5000 },
      { id: 'li3', description: 'Hammer filing', type: 'labor', quantity: 1, unitPriceCents: 9000, photos: [photo('p3')] },
    ],
  };

  it('draws every photo, under a Photos heading and its line item title', () => {
    generateInvoicePdf(withPhotos, companyWith({}));
    expect(imageCalls).toHaveLength(3);
    expect(textCalls).toContain('Photos');
    expect(textCalls).toContain('Standard tuning');
    expect(textCalls).toContain('Hammer filing');
  });

  it('points to the photos from the line item row', () => {
    generateInvoicePdf(withPhotos, companyWith({}));
    expect(textCalls).toContain('2 photos — see Photos');
    expect(textCalls).toContain('1 photo — see Photos');
  });

  it('keeps each photo inside its cell and its aspect ratio', () => {
    generateInvoicePdf(withPhotos, companyWith({}));
    const [landscape, portrait] = imageCalls;
    expect(landscape[2] / landscape[3]).toBeCloseTo(1024 / 768);
    expect(portrait[2] / portrait[3]).toBeCloseTo(768 / 1024);
    // Same cell, so the portrait photo is narrower and the same height
    expect(portrait[3]).toBeCloseTo(landscape[3]);
    expect(portrait[2]).toBeLessThan(landscape[2]);
  });

  it('draws no Photos section when no item has photos', () => {
    generateInvoicePdf(invoice, companyWith({}));
    expect(imageCalls).toHaveLength(0);
    expect(textCalls).not.toContain('Photos');
    expect(textCalls.some(t => t.includes('see Photos'))).toBe(false);
  });

  it('keeps every photo on a page when there are many', () => {
    const many: Invoice = {
      ...invoice,
      notes: 'Detail. '.repeat(120),
      lineItems: Array.from({ length: 4 }, (_, i) => ({
        id: `li${i}`,
        description: `Repair ${i}`,
        type: 'labor' as const,
        quantity: 1,
        unitPriceCents: 10000,
        photos: Array.from({ length: 5 }, (_, j) => photo(`p${i}-${j}`)),
      })),
    };
    generateInvoicePdf(many, companyWith({}));
    expect(imageCalls).toHaveLength(20);
    for (const [, y, , h] of imageCalls) {
      expect(y).toBeGreaterThanOrEqual(48);
      expect(y + h).toBeLessThanOrEqual(792 - 48);
    }
  });
});
