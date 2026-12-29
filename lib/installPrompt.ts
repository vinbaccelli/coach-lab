/** The "add to home screen" card is for people using the app, never for visitors reading the public site. */
const APP_PREFIXES = ['/analysis', '/players', '/dashboard', '/decoder', '/match-report', '/library'];

export function isInstallPromptPath(pathname: string): boolean {
  return APP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
