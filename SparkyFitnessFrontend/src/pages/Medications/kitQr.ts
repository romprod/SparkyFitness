import QRCodeComponent from 'react-qr-code';

/** react-qr-code's default export can arrive wrapped, depending on the bundle (as in MFA settings). */
export const QRCode =
  (QRCodeComponent as unknown as { default: typeof QRCodeComponent }).default ||
  QRCodeComponent;
