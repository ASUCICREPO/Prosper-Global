import { cn } from '@/lib/utils';

/** ACoRN brand mark (Figma "Logo"): mint chevron on a dark teal tile — 28px in the header, 34px on sign-in. */
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true" className={cn('shrink-0', className)}>
      <rect width="28" height="28" rx="6.16" className="fill-logo-tile" />
      <path d="M10.136 7.952L16.184 14L10.136 20.048" strokeWidth="8.064" strokeLinecap="round" className="stroke-logo-mark" />
    </svg>
  );
}

/** Logo + "ACoRN" wordmark (Figma "Logo lockup"). */
export function LogoLockup({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <Logo size={size} />
      <span className="text-[17px] leading-[1.2] font-bold tracking-[0.02em] text-foreground">ACoRN</span>
    </span>
  );
}
