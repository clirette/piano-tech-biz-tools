import { describe, it, expect } from 'vitest';
import { fitWithin, itemsWithPhotos, photoGroupTitle, photoReferenceLabel } from '../photo';
import type { LineItem } from '../../types';

const photo = { id: 'p', dataUrl: 'data:image/jpeg;base64,AAAA', width: 10, height: 10 };
const item = (overrides: Partial<LineItem> = {}): LineItem => ({
  id: 'i',
  description: 'Tuning',
  type: 'labor',
  quantity: 1,
  unitPriceCents: 100,
  ...overrides,
});

describe('fitWithin', () => {
  it('scales the long edge down to the limit, keeping aspect ratio', () => {
    expect(fitWithin(4032, 3024, 1024)).toEqual({ width: 1024, height: 768 });
    expect(fitWithin(3024, 4032, 1024)).toEqual({ width: 768, height: 1024 });
  });

  it('never upscales a small image', () => {
    expect(fitWithin(640, 480, 1024)).toEqual({ width: 640, height: 480 });
  });

  it('never returns a zero dimension for an extreme panorama', () => {
    expect(fitWithin(100000, 10, 1024).height).toBe(1);
  });
});

describe('itemsWithPhotos', () => {
  it('keeps only items with at least one photo, in order', () => {
    const items = [
      item({ id: 'a', photos: [photo] }),
      item({ id: 'b' }),
      item({ id: 'c', photos: [] }),
      item({ id: 'd', photos: [photo, photo] }),
    ];
    expect(itemsWithPhotos(items).map(i => i.id)).toEqual(['a', 'd']);
  });
});

describe('photoReferenceLabel', () => {
  it('is empty without photos', () => {
    expect(photoReferenceLabel(item())).toBe('');
    expect(photoReferenceLabel(item({ photos: [] }))).toBe('');
  });

  it('counts photos with the right plural', () => {
    expect(photoReferenceLabel(item({ photos: [photo] }))).toBe('1 photo — see Photos');
    expect(photoReferenceLabel(item({ photos: [photo, photo] }))).toBe('2 photos — see Photos');
  });
});

describe('photoGroupTitle', () => {
  it('falls back when the description is blank', () => {
    expect(photoGroupTitle(item({ description: '  ' }))).toBe('Untitled item');
    expect(photoGroupTitle(item({ description: ' Voicing ' }))).toBe('Voicing');
  });
});
