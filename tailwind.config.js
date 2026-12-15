/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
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
