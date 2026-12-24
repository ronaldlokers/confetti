/// <reference types="node" />
import { inject } from 'vitest'

// Runs before every spec file. Points the whole worker, application code included, at a database of this run.
// Files with the same pool id never run at the same time, so a unit spec has its database to itself.
const urls = inject('databaseUrls')
const url = urls.length === 1 ? urls[0] : urls[Number(process.env.VITEST_POOL_ID) - 1]
if (!url) throw new Error(`No test database for worker ${process.env.VITEST_POOL_ID}`)
process.env.CONFETTI_DATABASE_URL = url
