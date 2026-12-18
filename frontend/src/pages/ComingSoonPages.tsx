// The "page not found" screen. (This file used to hold the placeholder pages from Phase 1; every one of
// them is now a real page, so only the 404 screen is left. The old file name is kept on purpose.)

import { Rocket } from 'lucide-react'
import { ButtonLink, EmptyState, PageHeader } from '../components/ui'

export const NotFound = () => (
  <>
    <PageHeader title="Page not found" />
    <EmptyState
      icon={Rocket}
      title="We could not find that page"
      message="The link may be old or mistyped. Go back to the home page and try again."
      action={<ButtonLink to="/">Go to the home page</ButtonLink>}
    />
  </>
)
