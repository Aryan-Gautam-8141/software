import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        vt: {
          green: 'var(--vt-green)',
          green2: 'var(--vt-green-2)',
          greenSoft: 'var(--vt-green-soft)',
          orange: 'var(--vt-orange)',
          orange2: 'var(--vt-orange-2)',
          orangeSoft: 'var(--vt-orange-soft)',
          ink: 'var(--vt-ink)',
          muted: 'var(--vt-muted)',
          bg: 'var(--vt-bg)',
          card: 'var(--vt-card)',
          surface2: 'var(--vt-surface-2)',
          line: 'var(--vt-line)',
          dark: 'var(--vt-dark)',
        },
      },
      fontFamily: {
        sans: ['var(--font-manrope)', 'var(--font-devanagari)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['var(--font-space-grotesk)', 'var(--font-manrope)', 'ui-sans-serif', 'sans-serif'],
      },
    },
  },
  plugins: [],
};

export default config;
