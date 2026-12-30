/**
 * Lazy versions of every PDP modal. A modal's code is not in the page's first
 * download: it is fetched when the browser is idle (or on first open), and the
 * modal is only mounted once it has been opened.
 */
import { lazy, Suspense, useEffect, useState, type ComponentProps, type ComponentType } from "react";

type Loader<C> = () => Promise<C>;

function lazyModal<P extends { open: boolean }>(load: Loader<ComponentType<P>>) {
  const Loaded = lazy(() => load().then((Component) => ({ default: Component })));
  function LazyModal(props: P) {
    const [opened, setOpened] = useState(false);
    if (props.open && !opened) setOpened(true);
    useEffect(() => {
      const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
      const prefetch = () => void load();
      if (w.requestIdleCallback) w.requestIdleCallback(prefetch);
      else setTimeout(prefetch, 2000);
    }, []);
    return opened ? (
      <Suspense fallback={null}>
        <Loaded {...props} />
      </Suspense>
    ) : null;
  }
  return LazyModal;
}

export const AvailabilityMatrixModal = lazyModal<ComponentProps<typeof import("./AvailabilityMatrixModal").AvailabilityMatrixModal>>(() => import("./AvailabilityMatrixModal").then((m) => m.AvailabilityMatrixModal));
export const BatchAndExpiryModal = lazyModal<ComponentProps<typeof import("./BatchAndExpiryModal").BatchAndExpiryModal>>(() => import("./BatchAndExpiryModal").then((m) => m.BatchAndExpiryModal));
export const BeautyDeliveryModal = lazyModal<ComponentProps<typeof import("./BeautyDeliveryModal").BeautyDeliveryModal>>(() => import("./BeautyDeliveryModal").then((m) => m.BeautyDeliveryModal));
export const BeautyRoutineModal = lazyModal<ComponentProps<typeof import("./BeautyRoutineModal").BeautyRoutineModal>>(() => import("./BeautyRoutineModal").then((m) => m.BeautyRoutineModal));
export const BeautyTrustModal = lazyModal<ComponentProps<typeof import("./BeautyTrustModal").BeautyTrustModal>>(() => import("./BeautyTrustModal").then((m) => m.BeautyTrustModal));
export const CompareDevicesModal = lazyModal<ComponentProps<typeof import("./CompareDevicesModal").CompareDevicesModal>>(() => import("./CompareDevicesModal").then((m) => m.CompareDevicesModal));
export const CompatibilityModal = lazyModal<ComponentProps<typeof import("./CompatibilityModal").CompatibilityModal>>(() => import("./CompatibilityModal").then((m) => m.CompatibilityModal));
export const DeviceExchangePrepModal = lazyModal<ComponentProps<typeof import("./DeviceExchangePrepModal").DeviceExchangePrepModal>>(() => import("./DeviceExchangePrepModal").then((m) => m.DeviceExchangePrepModal));
export const EditSizeModal = lazyModal<ComponentProps<typeof import("./EditSizeModal").EditSizeModal>>(() => import("./EditSizeModal").then((m) => m.EditSizeModal));
export const FitAndFabricModal = lazyModal<ComponentProps<typeof import("./FitAndFabricModal").FitAndFabricModal>>(() => import("./FitAndFabricModal").then((m) => m.FitAndFabricModal));
export const FreshnessModal = lazyModal<ComponentProps<typeof import("./FreshnessModal").FreshnessModal>>(() => import("./FreshnessModal").then((m) => m.FreshnessModal));
export const HomeFitModal = lazyModal<ComponentProps<typeof import("./HomeFitModal").HomeFitModal>>(() => import("./HomeFitModal").then((m) => m.HomeFitModal));
export const IngredientsAndSafetyModal = lazyModal<ComponentProps<typeof import("./IngredientsAndSafetyModal").IngredientsAndSafetyModal>>(() => import("./IngredientsAndSafetyModal").then((m) => m.IngredientsAndSafetyModal));
export const LightboxModal = lazyModal<ComponentProps<typeof import("./LightboxModal").LightboxModal>>(() => import("./LightboxModal").then((m) => m.LightboxModal));
export const NotifyMeModal = lazyModal<ComponentProps<typeof import("./NotifyMeModal").NotifyMeModal>>(() => import("./NotifyMeModal").then((m) => m.NotifyMeModal));
export const ProductOwnershipModal = lazyModal<ComponentProps<typeof import("./ProductOwnershipModal").ProductOwnershipModal>>(() => import("./ProductOwnershipModal").then((m) => m.ProductOwnershipModal));
export const QualityComplaintModal = lazyModal<ComponentProps<typeof import("./QualityComplaintModal").QualityComplaintModal>>(() => import("./QualityComplaintModal").then((m) => m.QualityComplaintModal));
export const QuantityAndWeighingModal = lazyModal<ComponentProps<typeof import("./QuantityAndWeighingModal").QuantityAndWeighingModal>>(() => import("./QuantityAndWeighingModal").then((m) => m.QuantityAndWeighingModal));
export const RentalEnquiryModal = lazyModal<ComponentProps<typeof import("./RentalEnquiryModal").RentalEnquiryModal>>(() => import("./RentalEnquiryModal").then((m) => m.RentalEnquiryModal));
export const RepairAndExchangeModal = lazyModal<ComponentProps<typeof import("./RepairAndExchangeModal").RepairAndExchangeModal>>(() => import("./RepairAndExchangeModal").then((m) => m.RepairAndExchangeModal));
export const SampleOrFullSizeModal = lazyModal<ComponentProps<typeof import("./SampleOrFullSizeModal").SampleOrFullSizeModal>>(() => import("./SampleOrFullSizeModal").then((m) => m.SampleOrFullSizeModal));
export const SeeOnMeModal = lazyModal<ComponentProps<typeof import("./SeeOnMeModal").SeeOnMeModal>>(() => import("./SeeOnMeModal").then((m) => m.SeeOnMeModal));
export const ShadeAndSuitabilityModal = lazyModal<ComponentProps<typeof import("./ShadeAndSuitabilityModal").ShadeAndSuitabilityModal>>(() => import("./ShadeAndSuitabilityModal").then((m) => m.ShadeAndSuitabilityModal));
export const ShelfLifeAndDeliveryModal = lazyModal<ComponentProps<typeof import("./ShelfLifeAndDeliveryModal").ShelfLifeAndDeliveryModal>>(() => import("./ShelfLifeAndDeliveryModal").then((m) => m.ShelfLifeAndDeliveryModal));
export const SubscribeAndRepeatModal = lazyModal<ComponentProps<typeof import("./SubscribeAndRepeatModal").SubscribeAndRepeatModal>>(() => import("./SubscribeAndRepeatModal").then((m) => m.SubscribeAndRepeatModal));
export const SubstitutionPreferenceModal = lazyModal<ComponentProps<typeof import("./SubstitutionPreferenceModal").SubstitutionPreferenceModal>>(() => import("./SubstitutionPreferenceModal").then((m) => m.SubstitutionPreferenceModal));
export const SuitabilityModal = lazyModal<ComponentProps<typeof import("./SuitabilityModal").SuitabilityModal>>(() => import("./SuitabilityModal").then((m) => m.SuitabilityModal));
export const VirtualMirrorModal = lazyModal<ComponentProps<typeof import("@/features/tryon/VirtualMirrorModal").VirtualMirrorModal>>(() => import("@/features/tryon/VirtualMirrorModal").then((m) => m.VirtualMirrorModal));
export const WarrantyModal = lazyModal<ComponentProps<typeof import("./WarrantyModal").WarrantyModal>>(() => import("./WarrantyModal").then((m) => m.WarrantyModal));
