import { ImageOff, Loader2 } from 'lucide-react';
import { useAuthenticatedImageUrl } from '../../hooks/useAuthenticatedImageUrl';

interface InspectionThumbnailProps {
  src: string;
  alt: string;
  className?: string;
}

export function InspectionThumbnail({
  src,
  alt,
  className = 'h-12 w-16',
}: InspectionThumbnailProps) {
  const { src: blobUrl, loading, error } = useAuthenticatedImageUrl(src);

  if (loading && !blobUrl) {
    return (
      <div
        role="status"
        aria-label={`Loading ${alt}`}
        className={`flex shrink-0 items-center justify-center rounded-lg border border-[#2b3240] bg-[#12151b] text-[#64748b] ${className}`}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400/70" aria-hidden="true" />
      </div>
    );
  }

  if (!src || !blobUrl || error) {
    return (
      <div
        role="img"
        aria-label={`${alt} unavailable`}
        className={`flex shrink-0 items-center justify-center rounded-lg border border-[#2b3240] bg-[#12151b] text-[#64748b] ${className}`}
      >
        <ImageOff className="h-4 w-4" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div
      className={`shrink-0 overflow-hidden rounded-lg border border-[#2b3240] bg-[#0b0d11] ${className}`}
    >
      <img
        src={blobUrl}
        alt={alt}
        loading="lazy"
        className="h-full w-full object-cover"
      />
    </div>
  );
}
