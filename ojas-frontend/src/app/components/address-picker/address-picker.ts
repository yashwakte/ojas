import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../services/auth.service';
import { DeliveryAddressService } from '../../services/delivery-address.service';
import { DeliveryChargesService } from '../../services/delivery-charges.service';
import { UserService } from '../../services/user.service';
import { SavedAddress } from '../../models/interfaces';
import { QuickAddress, QuickAddressValue } from '../quick-address/quick-address';

/**
 * The single "where should we deliver?" surface — used both for the post-login
 * prompt and the "Deliver to" control on a product page, so the two can never
 * disagree about what the customer picked.
 *
 * Adding an address is the shared quick form: pin, flat number, done. The label is "Home" (the
 * server makes it "Home 2" when there already is one) and the phone is the account's own, because
 * asking for either was two more fields between a customer and their order.
 */
@Component({
  selector: 'app-address-picker',
  imports: [MatIconModule, QuickAddress],
  templateUrl: './address-picker.html',
  styleUrl: './address-picker.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AddressPicker {
  private readonly auth = inject(AuthService);
  private readonly users = inject(UserService);
  private readonly deliveryCharges = inject(DeliveryChargesService);
  protected readonly addresses = inject(DeliveryAddressService);

  protected readonly saved = signal<SavedAddress[]>([]);
  protected readonly loadingSaved = signal(false);
  protected readonly addingNew = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal('');

  protected readonly open = this.addresses.pickerOpen;

  /** Signed in without a number on file (an old email account): the rider still needs one. */
  protected readonly needsPhone = computed(
    () => this.auth.isLoggedIn() && (this.auth.user()?.phone ?? '').trim().length < 10,
  );

  constructor() {
    effect(() => {
      if (this.open() && this.auth.isLoggedIn()) {
        this.loadSaved();
      } else if (this.open()) {
        // A guest has nothing saved to choose from.
        this.startAddingNew();
      }
    });
  }

  protected choose(address: SavedAddress): void {
    this.addresses.select(address);
    this.addresses.closePicker();
  }

  protected startAddingNew(): void {
    this.addingNew.set(true);
    this.saveError.set('');
  }

  protected onSubmitted(value: QuickAddressValue): void {
    const address: SavedAddress = {
      label: 'Home',
      phone: value.phone ?? this.auth.user()?.phone ?? '',
      fullAddress: value.fullAddress,
      latitude: value.latitude,
      longitude: value.longitude,
      isDefault: this.saved().length === 0,
    };

    // Confirm serviceability before committing, so a rejected address never
    // becomes the one we quote delivery against.
    this.saving.set(true);
    this.saveError.set('');
    this.deliveryCharges.previewCharge(value.latitude, value.longitude).subscribe({
      next: (quote) => {
        if (!quote.isServiceable) {
          this.saving.set(false);
          this.saveError.set(
            `That address is about ${quote.distanceKm.toFixed(1)} km away and we deliver within ${quote.maxRadiusKm} km.`,
          );
          return;
        }
        this.commit(address);
      },
      error: () => this.commit(address),
    });
  }

  protected onFormCancelled(): void {
    if (this.saved().length) this.addingNew.set(false);
    else this.close();
  }

  protected close(): void {
    this.addresses.closePicker();
    this.resetForm();
  }

  private commit(address: SavedAddress): void {
    // Guests keep it on this device; it moves to their account when they sign in.
    if (!this.auth.isLoggedIn()) {
      this.finish(address);
      return;
    }
    this.users
      .saveAddress({
        label: address.label,
        phone: address.phone,
        fullAddress: address.fullAddress,
        latitude: address.latitude,
        longitude: address.longitude,
        isDefault: address.isDefault,
      })
      .subscribe({
        // Select it under the label the server stored, or the chips would show a "Home" twice.
        next: (res) => this.finish({ ...address, label: res?.label || address.label }),
        error: () => this.finish(address),
      });
  }

  private finish(address: SavedAddress): void {
    this.addresses.select(address);
    this.addresses.closePicker();
    this.resetForm();
  }

  private resetForm(): void {
    this.addingNew.set(false);
    this.saving.set(false);
    this.saveError.set('');
  }

  private loadSaved(): void {
    this.loadingSaved.set(true);
    this.users.getProfile().subscribe({
      next: (profile) => {
        this.saved.set(profile.savedAddresses ?? []);
        this.loadingSaved.set(false);
        // Nothing to choose from — go straight to pinning a new one.
        if (!this.saved().length) this.startAddingNew();
      },
      error: () => {
        this.saved.set([]);
        this.loadingSaved.set(false);
        this.startAddingNew();
      },
    });
  }
}
