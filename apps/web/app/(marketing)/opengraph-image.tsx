import { ImageResponse } from 'next/og';
import { PRODUCT } from '@stowly/config';

export const alt = `${PRODUCT.name}: an AI revenue manager for self-storage`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The social preview: product name and the promise, in the site's own colours. No stats. */
export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#134e4a', color: '#f0fdfa' }}>
        <div style={{ fontSize: 40, fontWeight: 700 }}>{PRODUCT.name}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1 }}>Your rents, priced like the big operators price theirs.</div>
          <div style={{ fontSize: 32, color: '#99f6e4' }}>An AI revenue manager for self-storage, with proof it&apos;s working.</div>
        </div>
      </div>
    ),
    size,
  );
}
