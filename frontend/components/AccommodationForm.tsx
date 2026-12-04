import { useState, useEffect } from "react";
import AppLogo from "./AppLogo";
import MultiImageUpload from "./MultiImageUpload";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import OfficialUseSection, { type OfficialUseData } from "./OfficialUseSection";
import { loadCharity, saveCharity } from "../lib/charity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";

import { getAuthenticatedBackend } from "../lib/backend";
import { imageLimitFor } from "../lib/features";
import type { Accommodation } from "~backend/accommodation/types";
import { useToast } from "@/components/ui/use-toast";
import ProfileReferenceCodeDisplay from "./ProfileReferenceCodeDisplay";
import MonthlyPriceEditor from "./MonthlyPriceEditor";
import AccommodationAccessCode from "./AccommodationAccessCode";
import { SA_PROVINCES } from "../lib/saRegions";


const FACILITIES = [
  "Braai",
  "Fly Fishing",
  "Golf",
  "Gym",
  "Lapa",
  "Laundry",
  "Spa",
  "Swimming Pool",
];

export interface EmergencyEntry {
  name: string;
  number: string;
  address: string;
}

// Repeatable name / number / address editor used for Doctors and Vets.
function EmergencyEntryEditor({
  label,
  entries,
  onChange,
}: {
  label: string;
  entries: EmergencyEntry[];
  onChange: (next: EmergencyEntry[]) => void;
}) {
  const update = (i: number, patch: Partial<EmergencyEntry>) =>
    onChange(entries.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  const add = () => onChange([...entries, { name: "", number: "", address: "" }]);
  const remove = (i: number) => onChange(entries.filter((_, idx) => idx !== i));

  return (
    <div className="space-y-2 sm:col-span-2">
      <Label>{label}</Label>
      {entries.map((e, i) => (
        <div key={i} className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-3">
          <Input
            placeholder="Name"
            value={e.name}
            onChange={(ev) => update(i, { name: ev.target.value })}
          />
          <Input
            placeholder="Number"
            value={e.number}
            onChange={(ev) => update(i, { number: ev.target.value })}
            type="tel"
            inputMode="tel"
          />
          <div className="flex gap-2">
            <Input
              placeholder="Address"
              value={e.address}
              onChange={(ev) => update(i, { address: ev.target.value })}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => remove(i)}>
              Remove
            </Button>
          </div>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={add}>
        + Add {label.replace(/s$/, "")}
      </Button>
    </div>
  );
}

interface AccommodationFormProps {
  accommodation: Accommodation | null;
  onClose: () => void;
  // Owner self-service edit: the accommodation owner unlocked this form on the
  // guest dashboard with their Edit Code. Hides admin-only sections and sends
  // the edit code so the backend authorises the update.
  partnerEdit?: boolean;
  editCode?: string;
}

export default function AccommodationForm({ accommodation, onClose, partnerEdit = false, editCode }: AccommodationFormProps) {
  // Initialised straight from the `accommodation` prop rather than blank-then-
  // filled-by-useEffect. The Province <Select> reads its value when it mounts
  // and does not re-sync if the value arrives a render later, which is why it
  // showed "Select Province" on an existing record whose province was set.
  const [officialUse, setOfficialUse] = useState<OfficialUseData>(() => ({
    officialHoldingCompany: accommodation?.officialHoldingCompany || "",
    officialContactName: accommodation?.officialContactName || "",
    officialContactNumber: accommodation?.officialContactNumber || "",
    officialEmail: accommodation?.officialEmail || "",
    officialRepCode: accommodation?.officialRepCode || "",
    officialRepName: accommodation?.officialRepName || "",
    companyRegNumber: accommodation?.companyRegNumber || "",
    companyVatNumber: accommodation?.companyVatNumber || "",
    guestType: accommodation?.guestType || "Both",
    accessLevel: accommodation?.accessLevel || "Tier 2",
  }));

  const [formData, setFormData] = useState(() => ({
    name: accommodation?.name || "",
    address: accommodation?.address || "",
    latitude: accommodation?.latitude != null ? String(accommodation.latitude) : "",
    longitude: accommodation?.longitude != null ? String(accommodation.longitude) : "",
    country: accommodation?.country || "South Africa",
    province: accommodation?.province || "",
    area: accommodation?.area || "",
    postalCode: accommodation?.postalCode || "",
    contact: accommodation?.contact || "",
    description: accommodation?.description || "",
    wifiName: accommodation?.wifiName || "",
    wifiPassword: accommodation?.wifiPassword || "",
    imageUrl: accommodation?.imageUrl || "",
    imageUrls: (accommodation?.imageUrls || []) as string[],
    checkInInstructions: accommodation?.checkInInstructions || "",
    amenities: accommodation?.amenities || "",
    guidelines: accommodation?.guidelines || "",
    checkOutInstructions: accommodation?.checkOutInstructions || "",
    wheelchairAccess: accommodation?.wheelchairAccess || false,
    parkingAvailability: accommodation?.parkingAvailability || false,
    primaryContact: accommodation?.primaryContact || "",
    policeContact: accommodation?.policeContact || "",
    doctorContact: accommodation?.doctorContact || "",
    ambulanceContact: accommodation?.ambulanceContact || "",
    privateAmbulanceContact: accommodation?.privateAmbulanceContact || "",
    hospitalContact: accommodation?.hospitalContact || "",
    fireDepartmentContact: accommodation?.fireDepartmentContact || "",
    snakeCatchersContact: accommodation?.snakeCatchersContact || "",
    nsriContact: accommodation?.nsriContact || "",
    vetContact: accommodation?.vetContact || "",
    communityWatchContact: accommodation?.communityWatchContact || "",
    localSecurityContact: accommodation?.localSecurityContact || "",
    doctors: (accommodation?.doctors || []) as EmergencyEntry[],
    vets: (accommodation?.vets || []) as EmergencyEntry[],
    hospitalAddress: accommodation?.hospitalAddress || "",
    units: accommodation?.units || 1,
    facilities: (accommodation?.facilities || []) as string[],
    isActive: accommodation?.isActive ?? false,
    showToLocals: accommodation?.showToLocals ?? false,
  }));

  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (accommodation) {
      setOfficialUse({
        officialHoldingCompany: accommodation.officialHoldingCompany || "",
        officialContactName: accommodation.officialContactName || "",
        officialContactNumber: accommodation.officialContactNumber || "",
        officialEmail: accommodation.officialEmail || "",
        officialRepCode: accommodation.officialRepCode || "",
        officialRepName: accommodation.officialRepName || "",
        companyRegNumber: accommodation.companyRegNumber || "",
        companyVatNumber: accommodation.companyVatNumber || "",
        guestType: accommodation.guestType || "Both",
        accessLevel: accommodation.accessLevel || "Tier 2",
      });
      if (!partnerEdit) {
        loadCharity("accommodation", accommodation.id).then((cats) =>
          setOfficialUse((o) => ({ ...o, charity: cats })),
        );
      }
      setFormData({
        name: accommodation.name,
        address: accommodation.address,
        latitude: accommodation.latitude != null ? String(accommodation.latitude) : "",
        longitude: accommodation.longitude != null ? String(accommodation.longitude) : "",
        country: accommodation.country,
        province: accommodation.province,
        area: accommodation.area || "",
        postalCode: accommodation.postalCode,
        contact: accommodation.contact || "",
        description: accommodation.description || "",
        wifiName: accommodation.wifiName || "",
        wifiPassword: accommodation.wifiPassword || "",
        imageUrl: accommodation.imageUrl || "",
        imageUrls: accommodation.imageUrls || [],
        checkInInstructions: accommodation.checkInInstructions || "",
        amenities: accommodation.amenities || "",
        guidelines: accommodation.guidelines || "",
        checkOutInstructions: accommodation.checkOutInstructions || "",
        wheelchairAccess: accommodation.wheelchairAccess || false,
        parkingAvailability: accommodation.parkingAvailability || false,
        primaryContact: accommodation.primaryContact || "",
        policeContact: accommodation.policeContact || "",
        doctorContact: accommodation.doctorContact || "",
        ambulanceContact: accommodation.ambulanceContact || "",
        privateAmbulanceContact: accommodation.privateAmbulanceContact || "",
        hospitalContact: accommodation.hospitalContact || "",
        fireDepartmentContact: accommodation.fireDepartmentContact || "",
        snakeCatchersContact: accommodation.snakeCatchersContact || "",
        nsriContact: accommodation.nsriContact || "",
        vetContact: accommodation.vetContact || "",
        communityWatchContact: accommodation.communityWatchContact || "",
        localSecurityContact: accommodation.localSecurityContact || "",
        doctors: (accommodation.doctors || []) as EmergencyEntry[],
        vets: (accommodation.vets || []) as EmergencyEntry[],
        hospitalAddress: accommodation.hospitalAddress || "",
        units: accommodation.units || 1,
        facilities: accommodation.facilities || [],
        isActive: accommodation.isActive,
        showToLocals: accommodation.showToLocals,
      });
    }
  }, [accommodation]);

  const handleProvinceChange = (value: string) => {
    setFormData({ ...formData, province: value });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.province) {
      toast({ title: "Validation Error", description: "Please select a province.", variant: "destructive" });
      return;
    }
    if (!formData.area || !formData.area.trim()) {
      toast({ title: "Validation Error", description: "Area is required", variant: "destructive" });
      return;
    }

    setLoading(true);

    try {
      const backend = getAuthenticatedBackend();
      if (accommodation) {
        await backend.accommodation.update({
          id: accommodation.id,
          ...formData,
          latitude: formData.latitude ? parseFloat(formData.latitude) : undefined,
          longitude: formData.longitude ? parseFloat(formData.longitude) : undefined,
          area: formData.area || undefined,
          imageUrls: formData.imageUrls,
          // Owner self-service edits carry the Edit Code and never touch the
          // admin-only Official-Use fields (omitted -> preserved server-side).
          ...(partnerEdit
            ? { editCode: editCode || undefined }
            : {
                officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
                officialContactName: officialUse.officialContactName || undefined,
                officialContactNumber: officialUse.officialContactNumber || undefined,
                officialEmail: officialUse.officialEmail || undefined,
                officialRepCode: officialUse.officialRepCode || undefined,
                officialRepName: officialUse.officialRepName || undefined,
                companyRegNumber: officialUse.companyRegNumber || undefined,
                companyVatNumber: officialUse.companyVatNumber || undefined,
                guestType: "Both",
                accessLevel: "Tier 2",
              }),
        });
        if (!partnerEdit) {
          await saveCharity("accommodation", accommodation.id, officialUse.charity || []);
        }
        toast({
          title: "Success",
          description: "Accommodation updated successfully",
        });
      } else {
        const createdAcc: any = await backend.accommodation.create({
          ...formData,
          latitude: formData.latitude ? parseFloat(formData.latitude) : undefined,
          longitude: formData.longitude ? parseFloat(formData.longitude) : undefined,
          imageUrls: formData.imageUrls,
          officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
          officialContactName: officialUse.officialContactName || undefined,
          officialContactNumber: officialUse.officialContactNumber || undefined,
          officialEmail: officialUse.officialEmail || undefined,
          officialRepCode: officialUse.officialRepCode || undefined,
          officialRepName: officialUse.officialRepName || undefined,
          companyRegNumber: officialUse.companyRegNumber || undefined,
          companyVatNumber: officialUse.companyVatNumber || undefined,
          guestType: "Both",
          accessLevel: "Tier 2",
        });
        await saveCharity("accommodation", createdAcc.id, officialUse.charity || []);
        toast({
          title: "Accommodation Created",
          description: "Accommodation has been created successfully.",
        });
      }
      onClose();
    } catch (error: any) {
      console.error("Failed to save accommodation:", error);
      toast({
        title: "Error",
        description: error?.message || "Failed to save accommodation",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        {partnerEdit && (
          <div className="flex flex-col items-center gap-2 mb-2">
            <AppLogo src="/logo-dark.png" size={110} />
            <div className="text-lg font-bold text-center break-words">{formData.name || "Your Profile"}</div>
          </div>
        )}
        <CardTitle>{partnerEdit ? "Edit Your Profile" : `${accommodation ? "Edit" : "Add"} Accommodation/Caravan Parks`}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          {!partnerEdit && (
            <OfficialUseSection data={officialUse} onChange={setOfficialUse} showTierFields={false} />
          )}

          <div className="flex items-start space-x-2 rounded-md border border-border p-3">
            <Switch
              id="showToLocals"
              checked={formData.showToLocals}
              onCheckedChange={(checked) => setFormData({ ...formData, showToLocals: checked })}
            />
            <div>
              <Label htmlFor="showToLocals">Also Show Accommodation to Locals</Label>
              <p className="text-xs text-muted-foreground">When on, this accommodation also appears to Locals under &ldquo;Accommodation/Caravan Parks&rdquo; (photos, area, facilities, contact and description).</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="name">Accommodation Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                required
                autoComplete="organization"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">Address</Label>
              <Input
                id="address"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                autoComplete="street-address"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="latitude">Latitude</Label>
              <Input
                id="latitude"
                type="number"
                step="any"
                value={formData.latitude}
                onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
                inputMode="decimal"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="longitude">Longitude</Label>
              <Input
                id="longitude"
                type="number"
                step="any"
                value={formData.longitude}
                onChange={(e) => setFormData({ ...formData, longitude: e.target.value })}
                inputMode="decimal"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="country">Country *</Label>
              <Input
                id="country"
                value={formData.country}
                onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                required
                autoComplete="country-name"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="province">Province *</Label>
              <Select value={formData.province} onValueChange={handleProvinceChange}>
                <SelectTrigger id="province">
                  <SelectValue placeholder="Select Province" />
                </SelectTrigger>
                <SelectContent>
                  {SA_PROVINCES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="area">Area *</Label>
              <Input
                id="area"
                value={formData.area}
                onChange={(e) => setFormData({ ...formData, area: e.target.value })}
                placeholder="e.g. Cape Town, Stellenbosch"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="postalCode">Postal Code *</Label>
              <Input
                id="postalCode"
                value={formData.postalCode}
                onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                required
                autoComplete="postal-code"
                enterKeyHint="next"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="contact">Contact</Label>
              <Input
                id="contact"
                value={formData.contact}
                onChange={(e) => setFormData({ ...formData, contact: e.target.value })}
                placeholder="Contact number"
                enterKeyHint="next"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="units">Number of Units / Rooms</Label>
              <Input
                id="units"
                type="number"
                min={1}
                value={formData.units}
                onChange={(e) => setFormData({ ...formData, units: Math.max(1, Number(e.target.value) || 1) })}
                placeholder="e.g. 1"
              />
              <p className="text-xs text-muted-foreground">Drives pricing: 1–5 = tier price, 6–10 = R500, 11–20 = R800, 21–40 = R1,200, 40+ = custom quote.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Input
                id="description"
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                placeholder="Short description of the accommodation"
                enterKeyHint="next"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="wifiName">WiFi Name</Label>
              <Input
                id="wifiName"
                value={formData.wifiName}
                onChange={(e) => setFormData({ ...formData, wifiName: e.target.value })}
                autoComplete="off"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="wifiPassword">WiFi Password</Label>
              <Input
                id="wifiPassword"
                value={formData.wifiPassword}
                onChange={(e) => setFormData({ ...formData, wifiPassword: e.target.value })}
                type="text"
                autoComplete="off"
                enterKeyHint="next"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="flex items-center space-x-2">
              <Switch
                id="wheelchairAccess"
                checked={formData.wheelchairAccess}
                onCheckedChange={(checked) => setFormData({ ...formData, wheelchairAccess: checked })}
              />
              <Label htmlFor="wheelchairAccess">Wheelchair Access</Label>
            </div>

            <div className="flex items-center space-x-2">
              <Switch
                id="parkingAvailability"
                checked={formData.parkingAvailability}
                onCheckedChange={(checked) => setFormData({ ...formData, parkingAvailability: checked })}
              />
              <Label htmlFor="parkingAvailability">Parking Available</Label>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Facilities</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 p-4 border rounded-md">
              {FACILITIES.map((facility) => (
                <div key={facility} className="flex items-center space-x-2">
                  <Checkbox
                    id={`facility-${facility}`}
                    checked={formData.facilities.includes(facility)}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setFormData({ ...formData, facilities: [...formData.facilities, facility] });
                      } else {
                        setFormData({ ...formData, facilities: formData.facilities.filter((f) => f !== facility) });
                      }
                    }}
                  />
                  <Label htmlFor={`facility-${facility}`} className="cursor-pointer">{facility}</Label>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label>Weather Link</Label>
              <a
                href="https://www.weathersa.co.za/"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-[#AEECE4] hover:underline"
              >
                https://www.weathersa.co.za/
              </a>
            </div>

            <div className="space-y-2">
              <Label>Tides Link</Label>
              <a
                href="https://tides4fishing.com/za"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 text-sm text-[#AEECE4] hover:underline"
              >
                https://tides4fishing.com/za
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="ambulanceContact">Public Ambulance Contact</Label>
              <Input
                id="ambulanceContact"
                value={formData.ambulanceContact}
                onChange={(e) => setFormData({ ...formData, ambulanceContact: e.target.value })}
                type="tel"
                inputMode="tel"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="privateAmbulanceContact">Private Ambulance Contact</Label>
              <Input
                id="privateAmbulanceContact"
                value={formData.privateAmbulanceContact}
                onChange={(e) => setFormData({ ...formData, privateAmbulanceContact: e.target.value })}
                type="tel"
                inputMode="tel"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="policeContact">Police Contact</Label>
              <Input
                id="policeContact"
                value={formData.policeContact}
                onChange={(e) => setFormData({ ...formData, policeContact: e.target.value })}
                type="tel"
                inputMode="tel"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="fireDepartmentContact">Fire Department</Label>
              <Input
                id="fireDepartmentContact"
                value={formData.fireDepartmentContact}
                onChange={(e) => setFormData({ ...formData, fireDepartmentContact: e.target.value })}
                type="tel"
                inputMode="tel"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="primaryContact">Primary Contact</Label>
              <Input
                id="primaryContact"
                value={formData.primaryContact}
                onChange={(e) => setFormData({ ...formData, primaryContact: e.target.value })}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                enterKeyHint="next"
              />
            </div>

            <EmergencyEntryEditor
              label="Doctors"
              entries={formData.doctors}
              onChange={(next) => setFormData({ ...formData, doctors: next })}
            />

            <div className="space-y-2">
              <Label htmlFor="hospitalContact">Hospital Contact</Label>
              <Input
                id="hospitalContact"
                value={formData.hospitalContact}
                onChange={(e) => setFormData({ ...formData, hospitalContact: e.target.value })}
                type="tel"
                inputMode="tel"
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="hospitalAddress">Hospital Address</Label>
              <Input
                id="hospitalAddress"
                value={formData.hospitalAddress}
                onChange={(e) => setFormData({ ...formData, hospitalAddress: e.target.value })}
                enterKeyHint="next"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="snakeCatchersContact">Snake Catchers</Label>
              <Input id="snakeCatchersContact" value={formData.snakeCatchersContact}
                onChange={(e) => setFormData({ ...formData, snakeCatchersContact: e.target.value })}
                type="tel" inputMode="tel" enterKeyHint="next" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="nsriContact">NSRI</Label>
              <Input id="nsriContact" value={formData.nsriContact}
                onChange={(e) => setFormData({ ...formData, nsriContact: e.target.value })}
                type="tel" inputMode="tel" enterKeyHint="next" />
            </div>

            <EmergencyEntryEditor
              label="Vets"
              entries={formData.vets}
              onChange={(next) => setFormData({ ...formData, vets: next })}
            />

            <div className="space-y-2">
              <Label htmlFor="communityWatchContact">Community Watch</Label>
              <Input id="communityWatchContact" value={formData.communityWatchContact}
                onChange={(e) => setFormData({ ...formData, communityWatchContact: e.target.value })}
                type="tel" inputMode="tel" enterKeyHint="next" />
            </div>

            <div className="space-y-2">
              <Label htmlFor="localSecurityContact">Local Security</Label>
              <Input id="localSecurityContact" value={formData.localSecurityContact}
                onChange={(e) => setFormData({ ...formData, localSecurityContact: e.target.value })}
                type="tel" inputMode="tel" enterKeyHint="next" />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="checkInInstructions">Check-in Instructions</Label>
            <Textarea
              id="checkInInstructions"
              value={formData.checkInInstructions}
              onChange={(e) => setFormData({ ...formData, checkInInstructions: e.target.value })}
              rows={4}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="amenities">Amenities</Label>
            <Textarea
              id="amenities"
              value={formData.amenities}
              onChange={(e) => setFormData({ ...formData, amenities: e.target.value })}
              rows={4}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="guidelines">Guidelines</Label>
            <Textarea
              id="guidelines"
              value={formData.guidelines}
              onChange={(e) => setFormData({ ...formData, guidelines: e.target.value })}
              rows={4}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="checkOutInstructions">Check-out Instructions</Label>
            <Textarea
              id="checkOutInstructions"
              value={formData.checkOutInstructions}
              onChange={(e) => setFormData({ ...formData, checkOutInstructions: e.target.value })}
              rows={4}
            />
          </div>

          <div className="space-y-4">
            <MultiImageUpload
              label="Accommodation Images"
              images={formData.imageUrls}
              onChange={(urls) => setFormData({ ...formData, imageUrls: urls, imageUrl: urls[0] || "" })}
              maxImages={imageLimitFor(formData.name)}
            />
          </div>

          {accommodation && !partnerEdit && (
            <ProfileReferenceCodeDisplay
              entityType="accommodation"
              entityId={accommodation.id}
              currentCode={accommodation.profileReferenceCode}
            />
          )}

          {accommodation && !partnerEdit && (
            <MonthlyPriceEditor entityType="accommodation" entityId={accommodation.id} />
          )}

          {accommodation && partnerEdit && (
            <AccommodationAccessCode accommodationId={accommodation.id} editCode={editCode} />
          )}

          <div className="flex items-center space-x-2">
            <Switch
              id="isActive"
              checked={formData.isActive}
              onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
            />
            <Label htmlFor="isActive">Active</Label>
          </div>

          <div className="flex gap-4">
            <Button
              type="submit"
              className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black min-h-[44px] touch-manipulation"
              disabled={loading}
            >
              {loading ? "Saving..." : accommodation ? "Update" : "Create"}
            </Button>
            <Button type="button" variant="outline" onClick={onClose} className="min-h-[44px] touch-manipulation">
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
