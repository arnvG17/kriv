import { configuration } from '../lib/config/environment';

const config = configuration();
for (const service of config.services) {
  console.log(`${service.configured ? 'CONFIGURED' : 'MISSING'}  ${service.name}`);
}
console.log(`Workspace: ${config.workspaceReady ? 'configured' : 'setup required'}`);
console.log(`Checkout: ${config.checkoutReady ? 'enabled' : 'disabled'}`);
console.log('Demo: always available at /demo. No credentials are printed or connection attempts made.');
