import type { Metadata, Viewport } from 'next';
import './globals.css';

export const viewport: Viewport = {
  themeColor: '#0a0a0d',
  colorScheme: 'dark',
};

export const metadata: Metadata = {
  title: 'CSGOEmpire Deals',
  description: 'Dashboard quản lý filter theo dõi giá CSGOEmpire',
  icons: { icon: '/icon.svg' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
