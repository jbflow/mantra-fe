import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { LanBootstrapInfo } from "@/domains/session/LiveSession";

type Props = {
  bootstrap: LanBootstrapInfo | null;
};

/** QR code for the phone setup page Live announces, with the CA fingerprint as text. Renders nothing until announced. */
export default function LanBootstrapPanel({ bootstrap }: Props) {
  const url = bootstrap?.url;
  const [qrSrc, setQrSrc] = useState<string | null>(null);

  useEffect(() => {
    setQrSrc(null);
    if (!url) return;
    let active = true;
    QRCode.toString(url, { type: "svg", margin: 1 }).then(
      (svg) => {
        if (active) setQrSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      },
      () => {
        if (active) setQrSrc(null);
      }
    );
    return () => {
      active = false;
    };
  }, [url]);

  if (!bootstrap) return null;

  return (
    <section className="control-section lan-bootstrap-section" aria-labelledby="lan-bootstrap-heading">
      <div className="section-title-row">
        <div>
          <p className="eyebrow">PHONE SETUP</p>
          <h2 id="lan-bootstrap-heading">Scan to set up phone</h2>
        </div>
      </div>
      {qrSrc && <img className="lan-bootstrap-qr" src={qrSrc} alt={`QR code for ${bootstrap.url}`} width={160} height={160} />}
      <p className="lan-bootstrap-url">{bootstrap.url}</p>
      {bootstrap.fingerprint && (
        <p className="lan-bootstrap-fingerprint">CA fingerprint: <code>{bootstrap.fingerprint}</code></p>
      )}
    </section>
  );
}
