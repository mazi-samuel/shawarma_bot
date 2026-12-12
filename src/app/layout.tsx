import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OGA MAZI",
  description: "Take orders, get paid and arrange deliveries on WhatsApp.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
