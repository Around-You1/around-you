import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Copy, Check, KeyRound } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import EditCodeDisplay from "./EditCodeDisplay";
import ProfileQRCode from "./ProfileQRCode";

interface EstateCodesProps {
  entityType: "estate_agency" | "estate_agent";
  id: number;
  name: string;
  profileReferenceCode?: string;
}

// Collapsible "Codes & QR" panel for an estate agency or agent, mirroring the
// accommodation/partner panels: the Access Code (public-page link + QR target),
// the secret Edit Code (owner self-edit), and the printable Profile QR Code.
export default function EstateCodes({ entityType, id, name, profileReferenceCode }: EstateCodesProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  const publicPath = entityType === "estate_agency" ? "agency" : "agent";
  const publicUrl = profileReferenceCode
    ? `https://aroundyou.co.za/estate/${publicPath}/${encodeURIComponent(profileReferenceCode)}`
    : "";

  const copyCode = () => {
    if (!profileReferenceCode) return;
    try { navigator.clipboard.writeText(profileReferenceCode); } catch { /* ignore */ }
    setCopied(true);
    toast({ title: "Copied!", description: "Access code copied to clipboard" });
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="mt-2">
      <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setOpen((v) => !v)}>
        <KeyRound className="h-3 w-3" /> {open ? "Hide codes & QR" : "Codes & QR"}
      </Button>

      {open && (
        <div className="mt-2 space-y-3 rounded-md border border-border/60 bg-muted/30 p-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Access Code</p>
            {profileReferenceCode ? (
              <div className="mt-1 flex items-center gap-2">
                <span className="rounded bg-background px-2 py-1 font-mono text-sm">{profileReferenceCode}</span>
                <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={copyCode} title="Copy access code">
                  {copied ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">
                Will appear after the next deploy — existing pages are backfilled automatically.
              </p>
            )}
            {publicUrl && (
              <a href={publicUrl} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-[#2a9d12] hover:underline">
                {publicUrl}
              </a>
            )}
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Edit Code</p>
            <div className="mt-1">
              <EditCodeDisplay entityType={entityType} entityId={id} />
            </div>
          </div>

          {profileReferenceCode && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Profile QR Code</p>
              <ProfileQRCode profileName={name} profileCode={profileReferenceCode} entityType={entityType} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
