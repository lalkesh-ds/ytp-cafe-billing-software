export function formatCurrency(paise: number, symbol = '₹'): string {
  const rupees = paise / 100;
  return `${symbol}${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShortCurrency(paise: number, symbol = '₹'): string {
  const rupees = paise / 100;
  if (rupees >= 100000) {
    return `${symbol}${(rupees / 100000).toFixed(1)}L`;
  }
  if (rupees >= 1000) {
    return `${symbol}${(rupees / 1000).toFixed(1)}k`;
  }
  return `${symbol}${Math.round(rupees)}`;
}

export function formatDateTime(isoOrSql: string): string {
  const normalized = isoOrSql.includes('T')
    ? isoOrSql
    : isoOrSql.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return isoOrSql;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
