import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ShankarGPT — Think beyond answers",
  description:
    "ShankarGPT is a thoughtful AI workspace created by Shankar Vangaveti.",
  openGraph: {
    title: "ShankarGPT — Think beyond answers",
    description:
      "ShankarGPT is a thoughtful AI workspace created by Shankar Vangaveti. Think beyond answers.",
    siteName: "ShankarGPT",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        {/* eslint-disable-next-line @next/next/no-page-custom-font -- App Router has no _document; <link> in root layout loads Google Fonts in parallel */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Newsreader:ital,opsz,wght@0,6..72,400;0,6..72,500;0,6..72,600;1,6..72,400&display=swap"
        />
        {/* Apply the saved theme before first paint (warm ivory light default). */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('koppugpt-theme');" +
              "var resolved=t==='dark'||t==='light'?t:" +
              "(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');" +
              "document.documentElement.dataset.theme=resolved}catch(e){}",
          }}
        />
      </head>
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
