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

export default function MarketsEventsTab({ onUpdate }: MarketsEventsTabProps) {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<number | "new" | null>(null);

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
        <Button onClick={() => setEditing("new")} className="bg-brand hover:bg-brand/90 text-brand-foreground">
          Add new
        </Button>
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
            {items.map((it) => (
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
                    <p className="text-xs text-muted-foreground">{it.isActive ? "Active" : "Inactive"}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <Button variant="outline" size="sm" onClick={() => toggleActive(it)}>
                    {it.isActive ? "Deactivate" : "Activate"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setEditing(it.id)}>Edit</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
