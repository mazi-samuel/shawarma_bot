import type { Metadata, Viewport } from "next";
import "@fontsource-variable/bricolage-grotesque/standard.css";
import "@fontsource-variable/instrument-sans/index.css";
import "./globals.css";

const SITE = process.env.SITE_URL?.replace(/\/$/, "") || "https://shawarmabot.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "OGA MAZI: turn your WhatsApp into a shop", template: "%s | OGA MAZI" },
  description: "Customers browse, order and pay in WhatsApp. You get paid straight into your bank account.",
  applicationName: "OGA MAZI",
  openGraph: {
    type: "website",
    siteName: "OGA MAZI",
    title: "OGA MAZI: turn your WhatsApp into a shop",
    description: "Customers browse, order and pay in WhatsApp. You get paid straight into your bank account.",
    locale: "en_NG",
  },
};

export const viewport: Viewport = {
  themeColor: "#0E4B3A",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG">
      <body>{children}</body>
    </html>
  );
}
