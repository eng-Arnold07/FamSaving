import type { Metadata, Viewport } from 'next';
import { DM_Sans } from 'next/font/google';
import { ToastProvider } from '@/components/Toast';
import { OfflineSyncManager } from '@/components/OfflineSyncManager';
import './globals.css';

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-dm-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'FamSaving — Save together. Grow together.',
  description:
    'Log deposits with receipts, track loans, and see what you will receive at year end.',
  manifest: '/manifest.json',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/pwa-icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  openGraph: {
    title: 'FamSaving',
    description: 'Save together. Grow together.',
    images: ['/social-share-1200x630.png'],
  },
};

export const viewport: Viewport = {
  themeColor: '#155E3B',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" className={dmSans.variable}>
      <body className="min-h-dvh bg-[var(--cream)] text-[var(--ink)] antialiased">
        <ToastProvider>
          <OfflineSyncManager />
          {children}
        </ToastProvider>
      </body>
    </html>
  );
}
