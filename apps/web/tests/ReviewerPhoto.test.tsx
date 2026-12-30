import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MAX_PHOTO_BYTES, PhotoField, photoError } from '../src/components/ReviewerPhoto.js';

const file = (type: string, size = 100) => new File([new Uint8Array(size)], 'me', { type });

describe('reviewer profile photo field', () => {
  it('accepts JPG, PNG and WebP up to 2 MB and nothing else', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
      expect(photoError(file(type, MAX_PHOTO_BYTES))).toBeNull();
    }
    expect(photoError(file('image/gif'))).toMatch(/JPG, PNG or WebP/);
    expect(photoError(file('image/png', MAX_PHOTO_BYTES + 1))).toMatch(/2 MB/);
  });

  it('passes on a good file, and refuses a bad one with a reason', () => {
    const onChange = vi.fn();
    const onError = vi.fn();
    const { container } = render(
      <PhotoField file={null} onChange={onChange} error={null} onError={onError} />,
    );
    expect(screen.getByText('Profile photo')).toBeTruthy();
    const input = container.querySelector('input[type="file"]')!;

    const good = file('image/png');
    fireEvent.change(input, { target: { files: [good] } });
    expect(onChange).toHaveBeenLastCalledWith(good);

    fireEvent.change(input, { target: { files: [file('application/pdf')] } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(onError).toHaveBeenLastCalledWith('Choose a JPG, PNG or WebP image.');
  });

  it('previews the selected photo', async () => {
    render(
      <PhotoField file={file('image/png')} onChange={vi.fn()} error={null} onError={vi.fn()} />,
    );
    const preview = await screen.findByAltText('Preview of the selected photo');
    expect(preview.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  });
});
