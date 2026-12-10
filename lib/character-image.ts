import { CHARACTER_IMAGE_MAX_LENGTH } from "@/lib/character-library";

/**
 * 浏览器内把选中的图片压成一张够用的头像：不引第三方库，只走 canvas。
 * 所有尺寸/质量数字按交接单固定，改动前先确认验收标准。
 */
export const IMAGE_SOFT_TARGET = 160 * 1024;
export const IMAGE_HARD_TARGET = 200_000;
const IMAGE_LONG_EDGE = 512;
const IMAGE_FALLBACK_EDGE = 384;
const IMAGE_QUALITIES = [0.82, 0.7, 0.6] as const;

export const IMAGE_TOO_BIG_MESSAGE = "这张图太大，换一张小一点的";
export const IMAGE_UNREADABLE_MESSAGE = "这个文件打不开，换一张图片吧。";
export const IMAGE_URL_FAILED_MESSAGE = "这个地址打不开";
export const IMAGE_URL_INVALID_MESSAGE =
  "图片地址要以 http:// 或 https:// 开头";

/** 地址框只接受 http(s)；其余写法不当作图片。 */
export function isHttpImageUrl(value: string): boolean {
  return /^https?:\/\/\S+$/i.test(value.trim());
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(IMAGE_UNREADABLE_MESSAGE));
    image.src = src;
  });
}

function renderJpeg(
  image: HTMLImageElement,
  width: number,
  height: number,
  longEdge: number,
  quality: number,
): string {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error(IMAGE_UNREADABLE_MESSAGE);
  }
  // PNG 的透明区域压成 JPEG 会变黑；先铺一层白底。
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.drawImage(image, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL("image/jpeg", quality);
}

/**
 * 等比缩到长边 ≤512，先试 0.82；仍超过 160KB 再试 0.7、0.6；
 * 还超过 200000 字符就把长边降到 384 再试一次，仍超就报错。
 * 调用方在失败时保留原图。
 */
export async function compressImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0) {
      throw new Error(IMAGE_UNREADABLE_MESSAGE);
    }

    let data = "";
    for (const quality of IMAGE_QUALITIES) {
      data = renderJpeg(image, width, height, IMAGE_LONG_EDGE, quality);
      if (data.length <= IMAGE_SOFT_TARGET) {
        break;
      }
    }

    if (data.length > IMAGE_HARD_TARGET) {
      data = renderJpeg(
        image,
        width,
        height,
        IMAGE_FALLBACK_EDGE,
        IMAGE_QUALITIES[IMAGE_QUALITIES.length - 1],
      );
    }

    if (data.length > IMAGE_HARD_TARGET) {
      throw new Error(IMAGE_TOO_BIG_MESSAGE);
    }
    if (data.length > CHARACTER_IMAGE_MAX_LENGTH) {
      throw new Error(IMAGE_TOO_BIG_MESSAGE);
    }
    return data;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
