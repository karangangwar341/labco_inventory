import type { Metadata } from 'next';
import { IBM_Plex_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';

const ibmPlexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-ibm-plex-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Labco Inventory',
  description: 'Inventory, warehouse, and production operations workspace for Labco Instruments.',
  robots: {
    index: false,
    follow: false,
  },
  icons: {
    icon: [
      { url: '/labco-favicon.svg', type: 'image/svg+xml' },
      { url: '/labco-favicon.png', type: 'image/png', sizes: '256x256' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    shortcut: '/favicon.ico',
    apple: '/labco-favicon.png',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`h-full bg-slate-50 text-slate-900 antialiased ${ibmPlexSans.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900 selection:bg-blue-600 selection:text-white font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
