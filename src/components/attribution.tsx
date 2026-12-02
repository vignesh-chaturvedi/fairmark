/**
 * Data attribution placed right under each data set, per CoinGecko's
 * attribution guide (approved wording, linked, never attributing other
 * providers' data to CoinGecko).
 */
const COINGECKO_API = "https://www.coingecko.com/en/api?utm_source=fairmark&utm_medium=referral";

export function Attribution({ also }: { also?: string }) {
  return (
    <p className="px-4 py-2 text-xs text-muted">
      <a className="underline hover:text-ink" href={COINGECKO_API} target="_blank" rel="noreferrer">
        Powered by CoinGecko API
      </a>
      {also ? <> · {also}</> : null}
    </p>
  );
}
