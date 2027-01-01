import type { Metadata } from 'next';
import '@fontsource-variable/manrope';
import '@fontsource-variable/space-grotesk';
import './globals.css';
import './work-brutal.css';

export const metadata: Metadata = {
  title: 'Kriv — Find your next video editor',
  description: 'Discover independent video editors across India and manage your edit in one project room.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en-IN"><body>{children}</body></html>;
}
