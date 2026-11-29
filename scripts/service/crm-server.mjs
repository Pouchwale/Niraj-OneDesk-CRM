// OneDesk CRM as a Windows service (29 Nov 2026, the user: start with the PC, restart by
// itself if it stops, no CMD window). node-windows runs this file; it starts the built
// server exactly as Start_CRM.bat did (node dist-server/index.js from the coordinator folder).
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'

const coordinator = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
process.chdir(coordinator) // .env.local, .crm-data, dist are all found from here
process.env.NODE_ENV ??= 'production'
process.env.PORT ??= '8080'

await import(pathToFileURL(resolve(coordinator, 'dist-server', 'index.js')).href)
