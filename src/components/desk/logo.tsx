export function LedgerLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex size-10 items-center justify-center rounded-xl bg-[#214840] text-[#f4efe6]">
        <svg viewBox="0 0 32 32" className="size-6" aria-hidden>
          <path d="M6 24h20" stroke="currentColor" strokeWidth="1.6" />
          <path d="M9 24V12l7-5 7 5v12" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M13 24v-6h6v6" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="M11 14h10" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </div>
      {!compact && (
        <div>
          <div className="font-heading text-lg leading-none text-[#f4efe6]">LedgerMind</div>
          <div className="mt-1 text-[11px] tracking-wide text-[#c9d7d1]">Financial intelligence desk</div>
        </div>
      )}
    </div>
  );
}
