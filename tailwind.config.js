/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    fontSize: {
      xs: ['calc(0.7625rem * var(--font-scale))', '1.4'],
      sm: ['calc(0.875rem * var(--font-scale))', '1.5'],
      base: ['calc(1rem * var(--font-scale))', '1.5'],
      lg: ['calc(1.125rem * var(--font-scale))', '1.4'],
      xl: ['calc(1.25rem * var(--font-scale))', '1.4'],
      '2xl': ['calc(1.5rem * var(--font-scale))', '1.3'],
    },
    extend: {
      fontFamily: {
        sans: [
          '"Pretendard"',
          'system-ui',
          '-apple-system',
          '"Apple SD Gothic Neo"',
          '"Malgun Gothic"',
          '"Segoe UI"',
          'sans-serif',
        ],
      },
      minHeight: {
        11: '2.75rem',
      },
    },
  },
  plugins: [],
};
