import type { ImageSourceType, SelectedImageFile } from '../types/inspection';

export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const SUPPORTED_IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const;
export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const FILE_INPUT_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

function getFileExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : '';
}

function readImageDimensions(objectUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      } else {
        reject(new Error('Image has invalid dimensions.'));
      }
    };
    img.onerror = () => {
      reject(new Error('The selected file could not be decoded as a valid image.'));
    };
    img.src = objectUrl;
  });
}

export async function validateAndPrepareImage(
  file: File,
  source: ImageSourceType
): Promise<SelectedImageFile> {
  const ext = getFileExtension(file.name);
  const mime = file.type.toLowerCase();

  const validExt = (SUPPORTED_IMAGE_EXTENSIONS as readonly string[]).includes(ext);
  const validMime =
    mime === '' || (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(mime);

  if (!validExt || !validMime) {
    throw new Error(
      'Unsupported file format. Please choose a JPG, JPEG, PNG, or WEBP image.'
    );
  }

  if (file.size === 0) {
    throw new Error('The selected file is empty (0 bytes).');
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error('File exceeds the 10 MB maximum upload limit.');
  }

  const previewUrl = URL.createObjectURL(file);
  try {
    const { width, height } = await readImageDimensions(previewUrl);
    return {
      file,
      previewUrl,
      source,
      width,
      height,
    };
  } catch (err) {
    URL.revokeObjectURL(previewUrl);
    throw err;
  }
}
