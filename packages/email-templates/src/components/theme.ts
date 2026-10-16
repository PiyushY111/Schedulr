/**
 * Email colours, from the app's neutral design tokens (packages/ui tokens.css) as hex: mail clients
 * do not understand oklch. Every text/background pair passes WCAG AA, and still does when a
 * client inverts it for dark mode.
 */
export const colors = {
  page: '#f5f5f5',
  card: '#ffffff',
  text: '#0a0a0a',
  muted: '#525252',
  border: '#e5e5e5',
  primary: '#171717',
  onPrimary: '#fafafa',
} as const;

/** System font stack: no web fonts. */
export const fontFamily =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

export const MAX_WIDTH_PX = 600;
