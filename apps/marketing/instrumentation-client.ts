import { hasOptedOut, startPostHog } from '@/core/analytics/opt-out'

if (!hasOptedOut()) startPostHog()
