// The launch animation (public/talent-splash.js) stays on screen until the app says its first data is in.
// Safe to call more than once, and harmless when the splash is not showing.
export function splashReady() {
  try { window.TalentSplash?.ready() } catch { /* ignore */ }
}
