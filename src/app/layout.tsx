import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";
import { NavLinks, NavLinksFallback } from "@/components/nav-links";
import { WalletButton } from "@/components/wallet/wallet-button";
import { WalletProvider } from "@/components/wallet/wallet-context";
import "./globals.css";

const sans = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"] });
const mono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Fairmark — 24/7 fair value for tokenized stocks on Solana",
  description:
    "What every tokenized stock on Solana is really worth right now: perps-based fair value, onchain dividend multipliers and executable premiums.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <WalletProvider>
          <header className="border-b border-line bg-panel">
            <div className="mx-auto flex min-h-16 w-full max-w-7xl items-center justify-between gap-4 px-4 sm:px-8">
              <Link href="/" className="flex min-h-11 items-center gap-2.5">
                <span aria-hidden className="flex items-end gap-0.5">
                  <span className="block h-3.5 w-[5px] rounded-[1px] bg-[#2f6cc9]" />
                  <span className="block h-5 w-[5px] rounded-[1px] bg-[#8a94a6]" />
                  <span className="block h-2.5 w-[5px] rounded-[1px] bg-[#b9541a]" />
                </span>
                <span className="text-xl font-bold tracking-tight">fairmark</span>
                <span className="hidden text-sm text-muted lg:inline">24/7 fair value for stocks on Solana</span>
              </Link>
              <nav aria-label="Main" className="flex items-center gap-4 sm:gap-6">
                <Suspense fallback={<NavLinksFallback />}>
                  <NavLinks />
                </Suspense>
                <WalletButton />
              </nav>
            </div>
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-8 sm:py-8">{children}</main>
          <footer className="border-t border-line bg-panel text-xs text-muted">
            <div className="mx-auto flex w-full max-w-7xl flex-col gap-1 px-4 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-8">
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
