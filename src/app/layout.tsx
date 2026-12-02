import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Fairmark — 24/7 fair value for tokenized stocks on Solana",
  description:
    "What every tokenized stock on Solana is really worth right now: perps-based fair value, onchain dividend multipliers and executable premiums.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="border-b border-line bg-panel">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tracking-tight">Fairmark</span>
              <span className="hidden text-sm text-muted sm:inline">24/7 fair value for stocks on Solana</span>
            </Link>
            <nav className="text-sm text-muted">
              <Link className="hover:text-ink" href="/#how-it-works">
                How it works
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-line text-xs text-muted">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p>
              Data by{" "}
              <a className="underline hover:text-ink" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
                CoinGecko API
              </a>
              {" "}· executable quotes by Jupiter · mint data from Solana
            </p>
            <p>Fair values, premiums and labels are Fairmark calculations, not CoinGecko fields. Not investment advice.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
