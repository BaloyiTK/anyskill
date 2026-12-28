export const designSystem = {
  colors: {
    ink: "#191F1C",
    muted: "#59645E",
    primary: "#207E52",
    primaryPressed: "#176B45",
    accent: "#32BB78",
    border: "#DDE5DF",
    surface: "#FFFFFF",
    canvas: "#F7F9F8",
    soft: "#E9F7EF",
    danger: "#B93838",
    warning: "#FFF6E4",
    warningInk: "#78551A",
  },
  typography: {
    family: "Inter",
    sizes: { caption: 11, small: 12, body: 14, input: 16, title: 23, display: 28 },
    weights: { regular: "400", medium: "500", semibold: "600", bold: "700", heavy: "800" },
  },
  radius: { control: 14, card: 18, pill: 999 },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
} as const;
