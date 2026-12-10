"use client";

import { useEffect, useState } from "react";

export interface CharacterThumbnailProps {
  image?: string;
  name: string;
  /** 尺寸类由调用方决定，例如 h-12 w-12。 */
  className?: string;
  onLoad?: () => void;
  onError?: () => void;
}

/** 人物缩略图：有图就裁切铺满，没图或加载失败就显示名字首字。 */
export default function CharacterThumbnail({
  image,
  name,
  className = "h-12 w-12",
  onLoad,
  onError,
}: CharacterThumbnailProps) {
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [image]);

  const initial = name.trim().slice(0, 1) || "人";
  const src = typeof image === "string" && image !== "" ? image : undefined;

  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-line bg-surface font-serif text-base leading-none text-muted ${className}`}
    >
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          onLoad={onLoad}
          onError={() => {
            setBroken(true);
            onError?.();
          }}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  );
}
