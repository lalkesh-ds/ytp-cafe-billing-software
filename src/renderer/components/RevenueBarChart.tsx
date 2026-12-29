import { formatCurrency, formatShortCurrency } from '../lib/format';

interface BarDatum {
  label: string;
  revenuePaise: number;
  orderCount: number;
}

interface RevenueBarChartProps {
  title: string;
  subtitle: string;
  data: BarDatum[];
  currencySymbol?: string;
}

export function RevenueBarChart({
  title,
  subtitle,
  data,
  currencySymbol = '₹',
}: RevenueBarChartProps) {
  const maxRevenue = Math.max(
    100,
    ...data.map((d) => d.revenuePaise)
  );
  const totalRevenue = data.reduce((acc, d) => acc + d.revenuePaise, 0);

  return (
    <div className="rounded-xl border border-crema-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-espresso-900">{title}</h3>
          <p className="text-xs text-espresso-700/80">{subtitle}</p>
        </div>
        <div className="text-right">
          <p className="text-xs uppercase tracking-wide text-espresso-700/70">
            Period Total
          </p>
          <p className="text-lg font-bold text-espresso-900">
            {formatCurrency(totalRevenue, currencySymbol)}
          </p>
        </div>
      </div>

      <div className="flex h-48 items-end gap-2 pt-4">
        {data.map((item) => {
          const heightPct = Math.max(
            item.revenuePaise > 0 ? 6 : 2,
            Math.round((item.revenuePaise / maxRevenue) * 100)
          );
          return (
            <div
              key={item.label}
              className="group relative flex flex-1 flex-col items-center justify-end h-full"
            >
              <div className="pointer-events-none absolute -top-2 z-10 hidden whitespace-nowrap rounded-md bg-espresso-950 px-2 py-1 text-[11px] font-medium text-white shadow group-hover:block">
                {item.label}: {formatCurrency(item.revenuePaise, currencySymbol)} (
                {item.orderCount} orders)
              </div>
              <div className="flex w-full flex-1 items-end justify-center">
                <div
                  style={{ height: `${heightPct}%` }}
                  className={`w-full max-w-[32px] rounded-t-md transition-colors ${
                    item.revenuePaise > 0
                      ? 'bg-amber-700 group-hover:bg-amber-600'
                      : 'bg-crema-200'
                  }`}
                />
              </div>
              <span className="mt-2 truncate text-[10px] font-medium text-espresso-700">
                {item.label}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex justify-between border-t border-crema-100 pt-2 text-[11px] text-espresso-700/70">
        <span>Peak: {formatShortCurrency(maxRevenue, currencySymbol)}</span>
        <span>Hover bars for exact figures</span>
      </div>
    </div>
  );
}
