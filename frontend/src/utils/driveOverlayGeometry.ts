export interface RenderedVideoRect {
  offsetX: number;
  offsetY: number;
  renderedWidth: number;
  renderedHeight: number;
}

export interface CanvasBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeRenderedVideoRect(params: {
  videoWidth: number;
  videoHeight: number;
  containerWidth: number;
  containerHeight: number;
  objectFit: 'cover' | 'contain';
}): RenderedVideoRect {
  const { videoWidth, videoHeight, containerWidth, containerHeight, objectFit } = params;

  if (
    videoWidth <= 0 ||
    videoHeight <= 0 ||
    containerWidth <= 0 ||
    containerHeight <= 0
  ) {
    return {
      offsetX: 0,
      offsetY: 0,
      renderedWidth: Math.max(0, containerWidth),
      renderedHeight: Math.max(0, containerHeight),
    };
  }

  const scale =
    objectFit === 'cover'
      ? Math.max(containerWidth / videoWidth, containerHeight / videoHeight)
      : Math.min(containerWidth / videoWidth, containerHeight / videoHeight);

  const renderedWidth = videoWidth * scale;
  const renderedHeight = videoHeight * scale;
  const offsetX = (containerWidth - renderedWidth) / 2;
  const offsetY = (containerHeight - renderedHeight) / 2;

  return {
    offsetX,
    offsetY,
    renderedWidth,
    renderedHeight,
  };
}

export function mapDetectionBoxToCanvas(params: {
  bboxXyxy: [number, number, number, number];
  sourceWidth: number;
  sourceHeight: number;
  containerWidth: number;
  containerHeight: number;
  videoRect: RenderedVideoRect;
}): CanvasBoundingBox | null {
  const {
    bboxXyxy,
    sourceWidth,
    sourceHeight,
    containerWidth,
    containerHeight,
    videoRect,
  } = params;

  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return null;
  }

  const [rawX1, rawY1, rawX2, rawY2] = bboxXyxy;
  const x1 = videoRect.offsetX + (rawX1 / sourceWidth) * videoRect.renderedWidth;
  const y1 = videoRect.offsetY + (rawY1 / sourceHeight) * videoRect.renderedHeight;
  const x2 = videoRect.offsetX + (rawX2 / sourceWidth) * videoRect.renderedWidth;
  const y2 = videoRect.offsetY + (rawY2 / sourceHeight) * videoRect.renderedHeight;

  const clampedX1 = Math.max(0, Math.min(x1, containerWidth));
  const clampedY1 = Math.max(0, Math.min(y1, containerHeight));
  const clampedX2 = Math.max(0, Math.min(x2, containerWidth));
  const clampedY2 = Math.max(0, Math.min(y2, containerHeight));

  const width = clampedX2 - clampedX1;
  const height = clampedY2 - clampedY1;

  if (width <= 1 || height <= 1) {
    return null;
  }

  return {
    x: clampedX1,
    y: clampedY1,
    width,
    height,
  };
}
