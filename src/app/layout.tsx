import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { WalletButton } from "@/components/wallet/wallet-button";
import { WalletProvider } from "@/components/wallet/wallet-context";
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
        <WalletProvider>
        <header className="border-b border-line bg-panel">
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3">
            <Link href="/" className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tracking-tight">Fairmark</span>
              <span className="hidden text-sm text-muted sm:inline">24/7 fair value for stocks on Solana</span>
            </Link>
            <nav className="flex items-center gap-4 text-sm text-muted">
              <Link className="hover:text-ink" href="/positions">
                Positions
              </Link>
              <Link className="hidden hover:text-ink sm:inline" href="/#how-it-works">
                How it works
              </Link>
              <WalletButton />
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-line text-xs text-muted">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p>
              <a
                className="underline hover:text-ink"
                href="https://www.coingecko.com/en/api?utm_source=fairmark&utm_medium=referral"
                target="_blank"
                rel="noreferrer"
              >
                Powered by CoinGecko API
              </a>{" "}
              · quotes by Jupiter · loans from Kamino · mint data from Solana
            </p>
            <p>Fair values, premiums and labels are Fairmark calculations, not CoinGecko fields. Not investment advice.</p>
          </div>
        </footer>
        </WalletProvider>
      </body>
    </html>
  );
}
