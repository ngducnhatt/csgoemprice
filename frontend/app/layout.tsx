import type { Metadata } from 'next';
import Script from 'next/script';
import './globals.css';

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

export const metadata: Metadata = {
  title: 'csgoemprice',
  description: 'Dashboard quản lý filter theo dõi giá CSGOEmpire',
  icons: {
    icon: '/csgoempire-logo.svg',
    apple: '/csgoempire-logo.svg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <head>
        {TURNSTILE_SITE_KEY && (
          <Script
            src="https://challenges.cloudflare.com/turnstile/v0/api.js"
            strategy="lazyOnload"
          />
        )}
      </head>
      <body>{children}</body>
    </html>
  );
}
