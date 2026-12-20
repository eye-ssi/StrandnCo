interface JacohLogoProps {
  className?: string;
  size?: number;
  textColor?: string;
  showSubtitle?: boolean;
}

export function JacohTulipIcon({ size = 32, className = '' }: { size?: number; className?: string }) {
  return (
    <img
      src="/brand-assets/strand-emblem.svg"
      alt="Strand & Co."
      style={{ width: size, height: size }}
      className={`object-contain flex-shrink-0 ${className}`}
    />
  );
}

export function JacohLogo({
  className = '',
  size = 40,
  textColor = 'text-[#221C1A]',
  showSubtitle = true,
}: JacohLogoProps) {
  const isWhite = textColor.includes('text-white');

  return (
    <div className={`flex items-center gap-2 sm:gap-3 ${className}`}>
      <img
        src={isWhite ? '/brand-assets/strand-emblem-white.svg' : '/brand-assets/strand-emblem.svg'}
        alt="Strand & Co."
        style={{ height: size, width: 'auto' }}
        className="object-contain flex-shrink-0"
      />
      <div className="flex flex-col min-w-0">
        <span className={`font-serif font-bold text-lg sm:text-xl tracking-tight leading-tight ${textColor}`}>
          Strand &amp; Co.
        </span>
        {showSubtitle && (
          <span
            className={`text-[8px] sm:text-[9px] font-bold tracking-[0.14em] sm:tracking-[0.2em] uppercase mt-0.5 ${
              isWhite ? 'text-[#9AA6B8]' : 'text-[#8C7E75]'
            }`}
          >
            A JACOH CORP COMPANY
          </span>
        )}
      </div>
    </div>
  );
}

export default JacohLogo;
