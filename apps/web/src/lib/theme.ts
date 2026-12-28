const HEX_COLOR_RE = /^#([0-9a-fA-F]{6})$/;

export const DEFAULT_BRAND_PRIMARY = '#0e7a3d';
export const DEFAULT_BRAND_ACCENT = '#f2790d';

export interface RgbTuple {
  r: number;
  g: number;
  b: number;
}

export function isValidHexColor(hex: string): boolean {
  return HEX_COLOR_RE.test(hex.trim());
}

export function hexToRgb(hex: string): RgbTuple | null {
  const m = HEX_COLOR_RE.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex({ r, g, b }: RgbTuple): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbStr({ r, g, b }: RgbTuple): string {
  return `${Math.round(r)} ${Math.round(g)} ${Math.round(b)}`;
}

export function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  const w = Math.max(0, Math.min(1, weightB));
  return {
    r: a.r * (1 - w) + b.r * w,
    g: a.g * (1 - w) + b.g * w,
    b: a.b * (1 - w) + b.b * w,
  };
}

/** WCAG 2.1 contrast ratio against white (#ffffff) text */
export function contrastRatioWithWhite(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 1;
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
  return Number(((1.05) / (lum + 0.05)).toFixed(2));
}

export function softTintHex(hex: string, dark: boolean): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return dark ? '#123324' : '#e8f5ee';
  const base: RgbTuple = dark ? { r: 21, g: 31, b: 26 } : { r: 255, g: 255, b: 255 };
  return rgbToHex(mixRgb(rgb, base, dark ? 0.78 : 0.89));
}

export function darkenHex(hex: string, amount = 0.2): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  return rgbToHex(mixRgb(rgb, { r: 0, g: 0, b: 0 }, amount));
}

const MANAGED_VARS = [
  '--vt-green',
  '--vt-green-rgb',
  '--vt-green-2',
  '--vt-green-2-rgb',
  '--vt-green-soft',
  '--vt-green-soft-rgb',
  '--vt-orange',
  '--vt-orange-rgb',
  '--vt-orange-2',
  '--vt-orange-2-rgb',
  '--vt-orange-soft',
  '--vt-orange-soft-rgb',
];

/**
 * Applies full hex + RGB-channel + shade + dark-mode-safe soft tint CSS variables
 * onto `document.documentElement` so ALL Tailwind `vt-*` utilities (including `/opacity`
 * modifiers) stay 100% synchronized with White-Label theme customization.
 *
 * When set to the default VandeTrack colors, clears inline overrides so globals.css
 * light/dark tokens take effect natively.
 */
export function applyBrandThemeVars(primary: string, accent: string, dark: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const p = primary.trim().toLowerCase();
  const a = accent.trim().toLowerCase();

  if (p === DEFAULT_BRAND_PRIMARY && a === DEFAULT_BRAND_ACCENT) {
    for (const v of MANAGED_VARS) root.removeProperty(v);
    return;
  }

  const pRgb = hexToRgb(p);
  if (pRgb) {
    const pDark = mixRgb(pRgb, { r: 0, g: 0, b: 0 }, 0.2);
    const pSoft = mixRgb(pRgb, dark ? { r: 21, g: 31, b: 26 } : { r: 255, g: 255, b: 255 }, dark ? 0.78 : 0.89);
    root.setProperty('--vt-green', p);
    root.setProperty('--vt-green-rgb', rgbStr(pRgb));
    root.setProperty('--vt-green-2', rgbToHex(pDark));
    root.setProperty('--vt-green-2-rgb', rgbStr(pDark));
    root.setProperty('--vt-green-soft', rgbToHex(pSoft));
    root.setProperty('--vt-green-soft-rgb', rgbStr(pSoft));
  }

  const aRgb = hexToRgb(a);
  if (aRgb) {
    const aDark = mixRgb(aRgb, { r: 0, g: 0, b: 0 }, 0.16);
    const aSoft = mixRgb(aRgb, dark ? { r: 21, g: 31, b: 26 } : { r: 255, g: 255, b: 255 }, dark ? 0.78 : 0.89);
    root.setProperty('--vt-orange', a);
    root.setProperty('--vt-orange-rgb', rgbStr(aRgb));
    root.setProperty('--vt-orange-2', rgbToHex(aDark));
    root.setProperty('--vt-orange-2-rgb', rgbStr(aDark));
    root.setProperty('--vt-orange-soft', rgbToHex(aSoft));
    root.setProperty('--vt-orange-soft-rgb', rgbStr(aSoft));
  }
}
