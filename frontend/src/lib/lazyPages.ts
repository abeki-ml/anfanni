// Every page that is NOT needed for the very first screen is downloaded only when someone goes there (so the first
// visit downloads far less). Keeping the list here lets `prefetch.ts` start the download early, for example when a
// finger or the mouse is over a link, so by the time of the click the page is already on the phone.

export const pages = {
  auth: () => import('../pages/Auth'),
  privacy: () => import('../pages/Privacy'),
  portfolio: () => import('../pages/Portfolio'),
  tracks: () => import('../pages/Tracks'),
  opportunities: () => import('../pages/Opportunities'),
  design: () => import('../pages/DesignSystem'),
  dashboard: () => import('../pages/Dashboard'),
  guide: () => import('../pages/Guide'),
  roadmap: () => import('../pages/Roadmap'),
  onboarding: () => import('../pages/Onboarding'),
  lesson: () => import('../pages/Lesson'),
  project: () => import('../pages/Project'),
  demo: () => import('../pages/Demo'),
  build: () => import('../pages/Build'),
  buildProject: () => import('../pages/BuildProject'),
  cv: () => import('../pages/Cv'),
  certificate: () => import('../pages/Certificate'),
  profile: () => import('../pages/Profile'),
  admin: () => import('../pages/Admin'),
}
