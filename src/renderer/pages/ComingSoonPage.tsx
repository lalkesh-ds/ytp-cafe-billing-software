interface ComingSoonPageProps {
  title: string;
  phaseLabel: string;
  description: string;
}

export function ComingSoonPage({
  title,
  phaseLabel,
  description,
}: ComingSoonPageProps) {
  return (
    <div className="rounded-2xl border border-crema-200 bg-white p-8 shadow-sm">
      <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
        {phaseLabel}
      </span>
      <h2 className="mt-3 text-2xl font-bold text-espresso-950">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm text-espresso-700">{description}</p>
    </div>
  );
}
