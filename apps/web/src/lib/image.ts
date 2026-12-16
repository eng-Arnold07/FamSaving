'use client';

export interface ProcessedReceiptFile {
  file: File;
  previewUrl: string;
  qualityWarning: string | null;
}

/**
 * Resizes receipt images on-device to at most 1600px (saving data on 3G Android phones)
 * and runs a fast brightness & sharpness check to warn if the receipt photo is too dark or blurry.
 * PDF files are passed through directly after checking the 10 MB limit.
 */
export async function processReceiptOnDevice(rawFile: File): Promise<ProcessedReceiptFile> {
  const MAX_BYTES = 10 * 1024 * 1024;
  if (rawFile.size > MAX_BYTES) {
    throw new Error('Receipt file must be 10 MB or smaller.');
  }

  if (rawFile.type === 'application/pdf' || rawFile.name.toLowerCase().endsWith('.pdf')) {
    return {
      file: rawFile,
      previewUrl: URL.createObjectURL(rawFile),
      qualityWarning: null,
    };
  }

  // SVG or non-raster images pass through cleanly
  if (rawFile.type === 'image/svg+xml') {
    return {
      file: rawFile,
      previewUrl: URL.createObjectURL(rawFile),
      qualityWarning: null,
    };
  }

  const bitmap = await createImageBitmap(rawFile);
  const maxDim = 1600;
  let width = bitmap.width;
  let height = bitmap.height;
  if (width > maxDim || height > maxDim) {
    const ratio = Math.min(maxDim / width, maxDim / height);
    width = Math.round(width * ratio);
    height = Math.round(height * ratio);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return { file: rawFile, previewUrl: URL.createObjectURL(rawFile), qualityWarning: null };
  }

  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Fast on-device quality check (darkness / low-contrast blur) on a small sample grid
  let qualityWarning: string | null = null;
  try {
    const sampleSize = 120;
    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = sampleSize;
    sampleCanvas.height = sampleSize;
    const sCtx = sampleCanvas.getContext('2d');
    if (sCtx) {
      sCtx.drawImage(canvas, 0, 0, sampleSize, sampleSize);
      const imgData = sCtx.getImageData(0, 0, sampleSize, sampleSize).data;
      let lumSum = 0;
      let edgeSum = 0;
      const gray = new Float32Array(sampleSize * sampleSize);
      for (let i = 0; i < sampleSize * sampleSize; i++) {
        const lum = 0.299 * imgData[i * 4] + 0.587 * imgData[i * 4 + 1] + 0.114 * imgData[i * 4 + 2];
        gray[i] = lum;
        lumSum += lum;
      }
      const meanLum = lumSum / gray.length;
      for (let y = 1; y < sampleSize - 1; y++) {
        for (let x = 1; x < sampleSize - 1; x++) {
          const idx = y * sampleSize + x;
          const lap = Math.abs(
            4 * gray[idx] - gray[idx - 1] - gray[idx + 1] - gray[idx - sampleSize] - gray[idx + sampleSize],
          );
          edgeSum += lap;
        }
      }
      const meanEdge = edgeSum / ((sampleSize - 2) * (sampleSize - 2));
      if (meanLum < 38 || meanEdge < 1.2) {
        qualityWarning = 'This photo is hard to read. Try again in better light.';
      }
    }
  } catch {
    // Ignore canvas inspection failures
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82),
  );

  if (!blob) {
    return { file: rawFile, previewUrl: URL.createObjectURL(rawFile), qualityWarning };
  }

  const baseName = rawFile.name.replace(/\.[^.]+$/, '') || 'receipt';
  const compressed = new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });

  return {
    file: compressed,
    previewUrl: URL.createObjectURL(compressed),
    qualityWarning,
  };
}
