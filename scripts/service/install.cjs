// Installs and starts the "OneDesk CRM" Windows service. Needs an administrator window
// (install-service.ps1 does everything around it: stops the old CMD-window server first,
// sets Windows recovery, checks the CRM answers).
const svc = require('./service-config.cjs')()

svc.on('install', () => {
  console.log(`installed: ${svc.id}`)
  svc.start()
})
svc.on('alreadyinstalled', () => {
  console.log(`already installed: ${svc.id}`)
  svc.start()
})
svc.on('start', () => console.log('started'))
svc.on('invalidinstallation', () => console.log('invalid installation (files missing)'))
svc.on('error', (err) => {
  console.error('error:', err)
  process.exitCode = 1
})
svc.install()
