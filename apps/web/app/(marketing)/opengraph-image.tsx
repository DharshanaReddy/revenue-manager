import { ImageResponse } from 'next/og';
import { PITCH, PRODUCT } from '@stowly/config';

export const alt = `${PRODUCT.name}: a 6th AI employee for self-storage, built by ${PITCH.builtBy}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The social preview: product name and the promise, in the site's own colours. No stats. */
export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#134e4a', color: '#f0fdfa' }}>
        <div style={{ fontSize: 40, fontWeight: 700 }}>{`${PRODUCT.name} · built by ${PITCH.builtBy}`}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 64, fontWeight: 700, lineHeight: 1.1 }}>The AI employee that gets your rents right.</div>
          <div style={{ fontSize: 32, color: '#99f6e4' }}>A 6th AI employee for self-storage: it plans fair increases and proves what they earn.</div>
        </div>
      </div>
    ),
    size,
  );
}
