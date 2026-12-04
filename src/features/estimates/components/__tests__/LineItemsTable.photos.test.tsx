import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LineItemsTable } from '../LineItemsTable';
import type { LineItem, LineItemPhoto } from '../../../../types';

// jsdom has no canvas, so image compression is replaced; its own logic is
// covered by the pure helpers in utils/__tests__/photo.test.ts.
const compressPhoto = vi.fn<(file: File) => Promise<LineItemPhoto>>();
vi.mock('../../../../utils/photo', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../../utils/photo')>()),
  compressPhoto: (file: File) => compressPhoto(file),
}));

const photo = (id: string): LineItemPhoto => ({
  id,
  dataUrl: `data:image/jpeg;base64,${id}`,
  width: 1024,
  height: 768,
});

const item = (overrides: Partial<LineItem> = {}): LineItem => ({
  id: 'item-1',
  description: 'Tuning',
  type: 'labor',
  quantity: 1,
  unitPriceCents: 18000,
  ...overrides,
});

const file = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

async function attach(files: File[]) {
  await userEvent.click(screen.getByTitle('Attach photo'));
  fireEvent.change(screen.getByTestId('line-item-photo-input'), { target: { files } });
}

beforeEach(() => {
  compressPhoto.mockReset();
});

describe('LineItemsTable — photos', () => {
  it('offers no photo control unless allowPhotos is set', () => {
    render(<LineItemsTable lineItems={[item()]} onChange={vi.fn()} />);
    expect(screen.queryByTitle('Attach photo')).not.toBeInTheDocument();
    expect(screen.queryByTestId('line-item-photo-input')).not.toBeInTheDocument();
  });

  it('attaches every picked photo to the item it was picked for', async () => {
    compressPhoto.mockResolvedValueOnce(photo('a')).mockResolvedValueOnce(photo('b'));
    const onChange = vi.fn(() => true);
    render(<LineItemsTable lineItems={[item({ photos: [photo('old')] })]} onChange={onChange} allowPhotos />);

    await attach([file('a.jpg'), file('b.jpg')]);

    await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
    const [items] = onChange.mock.calls[0] as unknown as [LineItem[]];
    expect(items[0].photos?.map(p => p.id)).toEqual(['old', 'a', 'b']);
  });

  it('rolls back and explains when storage is full', async () => {
    compressPhoto.mockResolvedValueOnce(photo('a'));
    const original = [item()];
    const onChange = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    render(<LineItemsTable lineItems={original} onChange={onChange} allowPhotos />);

    await attach([file('a.jpg')]);

    expect(await screen.findByRole('alert')).toHaveTextContent(/enough storage space/i);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0]).toBe(original);
  });

  it('keeps the readable photos and names the unreadable ones', async () => {
    compressPhoto
      .mockResolvedValueOnce(photo('a'))
      .mockRejectedValueOnce(new Error('bad'));
    const onChange = vi.fn(() => true);
    render(<LineItemsTable lineItems={[item()]} onChange={onChange} allowPhotos />);

    await attach([file('a.jpg'), file('weird.heic')]);

    expect(await screen.findByRole('alert')).toHaveTextContent('weird.heic');
    const [items] = onChange.mock.calls[0] as unknown as [LineItem[]];
    expect(items[0].photos?.map(p => p.id)).toEqual(['a']);
  });

  it('removes a photo, dropping the field when it was the last one', async () => {
    const onChange = vi.fn(() => true);
    render(<LineItemsTable lineItems={[item({ photos: [photo('a')] })]} onChange={onChange} allowPhotos />);

    expect(screen.getByAltText('Photo 1 for Tuning')).toBeInTheDocument();
    await userEvent.click(screen.getByTitle('Remove photo'));

    const [items] = onChange.mock.calls[0] as unknown as [LineItem[]];
    expect(items[0].photos).toBeUndefined();
  });
});
