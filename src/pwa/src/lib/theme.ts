/**
 * Theme application — reads from settings, writes data-theme attribute on <html>.
 */

export type Theme = 'auto' | 'dark' | 'light' | 'glass';

export function applyTheme(theme: Theme): void {
  const html = document.documentElement;
  if (theme === 'auto') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    html.dataset.theme = prefersDark ? 'dark' : 'light';
  } else {
    html.dataset.theme = theme;
  }
}

let mediaQueryHandler: ((e: MediaQueryListEvent) => void) | null = null;

export function watchAutoTheme(active: boolean): void {
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  if (active) {
    mediaQueryHandler = (e) => {
      document.documentElement.dataset.theme = e.matches ? 'dark' : 'light';
    };
    mql.addEventListener('change', mediaQueryHandler);
  } else if (mediaQueryHandler) {
    mql.removeEventListener('change', mediaQueryHandler);
    mediaQueryHandler = null;
  }
}
