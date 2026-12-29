/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/renderer/**/*.{html,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        espresso: {
          950: '#1c120d',
          900: '#2b1b12',
          800: '#3f281b',
          700: '#5c3a27',
        },
        crema: {
          50: '#fdfaf6',
          100: '#f7efe5',
          200: '#ede0cf',
        },
      },
    },
  },
  plugins: [],
};
