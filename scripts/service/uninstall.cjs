// Removes the "OneDesk CRM" Windows service (administrator window). The CRM then runs
// only if somebody starts Start_CRM.bat again.
const svc = require('./service-config.cjs')()

svc.on('uninstall', () => console.log(`uninstalled; still there: ${svc.exists}`))
svc.on('alreadyuninstalled', () => console.log('not installed'))
svc.on('error', (err) => {
  console.error('error:', err)
  process.exitCode = 1
})
svc.uninstall()
