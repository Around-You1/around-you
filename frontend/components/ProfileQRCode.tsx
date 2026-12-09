import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Download, FileDown, Printer } from "lucide-react";
import {
  downloadQrCard,
  downloadQrCardPdf,
  printQrCard,
  renderQrCardDataUrl,
  type QrCardOptions,
} from "../lib/qrCard";

interface ProfileQRCodeProps {
  profileName: string;
  profileCode: string;
  entityType: "accommodation" | "restaurant" | "service" | "attraction" | "estate_agency" | "estate_agent";
}

export default function ProfileQRCode({ profileName, profileCode, entityType }: ProfileQRCodeProps) {
  const loginUrl =
    entityType === "accommodation"
      ? `https://aroundyou.co.za/?code=${encodeURIComponent(profileCode)}`
      : entityType === "estate_agency"
      ? `https://aroundyou.co.za/estate/agency/${encodeURIComponent(profileCode)}`
      : entityType === "estate_agent"
      ? `https://aroundyou.co.za/estate/agent/${encodeURIComponent(profileCode)}`
      : `https://aroundyou.co.za/view?code=${encodeURIComponent(profileCode)}`;

  const description =
    entityType === "accommodation"
      ? "Scan this QR Code, open the link, click “Sign In” to automatically see all that the Guesthouse has to offer. You will also be able to view Restaurants/Takeaways, Business/Services and Attractions/Activities in and ‘Around You’ up to 150 kilometers."
      : entityType === "estate_agency" || entityType === "estate_agent"
      ? "Scan this QR Code to open this page on Around You and browse the latest property listings — no sign-in needed, any time."
      : "Scan this QR Code to see everything this business has to offer — no sign-in needed, any time.";

  const card: QrCardOptions = {
    title: profileName,
    description,
    data: loginUrl,
    sparkle: entityType !== "accommodation",
    // Newer Partner layout: green border frame, instructions top-left, business
    // name over the QR on the left, phone-in-hand mockup on the right.
    sideImageUrl: "/qr-partner-phone.png",
  };

  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    renderQrCardDataUrl(card)
      .then((url) => {
        if (alive) setPreview(url);
      })
      .catch(() => {
        if (alive) setPreview(null);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loginUrl, profileName, entityType]);

  const baseName = `${(profileName || "around-you").replace(/\s+/g, "-")}-QR-A5`;
  const fileName = `${baseName}.png`;

  const handleDownload = async () => {
    setBusy(true);
    try {
      await downloadQrCard(card, fileName);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPdf = async () => {
    setBusy(true);
    try {
      await downloadQrCardPdf(card, `${baseName}.pdf`);
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = async () => {
    setBusy(true);
    try {
      await printQrCard(card);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex flex-col items-center gap-3 p-4 rounded-lg border"
      style={{ background: "#0a0a0a", borderColor: "rgba(57,255,20,0.3)" }}
    >
      {/* WYSIWYG preview of the exact A6 card that Download / Print produce. */}
      <div
        className="w-full rounded-lg overflow-hidden"
        style={{ border: "2px solid #39FF14", background: "#000", aspectRatio: "2480 / 1748" }}
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={`QR card for ${profileName}`} className="block w-full h-full" />
        ) : (
          <div className="w-full h-full flex items-center justify-center" style={{ color: "#39FF14", fontSize: 12 }}>
            Generating card…
          </div>
        )}
      </div>

      <p className="text-[11px] text-center" style={{ color: "#888" }}>
        Downloads &amp; prints at A5 size (210 × 148 mm).
      </p>

      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleDownload}
          disabled={busy || !preview}
          className="h-8 text-xs gap-1"
          style={{ borderColor: "rgba(57,255,20,0.4)", color: "#39FF14", background: "transparent" }}
        >
          <Download className="w-3 h-3" />
          Download PNG
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleDownloadPdf}
          disabled={busy || !preview}
          className="h-8 text-xs gap-1"
          style={{ borderColor: "rgba(57,255,20,0.4)", color: "#39FF14", background: "transparent" }}
        >
          <FileDown className="w-3 h-3" />
          Download PDF
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handlePrint}
          disabled={busy || !preview}
          className="h-8 text-xs gap-1"
          style={{ borderColor: "rgba(57,255,20,0.4)", color: "#39FF14", background: "transparent" }}
        >
          <Printer className="w-3 h-3" />
          Print A5
        </Button>
      </div>
    </div>
  );
}
