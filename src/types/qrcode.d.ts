declare module 'qrcode' {
  export function toString(
    text: string,
    options?: { type?: 'svg'; margin?: number; errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }
  ): Promise<string>;

  const QRCode: { toString: typeof toString };
  export default QRCode;
}
