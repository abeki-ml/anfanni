// Runs before every test: nothing remembered by one test (see lib/useLoad.ts) may leak into the next.
import { beforeEach } from 'vitest'
import { forgetEverything } from './lib/useLoad'

beforeEach(() => forgetEverything())
