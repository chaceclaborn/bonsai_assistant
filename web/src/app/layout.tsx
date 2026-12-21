import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const viewport: Viewport = {
  themeColor: "#3A7D44",
  colorScheme: "only light",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover", // enables iOS env(safe-area-inset-*)
};

export const metadata: Metadata = {
  title: { default: "Bonsai", template: "%s | Bonsai" },
  description: "Soil, light and health monitoring for bonsai — one node per tree.",
  appleWebApp: { capable: true, title: "Bonsai", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  other: {
    // Tell Dark Reader to leave the app alone; its DOM mutations cause
    // hydration warnings on every load.
    "darkreader-lock": "true",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased min-h-screen`}
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
