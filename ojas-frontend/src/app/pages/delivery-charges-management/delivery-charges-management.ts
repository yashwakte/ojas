import { Component, OnInit, signal, computed, effect, inject } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatDividerModule } from '@angular/material/divider';
import { MatChipsModule } from '@angular/material/chips';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { DeliveryChargesConfig, DeliveryZone, UpdateDeliveryChargesRequest } from '../../models/interfaces';
import { MapPicker } from '../../components/map-picker/map-picker';

@Component({
  selector: 'app-delivery-charges-management',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatIconModule,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatInputModule,
    MatCheckboxModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatSlideToggleModule,
    MatDividerModule,
    MatChipsModule,
    CurrencyPipe,
    MapPicker,
  ],
  templateUrl: './delivery-charges-management.html',
  styleUrl: './delivery-charges-management.scss',
})
export class DeliveryChargesManagement implements OnInit {
  private deliveryChargesService = inject(DeliveryChargesService);
  private snackBar = inject(MatSnackBar);

  readonly config = computed(() => this.deliveryChargesService.config());
  readonly loading = computed(() => this.deliveryChargesService.loading());
  readonly error = computed(() => this.deliveryChargesService.error());

  readonly editing = signal(false);
  readonly submitting = signal(false);
  readonly showMapPicker = signal(false);
  readonly testDistance = signal<number | null>(null);
  readonly testResult = signal<{
    charge: number;
    isFree: boolean;
    breakdown: string;
    isServiceable: boolean;
  } | null>(null);
  readonly testDistanceInput = signal<number | null>(null);

  readonly formData = signal<UpdateDeliveryChargesRequest>({
    warehouseAddress: 'Sangvi, Pune, Maharashtra, India',
    warehouseLatitude: 18.5672,
    warehouseLongitude: 73.7793,
    freeDeliveryUpToKm: 7,
    perKmChargeAfterFree: 10,
    maxDeliveryRadiusKm: 25,
    serviceableAreas: [],
    defaultDeliveryCharge: 40,
    isActive: true,
  });

  readonly formErrors = signal<Partial<Record<keyof UpdateDeliveryChargesRequest, string>>>({});

  readonly distanceExamples = [1, 3, 5, 7, 8, 10, 15, 20, 30, 50];

  constructor() {
    effect(() => {
      const cfg = this.config();
      if (cfg && !this.editing()) {
        this.formData.set(this.formFrom(cfg));
      }
    });
  }

  private formFrom(cfg: DeliveryChargesConfig): UpdateDeliveryChargesRequest {
    return {
      warehouseAddress: cfg.warehouseAddress,
      warehouseLatitude: cfg.warehouseLatitude,
      warehouseLongitude: cfg.warehouseLongitude,
      freeDeliveryUpToKm: cfg.freeDeliveryUpToKm,
      perKmChargeAfterFree: cfg.perKmChargeAfterFree,
      maxDeliveryRadiusKm: cfg.maxDeliveryRadiusKm,
      serviceableAreas: (cfg.serviceableAreas ?? []).map((a) => ({ ...a })),
      defaultDeliveryCharge: cfg.defaultDeliveryCharge ?? 0,
      zones: (cfg.zones ?? []).map((z) => ({ ...z })),
      isActive: cfg.isActive,
    };
  }

  // ---------- distance bands ----------

  /** The bands agreed with the owner on 2026-12-14 - offered as the starting point. */
  static readonly DEFAULT_ZONES: readonly DeliveryZone[] = [
    { upToKm: 5, charge: 20, freeAbove: 199 },
    { upToKm: 12, charge: 40, freeAbove: 349 },
    { upToKm: 25, charge: 60, freeAbove: 599 },
  ];

  /** True when delivery is priced by distance band; the per-km fields then do nothing. */
  readonly chargesByZone = computed(() => (this.formData().zones?.length ?? 0) > 0);
  readonly savedZones = computed(() =>
    [...(this.config()?.zones ?? [])].sort((a, b) => a.upToKm - b.upToKm),
  );
  readonly zoneError = signal('');

  useZones(): void {
    this.formData.update((d) => ({
      ...d,
      zones: DeliveryChargesManagement.DEFAULT_ZONES.map((z) => ({ ...z })),
    }));
  }

  usePerKm(): void {
    this.zoneError.set('');
    this.formData.update((d) => ({ ...d, zones: [] }));
  }

  addZone(): void {
    const zones = this.formData().zones ?? [];
    const last = zones[zones.length - 1];
    this.formData.update((d) => ({
      ...d,
      zones: [
        ...zones,
        last
          ? { upToKm: last.upToKm + 5, charge: last.charge + 20, freeAbove: last.freeAbove + 200 }
          : { upToKm: 5, charge: 20, freeAbove: 199 },
      ],
    }));
  }

  removeZone(index: number): void {
    this.formData.update((d) => ({ ...d, zones: (d.zones ?? []).filter((_, i) => i !== index) }));
  }

  updateZone(index: number, field: keyof DeliveryZone, value: number): void {
    this.formData.update((d) => ({
      ...d,
      zones: (d.zones ?? []).map((z, i) => (i === index ? { ...z, [field]: Number(value) } : z)),
    }));
  }

  /** Bands must climb: each further out than the last. Null when they are fine. */
  private zonesProblem(zones: DeliveryZone[]): string | null {
    let previous = 0;
    for (const z of zones) {
      if (!(z.upToKm > previous)) return 'Each band must reach further than the one before it.';
      if (z.upToKm > 500) return 'A band cannot reach beyond 500 km.';
      if (!(z.charge >= 0) || z.charge > 1000) return 'A band charge must be between ₹0 and ₹1,000.';
      if (!(z.freeAbove >= 0)) return 'The free-delivery line cannot be negative.';
      previous = z.upToKm;
    }
    return null;
  }

  ngOnInit(): void {
    this.deliveryChargesService.loadConfig();
  }

  // ---------- serviceable pincodes ----------

  /** New pincode being typed into the "add" row. */
  readonly newPincode = signal('');
  readonly newPincodeLabel = signal('');
  readonly newPincodeCharge = signal<number | null>(null);
  readonly pincodeError = signal('');

  /** True once delivery is priced from this list rather than from the customer's map pin. Until
   * then the older distance rules apply, and those trust a coordinate the browser sends. */
  readonly pricesByPincode = computed(
    () => (this.formData().serviceableAreas?.length ?? 0) > 0,
  );

  addServiceableArea(): void {
    const pincode = this.newPincode().trim();
    if (!/^\d{6}$/.test(pincode)) {
      this.pincodeError.set('A pincode is exactly six digits.');
      return;
    }

    const existing = this.formData().serviceableAreas ?? [];
    if (existing.some((a) => a.pincode === pincode)) {
      this.pincodeError.set(`${pincode} is already on the list.`);
      return;
    }

    const charge = this.newPincodeCharge();
    this.formData.update((form) => ({
      ...form,
      serviceableAreas: [
        ...existing,
        {
          pincode,
          label: this.newPincodeLabel().trim() || null,
          // Null means "use the default", which keeps the common case to one number.
          charge: charge === null || charge < 0 ? null : charge,
        },
      ],
    }));

    this.newPincode.set('');
    this.newPincodeLabel.set('');
    this.newPincodeCharge.set(null);
    this.pincodeError.set('');
  }

  removeServiceableArea(pincode: string): void {
    this.formData.update((form) => ({
      ...form,
      serviceableAreas: (form.serviceableAreas ?? []).filter((a) => a.pincode !== pincode),
    }));
  }

  startEditing(): void {
    this.editing.set(true);
    this.formErrors.set({});
    // The outlined fields are created while this tab panel's layout is still settling,
    // which can leave Material's notch (the gap it cuts in the border for the floating
    // label) sized wrong so the border draws straight through the label text. A resize
    // event is what Material listens for to recompute it.
    setTimeout(() => window.dispatchEvent(new Event('resize')));
  }

  cancelEditing(): void {
    this.editing.set(false);
    this.showMapPicker.set(false);
    const cfg = this.config();
    if (cfg) {
      this.formData.set(this.formFrom(cfg));
    }
    this.formErrors.set({});
    this.zoneError.set('');
  }

  onWarehouseLocationConfirmed(location: { lat: number; lng: number }): void {
    this.formData.update((d) => ({
      ...d,
      warehouseLatitude: Math.round(location.lat * 1e6) / 1e6,
      warehouseLongitude: Math.round(location.lng * 1e6) / 1e6,
    }));
    this.showMapPicker.set(false);
  }

  validateForm(): boolean {
    const errors: Partial<Record<keyof UpdateDeliveryChargesRequest, string>> = {};
    const data = this.formData();

    if (data.warehouseAddress !== undefined) {
      if (!data.warehouseAddress.trim()) {
        errors.warehouseAddress = 'Warehouse address is required';
      } else if (data.warehouseAddress.trim().length < 5) {
        errors.warehouseAddress = 'Address must be at least 5 characters';
      } else if (data.warehouseAddress.trim().length > 200) {
        errors.warehouseAddress = 'Address must not exceed 200 characters';
      }
    }

    if (data.warehouseLatitude !== undefined) {
      if (isNaN(data.warehouseLatitude) || data.warehouseLatitude < -90 || data.warehouseLatitude > 90) {
        errors.warehouseLatitude = 'Latitude must be between -90 and 90';
      }
    }

    if (data.warehouseLongitude !== undefined) {
      if (isNaN(data.warehouseLongitude) || data.warehouseLongitude < -180 || data.warehouseLongitude > 180) {
        errors.warehouseLongitude = 'Longitude must be between -180 and 180';
      }
    }

    if (data.freeDeliveryUpToKm !== undefined) {
      if (isNaN(data.freeDeliveryUpToKm) || data.freeDeliveryUpToKm < 0) {
        errors.freeDeliveryUpToKm = 'Free delivery distance must be 0 or greater';
      } else if (data.freeDeliveryUpToKm > 500) {
        errors.freeDeliveryUpToKm = 'Free delivery distance seems too high (max 500 km)';
      }
    }

    if (data.perKmChargeAfterFree !== undefined) {
      if (isNaN(data.perKmChargeAfterFree) || data.perKmChargeAfterFree < 0) {
        errors.perKmChargeAfterFree = 'Per km charge must be 0 or greater';
      } else if (data.perKmChargeAfterFree > 1000) {
        errors.perKmChargeAfterFree = 'Per km charge seems too high (max ₹1000/km)';
      }
    }

    if (data.maxDeliveryRadiusKm !== undefined) {
      if (isNaN(data.maxDeliveryRadiusKm) || data.maxDeliveryRadiusKm < 0) {
        errors.maxDeliveryRadiusKm = 'Delivery radius must be 0 or greater (0 = no limit)';
      } else if (data.maxDeliveryRadiusKm > 500) {
        errors.maxDeliveryRadiusKm = 'Delivery radius seems too high (max 500 km)';
      } else if (
        data.maxDeliveryRadiusKm > 0 &&
        data.freeDeliveryUpToKm !== undefined &&
        data.maxDeliveryRadiusKm < data.freeDeliveryUpToKm
      ) {
        errors.maxDeliveryRadiusKm =
          'Delivery radius cannot be smaller than the free-delivery distance';
      }
    }

    this.formErrors.set(errors);
    const zoneProblem = this.zonesProblem(data.zones ?? []);
    this.zoneError.set(zoneProblem ?? '');
    return Object.keys(errors).length === 0 && !zoneProblem;
  }

  saveConfig(): void {
    if (!this.validateForm()) {
      this.showError('Please fix the validation errors');
      return;
    }

    this.submitting.set(true);
    const data = this.sanitizeFormData(this.formData());

    this.deliveryChargesService.updateConfig(data).subscribe({
      next: (updatedConfig) => {
        this.showSuccess('Delivery charges configuration updated successfully');
        this.editing.set(false);
        this.formErrors.set({});
        this.submitting.set(false);
      },
      error: (err) => {
        this.showError(err?.error?.message ?? 'Failed to update delivery charges configuration');
        this.submitting.set(false);
      },
    });
  }

  toggleActive(event: { checked: boolean }): void {
    this.formData.update(d => ({ ...d, isActive: event.checked }));
    this.saveConfig();
  }

  isFreeDelivery(distance: number): boolean {
    const cfg = this.config();
    if (!cfg || !cfg.isActive) return true;
    if (cfg.zones?.length) {
      const result = this.deliveryChargesService.calculateDeliveryCharge(distance);
      return result.isServiceable && result.charge === 0;
    }
    return distance <= cfg.freeDeliveryUpToKm;
  }

  calculateCharge(distance: number): number {
    const result = this.deliveryChargesService.calculateDeliveryCharge(distance);
    return result.charge;
  }

  getBreakdown(distance: number): string {
    const result = this.deliveryChargesService.calculateDeliveryCharge(distance);
    return result.breakdown;
  }

  testDistanceCalculation(distance: number): void {
    this.testDistance.set(distance);
    // Preview against the rules currently in the form (even if unsaved) rather than
    // the last-saved config, so testing reflects the values the admin just typed.
    const data = this.formData();
    const result = this.deliveryChargesService.calculateDeliveryCharge(distance, {
      freeDeliveryUpToKm: data.freeDeliveryUpToKm ?? 0,
      perKmChargeAfterFree: data.perKmChargeAfterFree ?? 0,
      maxDeliveryRadiusKm: data.maxDeliveryRadiusKm ?? 0,
      isActive: data.isActive ?? true,
      zones: data.zones ?? [],
    });
    this.testResult.set(result);
  }

  clearTest(): void {
    this.testDistance.set(null);
    this.testDistanceInput.set(null);
    this.testResult.set(null);
  }

  private sanitizeFormData(data: UpdateDeliveryChargesRequest): UpdateDeliveryChargesRequest {
    const sanitized: UpdateDeliveryChargesRequest = {};

    if (data.warehouseAddress !== undefined) {
      sanitized.warehouseAddress = data.warehouseAddress.trim().replace(/[<>]/g, '');
    }
    if (data.warehouseLatitude !== undefined) {
      sanitized.warehouseLatitude = Number(data.warehouseLatitude.toFixed(6));
    }
    if (data.warehouseLongitude !== undefined) {
      sanitized.warehouseLongitude = Number(data.warehouseLongitude.toFixed(6));
    }
    if (data.freeDeliveryUpToKm !== undefined) {
      sanitized.freeDeliveryUpToKm = Math.round(data.freeDeliveryUpToKm * 10) / 10;
    }
    if (data.perKmChargeAfterFree !== undefined) {
      sanitized.perKmChargeAfterFree = Math.round(data.perKmChargeAfterFree * 100) / 100;
    }
    if (data.maxDeliveryRadiusKm !== undefined) {
      sanitized.maxDeliveryRadiusKm = Math.round(data.maxDeliveryRadiusKm * 10) / 10;
    }
    if (data.isActive !== undefined) {
      sanitized.isActive = data.isActive;
    }
    // Sent whenever the form holds them - the API replaces the whole configuration, and a list
    // left out of the request used to be a list wiped by it.
    if (data.serviceableAreas !== undefined) {
      sanitized.serviceableAreas = data.serviceableAreas;
    }
    if (data.defaultDeliveryCharge !== undefined) {
      sanitized.defaultDeliveryCharge = data.defaultDeliveryCharge;
    }
    if (data.zones !== undefined) {
      sanitized.zones = [...data.zones]
        .map((z) => ({
          upToKm: Math.round(Number(z.upToKm) * 10) / 10,
          charge: Math.round(Number(z.charge) * 100) / 100,
          freeAbove: Math.round(Number(z.freeAbove) * 100) / 100,
        }))
        .sort((a, b) => a.upToKm - b.upToKm);
      // The furthest band's edge is the delivery radius; kept in step so the two never disagree.
      if (sanitized.zones.length) {
        sanitized.maxDeliveryRadiusKm = sanitized.zones[sanitized.zones.length - 1].upToKm;
      }
    }

    return sanitized;
  }

  private showSuccess(message: string): void {
    this.snackBar.open(message, 'Close', { duration: 3000, panelClass: 'snack-success' });
  }

  private showError(message: string): void {
    this.snackBar.open(message, 'Close', { duration: 5000, panelClass: 'snack-error' });
  }

  getError(field: keyof UpdateDeliveryChargesRequest): string | undefined {
    return this.formErrors()[field];
  }

  hasError(field: keyof UpdateDeliveryChargesRequest): boolean {
    return !!this.formErrors()[field];
  }

  formatCoordinate(coord: number): string {
    return coord.toFixed(6);
  }
}