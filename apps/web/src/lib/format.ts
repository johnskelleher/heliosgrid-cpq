export const usd = (n: number, decimals = 2) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

export const usdWhole = (n: number) =>
  `$${Math.round(n).toLocaleString('en-US')}`;

export const pct = (n: number, decimals = 1) => `${(n * 100).toFixed(decimals)}%`;

export const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));

export const shortDateTime = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
