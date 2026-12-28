import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Newsreader } from "next/font/google";
import "./globals.css";

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-newsreader",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
});

/** Where the app is hosted. Link previews need absolute addresses. */
const SITE_URL = "https://commonplace-swart.vercel.app";

// Next.js fills a preview's title and description from the page's own, and its
// picture from opengraph-image.png beside this file.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Commonplace",
  description:
    "Watch what a model holds in memory while it answers from 1.75 million words of philosophy, and what it lets go.",
  openGraph: { type: "website", siteName: "Commonplace" },
  twitter: { card: "summary_large_image" },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body
        className={`${newsreader.variable} ${inter.variable} ${jetbrainsMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
