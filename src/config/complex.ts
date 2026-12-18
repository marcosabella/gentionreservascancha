// Each deployment supplies its own branding; existing Padel deployments retain
// their current name when no override is configured.
const configuredName = import.meta.env.VITE_COMPLEX_NAME?.trim() || 'PADEL CENTER';
export const complexName = ['PURA VIDA', 'R24PADEL'].includes(configuredName.toUpperCase()) ? 'R24 PADEL' : configuredName;
const configuredLocations = import.meta.env?.VITE_ENABLE_LOCATIONS?.trim().toLowerCase();
export const locationManagementEnabled = configuredLocations === undefined
  ? complexName.toUpperCase() === 'R24 PADEL'
  : configuredLocations === 'true';
// Cash registers by site are introduced only for R24.
export const cashByLocationEnabled = locationManagementEnabled && complexName.toUpperCase() === 'R24 PADEL';

const logos: Record<string, string> = {
  'PADEL CENTER': 'logo-padel-center-transparente.png',
  'R24 PADEL': 'logo-r24-padel-transparente.png',
};
const logo = logos[complexName.toUpperCase()];
export const complexLogo = logo ? import.meta.env.BASE_URL + logo : undefined;
