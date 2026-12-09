import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import ProfileReferenceCodeDisplay from "./ProfileReferenceCodeDisplay";
import MonthlyPriceEditor from "./MonthlyPriceEditor";
import MultiImageUpload from "./MultiImageUpload";
import ImageUpload from "./ImageUpload";
import OfficialUseSection, { type OfficialUseData } from "./OfficialUseSection";
import { loadCharity, saveCharity } from "../lib/charity";
import { getAuthenticatedBackend } from "../lib/backend";
import { imageLimitFor } from "../lib/features";
import { useToast } from "@/components/ui/use-toast";
import { getCurrentPosition } from "../lib/geolocation";
import type { ServiceData, ServiceCategory } from "~backend/service/types";
import { SA_PROVINCES } from "../lib/saRegions";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { X } from "lucide-react";
import AppLogo from "./AppLogo";

interface ServiceFormProps {
  serviceId: string | null;
  onClose: () => void;
  partnerEdit?: boolean;
  editCode?: string;
  nonProfit?: boolean;
  entityKind?: "service" | "retail" | "nonprofit";
}

interface CategoryGroup {
  label: string;
  subcategories: ServiceCategory[];
}

const CATEGORY_GROUPS: CategoryGroup[] = [
  {
    label: "Accessibility & Languages",
    subcategories: [
      "Accessibility Consulting",
      "Assistive Technology Services",
      "Braille & Large Print Services",
      "Interpretation Services",
      "Sign Language Support",
      "Translation Services",
    ],
  },
  {
    label: "Business & Admin",
    subcategories: [
      "Accounting & Bookkeeping",
      "Business Consulting",
      "HR & Recruitment",
      "IT Support & Networking",
      "Legal & Compliance",
      "Office Supplies & Equipment",
      "Printing & Document Services",
      "Virtual Assistants",
    ],
  },
  {
    label: "Community & Local",
    subcategories: [
      "Charity & Non Profit Services",
      "Community Centres",
      "Local Clubs & Associations",
      "Local Events & Activities",
      "Public Services & Municipal Office",
      "Religious Organizations",
    ],
  },
  {
    label: "Food & Drink",
    subcategories: [
      "Bakeries",
      "Butcheries & Fishmongers",
      "Catering Services",
      "Fresh Produce Markets",
      "Grocery Stores",
      "Water & Ice Supply",
    ],
  },
  {
    label: "Health & Wellness",
    subcategories: [
      "Beauty Boutiques",
      "Beauty Treatments",
      "Fitness & Gyms",
      "Fitness & Wellbeing",
      "Grooming Services",
      "Holistic Therapies",
      "Skin Care & Aesthetics",
      "Spas & Beauty Treatments",
      "Wellness Retreats",
    ],
  },
  {
    label: "Hobby & Craft Supplies",
    subcategories: [
      "Wool & Craft",
    ],
  },
  {
    label: "Home & Property",
    subcategories: [
      "Architecture",
      "Cleaning Services",
      "Gardening & Landscaping",
      "Home Security",
      "Interior Design & Décor",
      "Laundry",
      "Pest Control",
      "Pet Sitting",
      "House Sitting",
    ],
  },
  {
    label: "Leisure & Experiences",
    subcategories: [
      "Arts & Culture",
      "Events & Entertainment",
      "Fitness & Gyms",
      "Kids Activities",
      "Sport Clubs",
      "Tours & Activities",
    ],
  },
  {
    label: "Safety",
    subcategories: [
      "Emergency Services",
      "Fire & Safety Equipment",
      "First Aid Training",
      "Medical Services",
      "Occupational Health",
      "Veterinary",
      "Pharmacies",
      "Security Services",
    ],
  },
  {
    label: "Services & Trades",
    subcategories: [
      "Appliance Repairs",
      "Carpenters",
      "Civils",
      "Construction",
      "Electricians",
      "Gas Provider/Refill",
      "Handyman Services",
      "Locksmiths",
      "Mechanics",
      "Painters",
      "Plumbers",
      "Welders",
    ],
  },
  {
    label: "Transport",
    subcategories: [
      "Delivery & Courier Services",
      "Equipment Hire",
      "Freight & Haulage",
      "Logistics Support",
      "Moving Services",
      "Shuttle Services",
      "Taxi & Ride Hailing",
      "Towing Services",
      "Trailer Hire",
      "Vehicle Rentals",
    ],
  },
];

export default function ServiceForm({ serviceId, onClose, partnerEdit = false, editCode, nonProfit = false, entityKind }: ServiceFormProps) {
  const kind: "service" | "retail" | "nonprofit" = entityKind ?? (nonProfit ? "nonprofit" : "service");
  const showNpoPbo = kind === "nonprofit";
  const showCategories = kind === "service";
  const showExperience = false;
  const showDiscounts = kind !== "retail";
  const showSpecials = kind === "retail";
  const showBookings = kind === "service";
  const showPreOrders = kind === "service";
  const [loading, setLoading] = useState(false);
  // Gate the form render until the record has loaded. The Province <Select>
  // reads its value when it mounts and does not re-sync if the value arrives a
  // render later — so on edit we wait for the data before rendering the form,
  // exactly as RestaurantForm does. Prevents a blank Province on edit.
  const [initialLoading, setInitialLoading] = useState(false);
  const [serviceData, setServiceData] = useState<ServiceData | null>(null);
  const [officialUse, setOfficialUse] = useState<OfficialUseData>({
    officialHoldingCompany: "",
    officialContactName: "",
    officialContactNumber: "",
    officialEmail: "",
    officialRepCode: "",
    officialRepName: "",
    companyRegNumber: "",
    companyVatNumber: "",
    guestType: "Both",
    accessLevel: "Tier 2",
  });
  const [formData, setFormData] = useState({
    name: "",
    address: "",
    accountingAddress: "",
    isNonProfit: kind === "nonprofit",
    isShop: false,
    latitude: "",
    worksFromClientAddress: false,
    longitude: "",
    country: "South Africa",
    province: "",
    area: "",
    postalCode: "",
    contactNumber: "",
    npoNumber: "",
    pboNumber: "",
    serviceCategories: [] as ServiceCategory[],
    imageUrl: "",
    imageUrls: [] as string[],
    discountOffered: "",
    discountCode: "",
    localDiscountOffered: "",
    localDiscountCode: "",
    discountEnabled: false,
    localDiscountEnabled: false,
    specials: [] as Array<{ id: string; type: string; audience: string; enabled: boolean; line1: string; line2: string; imageUrl: string; threshold: number }>,
    description: "",
    tradingHours: "",
    publicHolidays: "",
    paymentCard: false,
    paymentCash: false,
    paymentMobile: false,
    paymentGaap: false,
    paymentSnapScan: false,
    paymentYoco: false,
    paymentZapper: false,
    paymentEft: false,
    paymentIkhokha: false,
    paymentGpay: false,
    paymentSamsungpay: false,
    paymentSassa: false,
    paymentApplepay: false,
    socialsWebsite: "",
    socialsFacebook: "",
    socialsInstagram: "",
    socialsTwitter: "",
    socialsTiktok: "",
    safetyInfo: "",
    ageRestrictions: "",
    fitnessLevel: "",
    bestTimeOfDay: "",
    whatToBring: "",
    wheelchairAccess: false,
    parkingAvailability: false,
    littleExplorerApproved: false,
    offersBookings: false,
    isActive: false,
    bookingItems: [] as { name: string; price: number; duration: number }[],
    preOrderItems: [] as { name: string; price: number; leadTimeMinutes: number }[],
  });
  const { toast } = useToast();

  const [locating, setLocating] = useState(false);
  const captureLocation = async () => {
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      setFormData((f) => ({ ...f, latitude: pos.latitude.toFixed(6), longitude: pos.longitude.toFixed(6) }));
      toast({ title: "Location captured", description: "Latitude and longitude filled from your device." });
    } catch (e: any) {
      toast({ title: "Could not get location", description: e?.message || "Allow location access and try again, or enter the coordinates manually.", variant: "destructive" });
    } finally {
      setLocating(false);
    }
  };

  useEffect(() => {
    if (serviceId) {
      loadService();
    }
  }, [serviceId]);

  const loadService = async () => {
    if (!serviceId) return;
    setInitialLoading(true);
    try {
      const backend = getAuthenticatedBackend();
      const data = await (backend as any)[kind].get({ serviceId });
      setServiceData(data);
      setOfficialUse({
        officialHoldingCompany: data.officialHoldingCompany || "",
        officialContactName: data.officialContactName || "",
        officialContactNumber: data.officialContactNumber || "",
        officialEmail: data.officialEmail || "",
        officialRepCode: data.officialRepCode || "",
        officialRepName: data.officialRepName || "",
        companyRegNumber: data.companyRegNumber || "",
        companyVatNumber: data.companyVatNumber || "",
        guestType: data.guestType || "Both",
        accessLevel: data.accessLevel || "Tier 2",
      });
      loadCharity("service", data.id).then((cats) =>
        setOfficialUse((o) => ({ ...o, charity: cats })),
      );

      setFormData({
        name: data.name,
        address: data.address,
        accountingAddress: data.accountingAddress || "",
        isNonProfit: data.isNonProfit ?? (kind === "nonprofit"),
        isShop: data.isShop ?? false,
        latitude: data.latitude != null ? String(data.latitude) : "",
        worksFromClientAddress: data.worksFromClientAddress ?? false,
        longitude: data.longitude != null ? String(data.longitude) : "",
        country: data.country,
        province: data.province,
        area: data.area || "",
        postalCode: data.postalCode,
        contactNumber: data.contactNumber || "",
        npoNumber: (data as any).npoNumber || "",
        pboNumber: (data as any).pboNumber || "",
        serviceCategories: data.serviceCategories,
        imageUrl: data.imageUrl || "",
        // Fall back to the single main image when the gallery array is empty, so
        // the editor shows an existing image (e.g. a listing moved between tabs)
        // instead of reading as 0 images while the public card still displays it.
        imageUrls: (data.imageUrls && data.imageUrls.length) ? data.imageUrls : (data.imageUrl ? [data.imageUrl] : []),
        discountOffered: data.discountOffered || "",
        discountCode: data.discountCode || "",
        localDiscountOffered: data.localDiscountOffered || "",
        localDiscountCode: data.localDiscountCode || "",
        discountEnabled: data.discountEnabled ?? Boolean(data.discountOffered),
        localDiscountEnabled: data.localDiscountEnabled ?? Boolean(data.localDiscountOffered),
        specials: Array.isArray((data as any).specials) ? (data as any).specials.map((x: any) => ({
          id: x.id || newSpecialId(), type: x.type || "discount", audience: x.audience || "both", enabled: x.enabled !== false,
          line1: x.line1 || "", line2: x.line2 || "", imageUrl: x.imageUrl || "",
          threshold: Number(x.threshold) > 0 ? Number(x.threshold) : 10,
        })) : [],
        description: data.description || "",
        tradingHours: data.tradingHours || "",
        publicHolidays: data.publicHolidays || "",
        paymentCard: data.paymentCard || false,
        paymentCash: data.paymentCash || false,
        paymentMobile: data.paymentMobile || false,
        paymentGaap: data.paymentGaap || false,
        paymentSnapScan: data.paymentSnapScan || false,
        paymentYoco: data.paymentYoco || false,
        paymentZapper: data.paymentZapper || false,
        paymentEft: data.paymentEft || false,
        paymentIkhokha: data.paymentIkhokha || false,
        paymentGpay: data.paymentGpay || false,
        paymentSamsungpay: data.paymentSamsungpay || false,
        paymentSassa: data.paymentSassa || false,
        paymentApplepay: data.paymentApplepay || false,
        socialsWebsite: data.socialsWebsite || "",
        socialsFacebook: data.socialsFacebook || "",
        socialsInstagram: data.socialsInstagram || "",
        socialsTwitter: data.socialsTwitter || "",
        socialsTiktok: data.socialsTiktok || "",
        safetyInfo: data.safetyInfo || "",
        ageRestrictions: data.ageRestrictions || "",
        fitnessLevel: data.fitnessLevel || "",
        bestTimeOfDay: data.bestTimeOfDay || "",
        whatToBring: data.whatToBring || "",
        wheelchairAccess: data.wheelchairAccess || false,
        parkingAvailability: data.parkingAvailability || false,
        littleExplorerApproved: data.littleExplorerApproved || false,
        offersBookings: data.offersBookings || false,
        isActive: data.isActive,
        bookingItems: data.bookingItems || [],
        preOrderItems: data.preOrderItems || [],
      });
    } catch (error) {
      console.error("Failed to load service:", error);
      toast({
        title: "Error",
        description: "Failed to load service details",
        variant: "destructive",
      });
    } finally {
      setInitialLoading(false);
    }
  };

  const handleProvinceChange = (value: string) => {
    setFormData({ ...formData, province: value });
  };

  // --- Retail "Discount / Specials" list helpers -----------------------------
  type Special = { id: string; type: string; audience: string; enabled: boolean; line1: string; line2: string; imageUrl: string; threshold: number };
  const newSpecialId = () => {
    try { if (typeof crypto !== "undefined" && (crypto as any).randomUUID) return (crypto as any).randomUUID(); } catch { /* ignore */ }
    return "sp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  };
  const addSpecial = (type: string) =>
    setFormData((fd) => ({ ...fd, specials: [...fd.specials, { id: newSpecialId(), type, audience: "both", enabled: true, line1: "", line2: "", imageUrl: "", threshold: 10 }] }));
  const updateSpecial = (i: number, patch: Partial<Special>) =>
    setFormData((fd) => ({ ...fd, specials: fd.specials.map((sp, idx) => (idx === i ? { ...sp, ...patch } : sp)) }));
  const removeSpecial = (i: number) =>
    setFormData((fd) => ({ ...fd, specials: fd.specials.filter((_, idx) => idx !== i) }));
  // Drop blank rows (no first line) and blank the reward line for plain discounts.
  const cleanSpecials = (list: Special[]) =>
    list
      .filter((sp) => sp.line1.trim())
      .map((sp) => ({
        id: sp.id || newSpecialId(),
        type: sp.type === "stampcard" ? "stampcard" : "discount",
        audience: ["guest", "local", "both"].includes(sp.audience) ? sp.audience : "both",
        enabled: sp.enabled !== false,
        line1: sp.line1.trim(),
        line2: sp.type === "stampcard" ? sp.line2.trim() : "",
        imageUrl: sp.imageUrl || "",
        threshold: sp.type === "stampcard" ? (Number(sp.threshold) > 0 ? Number(sp.threshold) : 10) : 0,
      }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.province) {
      toast({ title: "Validation Error", description: "Province is required", variant: "destructive" });
      return;
    }
    if (!formData.area || !formData.area.trim()) {
      toast({ title: "Validation Error", description: "Area is required", variant: "destructive" });
      return;
    }
    if (showNpoPbo && !formData.npoNumber.trim()) {
      toast({ title: "Validation Error", description: "NPO Number is required", variant: "destructive" });
      return;
    }

    setLoading(true);

    try {
      const backend = getAuthenticatedBackend();
      if (serviceId) {
        await (backend as any)[kind].update({
          serviceId,
          editCode: editCode || undefined,
          name: formData.name,
          address: formData.address,
          accountingAddress: formData.accountingAddress,
          isNonProfit: formData.isNonProfit,
          latitude: formData.latitude ? parseFloat(formData.latitude) : null,
          worksFromClientAddress: formData.worksFromClientAddress,
          longitude: formData.longitude ? parseFloat(formData.longitude) : null,
          country: formData.country,
          province: formData.province,
          area: formData.area || undefined,
          postalCode: formData.postalCode,
          contactNumber: formData.contactNumber || undefined,
          npoNumber: formData.npoNumber || undefined,
          pboNumber: formData.pboNumber || undefined,
          serviceCategories: formData.serviceCategories,
          imageUrl: formData.imageUrl || undefined,
          imageUrls: formData.imageUrls || undefined,
          discountOffered: formData.discountOffered || undefined,
          discountCode: formData.discountCode || undefined,
          localDiscountOffered: formData.localDiscountOffered || undefined,
          localDiscountCode: formData.localDiscountCode || undefined,
          discountEnabled: formData.discountEnabled,
          localDiscountEnabled: formData.localDiscountEnabled,
          ...(kind === "retail" ? { specials: cleanSpecials(formData.specials), isShop: formData.isShop } : {}),
          description: formData.description || undefined,
          tradingHours: formData.tradingHours || undefined,
          publicHolidays: formData.publicHolidays || undefined,
          paymentCard: formData.paymentCard,
          paymentCash: formData.paymentCash,
          paymentMobile: formData.paymentMobile,
          paymentGaap: formData.paymentGaap,
          paymentSnapScan: formData.paymentSnapScan,
          paymentYoco: formData.paymentYoco,
          paymentZapper: formData.paymentZapper,
          paymentEft: formData.paymentEft,
          paymentIkhokha: formData.paymentIkhokha,
          paymentGpay: formData.paymentGpay,
          paymentSamsungpay: formData.paymentSamsungpay,
          paymentSassa: formData.paymentSassa,
          paymentApplepay: formData.paymentApplepay,
          socialsWebsite: formData.socialsWebsite,
          socialsFacebook: formData.socialsFacebook,
          socialsInstagram: formData.socialsInstagram,
          socialsTwitter: formData.socialsTwitter,
          socialsTiktok: formData.socialsTiktok,
          safetyInfo: formData.safetyInfo,
          ageRestrictions: formData.ageRestrictions,
          fitnessLevel: formData.fitnessLevel,
          bestTimeOfDay: formData.bestTimeOfDay,
          whatToBring: formData.whatToBring,
          wheelchairAccess: formData.wheelchairAccess,
          parkingAvailability: formData.parkingAvailability,
          littleExplorerApproved: formData.littleExplorerApproved,
          offersBookings: formData.offersBookings,
          isActive: formData.isActive,
          officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
          officialContactName: officialUse.officialContactName || undefined,
          officialContactNumber: officialUse.officialContactNumber || undefined,
          officialEmail: officialUse.officialEmail || undefined,
          officialRepCode: officialUse.officialRepCode || undefined,
          officialRepName: officialUse.officialRepName || undefined,
          companyRegNumber: officialUse.companyRegNumber || undefined,
          companyVatNumber: officialUse.companyVatNumber || undefined,
          guestType: "Both",
          accessLevel: (formData.offersBookings || formData.preOrderItems.length > 0) ? "Booking" : "Tier 2",
          bookingItems: formData.bookingItems,
          preOrderItems: formData.preOrderItems,
        });
        await saveCharity(kind, serviceData?.id, officialUse.charity || []);
        toast({
          title: "Success",
          description: "Business/Service updated successfully",
        });
      } else {
        const createdSvc: any = await (backend as any)[kind].create({
          name: formData.name,
          address: formData.address,
          accountingAddress: formData.accountingAddress,
          isNonProfit: formData.isNonProfit,
          latitude: formData.latitude ? parseFloat(formData.latitude) : undefined,
          worksFromClientAddress: formData.worksFromClientAddress,
          longitude: formData.longitude ? parseFloat(formData.longitude) : undefined,
          country: formData.country,
          province: formData.province,
          postalCode: formData.postalCode,
          contactNumber: formData.contactNumber || undefined,
          npoNumber: formData.npoNumber || undefined,
          pboNumber: formData.pboNumber || undefined,
          serviceCategories: formData.serviceCategories,
          imageUrl: formData.imageUrl || undefined,
          imageUrls: formData.imageUrls || undefined,
          discountOffered: formData.discountOffered || undefined,
          discountCode: formData.discountCode || undefined,
          localDiscountOffered: formData.localDiscountOffered || undefined,
          localDiscountCode: formData.localDiscountCode || undefined,
          discountEnabled: formData.discountEnabled,
          localDiscountEnabled: formData.localDiscountEnabled,
          ...(kind === "retail" ? { specials: cleanSpecials(formData.specials), isShop: formData.isShop } : {}),
          description: formData.description || undefined,
          tradingHours: formData.tradingHours || undefined,
          publicHolidays: formData.publicHolidays || undefined,
          paymentCard: formData.paymentCard,
          paymentCash: formData.paymentCash,
          paymentMobile: formData.paymentMobile,
          paymentGaap: formData.paymentGaap,
          paymentSnapScan: formData.paymentSnapScan,
          paymentYoco: formData.paymentYoco,
          paymentZapper: formData.paymentZapper,
          paymentEft: formData.paymentEft,
          paymentIkhokha: formData.paymentIkhokha,
          paymentGpay: formData.paymentGpay,
          paymentSamsungpay: formData.paymentSamsungpay,
          paymentSassa: formData.paymentSassa,
          paymentApplepay: formData.paymentApplepay,
          socialsWebsite: formData.socialsWebsite,
          socialsFacebook: formData.socialsFacebook,
          socialsInstagram: formData.socialsInstagram,
          socialsTwitter: formData.socialsTwitter,
          socialsTiktok: formData.socialsTiktok,
          safetyInfo: formData.safetyInfo,
          ageRestrictions: formData.ageRestrictions,
          fitnessLevel: formData.fitnessLevel,
          bestTimeOfDay: formData.bestTimeOfDay,
          whatToBring: formData.whatToBring,
          wheelchairAccess: formData.wheelchairAccess,
          parkingAvailability: formData.parkingAvailability,
          littleExplorerApproved: formData.littleExplorerApproved,
          offersBookings: formData.offersBookings,
          isActive: formData.isActive,
          officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
          officialContactName: officialUse.officialContactName || undefined,
          officialContactNumber: officialUse.officialContactNumber || undefined,
          officialEmail: officialUse.officialEmail || undefined,
          officialRepCode: officialUse.officialRepCode || undefined,
          officialRepName: officialUse.officialRepName || undefined,
          companyRegNumber: officialUse.companyRegNumber || undefined,
          companyVatNumber: officialUse.companyVatNumber || undefined,
          guestType: "Both",
          accessLevel: (formData.offersBookings || formData.preOrderItems.length > 0) ? "Booking" : "Tier 2",
          bookingItems: formData.bookingItems,
          preOrderItems: formData.preOrderItems,
        });
        await saveCharity(kind, createdSvc.id, officialUse.charity || []);
        toast({
          title: "Success",
          description: "Business/Service created successfully",
        });
      }
      onClose();
    } catch (error: any) {
      console.error("Save failed:", error);
      toast({
        title: "Error",
        description: error?.message || `Failed to ${serviceId ? "update" : "create"} service`,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const addSubcategory = (subcategory: ServiceCategory) => {
    if (!formData.serviceCategories.includes(subcategory)) {
      setFormData((prev) => ({
        ...prev,
        serviceCategories: [...prev.serviceCategories, subcategory],
      }));
    }
  };

  const removeSubcategory = (subcategory: ServiceCategory) => {
    setFormData((prev) => ({
      ...prev,
      serviceCategories: prev.serviceCategories.filter((c) => c !== subcategory),
    }));
  };

  if (initialLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Loading Business/Service...</CardTitle>
        </CardHeader>
        <CardContent className="flex justify-center items-center py-12">
          <div className="text-muted-foreground">Loading service details...</div>
        </CardContent>
      </Card>
    );
  }

  // Progressive disclosure by tier (mirrors the Rep Onboarding app). Required
  // identity/location fields + images stay in the Tier 1 baseline.
  const tierNum = /booking/i.test(officialUse.accessLevel || "") ? 2 : (parseInt((officialUse.accessLevel || "").replace(/[^0-9]/g, ""), 10) || 1);

  return (
    <Card>
      <CardHeader>
        {partnerEdit && (
          <div className="flex flex-col items-center gap-2 mb-2">
            <AppLogo src="/logo-dark.png" size={110} />
            <div className="text-lg font-bold text-center break-words">{formData.name || "Your Business"}</div>
          </div>
        )}
        <CardTitle>{partnerEdit ? "Edit Your Profile" : `${serviceId ? "Edit" : "Add"} ${kind === "nonprofit" ? "NPO / PBO" : kind === "retail" ? "Retail/Shops" : "Business/Service"}`}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {!partnerEdit && <OfficialUseSection data={officialUse} onChange={setOfficialUse} address={formData.accountingAddress} onAddressChange={(v) => setFormData({ ...formData, accountingAddress: v })} />}
          {kind === "retail" && (
            <div className="rounded-md border border-border p-3 space-y-2">
              <p className="text-sm font-semibold text-foreground">Billing type</p>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={!formData.isShop} onCheckedChange={() => setFormData((f) => ({ ...f, isShop: false }))} />
                <span className="text-sm">Retail <span className="text-muted-foreground">— R500/month</span></span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox checked={formData.isShop} onCheckedChange={() => setFormData((f) => ({ ...f, isShop: true }))} />
                <span className="text-sm">Shops <span className="text-muted-foreground">— R150/month</span></span>
              </label>
              <p className="text-xs text-muted-foreground">Pick one. A Custom Monthly Price, if set, overrides this.</p>
            </div>
          )}


          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="name">Business/Service Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contactNumber">Contact Number</Label>
              <Input
                id="contactNumber"
                value={formData.contactNumber}
                onChange={(e) => setFormData({ ...formData, contactNumber: e.target.value })}
              />
            </div>
          </div>

          {showNpoPbo && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="npoNumber">NPO Number *</Label>
                <Input
                  id="npoNumber"
                  required
                  value={formData.npoNumber}
                  onChange={(e) => setFormData({ ...formData, npoNumber: e.target.value })}
                  placeholder="e.g. 123-456 NPO"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pboNumber">PBO Number</Label>
                <Input
                  id="pboNumber"
                  value={formData.pboNumber}
                  onChange={(e) => setFormData({ ...formData, pboNumber: e.target.value })}
                  placeholder="e.g. 930012345"
                />
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="address">Business/Service Address</Label>
            <Input
              id="address"
              value={formData.address}
              onChange={(e) => setFormData({ ...formData, address: e.target.value })}
              placeholder="Street address"
            />
            <p className="text-xs text-muted-foreground">
              Shown on the Guest &amp; Local pages for a business premises. Hidden from Guests &amp; Locals when &quot;Do you work from different addresses?&quot; is ticked.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2 sm:col-span-2 rounded-md border p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="worksFromClientAddress"
                  checked={formData.worksFromClientAddress}
                  onCheckedChange={(c) => setFormData({ ...formData, worksFromClientAddress: c === true })}
                />
                <Label htmlFor="worksFromClientAddress" className="cursor-pointer">Do you work from different addresses?</Label>
              </div>
              <p className="text-xs text-muted-foreground">Tick if you travel to the client and have no fixed address. You'll still appear in every nearby/radius search even without coordinates.</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="latitude">Latitude</Label>
              <Input
                id="latitude"
                type="number"
                step="any"
                value={formData.latitude}
                onChange={(e) => setFormData({ ...formData, latitude: e.target.value })}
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
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <Button type="button" variant="outline" onClick={captureLocation} disabled={locating}>
                {locating ? "Getting your location…" : "📍 Use my current location"}
              </Button>
              <p className="text-xs text-muted-foreground">
                On site at the venue, tap this to fill the coordinates from your device's GPS. Allow location access when prompted; you can still edit them by hand.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="country">Country *</Label>
              <Input
                id="country"
                value={formData.country}
                onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                required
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
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="postalCode">Postal Code *</Label>
              <Input
                id="postalCode"
                value={formData.postalCode}
                onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                required
              />
            </div>
          </div>

          {showCategories && (
          <div className="space-y-3" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Business/Service Categories</Label>
            <div className="space-y-2">
              {CATEGORY_GROUPS.map((group) => {
                const selectedInGroup = formData.serviceCategories.filter((c) =>
                  group.subcategories.includes(c)
                );
                return (
                  <div key={group.label} className="border rounded-md p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{group.label}</span>
                      <Select
                        value=""
                        onValueChange={(val) => addSubcategory(val as ServiceCategory)}
                      >
                        <SelectTrigger className="w-56 h-8 text-xs">
                          <SelectValue placeholder="Add subcategory..." />
                        </SelectTrigger>
                        <SelectContent>
                          {group.subcategories
                            .filter((sub) => !formData.serviceCategories.includes(sub))
                            .map((sub) => (
                              <SelectItem key={sub} value={sub}>
                                {sub}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {selectedInGroup.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {selectedInGroup.map((cat) => (
                          <span
                            key={cat}
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-purple-50 text-purple-700 border border-purple-200 rounded text-xs"
                          >
                            {cat}
                            <button
                              type="button"
                              onClick={() => removeSubcategory(cat)}
                              className="hover:text-purple-900"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          )}

          <MultiImageUpload
            label="Business/Service Images"
            maxImages={imageLimitFor(formData.name)}
            images={formData.imageUrls}
            onChange={(urls) => setFormData({ ...formData, imageUrls: urls, imageUrl: urls[0] || "" })}
          />

          {showDiscounts && (
          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            {(officialUse.guestType === "Guest Only" || officialUse.guestType === "Both" || !officialUse.guestType) && (
              <div className="space-y-2 rounded-lg border p-4">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="discountEnabled"
                    checked={formData.discountEnabled}
                    onCheckedChange={(v) => setFormData({ ...formData, discountEnabled: v === true })}
                  />
                  <div>
                    <h4 className="font-semibold text-sm">Discount – Guest</h4>
                    <p className="text-xs text-muted-foreground">Tick to offer a discount on the Guest page.</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4" style={{ display: formData.discountEnabled ? undefined : "none" }}>
                  <div className="space-y-2">
                    <Label htmlFor="discountOffered">Discount Offered</Label>
                    <Input
                      id="discountOffered"
                      value={formData.discountOffered}
                      onChange={(e) => setFormData({ ...formData, discountOffered: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="discountCode">Discount Code</Label>
                    <Input
                      id="discountCode"
                      value={formData.discountCode}
                      onChange={(e) => setFormData({ ...formData, discountCode: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}

            {(officialUse.guestType === "Local" || officialUse.guestType === "Both") && (
              <div className="space-y-2 rounded-lg border p-4">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="localDiscountEnabled"
                    checked={formData.localDiscountEnabled}
                    onCheckedChange={(v) => setFormData({ ...formData, localDiscountEnabled: v === true })}
                  />
                  <div>
                    <h4 className="font-semibold text-sm">Discount – Local</h4>
                    <p className="text-xs text-muted-foreground">Tick to offer a discount on the Local page.</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4" style={{ display: formData.localDiscountEnabled ? undefined : "none" }}>
                  <div className="space-y-2">
                    <Label htmlFor="localDiscountOffered">Discount Offered</Label>
                    <Input
                      id="localDiscountOffered"
                      value={formData.localDiscountOffered}
                      onChange={(e) => setFormData({ ...formData, localDiscountOffered: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="localDiscountCode">Discount Code</Label>
                    <Input
                      id="localDiscountCode"
                      value={formData.localDiscountCode}
                      onChange={(e) => setFormData({ ...formData, localDiscountCode: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
          )}

          {showSpecials && (
          <div className="space-y-3" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <div>
              <h4 className="font-semibold text-sm">Discount / Specials</h4>
              <p className="text-xs text-muted-foreground">
                Add one or more Discounts or My Stamp Card specials. Tick &ldquo;Show on Guest/Local pages&rdquo; to
                publish one, and choose who sees it. A My Stamp Card special shows shoppers a &ldquo;Get Stamps&rdquo; button.
              </p>
            </div>
            {formData.specials.map((sp, i) => (
              <div key={i} className="space-y-2 rounded-lg border p-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">Type</Label>
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      value={sp.type}
                      onChange={(e) => updateSpecial(i, { type: e.target.value })}
                    >
                      <option value="discount">Discount</option>
                      <option value="stampcard">My Stamp Card</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Shown to</Label>
                    <select
                      className="h-9 rounded-md border bg-background px-2 text-sm"
                      value={sp.audience}
                      onChange={(e) => updateSpecial(i, { audience: e.target.value })}
                    >
                      <option value="both">Guests &amp; Locals</option>
                      <option value="guest">Guests only</option>
                      <option value="local">Locals only</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 text-sm pb-2">
                    <Checkbox checked={sp.enabled} onCheckedChange={(v) => updateSpecial(i, { enabled: v === true })} />
                    Show on Guest/Local pages
                  </label>
                  <Button type="button" variant="ghost" size="sm" className="ml-auto text-destructive" onClick={() => removeSpecial(i)}>
                    <X className="h-4 w-4" /> Remove
                  </Button>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Product image (optional) — shown to shoppers so they pick the right product</Label>
                  <ImageUpload
                    label=""
                    imageUrl={sp.imageUrl || ""}
                    onImageUploaded={(url) => updateSpecial(i, { imageUrl: url })}
                    maxSizeMB={5}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{sp.type === "stampcard" ? "How a stamp is earned" : "The discount / special"}</Label>
                  <Input
                    value={sp.line1}
                    onChange={(e) => updateSpecial(i, { line1: e.target.value })}
                    placeholder={sp.type === "stampcard"
                      ? "e.g. For every 1 litre of milk bought you get 1 stamp on your My Stamp Card."
                      : "e.g. 10% off all fresh produce on Mondays."}
                  />
                </div>
                {sp.type === "stampcard" && (
                  <>
                    <div className="space-y-1">
                      <Label className="text-xs">The reward</Label>
                      <Input
                        value={sp.line2}
                        onChange={(e) => updateSpecial(i, { line2: e.target.value })}
                        placeholder="e.g. After 10 stamps, you can redeem a FREE coffee at Vida e Caffè."
                      />
                    </div>
                    <div className="space-y-1 max-w-[220px]">
                      <Label className="text-xs">Stamps needed for the reward</Label>
                      <Input
                        type="number"
                        min={1}
                        max={50}
                        value={sp.threshold}
                        onChange={(e) => updateSpecial(i, { threshold: parseInt(e.target.value || "0", 10) })}
                      />
                      <p className="text-xs text-muted-foreground">How many stamps the shopper collects before they get this reward.</p>
                    </div>
                  </>
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => addSpecial("discount")}>+ Add Discount</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => addSpecial("stampcard")}>+ Add My Stamp Card</Button>
            </div>
          </div>
          )}

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={3}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tradingHours">Trading Hours</Label>
            <Textarea
              id="tradingHours"
              value={formData.tradingHours}
              onChange={(e) => setFormData({ ...formData, tradingHours: e.target.value })}
              rows={3}
              placeholder="e.g. Mon–Fri 08:00–17:00, Sat 09:00–13:00, Sun closed"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="publicHolidays">Public Holidays</Label>
            <Textarea
              id="publicHolidays"
              value={formData.publicHolidays}
              onChange={(e) => setFormData({ ...formData, publicHolidays: e.target.value })}
              rows={2}
              placeholder="e.g. Closed on public holidays, or 09:00–13:00"
            />
          </div>

          {showExperience && (
          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Experience Info</Label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="safetyInfo">Safety Info</Label>
                <Input
                  id="safetyInfo"
                  value={formData.safetyInfo}
                  onChange={(e) => setFormData({ ...formData, safetyInfo: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ageRestrictions">Age Restrictions</Label>
                <Input
                  id="ageRestrictions"
                  value={formData.ageRestrictions}
                  onChange={(e) => setFormData({ ...formData, ageRestrictions: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="fitnessLevel">Fitness Level</Label>
                <Input
                  id="fitnessLevel"
                  value={formData.fitnessLevel}
                  onChange={(e) => setFormData({ ...formData, fitnessLevel: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bestTimeOfDay">Best Time of Day</Label>
                <Input
                  id="bestTimeOfDay"
                  value={formData.bestTimeOfDay}
                  onChange={(e) => setFormData({ ...formData, bestTimeOfDay: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="whatToBring">What to Bring</Label>
                <Input
                  id="whatToBring"
                  value={formData.whatToBring}
                  onChange={(e) => setFormData({ ...formData, whatToBring: e.target.value })}
                />
              </div>
            </div>
          </div>
          )}

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Payment Options</Label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentCard"
                  checked={formData.paymentCard}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentCard: checked })}
                />
                <Label htmlFor="paymentCard">Card</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentCash"
                  checked={formData.paymentCash}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentCash: checked })}
                />
                <Label htmlFor="paymentCash">Cash</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentMobile"
                  checked={formData.paymentMobile}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentMobile: checked })}
                />
                <Label htmlFor="paymentMobile">Mobile Tap</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentGaap"
                  checked={formData.paymentGaap}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentGaap: checked })}
                />
                <Label htmlFor="paymentGaap">Gaap</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentSnapScan"
                  checked={formData.paymentSnapScan}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentSnapScan: checked })}
                />
                <Label htmlFor="paymentSnapScan">Snap Scan</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentYoco"
                  checked={formData.paymentYoco}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentYoco: checked })}
                />
                <Label htmlFor="paymentYoco">Yoco</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentZapper"
                  checked={formData.paymentZapper}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentZapper: checked })}
                />
                <Label htmlFor="paymentZapper">Zapper</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentEft"
                  checked={formData.paymentEft}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentEft: checked })}
                />
                <Label htmlFor="paymentEft">EFT</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentIkhokha"
                  checked={formData.paymentIkhokha}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentIkhokha: checked })}
                />
                <Label htmlFor="paymentIkhokha">iKhokha</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentGpay"
                  checked={formData.paymentGpay}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentGpay: checked })}
                />
                <Label htmlFor="paymentGpay">G Pay</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentSamsungpay"
                  checked={formData.paymentSamsungpay}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentSamsungpay: checked })}
                />
                <Label htmlFor="paymentSamsungpay">Samsung Pay</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentSassa"
                  checked={formData.paymentSassa}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentSassa: checked })}
                />
                <Label htmlFor="paymentSassa">SASSA</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="paymentApplepay"
                  checked={formData.paymentApplepay}
                  onCheckedChange={(checked) => setFormData({ ...formData, paymentApplepay: checked })}
                />
                <Label htmlFor="paymentApplepay">Apple Pay</Label>
              </div>
            </div>
          </div>

          <div className="space-y-4" style={{ display: tierNum >= 1 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Accessibility</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
              {showBookings && (
              <div className="flex items-center space-x-2">
                <Switch
                  id="offersBookings"
                  checked={formData.offersBookings}
                  onCheckedChange={(checked) => setFormData({ ...formData, offersBookings: checked })}
                />
                <Label htmlFor="offersBookings">Bookable Items</Label>
              </div>
              )}
            </div>
          </div>

          {showBookings && (
          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Bookable Items</Label>
            <p className="text-sm text-muted-foreground">
              Products or services a guest can select when booking (name, price in Rand, duration in minutes).
            </p>
            {formData.bookingItems.map((item, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr_auto] gap-2 items-end">
                <div className="space-y-1">
                  <Label className="text-xs">Item</Label>
                  <Input value={item.name}
                    onChange={(e) => setFormData({ ...formData, bookingItems: formData.bookingItems.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)) })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Price (R)</Label>
                  <Input type="number" step="any" value={item.price}
                    onChange={(e) => setFormData({ ...formData, bookingItems: formData.bookingItems.map((r, idx) => (idx === i ? { ...r, price: parseFloat(e.target.value) || 0 } : r)) })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Duration (min)</Label>
                  <Input type="number" step="1" value={item.duration}
                    onChange={(e) => setFormData({ ...formData, bookingItems: formData.bookingItems.map((r, idx) => (idx === i ? { ...r, duration: parseInt(e.target.value) || 0 } : r)) })} />
                </div>
                <Button type="button" variant="outline"
                  onClick={() => setFormData({ ...formData, bookingItems: formData.bookingItems.filter((_, idx) => idx !== i) })}>
                  Remove
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline"
              onClick={() => setFormData({ ...formData, bookingItems: [...formData.bookingItems, { name: "", price: 0, duration: 0 }] })}>
              + Add Item
            </Button>
          </div>
          )}

          {showPreOrders && (
          <div className="space-y-4">
            <Label className="text-base font-semibold">Pre-Order Items</Label>
            <p className="text-sm text-muted-foreground">
              Items a guest can pre-order ahead (name, price in Rand, lead time in minutes). Adding any item enables pre-orders on this profile.
            </p>
            {formData.preOrderItems.map((item, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr_auto] gap-2 items-end">
                <div className="space-y-1">
                  <Label className="text-xs">Item</Label>
                  <Input value={item.name}
                    onChange={(e) => setFormData({ ...formData, preOrderItems: formData.preOrderItems.map((r, idx) => (idx === i ? { ...r, name: e.target.value } : r)) })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Price (R)</Label>
                  <Input type="number" step="any" value={item.price}
                    onChange={(e) => setFormData({ ...formData, preOrderItems: formData.preOrderItems.map((r, idx) => (idx === i ? { ...r, price: parseFloat(e.target.value) || 0 } : r)) })} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Lead time (min)</Label>
                  <Input type="number" step="1" value={item.leadTimeMinutes}
                    onChange={(e) => setFormData({ ...formData, preOrderItems: formData.preOrderItems.map((r, idx) => (idx === i ? { ...r, leadTimeMinutes: parseInt(e.target.value) || 0 } : r)) })} />
                </div>
                <Button type="button" variant="outline"
                  onClick={() => setFormData({ ...formData, preOrderItems: formData.preOrderItems.filter((_, idx) => idx !== i) })}>
                  Remove
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline"
              onClick={() => setFormData({ ...formData, preOrderItems: [...formData.preOrderItems, { name: "", price: 0, leadTimeMinutes: 0 }] })}>
              + Add Pre-Order Item
            </Button>
          </div>
          )}

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Social Media</Label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="socialsWebsite">Website</Label>
                <Input
                  id="socialsWebsite"
                  type="text"
                  value={formData.socialsWebsite}
                  onChange={(e) => setFormData({ ...formData, socialsWebsite: e.target.value })}
                  placeholder="https://example.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="socialsFacebook">Facebook</Label>
                <Input
                  id="socialsFacebook"
                  type="text"
                  value={formData.socialsFacebook}
                  onChange={(e) => setFormData({ ...formData, socialsFacebook: e.target.value })}
                  placeholder="https://facebook.com/yourpage"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="socialsInstagram">Instagram</Label>
                <Input
                  id="socialsInstagram"
                  type="text"
                  value={formData.socialsInstagram}
                  onChange={(e) => setFormData({ ...formData, socialsInstagram: e.target.value })}
                  placeholder="https://instagram.com/yourpage"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="socialsTwitter">X (Twitter)</Label>
                <Input
                  id="socialsTwitter"
                  type="text"
                  value={formData.socialsTwitter}
                  onChange={(e) => setFormData({ ...formData, socialsTwitter: e.target.value })}
                  placeholder="https://x.com/yourpage"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="socialsTiktok">TikTok</Label>
                <Input
                  id="socialsTiktok"
                  type="text"
                  value={formData.socialsTiktok}
                  onChange={(e) => setFormData({ ...formData, socialsTiktok: e.target.value })}
                  placeholder="https://tiktok.com/@yourpage"
                />
              </div>
            </div>
          </div>

          {!partnerEdit && serviceData && (
            <ProfileReferenceCodeDisplay
              entityType={kind}
              entityId={serviceData.id}
              entityStringId={serviceData.serviceId}
              currentCode={serviceData.profileReferenceCode}
            />
          )}

          {!partnerEdit && serviceData && kind !== "nonprofit" && (
            <MonthlyPriceEditor entityType={kind} entityId={serviceData.id} />
          )}

          <div className="flex flex-col gap-4">
            <div className="flex items-center space-x-2" style={{ display: tierNum >= 1 ? undefined : "none" }}>
              <Switch
                id="littleExplorerApproved"
                checked={formData.littleExplorerApproved}
                onCheckedChange={(checked) => setFormData({ ...formData, littleExplorerApproved: checked })}
              />
              <Label htmlFor="littleExplorerApproved">Child Friendly</Label>
            </div>
            {!partnerEdit && (
              <div className="flex items-center space-x-2">
                <Switch
                  id="isActive"
                  checked={formData.isActive}
                  onCheckedChange={(checked) => setFormData({ ...formData, isActive: checked })}
                />
                <Label htmlFor="isActive">Active</Label>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving..." : serviceId ? "Update" : "Create"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
