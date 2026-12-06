/**
 * The house's own words (data/family.local.json through the server's branding):
 * its name, the photo front page's title and the coin's name. Set wherever the
 * client hears the branding (the session in App.tsx, the wall's panel in
 * WallPage.tsx) and read at render time, so a screen that names the coin says
 * the family's word ("G Bucks") rather than a fixed one.
 */
import type { HouseBranding } from './api.ts';

// The server's own defaults (server/seed.ts), used only until the house's branding arrives.
export const DEFAULT_BRANDING: HouseBranding = { houseName: 'The Burrow', dailyTitle: 'The Daily Burrow', coinName: 'Burrow Koin' };

let current: HouseBranding = DEFAULT_BRANDING;

/** Keep the branding the house sent; anything missing keeps its default. */
export function setBranding(next: Partial<HouseBranding> | null | undefined): void {
  if (!next) return;
  current = {
    houseName: next.houseName?.trim() || current.houseName,
    dailyTitle: next.dailyTitle?.trim() || current.dailyTitle,
    coinName: next.coinName?.trim() || current.coinName,
  };
}

export const houseName = (): string => current.houseName;
export const dailyTitle = (): string => current.dailyTitle;
export const coinName = (): string => current.coinName;
