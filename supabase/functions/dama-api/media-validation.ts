import { imageSize } from 'npm:image-size@2.4.0';
import { imageParts } from './security.ts';

const maxSide = 6000;
const maxPixels = 24_000_000;
const formats: Record<string, readonly string[]> = {
  'image/jpeg': ['jpg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'image/avif': ['avif', 'heif'],
};

export function validImageUpload(value: unknown): boolean {
  const image = imageParts(value);
  if (!image) return false;

  try {
    const decoded = atob(image.base64);
    const bytes = new Uint8Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
    const dimensions = imageSize(bytes);
    const { height, type, width } = dimensions;
    return typeof type === 'string' && formats[image.mime].includes(type) &&
      width > 0 && height > 0 && width <= maxSide && height <= maxSide &&
      width * height <= maxPixels;
  } catch {
    return false;
  }
}
