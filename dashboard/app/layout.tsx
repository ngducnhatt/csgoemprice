import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'CSGOEmpire Deals',
  description: 'Dashboard quản lý filter theo dõi giá CSGOEmpire',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
