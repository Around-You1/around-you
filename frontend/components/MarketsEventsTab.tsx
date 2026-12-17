"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getAuthenticatedBackend } from "../lib/backend";
import { useToast } from "@/components/ui/use-toast";
import MarketsEventsForm from "./MarketsEventsForm";

interface MarketsEventsTabProps {
  onUpdate?: () => void;
}

// An event is "expired" once its end date/time has passed. Expired events
// already drop off the Local/Guest pages automatically (the public list filters
// event_end_at > now); this lets an admin clear them out of the backing list too.
function isExpired(it: any): boolean {
  if (!it?.eventEndAt) return false;
  const t = new Date(it.eventEndAt).getTime();
  return !Number.isNaN(t) && t < Date.now();
}

function endLabel(it: any): string {
  if (!it?.eventEndAt) return "";
  const d = new Date(it.eventEndAt);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export default function MarketsEventsTab({ onUpdate }: MarketsEventsTabProps) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [clearing, setClearing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const r: any = await backend.marketsevents.list({});
      setItems(r?.services || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (it: any) => {
    try {
      const backend = getAuthenticatedBackend();
      await backend.marketsevents.update({ ...it, serviceId: String(it.id), isActive: !it.isActive });
      load();
      onUpdate?.();
    } catch (e: any) {
      toast({ title: "Update failed", description: String(e?.message || e), variant: "destructive" });
    }
  };

  const handleDelete = async (it: any) => {
    if (!window.confirm(`Delete "${it.name}" permanently?\n\nThis removes the market/event from the database and cannot be undone.`)) return;
    setBusyId(it.id);
    try {
      const backend = getAuthenticatedBackend();
      await backend.marketsevents.deleteMarketsevents({ serviceId: String(it.id) });
      toast({ title: "Deleted", description: `"${it.name}" was removed.` });
      await load();
      onUpdate?.();
    } catch (e: any) {
      toast({ title: "Delete failed", description: String(e?.message || e), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const expiredItems = items.filter(isExpired);

  const handleDeleteExpired = async () => {
    if (expiredItems.length === 0) return;
    if (!window.confirm(`Delete all ${expiredItems.length} expired market(s)/event(s) permanently?\n\nThese have already passed their end date and no longer show to Locals or Guests. This cannot be undone.`)) return;
    setClearing(true);
    const backend = getAuthenticatedBackend();
    let ok = 0, fail = 0;
    for (const it of expiredItems) {
      try {
        await backend.marketsevents.deleteMarketsevents({ serviceId: String(it.id) });
        ok++;
      } catch {
        fail++;
      }
    }
    setClearing(false);
    toast({
      title: fail === 0 ? "Expired cleared" : "Partly cleared",
      description: `${ok} deleted${fail ? `, ${fail} failed` : ""}.`,
      variant: fail === 0 ? undefined : "destructive",
    });
    await load();
    onUpdate?.();
  };

  if (editing !== null) {
    return (
      <MarketsEventsForm
        marketsEventsId={editing === "new" ? undefined : editing}
        onClose={() => {
          setEditing(null);
          load();
          onUpdate?.();
        }}
      />
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle>Markets / Events</CardTitle>
        <div className="flex items-center gap-2 flex-shrink-0">
          {expiredItems.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={clearing}
              onClick={handleDeleteExpired}
              className="text-red-600 border-red-300 hover:bg-red-50 dark:text-red-400 dark:border-red-500/40"
            >
              {clearing ? "Clearing…" : `Delete expired (${expiredItems.length})`}
            </Button>
          )}
          <Button onClick={() => setEditing("new")} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            Add new
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          For organisations promoting their market days or events — an image-led listing. Add the Official Use (billing) details now; the public-facing fields can be added later.
        </p>
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No Markets/Events partners yet. Tap “Add new” to create one.</p>
        ) : (
          <div className="divide-y">
            {items.map((it) => {
              const expired = isExpired(it);
              return (
                <div key={it.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="flex items-center gap-3 min-w-0">
                    {it.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.imageUrl} alt={it.name} className="h-10 w-10 rounded object-cover flex-shrink-0" />
                    ) : (
                      <div className="h-10 w-10 rounded bg-muted flex-shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{it.name}</p>
                      <p className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                        <span>{it.isActive ? "Active" : "Inactive"}</span>
                        {expired && (
                          <span className="rounded bg-red-100 text-red-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide dark:bg-red-500/20 dark:text-red-300">
                            Expired{endLabel(it) ? ` · ${endLabel(it)}` : ""}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <Button variant="outline" size="sm" onClick={() => toggleActive(it)}>
                      {it.isActive ? "Deactivate" : "Activate"}
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setEditing(it.id)}>Edit</Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === it.id}
                      onClick={() => handleDelete(it)}
                      className="text-red-600 border-red-300 hover:bg-red-50 dark:text-red-400 dark:border-red-500/40"
                    >
                      {busyId === it.id ? "Deleting…" : "Delete"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
