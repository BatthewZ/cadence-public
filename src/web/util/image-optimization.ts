export interface ImagePreset {
  maxWidth: number;
  maxHeight: number;
  quality: number;
}

export const AVATAR_PRESET: ImagePreset = {
  maxWidth: 256,
  maxHeight: 256,
  quality: 0.85,
};

export const COVER_PRESET: ImagePreset = {
  maxWidth: 1920,
  maxHeight: 1080,
  quality: 0.82,
};

export async function isAnimatedGif(file: File): Promise<boolean> {
  if (file.type !== "image/gif") return false;

  const chunkSize = Math.min(file.size, 64 * 1024);
  const buffer = await file.slice(0, chunkSize).arrayBuffer();
  const bytes = new Uint8Array(buffer);

  let imageDescriptors = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x2c) {
      imageDescriptors++;
      if (imageDescriptors >= 2) return true;
    }
  }

  return false;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load image"));
    img.src = src;
  });
}

function stepDownResize(
  source: HTMLImageElement | HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  let currentWidth = "naturalWidth" in source ? source.naturalWidth : source.width;
  let currentHeight = "naturalHeight" in source ? source.naturalHeight : source.height;
  let currentSource: HTMLImageElement | HTMLCanvasElement = source;

  while (currentWidth / 2 > targetWidth || currentHeight / 2 > targetHeight) {
    const nextWidth = Math.max(Math.round(currentWidth / 2), targetWidth);
    const nextHeight = Math.max(Math.round(currentHeight / 2), targetHeight);

    const step = document.createElement("canvas");
    step.width = nextWidth;
    step.height = nextHeight;

    const ctx = step.getContext("2d");
    if (!ctx) throw new Error("Failed to get canvas 2d context");

    ctx.drawImage(currentSource, 0, 0, nextWidth, nextHeight);
    currentSource = step;
    currentWidth = nextWidth;
    currentHeight = nextHeight;
  }

  const final = document.createElement("canvas");
  final.width = targetWidth;
  final.height = targetHeight;

  const ctx = final.getContext("2d");
  if (!ctx) throw new Error("Failed to get canvas 2d context");

  ctx.drawImage(currentSource, 0, 0, targetWidth, targetHeight);
  return final;
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

async function exportCanvas(
  canvas: HTMLCanvasElement,
  originalName: string,
  quality: number
): Promise<File> {
  const baseName = originalName.replace(/\.[^.]+$/, "");

  const webpBlob = await canvasToBlob(canvas, "image/webp", quality);
  if (webpBlob && webpBlob.type === "image/webp") {
    return new File([webpBlob], `${baseName}.webp`, { type: "image/webp" });
  }

  const jpegBlob = await canvasToBlob(canvas, "image/jpeg", quality);
  if (jpegBlob) {
    return new File([jpegBlob], `${baseName}.jpg`, { type: "image/jpeg" });
  }

  throw new Error("Canvas export failed for both WebP and JPEG");
}

export async function optimizeImage(file: File, preset: ImagePreset): Promise<File> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await loadImage(objectUrl);
    const { naturalWidth, naturalHeight } = img;

    let targetWidth = naturalWidth;
    let targetHeight = naturalHeight;

    if (targetWidth > preset.maxWidth || targetHeight > preset.maxHeight) {
      const widthRatio = preset.maxWidth / targetWidth;
      const heightRatio = preset.maxHeight / targetHeight;
      const ratio = Math.min(widthRatio, heightRatio);

      targetWidth = Math.round(targetWidth * ratio);
      targetHeight = Math.round(targetHeight * ratio);
    }

    const canvas = stepDownResize(img, targetWidth, targetHeight);
    const optimized = await exportCanvas(canvas, file.name, preset.quality);

    if (optimized.size < file.size) {
      return optimized;
    }

    return file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
