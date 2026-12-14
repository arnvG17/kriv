import { configuration } from '../lib/config/environment';

const config = configuration();
for (const service of config.services.filter(service => ['database', 'auth', 'media'].includes(service.id))) {
  console.log(`${service.configured ? 'CONFIGURED' : 'MISSING'}  ${service.name}`);
}
console.log(`Workspace: ${config.workspaceReady ? 'configured' : 'setup required'}`);
console.log('Real-money payments: disabled. Razorpay credentials and a payment worker are not required.');
console.log(`Escrow simulation: ${config.simulatedCheckoutReady ? 'ready' : 'needs database, Google sign-in and private media storage'}. Real-money checkout is disabled.`);
console.log('No credentials are printed or connection attempts made.');
