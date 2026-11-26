import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ponto Escala — Associação de Solidariedade Social de Loureiro",
  description:
    "Aplicação interna de escala mensal, registo de ponto e pedidos para o Centro de Dia e Serviço de Apoio Domiciliário.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Ponto Escala",
  },
};

export const viewport: Viewport = {
  themeColor: "#15354A",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-PT" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;500;600;700&display=swap"
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-[var(--color-bg-page)] text-[var(--color-text-primary)] antialiased"
      >
        {children}
      </body>
    </html>
  );
}
