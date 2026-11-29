// The one place the service is described; install.cjs and uninstall.cjs both use it.
const path = require('node:path')
const { Service } = require('node-windows')

const coordinator = path.resolve(__dirname, '..', '..')

module.exports = function crmService() {
  return new Service({
    name: 'OneDesk CRM',
    description: 'OneDesk CRM server on port 8080 (http://10.192.193.14:8080). Starts with Windows and restarts by itself if it stops.',
    script: path.join(__dirname, 'crm-server.mjs'),
    workingDirectory: coordinator,
    env: [
      { name: 'NODE_ENV', value: 'production' },
      { name: 'PORT', value: '8080' },
    ],
    // If the server stops: start it again after 5 seconds, every time (no growing wait).
    wait: 5,
    grow: 0,
    // More than 10 stops inside a minute means something is badly wrong; the wrapper then
    // exits and Windows' own recovery (set by install-service.ps1) starts the service again.
    maxRestarts: 10,
    // Logs: daemon\onedeskcrm.out.log / .err.log / .wrapper.log, 10 MB each, 5 kept.
    logging: { mode: 'roll-by-size', sizeThreshold: 10240, keepFiles: 5 },
  })
}
