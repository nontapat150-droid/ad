import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from '@zxing/library';
import { decode } from 'jpeg-js';

export const L3_NAME = /^L3[-_ ]?[A-Z0-9][A-Z0-9._ -]{0,49}$/u;

export function readL3Barcode(bytes: Buffer) {
  try {
    const { width, height, data } = decode(bytes, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 3, maxMemoryUsageInMB: 36 });
    const luminance = new Uint8ClampedArray(width * height);
    for (let i = 0; i < luminance.length; i++) {
      const pixel = i * 3;
      luminance[i] = (data[pixel] + 2 * data[pixel + 1] + data[pixel + 2]) / 4;
    }
    const reader = new MultiFormatReader();
    reader.setHints(new Map<DecodeHintType, unknown>([
      [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39]],
      [DecodeHintType.TRY_HARDER, true],
    ]));
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(luminance, width, height)));
        const value = reader.decodeWithState(bitmap).getText().trim().toUpperCase();
        if (L3_NAME.test(value)) return value;
      } catch {
        // The next pass handles stickers photographed upside down.
      }
      luminance.reverse();
    }
  } catch {
    // A printed identifier may still be readable when the barcode cannot be decoded.
  }
  return undefined;
}
