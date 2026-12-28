import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        vt: {
          green: 'rgb(var(--vt-green-rgb) / <alpha-value>)',
          green2: 'rgb(var(--vt-green-2-rgb) / <alpha-value>)',
          greenSoft: 'rgb(var(--vt-green-soft-rgb) / <alpha-value>)',
          orange: 'rgb(var(--vt-orange-rgb) / <alpha-value>)',
          orange2: 'rgb(var(--vt-orange-2-rgb) / <alpha-value>)',
          orangeSoft: 'rgb(var(--vt-orange-soft-rgb) / <alpha-value>)',
          ink: 'rgb(var(--vt-ink-rgb) / <alpha-value>)',
          muted: 'rgb(var(--vt-muted-rgb) / <alpha-value>)',
          bg: 'rgb(var(--vt-bg-rgb) / <alpha-value>)',
          card: 'rgb(var(--vt-card-rgb) / <alpha-value>)',
          surface2: 'rgb(var(--vt-surface-2-rgb) / <alpha-value>)',
          line: 'rgb(var(--vt-line-rgb) / <alpha-value>)',
          dark: 'rgb(var(--vt-dark-rgb) / <alpha-value>)',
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
