// A few facts from the server that change what the pages may truthfully say (see backend REQUIRE_VERIFICATION).
// While the answer is on its way we assume the cautious wording ("not manually verified"), never the stronger claim.

import { getPublicConfig } from './api'
import { useLoad } from './useLoad'

export function useRequireVerification(): boolean {
  const page = useLoad(getPublicConfig, [], { cache: 'config' })
  return page.status === 'ready' ? page.data.require_verification : false
}
