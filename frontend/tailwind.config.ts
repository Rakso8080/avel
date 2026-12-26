import type { Config } from "tailwindcss";

const rgb = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: rgb("--canvas"),
        surface: rgb("--surface"),
        "surface-2": rgb("--surface-2"),
        ink: rgb("--ink"),
        muted: rgb("--muted"),
        line: rgb("--line"),
        accent: rgb("--accent"),
        "accent-2": rgb("--accent-2"),
        up: rgb("--up"),
        down: rgb("--down"),
        warn: rgb("--warn"),
        info: rgb("--info"),
      },
      fontFamily: {
        sans: ["var(--font-manrope)", "system-ui", "sans-serif"],
        display: ["var(--font-unbounded)", "var(--font-manrope)", "system-ui", "sans-serif"],
        grotesk: ["var(--font-manrope)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        soft: "0 1px 2px rgb(var(--shadow) / 0.05), 0 16px 36px -26px rgb(var(--shadow) / 0.3)",
        lift: "0 2px 4px rgb(var(--shadow) / 0.06), 0 24px 48px -24px rgb(var(--shadow) / 0.4)",
        glass: "0 20px 50px -20px rgb(var(--shadow) / 0.5), inset 0 1px 0 rgb(255 255 255 / 0.12)",
      },
      borderRadius: {
        xl: "1rem",
        "2xl": "1.375rem",
      },
      transitionTimingFunction: {
        calm: "cubic-bezier(0.22, 1, 0.36, 1)",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(6px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.45" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.4s cubic-bezier(0.22, 1, 0.36, 1) both",
        shimmer: "shimmer 1.8s linear infinite",
        "pulse-soft": "pulse-soft 2.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
