/** The Guarded View shield: an eye struck through, drawn from the team logo. Colors come from CSS so it works on light and navy. */
export function Shield({ size = 32 }: { size?: number }) {
  return (
    <svg className="gv-shield" width={size} height={size * 1.15} viewBox="0 0 48 55" aria-hidden="true" focusable="false">
      <path className="gv-shield-body" d="M24 2 44 8v17c0 14-8.6 23.6-20 28C12.6 48.6 4 39 4 25V8Z" />
      <path className="gv-shield-eye" d="M9.5 27.5Q24 15 38.5 27.5 24 40 9.5 27.5Z" />
      <circle className="gv-shield-iris" cx="24" cy="27.5" r="6" />
      <circle className="gv-shield-pupil" cx="24" cy="27.5" r="3.4" />
      <path className="gv-shield-slash" d="M41 11 7 45" />
    </svg>
  );
}

/** Shield plus wordmark. `full` adds the red rule and the tagline, as on the printed logo. */
export function BrandMark({ full = false }: { full?: boolean }) {
  return (
    <span className={full ? 'brand brand-full' : 'brand'}>
      <Shield size={full ? 56 : 28} />
      <span className="brand-text">
        <span className="wordmark"><b>Guarded</b> View</span>
        {full && <span className="tagline">Privacy that knows the room</span>}
      </span>
    </span>
  );
}
