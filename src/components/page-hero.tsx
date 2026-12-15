export function PageHero({
  eyebrow,
  title,
  children,
  actions,
}: {
  eyebrow?: string;
  title: string;
  children?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="flex flex-wrap items-center gap-6 overflow-hidden rounded-2xl bg-[linear-gradient(120deg,#0b5fb0,#1e9be0)] px-8 py-7 text-white">
      <div className="min-w-0 flex-[999_1_480px]">
        {eyebrow ? <div className="eyebrow text-[#cfe6fb]">{eyebrow}</div> : null}
        <h1 className="mt-2 font-display text-4xl font-black leading-tight">{title}</h1>
        {children ? <div className="mt-1.5 max-w-[640px] text-[15px] leading-normal text-[#e6f1fc]">{children}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </section>
  );
}
