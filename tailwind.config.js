/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: [
    './src/renderer/index.html',
    './src/renderer/src/**/*.{ts,tsx}'
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Inter Variable"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Segoe UI Variable Text"',
          '"PingFang SC"',
          '"Noto Sans SC"',
          '"Source Han Sans SC"',
          '"Microsoft YaHei UI"',
          'sans-serif'
        ],
        display: [
          '"Inter Variable"',
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"Segoe UI Variable Display"',
          '"PingFang SC"',
          '"Noto Sans SC"',
          '"Source Han Sans SC"',
          '"Microsoft YaHei UI"',
          'sans-serif'
        ],
        mono: [
          '"SF Mono"',
          '"JetBrains Mono"',
          '"Cascadia Code"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'monospace'
        ]
      },
      colors: {
        apple: {
          blue: '#111113',
          'blue-dark': '#F4F4F6'
        }
      }
    }
  },
  plugins: []
}
