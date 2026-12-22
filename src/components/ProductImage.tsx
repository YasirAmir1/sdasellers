import React, { useEffect, useState } from 'react';
import { getCachedTrimmedImage, trimProductImageUrl } from '../lib/imageTrim';

interface ProductImageProps {
  src: string;
  alt: string;
  className?: string;
}

export const ProductImage: React.FC<ProductImageProps> = ({ src, alt, className }) => {
  const [displaySrc, setDisplaySrc] = useState<string>(() => getCachedTrimmedImage(src) ?? src);

  useEffect(() => {
    const cached = getCachedTrimmedImage(src);
    if (cached) {
      setDisplaySrc(cached);
      return;
    }

    setDisplaySrc(src);
    let active = true;
    trimProductImageUrl(src).then((trimmed) => {
      if (active && trimmed && trimmed !== src) {
        setDisplaySrc(trimmed);
      }
    });

    return () => {
      active = false;
    };
  }, [src]);

  return (
    <img
      src={displaySrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
    />
  );
};
