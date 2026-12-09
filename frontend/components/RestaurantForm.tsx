import { useState, useEffect } from "react";
import AppLogo from "./AppLogo";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ProfileReferenceCodeDisplay from "./ProfileReferenceCodeDisplay";
import MultiImageUpload from "./MultiImageUpload";
import MultiPdfUpload from "./MultiPdfUpload";
import OfficialUseSection, { type OfficialUseData } from "./OfficialUseSection";
import MonthlyPriceEditor from "./MonthlyPriceEditor";
import { loadCharity, saveCharity } from "../lib/charity";
import { getAuthenticatedBackend } from "../lib/backend";
import { imageLimitFor } from "../lib/features";
import { getCurrentPosition } from "../lib/geolocation";
import type { Restaurant } from "~backend/restaurant/types";
import { useToast } from "@/components/ui/use-toast";
import { SA_PROVINCES } from "../lib/saRegions";

interface RestaurantFormProps {
  restaurantId: number | null;
  onClose: () => void;
  // When true, this form is being used by a partner (via the edit code), not an
  // admin: admin-only sections (Official Use, access/edit codes, Active toggle)
  // are hidden and their existing values pass through the save untouched.
  partnerEdit?: boolean;
  editCode?: string;
}

const CUISINE_TYPES = [
  "Abalone",
  "African",
  "American",
  "Asian",
  "BBQ",
  "Bobotie",
  "Breakfast",
  "Bunny Chow",
  "Burgers",
  "Cafe",
  "Chinese",
  "Crayfish",
  "Curry",
  "Dagwood",
  "Deli",
  "Fast Food",
  "Fine Dining",
  "French",
  "Gatsby",
  "Greek",
  "Indian",
  "Irish",
  "Italian",
  "Jaffels",
  "Japanese",
  "Mediterranean",
  "Mexican",
  "Middle Eastern",
  "Pasta",
  "Pizza",
  "Prawns",
  "Ribs",
  "Seafood",
  "Spanish",
  "Steaks",
  "Sushi",
  "Thai",
  "Vegan",
  "Vegetarian",
  "Vetkoek",
];

const RESTAURANT_TYPES = ["Food Truck", "Home Meals", "Take Away", "Delivery", "Pop Up", "Restaurant"];
const DRINKS = ["Beer", "Cocktails", "Coffee", "Distilled Spirits", "Liqueurs", "Soft Drinks", "Wine"];
const ATMOSPHERE_OPTIONS = ["Family-friendly", "Romantic", "Trendy / Modern", "Quiet", "Lively", "Outdoor Seating", "Sea View", "Mountain View", "Rooftop", "Garden"];
const RESTAURANT_FEATURES = ["Walk-ins Welcome", "Live Music", "Free Wi-Fi", "Sports Bar", "Ladies Bar"];
const DIETARY_OPTIONS = ["Gluten Free", "Halaal", "Kosher", "Nut Free", "Signature Dish", "Chef Recommendation"];
const DEFAULT_TABLE_ITEMS: { name: string; price: number; duration: number }[] = [
  ["Table for 1", 10], ["Table for 2", 20], ["Table for 4", 40], ["Table for 6", 60],
  ["Table for 8", 80], ["Table for 10", 100], ["Table for 12", 120], ["Table for 14", 140],
  ["Table for 16", 160], ["Table for 20", 200], ["Table for 20+", 250],
].map(([name, price]) => ({ name: name as string, price: price as number, duration: 0 }));

export default function RestaurantForm({ restaurantId, onClose, partnerEdit = false, editCode }: RestaurantFormProps) {
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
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
    latitude: "" as string | number,
    longitude: "" as string | number,
    country: "South Africa",
    province: "",
    area: "",
    postalCode: "",
    contactNumber: "",
    cuisineTypes: [] as string[],
    restaurantType: [] as string[],
    billingType: "Takeaway",
    atmosphere: [] as string[],
    features: [] as string[],
    dietaryOptions: [] as string[],
    chefRecommendation: "",
    offersBookings: false,
    worksFromClientAddress: false,
    menuLink: "",
    imageUrl: "",
    imageUrls: [] as string[],
    menuPdfUrls: [] as string[],
    discountOffered: "",
    discountCode: "",
    localDiscountOffered: "",
    localDiscountCode: "",
    discountEnabled: false,
    localDiscountEnabled: false,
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
    wheelchairAccess: false,
    parkingAvailability: false,
    serviceDineIn: false,
    serviceTakeaway: false,
    serviceDelivery: false,
    deliveryPrice: "",
    wifiNetwork: "",
    wifiPassword: "",
    bookingsEmail: "",
    bookingsContactNumber: "",
    socialsWebsite: "",
    socialsInstagram: "",
    socialsTwitter: "",
    socialsFacebook: "",
    socialsTiktok: "",
    littleExplorerApproved: false,
    isActive: false,
    bookingItems: [] as { name: string; price: number; duration: number }[],
    preOrderItems: [] as { name: string; description: string; price: number; leadTimeMinutes: number }[],
  });

  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(false);
  const [offersPreOrders, setOffersPreOrders] = useState(false);
  const [locating, setLocating] = useState(false);
  const { toast } = useToast();

  const captureLocation = async () => {
    setLocating(true);
    try {
      const pos = await getCurrentPosition();
      setFormData((f) => ({
        ...f,
        latitude: pos.latitude.toFixed(6),
        longitude: pos.longitude.toFixed(6),
      }));
      toast({ title: "Location captured", description: "Latitude and longitude filled from your device." });
    } catch (e: any) {
      toast({
        title: "Could not get location",
        description: e?.message || "Allow location access and try again, or enter the coordinates manually.",
        variant: "destructive",
      });
    } finally {
      setLocating(false);
    }
  };

  useEffect(() => {
    if (restaurantId) {
      loadRestaurant();
    }
  }, [restaurantId]);

  const loadRestaurant = async () => {
    if (!restaurantId) return;
    setInitialLoading(true);
    try {
      console.log("[RestaurantForm] Loading restaurant with ID:", restaurantId);
      const backend = getAuthenticatedBackend();
      const data = await backend.restaurant.get({ id: restaurantId });
      console.log("[RestaurantForm] Received restaurant data:", data);
      setRestaurant(data);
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
      loadCharity("restaurant", restaurantId).then((cats) =>
        setOfficialUse((o) => ({ ...o, charity: cats })),
      );

      setFormData({
        name: data.name,
        address: data.address,
        accountingAddress: data.accountingAddress || "",
        latitude: data.latitude ?? "",
        longitude: data.longitude ?? "",
        country: data.country,
        province: data.province,
        area: data.area || "",
        postalCode: data.postalCode,
        contactNumber: data.contactNumber || "",
        cuisineTypes: data.cuisineTypes,
        restaurantType: data.restaurantType || [],
        billingType: data.billingType || "Takeaway",
        atmosphere: data.atmosphere || [],
        features: data.features || [],
        dietaryOptions: data.dietaryOptions || [],
        chefRecommendation: data.chefRecommendation || "",
        offersBookings: data.offersBookings ?? false,
        worksFromClientAddress: data.worksFromClientAddress ?? false,
        menuLink: data.menuLink || "",
        imageUrl: data.imageUrl || "",
        // Fall back to the single main image when the gallery array is empty, so
        // the editor shows an existing image (e.g. a listing moved between tabs)
        // instead of reading as 0 images while the public card still displays it.
        imageUrls: (data.imageUrls && data.imageUrls.length) ? data.imageUrls : (data.imageUrl ? [data.imageUrl] : []),
        menuPdfUrls: data.menuPdfUrls || [],
        discountOffered: data.discountOffered || "",
        discountCode: data.discountCode || "",
        localDiscountOffered: data.localDiscountOffered || "",
        localDiscountCode: data.localDiscountCode || "",
        discountEnabled: data.discountEnabled ?? Boolean(data.discountOffered),
        localDiscountEnabled: data.localDiscountEnabled ?? Boolean(data.localDiscountOffered),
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
        wheelchairAccess: data.wheelchairAccess || false,
        parkingAvailability: data.parkingAvailability || false,
        serviceDineIn: data.serviceDineIn || false,
        serviceTakeaway: data.serviceTakeaway || false,
        serviceDelivery: data.serviceDelivery || false,
        deliveryPrice: (data as any).deliveryPrice || "",
        wifiNetwork: data.wifiNetwork || "",
        wifiPassword: data.wifiPassword || "",
        bookingsEmail: data.bookingsEmail || "",
        bookingsContactNumber: data.bookingsContactNumber || "",
        socialsWebsite: data.socialsWebsite || "",
        socialsInstagram: data.socialsInstagram || "",
        socialsTwitter: data.socialsTwitter || "",
        socialsFacebook: data.socialsFacebook || "",
        socialsTiktok: data.socialsTiktok || "",
        littleExplorerApproved: data.littleExplorerApproved,
        isActive: data.isActive,
        bookingItems: data.bookingItems || [],
        preOrderItems: data.preOrderItems || [],
      });
      setOffersPreOrders((data.preOrderItems || []).length > 0);
      console.log("[RestaurantForm] Form data populated:", {
        name: data.name,
        cuisineTypes: data.cuisineTypes,
        province: data.province
      });
    } catch (error) {
      console.error("[RestaurantForm] Failed to load restaurant:", error);
      toast({
        title: "Error",
        description: "Failed to load restaurant details",
        variant: "destructive",
      });
    } finally {
      setInitialLoading(false);
    }
  };

  const handleProvinceChange = (value: string) => {
    setFormData({ ...formData, province: value });
  };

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

    setLoading(true);

    try {
      const backend = getAuthenticatedBackend();
      if (restaurantId) {
        await backend.restaurant.update({
          id: restaurantId,
          editCode: editCode || undefined,
          ...formData,
          latitude: formData.latitude ? parseFloat(String(formData.latitude)) : null,
          longitude: formData.longitude ? parseFloat(String(formData.longitude)) : null,
          imageUrl: formData.imageUrl || undefined,
          imageUrls: formData.imageUrls || undefined,
          area: formData.area || undefined,
          officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
          officialContactName: officialUse.officialContactName || undefined,
          officialContactNumber: officialUse.officialContactNumber || undefined,
          officialEmail: officialUse.officialEmail || undefined,
          officialRepCode: officialUse.officialRepCode || undefined,
          officialRepName: officialUse.officialRepName || undefined,
          companyRegNumber: officialUse.companyRegNumber || undefined,
          companyVatNumber: officialUse.companyVatNumber || undefined,
          guestType: "Both",
          accessLevel: (formData.offersBookings || offersPreOrders) ? "Booking" : "Tier 2",
        });
        await saveCharity("restaurant", restaurantId, officialUse.charity || []);
        toast({
          title: "Success",
          description: "Restaurant/Takeaway updated successfully",
        });
      } else {
        const createdRest: any = await backend.restaurant.create({
          ...formData,
          latitude: formData.latitude ? parseFloat(String(formData.latitude)) : undefined,
          longitude: formData.longitude ? parseFloat(String(formData.longitude)) : undefined,
          imageUrl: formData.imageUrl || undefined,
          imageUrls: formData.imageUrls || undefined,
          officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
          officialContactName: officialUse.officialContactName || undefined,
          officialContactNumber: officialUse.officialContactNumber || undefined,
          officialEmail: officialUse.officialEmail || undefined,
          officialRepCode: officialUse.officialRepCode || undefined,
          officialRepName: officialUse.officialRepName || undefined,
          companyRegNumber: officialUse.companyRegNumber || undefined,
          companyVatNumber: officialUse.companyVatNumber || undefined,
          guestType: "Both",
          accessLevel: (formData.offersBookings || offersPreOrders) ? "Booking" : "Tier 2",
        });
        await saveCharity("restaurant", createdRest.id, officialUse.charity || []);
        toast({
          title: "Success",
          description: "Restaurant/Takeaway created successfully",
        });
      }
      onClose();
    } catch (error: any) {
      console.error("Failed to save restaurant:", error);
      toast({
        title: "Error",
        description: error?.message || "Failed to save restaurant",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const toggleCuisineType = (cuisine: string) => {
    setFormData({
      ...formData,
      cuisineTypes: formData.cuisineTypes.includes(cuisine)
        ? formData.cuisineTypes.filter((c) => c !== cuisine)
        : [...formData.cuisineTypes, cuisine],
    });
  };

  const toggleRestaurantType = (t: string) => {
    setFormData({
      ...formData,
      restaurantType: formData.restaurantType.includes(t)
        ? formData.restaurantType.filter((x) => x !== t)
        : [...formData.restaurantType, t],
    });
  };

  if (initialLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Loading Restaurant/Takeaway...</CardTitle>
        </CardHeader>
        <CardContent className="flex justify-center items-center py-12">
          <div className="text-muted-foreground">Loading restaurant details...</div>
        </CardContent>
      </Card>
    );
  }

  // Progressive disclosure by tier (mirrors the Rep Onboarding app): Access
  // Level "Tier N" -> N; unset defaults to 1 so only the baseline shows until a
  // tier is chosen. Required identity/location fields + images stay in Tier 1.
  const tierNum = /booking/i.test(officialUse.accessLevel || "") ? 2 : (parseInt((officialUse.accessLevel || "").replace(/[^0-9]/g, ""), 10) || 1);

  return (
    <Card>
      <CardHeader>
        {partnerEdit && (
          <div className="flex flex-col items-center gap-2 mb-2">
            <AppLogo src="/logo-dark.png" size={110} />
            <div className="text-lg font-bold text-center break-words">{formData.name || "Your Profile"}</div>
          </div>
        )}
        <CardTitle>{partnerEdit ? "Edit Your Profile" : `${restaurantId ? "Edit" : "Add"} Restaurant/Takeaway`}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          {!partnerEdit && <OfficialUseSection data={officialUse} onChange={setOfficialUse} address={formData.accountingAddress} onAddressChange={(v) => setFormData({ ...formData, accountingAddress: v })} />}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label htmlFor="name">Restaurant/Takeaway Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="address">Restaurant/Takeaway Address</Label>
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

            <div className="space-y-2 md:col-span-2 rounded-md border p-3">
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

            <div className="space-y-1 md:col-span-2">
              <Button type="button" variant="outline" onClick={captureLocation} disabled={locating}>
                {locating ? "Getting your location…" : "📍 Use my current location"}
              </Button>
              <p className="text-xs text-muted-foreground">
                On site at the venue, tap this to fill the coordinates from your device's GPS. Allow location access when prompted; you can still edit them by hand.
              </p>
            </div>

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

            <div className="space-y-2">
              <Label htmlFor="contactNumber">Contact Number</Label>
              <Input
                id="contactNumber"
                value={formData.contactNumber}
                onChange={(e) => setFormData({ ...formData, contactNumber: e.target.value })}
              />
            </div>
          </div>

          <MultiImageUpload
            label="Restaurant/Takeaway Images"
            maxImages={imageLimitFor(formData.name)}
            images={formData.imageUrls}
            onChange={(urls) => setFormData({ ...formData, imageUrls: urls, imageUrl: urls[0] || "" })}
          />

          {tierNum >= 2 && (
            <MultiPdfUpload
              label="Menu PDF(s) or Images"
              pdfs={formData.menuPdfUrls}
              onChange={(urls) => setFormData({ ...formData, menuPdfUrls: urls })}
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <div className="space-y-2">
              <Label htmlFor="menuLink">Menu Link</Label>
              <Input
                id="menuLink"
                type="text"
                value={formData.menuLink}
                onChange={(e) => setFormData({ ...formData, menuLink: e.target.value })}
              />
            </div>
          </div>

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
                      placeholder="e.g., 10% off"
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
                      placeholder="e.g., 15% off"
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

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Cuisine Types</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {CUISINE_TYPES.map((cuisine) => (
                <div key={cuisine} className="flex items-center space-x-2">
                  <Checkbox
                    id={cuisine}
                    checked={formData.cuisineTypes.includes(cuisine)}
                    onCheckedChange={() => toggleCuisineType(cuisine)}
                  />
                  <Label htmlFor={cuisine} className="cursor-pointer font-normal">
                    {cuisine}
                  </Label>
                </div>
              ))}
            </div>
            <Label className="mt-4 block">Drinks</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {DRINKS.map((drink) => (
                <div key={drink} className="flex items-center space-x-2">
                  <Checkbox
                    id={drink}
                    checked={formData.cuisineTypes.includes(drink)}
                    onCheckedChange={() => toggleCuisineType(drink)}
                  />
                  <Label htmlFor={drink} className="cursor-pointer font-normal">
                    {drink}
                  </Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Billing Type</Label>
            <p className="text-xs text-muted-foreground">Determines the monthly fee. A partner is billed as one or the other.</p>
            <div className="flex flex-wrap gap-4">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="billing-restaurant"
                  checked={formData.billingType === "Restaurant"}
                  onCheckedChange={() => setFormData({ ...formData, billingType: "Restaurant" })}
                />
                <Label htmlFor="billing-restaurant" className="cursor-pointer font-normal">Restaurant — R300/month</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="billing-takeaway"
                  checked={formData.billingType === "Takeaway"}
                  onCheckedChange={() => setFormData({ ...formData, billingType: "Takeaway" })}
                />
                <Label htmlFor="billing-takeaway" className="cursor-pointer font-normal">Takeaway — R150/month</Label>
              </div>
            </div>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Restaurant/Takeaway Type</Label>
            <p className="text-xs text-muted-foreground">What this partner offers — shown to Locals &amp; Guests. Does not affect billing.</p>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {RESTAURANT_TYPES.map((rt) => (
                <div key={rt} className="flex items-center space-x-2">
                  <Checkbox
                    id={`rtype-${rt}`}
                    checked={formData.restaurantType.includes(rt)}
                    onCheckedChange={() => toggleRestaurantType(rt)}
                  />
                  <Label htmlFor={`rtype-${rt}`} className="cursor-pointer font-normal">
                    {rt}
                  </Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Atmosphere / Vibe</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {ATMOSPHERE_OPTIONS.map((a) => (
                <div key={a} className="flex items-center space-x-2">
                  <Checkbox id={`atm-${a}`} checked={formData.atmosphere.includes(a)}
                    onCheckedChange={() => setFormData({ ...formData, atmosphere: formData.atmosphere.includes(a) ? formData.atmosphere.filter((x) => x !== a) : [...formData.atmosphere, a] })} />
                  <Label htmlFor={`atm-${a}`} className="cursor-pointer font-normal">{a}</Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Features</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {RESTAURANT_FEATURES.map((f) => (
                <div key={f} className="flex items-center space-x-2">
                  <Checkbox id={`feat-${f}`} checked={formData.features.includes(f)}
                    onCheckedChange={() => setFormData({ ...formData, features: formData.features.includes(f) ? formData.features.filter((x) => x !== f) : [...formData.features, f] })} />
                  <Label htmlFor={`feat-${f}`} className="cursor-pointer font-normal">{f}</Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label>Dietary Options</Label>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {DIETARY_OPTIONS.map((d) => (
                <div key={d} className="flex items-center space-x-2">
                  <Checkbox id={`diet-${d}`} checked={formData.dietaryOptions.includes(d)}
                    onCheckedChange={() => setFormData({ ...formData, dietaryOptions: formData.dietaryOptions.includes(d) ? formData.dietaryOptions.filter((x) => x !== d) : [...formData.dietaryOptions, d] })} />
                  <Label htmlFor={`diet-${d}`} className="cursor-pointer font-normal">{d}</Label>
                </div>
              ))}
            </div>
            {formData.dietaryOptions.includes("Chef Recommendation") && (
              <div className="space-y-1 pt-1">
                <Label htmlFor="chefRecommendation">Chef Recommendation</Label>
                <Textarea
                  id="chefRecommendation"
                  value={formData.chefRecommendation}
                  onChange={(e) => setFormData({ ...formData, chefRecommendation: e.target.value })}
                  placeholder="e.g. Chef's signature lamb shank, slow-cooked for 6 hours — served with rosemary mash."
                  rows={2}
                />
              </div>
            )}
          </div>

          <div className="flex items-center space-x-2">
            <Checkbox
              id="offersBookings"
              checked={formData.offersBookings}
              onCheckedChange={(checked) => setFormData({ ...formData, offersBookings: !!checked })}
            />
            <Label htmlFor="offersBookings" className="cursor-pointer">Bookable Items</Label>
          </div>

          <div className="space-y-2" style={{ display: tierNum >= 1 ? undefined : "none" }}>
            <Label htmlFor="description">Description</Label>
            <Textarea
              id="description"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              rows={4}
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

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Payment Options</Label>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Service Options</Label>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex items-center space-x-2">
                <Switch
                  id="serviceDineIn"
                  checked={formData.serviceDineIn}
                  onCheckedChange={(checked) => setFormData({ ...formData, serviceDineIn: checked })}
                />
                <Label htmlFor="serviceDineIn">Dine-in</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="serviceTakeaway"
                  checked={formData.serviceTakeaway}
                  onCheckedChange={(checked) => setFormData({ ...formData, serviceTakeaway: checked })}
                />
                <Label htmlFor="serviceTakeaway">Takeaway</Label>
              </div>
              <div className="flex items-center space-x-2">
                <Switch
                  id="serviceDelivery"
                  checked={formData.serviceDelivery}
                  onCheckedChange={(checked) => setFormData({ ...formData, serviceDelivery: checked })}
                />
                <Label htmlFor="serviceDelivery">Delivery</Label>
              </div>
            </div>
            {formData.serviceDelivery && (
              <div className="space-y-2">
                <Label htmlFor="deliveryPrice">Delivery Price</Label>
                <Input
                  id="deliveryPrice"
                  value={formData.deliveryPrice}
                  onChange={(e) => setFormData({ ...formData, deliveryPrice: e.target.value })}
                  placeholder='e.g. "R35", "Free over R150" or "R10/km"'
                />
                <p className="text-sm text-muted-foreground">Shown to Guests and Locals under Service Options when Delivery is on.</p>
              </div>
            )}
          </div>

          <div className="space-y-4" style={{ display: tierNum >= 1 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Accessibility</Label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <div className="space-y-2">
              <Label htmlFor="wifiNetwork">WiFi Network</Label>
              <Input
                id="wifiNetwork"
                value={formData.wifiNetwork}
                onChange={(e) => setFormData({ ...formData, wifiNetwork: e.target.value })}
                placeholder="WiFi network name (SSID)"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="wifiPassword">WiFi Password</Label>
              <Input
                id="wifiPassword"
                value={formData.wifiPassword}
                onChange={(e) => setFormData({ ...formData, wifiPassword: e.target.value })}
                placeholder="WiFi password"
                type="text"
              />
            </div>
          </div>

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Bookings</Label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="space-y-2">
                <Label htmlFor="bookingsEmail">Bookings Email</Label>
                <Input
                  id="bookingsEmail"
                  type="email"
                  value={formData.bookingsEmail}
                  onChange={(e) => setFormData({ ...formData, bookingsEmail: e.target.value })}
                  placeholder="bookings@example.com"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="bookingsContactNumber">Bookings Contact Number</Label>
                <Input
                  id="bookingsContactNumber"
                  value={formData.bookingsContactNumber}
                  onChange={(e) => setFormData({ ...formData, bookingsContactNumber: e.target.value })}
                  placeholder="+27 000 000 0000"
                />
              </div>
            </div>
          </div>

          <div className="space-y-4" style={{ display: tierNum >= 2 ? undefined : "none" }}>
            <Label className="text-base font-semibold">Bookable Items (Restaurants/Takeaways)</Label>
            <p className="text-sm text-muted-foreground">
              Tables a guest can book (name and price in Rand). Booking partners pay R300/month plus R10 per cover.
            </p>
            {formData.bookingItems.map((item, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto] gap-2 items-end">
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
                <Button type="button" variant="outline"
                  onClick={() => setFormData({ ...formData, bookingItems: formData.bookingItems.filter((_, idx) => idx !== i) })}>
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Button type="button" variant="outline"
                onClick={() => setFormData({ ...formData, bookingItems: [...formData.bookingItems, { name: "", price: 0, duration: 0 }] })}>
                + Add Item
              </Button>
              <Button type="button" variant="outline"
                onClick={() => setFormData({ ...formData, bookingItems: DEFAULT_TABLE_ITEMS.map((x) => ({ ...x })) })}>
                Load default tables
              </Button>
            </div>
          </div>

          <div className="space-y-4" style={{ display: (formData.serviceTakeaway || formData.serviceDelivery) ? undefined : "none" }}>
            <div className="flex items-center gap-2">
              <Checkbox
                id="offersPreOrders"
                checked={offersPreOrders}
                onCheckedChange={(c) => {
                  const on = c === true;
                  setOffersPreOrders(on);
                  if (!on) setFormData((f) => ({ ...f, preOrderItems: [] }));
                }}
              />
              <Label htmlFor="offersPreOrders" className="text-base font-semibold cursor-pointer">Pre-Orders (Takeaway / Delivery) — 1% of the sale</Label>
            </div>
            {offersPreOrders && (
            <>
            <p className="text-sm text-muted-foreground">
              {formData.serviceDelivery
                ? "Items Guest/Locals can pre-order for collection or delivery. Set the item, the price, and the duration (how long the food takes to prepare, in minutes). Guest/Locals choose collection or delivery and a preferred time at checkout, and the order is emailed to your Bookings email."
                : "Items Guest/Locals can pre-order for collection. Set the item, the price, and the duration (how long the food takes to prepare, in minutes). Guest/Locals choose collection and a preferred time at checkout, and the order is emailed to your Bookings email."}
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
                  <Label className="text-xs">Duration (how long good food takes)</Label>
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
              onClick={() => setFormData({ ...formData, preOrderItems: [...formData.preOrderItems, { name: "", description: "", price: 0, leadTimeMinutes: 30 }] })}>
              + Add pre-order item
            </Button>
            </>
            )}
          </div>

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

          {!partnerEdit && restaurant && (
            <ProfileReferenceCodeDisplay
              entityType="restaurant"
              entityId={restaurant.id}
              currentCode={restaurant.profileReferenceCode}
            />
          )}

          {!partnerEdit && restaurant && (
            <MonthlyPriceEditor entityType="restaurant" entityId={restaurant.id} />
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

          <div className="flex gap-4">
            <Button
              type="submit"
              className="bg-[#AEECE4] hover:bg-[#AEECE4]/90 text-black"
              disabled={loading}
            >
              {loading ? "Saving..." : restaurantId ? "Update" : "Create"}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
