import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SUNNER — conversas, salas e voz",
  description: "SUNNER é uma plataforma social na web: converse por texto e voz, crie salas, faça amigos e personalize tudo.",
  icons: { icon: "/logo.png", shortcut: "/logo.png", apple: "/logo.png" },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = { themeColor: "#141414", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" data-base="dark" data-anim="full" data-focus="1" data-blur="1" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
