import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus, Upload, Download, FileText, Search } from "lucide-react";
import ServiceList from "./ServiceList";
import ServiceForm from "./ServiceForm";
import BulkImportDialog from "./BulkImportDialog";
import { getAuthenticatedBackend } from "../lib/backend";
import PendingApplications from "./PendingApplications";
import { useToast } from "@/components/ui/use-toast";
import SortControls, { SortState, DEFAULT_SORT_STATE } from "./SortControls";

interface ServiceTabProps {
  onUpdate?: () => void;
  nonProfit?: boolean;
  entityKind?: "service" | "retail" | "nonprofit";
}

export default function ServiceTab({ onUpdate, nonProfit = false, entityKind }: ServiceTabProps) {
  const kind: "service" | "retail" | "nonprofit" = entityKind ?? (nonProfit ? "nonprofit" : "service");
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const onChanged = () => setRefreshKey((k) => k + 1);
    window.addEventListener("pending-apps-changed", onChanged);
    return () => window.removeEventListener("pending-apps-changed", onChanged);
  }, []);

  const [searchQuery, setSearchQuery] = useState("");
  const [sortState, setSortState] = useState<SortState>(DEFAULT_SORT_STATE);
  const { toast } = useToast();

  const handleAdd = () => {
    setEditingServiceId(null);
    setShowForm(true);
  };

  const handleEdit = (serviceId: string) => {
    setEditingServiceId(serviceId);
    setShowForm(true);
  };

  const handleFormClose = () => {
    setShowForm(false);
    setEditingServiceId(null);
    setRefreshKey((k) => k + 1);
    onUpdate?.();
  };

  const handleImportClose = () => {
    setShowImport(false);
    setRefreshKey((k) => k + 1);
    onUpdate?.();
  };



  const handleExport = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const result = await (backend as any)[kind].export();
      const blob = new Blob([result.csv], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `services-export-${new Date().toISOString().split("T")[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      toast({
        title: "Success",
        description: "Business/Services exported successfully",
      });
    } catch (error) {
      console.error("Export failed:", error);
      toast({
        title: "Error",
        description: "Failed to export services",
        variant: "destructive",
      });
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      const backend = getAuthenticatedBackend();
      const result = await (backend as any)[kind].template();
      const blob = new Blob([result.csv], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "services-template.csv";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Template download failed:", error);
      toast({
        title: "Error",
        description: "Failed to download template",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row gap-4 justify-between">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground w-4 h-4" />
            <Input
              placeholder="Search services..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <Button
            onClick={handleAdd}
            className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black"
          >
            <Plus className="w-4 h-4 mr-2" />
            Add {kind === "nonprofit" ? "NPO / PBO" : kind === "retail" ? "Retail/Shops" : "Business/Service"}
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 justify-between">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowImport(true)}
            >
              <Upload className="w-4 h-4 mr-2" />
              Import CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
            >
              <Download className="w-4 h-4 mr-2" />
              Download Bulk CSV
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadTemplate}
            >
              <FileText className="w-4 h-4 mr-2" />
              Download Template
            </Button>
          </div>
          <SortControls state={sortState} onChange={setSortState} />
        </div>
      </div>

      {!showForm && <PendingApplications category={kind} />}

      {showForm ? (
        <ServiceForm
          serviceId={editingServiceId}
          onClose={handleFormClose}
          entityKind={kind}
        />
      ) : (
        <ServiceList key={refreshKey} onEdit={handleEdit} onUpdate={onUpdate} searchQuery={searchQuery} sortState={sortState} entityKind={kind} />
      )}

      {showImport && (
        <BulkImportDialog
          open={showImport}
          onClose={() => setShowImport(false)}
          onImportComplete={handleImportClose}
          entityType="service"
        />
      )}
    </div>
  );
}
