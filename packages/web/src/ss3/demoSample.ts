/** The bundled sample the SS3 demos protect: an SVG drawn in code, so no image file ships with the repo. */
export const DEMO_SAMPLE_TYPE = 'image/svg+xml';

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
<rect width="480" height="300" rx="16" fill="#0f766e"/>
<circle cx="390" cy="80" r="44" fill="#fde68a"/>
<path d="M0 250 L120 150 L210 230 L300 140 L480 260 L480 300 L0 300 Z" fill="#134e4a"/>
<text x="32" y="64" font-family="system-ui, sans-serif" font-size="30" font-weight="700" fill="#ecfeff">Guarded View</text>
<text x="32" y="100" font-family="system-ui, sans-serif" font-size="18" fill="#ccfbf1">Sample protected photo</text>
</svg>`;

/** A fresh copy each call, so a caller can zero its own buffer after encrypting. */
export function demoSampleBytes(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(SVG);
}
