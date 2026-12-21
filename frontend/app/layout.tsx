import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TributAI',
  description: 'Assistente tributário e de sistemas de gestão com IA local',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
