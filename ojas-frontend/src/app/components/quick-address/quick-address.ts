import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MapPicker } from '../map-picker/map-picker';
import { AddressParts } from '../../services/geocoding.service';
import { DigitsOnlyDirective } from '../../directives/digits-only.directive';
import {
  DEFAULT_CITY,
  DEFAULT_STATE,
  isValidPunePincode,
  pincodeError,
} from '../../constants/serviceable-locations';

/** What the form hands back: one address line ready to store, and the pin it was dropped at. */
export interface QuickAddressValue {
  fullAddress: string;
  /** Only when `askPhone` was set; otherwise the caller already knows the number. */
  phone?: string;
  latitude: number;
  longitude: number;
}

/**
 * "Where should we deliver?" in as few keystrokes as an address can take.
 *
 * The pin comes first, because it is the one step that can fill the others: "use my location" or a
 * search drops it, and the street, area and pincode are read back off the map. What is left for
 * the customer to type is the one thing no map knows - their flat or house number. City and state
 * are not asked at all: Ojas delivers around Pune only, and the radius on the map is what enforces
 * it.
 *
 * It replaced, on 2026-12-14, a checkout that asked for seven fields, two dropdowns and a map pin,
 * and then threw away the address the map had already worked out.
 */
@Component({
  selector: 'app-quick-address',
  imports: [DigitsOnlyDirective, FormsModule, MatIconModule, MapPicker],
  templateUrl: './quick-address.html',
  styleUrl: './quick-address.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuickAddress {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The submit button's words. */
  readonly submitLabel = input('Deliver here');
  /** False when there is nothing to go back to - the first address an order has. */
  readonly cancellable = input(true);
  /** Ask for a contact number too - only for an account that has none on file. */
  readonly askPhone = input(false);

  readonly submitted = output<QuickAddressValue>();
  readonly cancelled = output<void>();
  /** The pin, every time it comes to rest - before anything is confirmed, so a page can show what
   * delivery to that spot costs while the customer is still placing it and typing their flat. */
  readonly pinMoved = output<{ lat: number; lng: number }>();

  protected readonly step = signal<'pin' | 'details'>('pin');
  protected readonly pin = signal<{ lat: number; lng: number; label: string } | null>(null);

  // Signals rather than plain fields, so "can submit" is a computed that actually notices typing.
  protected readonly house = signal('');
  protected readonly street = signal('');
  protected readonly pincode = signal('');
  protected readonly landmark = signal('');
  protected readonly phone = signal('');
  protected readonly houseTouched = signal(false);

  protected readonly pincodeMessage = computed(() => pincodeError(this.pincode()));

  protected readonly canSubmit = computed(
    () =>
      !!this.pin() &&
      this.house().trim().length > 0 &&
      this.street().trim().length > 0 &&
      isValidPunePincode(this.pincode().trim()) &&
      (!this.askPhone() || /^\d{10}$/.test(this.phone().trim())),
  );

  protected onPinned(location: { lat: number; lng: number; address?: string; parts?: AddressParts }): void {
    this.pin.set({ lat: location.lat, lng: location.lng, label: location.address ?? '' });
    this.pinMoved.emit({ lat: location.lat, lng: location.lng });

    // Fill only what is still empty: moving the pin after typing must not wipe what they typed.
    const parts = location.parts;
    if (parts) {
      const line = [parts.street, parts.area].filter(Boolean).join(', ');
      if (!this.street().trim() && line) this.street.set(line);
      if (!this.pincode().trim() && parts.pincode) this.pincode.set(parts.pincode);
    } else if (location.address) {
      // An older lookup with only a label: still worth a pincode.
      const found = location.address.match(/\b(\d{6})\b/)?.[1];
      if (found && !this.pincode().trim()) this.pincode.set(found);
    }

    this.step.set('details');
    setTimeout(() => this.host.nativeElement.querySelector<HTMLInputElement>('#qaHouse')?.focus());
  }

  protected repin(): void {
    this.step.set('pin');
  }

  protected onMapCancelled(): void {
    // Back to the form they were filling, if there is one; otherwise out of the form altogether.
    if (this.pin()) this.step.set('details');
    else this.cancelled.emit();
  }

  protected submit(): void {
    this.houseTouched.set(true);
    const pin = this.pin();
    if (!pin || !this.canSubmit()) return;

    const landmark = this.landmark().trim();
    const fullAddress = [
      this.house().trim(),
      this.street().trim(),
      landmark ? `Near ${landmark}` : '',
      DEFAULT_CITY,
      `${DEFAULT_STATE} - ${this.pincode().trim()}`,
    ]
      .filter(Boolean)
      .join(', ');

    this.submitted.emit({
      fullAddress,
      latitude: pin.lat,
      longitude: pin.lng,
      ...(this.askPhone() ? { phone: this.phone().trim() } : {}),
    });
  }
}
