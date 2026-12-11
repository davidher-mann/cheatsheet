const defaultTheme = require("tailwindcss/defaultTheme");

module.exports = {
  content: ["./src/**/*.{js,jsx,ts,tsx,svg}", "./public/index.html"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        // Teal accent: deliberately not Snowplow's purple, so the page isn't mistaken
        // for the official docs. DEFAULT is the 700 shade so white button text stays readable.
        primary: {
          DEFAULT: "#0f766e",
          50: "#f0fdfa",
          100: "#ccfbf1",
          200: "#99f6e4",
          300: "#5eead4",
          400: "#2dd4bf",
          500: "#14b8a6",
          600: "#0d9488",
          700: "#0f766e",
          800: "#115e59",
          900: "#134e4a",
        },
      },
      fontFamily: {
        sans: ["Inter", ...defaultTheme.fontFamily.sans],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "Liberation Mono", "monospace"],
      },
      keyframes: {
        "toast-in": {
          from: { opacity: "0", transform: "translate(-50%, 0.5rem)" },
          to: { opacity: "1", transform: "translate(-50%, 0)" },
        },
      },
      animation: {
        "toast-in": "toast-in 150ms ease-out",
      },
    },
  },
  plugins: [require("@tailwindcss/forms")],
};
