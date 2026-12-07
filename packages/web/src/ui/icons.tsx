import type { ReactNode } from 'react';

/** Line icons drawn on a 24-unit grid; they take the text color and are hidden from screen readers. */
function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export const InboxIcon = () => (
  <Icon><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5.5 5h13L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5Z" /></Icon>
);
export const PlusIcon = () => <Icon><path d="M12 5v14M5 12h14" /></Icon>;
export const BellIcon = () => (
  <Icon><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15Z" /><path d="M10 20a2 2 0 0 0 4 0" /></Icon>
);
export const ActivityIcon = () => <Icon><path d="M3 12h4l3-7 4 14 3-7h4" /></Icon>;
export const CameraIcon = () => (
  <Icon><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></Icon>
);
export const PhoneIcon = () => <Icon><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></Icon>;
export const PinIcon = () => (
  <Icon><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21Z" /><circle cx="12" cy="10" r="2.3" /></Icon>
);
export const ScreenIcon = () => <Icon><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M9 20h6M12 16v4" /></Icon>;
export const LockIcon = () => <Icon><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></Icon>;
export const CheckIcon = () => <Icon><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>;
export const ChevronIcon = () => <Icon size={18}><path d="m9 6 6 6-6 6" /></Icon>;
export const ImageIcon = () => (
  <Icon size={28}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m4 18 5.5-5.5 4 4L16 14l4 4" /></Icon>
);
export const SendIcon = () => <Icon><path d="M4 12 20 4l-5 16-3-7Z" /><path d="m12 13 8-9" /></Icon>;
export const EyeOffIcon = () => (
  <Icon><path d="M3 3l18 18" /><path d="M10.6 6.1A9.8 9.8 0 0 1 12 6c5.5 0 9 6 9 6a15.6 15.6 0 0 1-3 3.6M6.6 7.6A15 15 0 0 0 3 12s3.5 6 9 6a8.6 8.6 0 0 0 4-1" /><path d="M9.9 10a3 3 0 0 0 4.1 4.1" /></Icon>
);

/** A shield with one, two or three bars: the security level at a glance. */
export function LevelShield({ rank, size = 28 }: { rank: 0 | 1 | 2 | 3; size?: number }) {
  return (
    <svg className="level-shield" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 2.5 20 5.5v6c0 5.2-3.4 8.9-8 10.5-4.6-1.6-8-5.3-8-10.5v-6Z" fill="currentColor" opacity="0.14" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={7.5 + i * 3.25} y={14 - i * 2} width="2.25" height={3 + i * 2} rx="0.8" fill="currentColor" opacity={i < rank ? 1 : 0.25} />
      ))}
    </svg>
  );
}
