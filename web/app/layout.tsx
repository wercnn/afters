import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, VT323 } from "next/font/google";
import "./globals.css";
import { APP_NAME } from "@/lib/config";
import { ViewportDebug } from "@/components/viewport-debug";
import { ReloadTop } from "@/components/reload-top";

const barlow = Barlow_Condensed({
  variable: "--font-barlow",
  weight: ["500", "600", "700"],
  subsets: ["latin"],
});

const vt323 = VT323({
  variable: "--font-vt323",
  weight: "400",
  subsets: ["latin"],
});

// viewportFit "cover" makes env(safe-area-inset-*) report real values; globals.css pads body with them.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  title: APP_NAME,
  description: "Event photos, faces and a fun recap.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${barlow.variable} ${vt323.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}<ReloadTop /><ViewportDebug /></body>
    </html>
  );
}
