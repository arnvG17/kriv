import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// All account/project pages are dynamic. No shared ISR cache is needed.
export default defineCloudflareConfig({});
