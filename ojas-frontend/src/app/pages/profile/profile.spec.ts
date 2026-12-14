import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { Profile } from './profile';
import { AuthService } from '../../services/auth.service';
import { LogoutConfirmService } from '../../services/logout-confirm.service';
import { UserService } from '../../services/user.service';
import { AuthResponse, UserProfileResponse } from '../../models/interfaces';

describe('Profile', () => {
  const authUser: AuthResponse = {
    id: 'u1',
    fullName: 'Jane Doe',
    email: 'jane@x.com',
    phone: '9999999999',
    role: 'customer',
  };

  const profile: UserProfileResponse = {
    id: 'u1',
    fullName: 'Jane Doe',
    email: 'jane@x.com',
    phone: '9999999999',
    createdAt: '2024-01-01',
    savedAddresses: [
      {
        label: 'Home',
        phone: '9888877766',
        fullAddress: '12, Main St, Area, Near Landmark, Pune, Maharashtra - 411001',
        latitude: 18.5,
        longitude: 73.8,
        isDefault: true,
      },
    ],
    isEmailVerified: false,
    isPhoneVerified: true,
  };

  let authServiceSpy: any;
  let userServiceSpy: jasmine.SpyObj<UserService>;
  let snackBarSpy: jasmine.SpyObj<MatSnackBar>;
  let router: Router;

  beforeEach(() => {
    authServiceSpy = jasmine.createSpyObj('AuthService', ['isLoggedIn', 'updateUserInfo', 'logout'], {
      user: signal<AuthResponse | null>(authUser),
    });
    authServiceSpy.isLoggedIn.and.returnValue(true);
    userServiceSpy = jasmine.createSpyObj('UserService', [
      'getProfile',
      'updateProfile',
      'saveAddress',
      'deleteAddress',
      'sendEmailCode',
    ]);
    userServiceSpy.getProfile.and.returnValue(of(profile));
    snackBarSpy = jasmine.createSpyObj('MatSnackBar', ['open']);

    TestBed.configureTestingModule({
      imports: [Profile],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authServiceSpy },
        { provide: UserService, useValue: userServiceSpy },
        { provide: MatSnackBar, useValue: snackBarSpy },
      ],
    });
    router = TestBed.inject(Router);
  });

  function create() {
    const fixture = TestBed.createComponent(Profile);
    fixture.detectChanges();
    return fixture;
  }

  it('redirects to /login when not logged in and skips loading the profile', () => {
    authServiceSpy.isLoggedIn.and.returnValue(false);
    spyOn(router, 'navigate');
    create();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
    expect(userServiceSpy.getProfile).not.toHaveBeenCalled();
  });

  it('loads the profile on init when logged in', () => {
    const fixture = create();
    expect(fixture.componentInstance.profile()).toEqual(profile);
    expect(fixture.componentInstance.loading()).toBeFalse();
  });

  it('sets an error when loading the profile fails', () => {
    userServiceSpy.getProfile.and.returnValue(throwError(() => new Error('fail')));
    const fixture = create();
    expect(fixture.componentInstance.error()).toBe('Failed to load profile.');
    expect(fixture.componentInstance.loading()).toBeFalse();
  });

  it('startEdit populates the name from the current profile', () => {
    const fixture = create();
    fixture.componentInstance.startEdit();
    expect(fixture.componentInstance.editFullName).toBe('Jane Doe');
    expect(fixture.componentInstance.editingProfile()).toBeTrue();
  });

  it('the edit form no longer offers the email or phone as free-text fields', () => {
    const fixture = create();
    fixture.componentInstance.startEdit();
    fixture.detectChanges();

    const form: HTMLElement = fixture.nativeElement.querySelector('.edit-form');
    expect(form.querySelectorAll('input').length).toBe(1);
    expect(form.querySelector('input[type="email"], input[type="tel"]')).toBeNull();
  });

  it('saveProfile sends only the name, updates auth info, exits edit mode and reloads', () => {
    userServiceSpy.updateProfile.and.returnValue(of({}));
    const fixture = create();
    fixture.componentInstance.startEdit();
    fixture.componentInstance.editFullName = '  New Name ';

    fixture.componentInstance.saveProfile();

    expect(userServiceSpy.updateProfile).toHaveBeenCalledWith({ fullName: 'New Name' });
    expect(authServiceSpy.updateUserInfo).toHaveBeenCalledWith({ fullName: 'New Name' });
    expect(fixture.componentInstance.editingProfile()).toBeFalse();
    expect(fixture.componentInstance.savingProfile()).toBeFalse();
  });

  it('saveProfile will not send a blank name', () => {
    const fixture = create();
    fixture.componentInstance.startEdit();
    fixture.componentInstance.editFullName = ' ';

    fixture.componentInstance.saveProfile();

    expect(userServiceSpy.updateProfile).not.toHaveBeenCalled();
  });

  it("saveProfile shows the server's reason on a 400", () => {
    userServiceSpy.updateProfile.and.returnValue(
      throwError(() => ({ status: 400, error: { message: 'Needs a verification code' } })),
    );
    const fixture = create();
    fixture.componentInstance.startEdit();

    fixture.componentInstance.saveProfile();

    expect(snackBarSpy.open).toHaveBeenCalledWith('Needs a verification code', 'Dismiss', jasmine.any(Object));
    expect(fixture.componentInstance.savingProfile()).toBeFalse();
  });

  it('shows a "Not verified" badge and a Verify action while the email is unverified', () => {
    const fixture = create();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('.vbadge--warn')?.textContent).toContain('Not verified');
    expect(el.querySelector('.banner-badge--warn')).not.toBeNull();
    expect(el.querySelector('.verify-nudge')).not.toBeNull();
  });

  it('shows "Verified" and no nudge once the email is verified', () => {
    userServiceSpy.getProfile.and.returnValue(of({ ...profile, isEmailVerified: true }));
    const fixture = create();
    const el: HTMLElement = fixture.nativeElement;

    expect(el.querySelector('.banner-badge--ok')?.textContent).toContain('Verified');
    expect(el.querySelector('.verify-nudge')).toBeNull();
    expect(el.querySelectorAll('.vbadge--warn').length).toBe(0);
  });

  it('Change opens the contact sheet for that detail', () => {
    userServiceSpy.sendEmailCode.and.returnValue(of({ message: 'sent' }));
    const fixture = create();

    fixture.componentInstance.openContactSheet('change-email');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-contact-verify-sheet')).not.toBeNull();
    fixture.componentInstance.contactSheet.set(null);
    fixture.detectChanges();
  });

  it('a completed change replaces the profile and the signed-in user details', () => {
    const fixture = create();
    const changed = { ...profile, email: 'new@x.com', isEmailVerified: true };

    fixture.componentInstance.onContactCompleted(changed);

    expect(fixture.componentInstance.profile()).toEqual(changed);
    expect(authServiceSpy.updateUserInfo).toHaveBeenCalledWith({ email: 'new@x.com', phone: '9999999999' });
  });

  it('saveProfile shows a generic error message on other failures', () => {
    userServiceSpy.updateProfile.and.returnValue(throwError(() => ({ status: 500 })));
    const fixture = create();
    fixture.componentInstance.startEdit();

    fixture.componentInstance.saveProfile();

    expect(snackBarSpy.open).toHaveBeenCalledWith(
      'Failed to save changes. Please try again.',
      'Dismiss',
      jasmine.any(Object),
    );
  });

  it('exposes the fixed list of serviceable states for the dropdown', () => {
    const fixture = create();
    expect(fixture.componentInstance.serviceableStates).toEqual(['Maharashtra']);
  });

  it('onNewStateChange/onEditStateChange reset the city when it is not valid for the new state', () => {
    const fixture = create();

    fixture.componentInstance.newCity = 'Nowhere';
    fixture.componentInstance.onNewStateChange();
    expect(fixture.componentInstance.newCity).toBe('Pune');

    fixture.componentInstance.editCity = 'Nowhere';
    fixture.componentInstance.onEditStateChange();
    expect(fixture.componentInstance.editCity).toBe('Pune');
  });

  it('isNewAddressValid requires all fields plus valid coordinates and a real state', () => {
    const fixture = create();
    expect(fixture.componentInstance.isNewAddressValid).toBeFalse();

    fixture.componentInstance.newLabel = 'Home';
    fixture.componentInstance.newPhone = '9876543210';
    fixture.componentInstance.newHouseNo = '1';
    fixture.componentInstance.newStreet = 'St';
    fixture.componentInstance.newArea = 'Area';
    fixture.componentInstance.newCity = 'Pune';
    fixture.componentInstance.newState = 'Maharashtra';
    fixture.componentInstance.newPincode = '411001';
    fixture.componentInstance.newLat = 18.5;
    fixture.componentInstance.newLng = 73.8;

    expect(fixture.componentInstance.isNewAddressValid).toBeTrue();
  });

  it('addAddress is a no-op when the form is invalid', () => {
    const fixture = create();
    fixture.componentInstance.addAddress();
    expect(userServiceSpy.saveAddress).not.toHaveBeenCalled();
  });

  it('addAddress composes the address and saves it, then resets and reloads on success', () => {
    userServiceSpy.saveAddress.and.returnValue(of({ message: 'ok' }));
    const fixture = create();
    fixture.componentInstance.newLabel = 'Home';
    fixture.componentInstance.newPhone = '9876543210';
    fixture.componentInstance.newHouseNo = '1';
    fixture.componentInstance.newStreet = 'St';
    fixture.componentInstance.newArea = 'Area';
    fixture.componentInstance.newCity = 'Pune';
    fixture.componentInstance.newState = 'Maharashtra';
    fixture.componentInstance.newPincode = '411001';
    fixture.componentInstance.newLat = 18.5;
    fixture.componentInstance.newLng = 73.8;

    fixture.componentInstance.addAddress();

    expect(userServiceSpy.saveAddress).toHaveBeenCalledWith(
      jasmine.objectContaining({ label: 'Home', phone: '9876543210', latitude: 18.5, longitude: 73.8 }),
    );
    expect(fixture.componentInstance.showAddressForm()).toBeFalse();
    expect(fixture.componentInstance.savingAddress()).toBeFalse();
  });

  it('cancelAddAddress resets all the new-address fields', () => {
    const fixture = create();
    fixture.componentInstance.newLabel = 'X';
    fixture.componentInstance.newPhone = '9876543210';
    fixture.componentInstance.newLat = 1;
    fixture.componentInstance.showAddressForm.set(true);

    fixture.componentInstance.cancelAddAddress();

    expect(fixture.componentInstance.newLabel).toBe('');
    expect(fixture.componentInstance.newPhone).toBe('');
    expect(fixture.componentInstance.newLat).toBeNull();
    expect(fixture.componentInstance.showAddressForm()).toBeFalse();
  });

  it('openAddAddressForm defaults the phone to the account phone and opens the form', () => {
    const fixture = create();
    fixture.componentInstance.openAddAddressForm();
    expect(fixture.componentInstance.newPhone).toBe('9999999999');
    expect(fixture.componentInstance.showAddressForm()).toBeTrue();
  });

  it('deleteAddress calls the service and reloads the profile', () => {
    userServiceSpy.deleteAddress.and.returnValue(of({}));
    const fixture = create();
    userServiceSpy.getProfile.calls.reset();

    fixture.componentInstance.deleteAddress(0);

    expect(userServiceSpy.deleteAddress).toHaveBeenCalledWith(0);
    expect(userServiceSpy.getProfile).toHaveBeenCalled();
  });

  it('startEditAddress parses the composed address back into fields', () => {
    const fixture = create();
    fixture.componentInstance.startEditAddress(0);

    expect(fixture.componentInstance.editLabel).toBe('Home');
    expect(fixture.componentInstance.editAddressPhone).toBe('9888877766');
    expect(fixture.componentInstance.editCity).toBe('Pune');
    expect(fixture.componentInstance.editState).toBe('Maharashtra');
    expect(fixture.componentInstance.editPincode).toBe('411001');
    expect(fixture.componentInstance.editLandmark).toBe('Landmark');
    expect(fixture.componentInstance.editingAddressIndex()).toBe(0);
  });

  it('cancelEditAddress resets the edit-address fields', () => {
    const fixture = create();
    fixture.componentInstance.startEditAddress(0);

    fixture.componentInstance.cancelEditAddress();

    expect(fixture.componentInstance.editingAddressIndex()).toBeNull();
    expect(fixture.componentInstance.editLabel).toBe('');
    expect(fixture.componentInstance.editAddressPhone).toBe('');
  });

  it('saveEditAddress deletes the old entry, re-saves, and reloads on success', () => {
    userServiceSpy.deleteAddress.and.returnValue(of({}));
    userServiceSpy.saveAddress.and.returnValue(of({ message: 'ok' }));
    const fixture = create();
    fixture.componentInstance.startEditAddress(0);

    fixture.componentInstance.saveEditAddress();

    expect(userServiceSpy.deleteAddress).toHaveBeenCalledWith(0);
    expect(userServiceSpy.saveAddress).toHaveBeenCalled();
    expect(fixture.componentInstance.editingAddressIndex()).toBeNull();
  });

  it('logout asks for confirmation rather than signing out on the tap', () => {
    const fixture = create();
    const confirm = TestBed.inject(LogoutConfirmService);
    spyOn(confirm, 'request');

    fixture.componentInstance.logout();

    expect(confirm.request).toHaveBeenCalled();
    expect(authServiceSpy.logout).not.toHaveBeenCalled();
  });

  it('getInitials prefers the profile name, falling back to the auth user', () => {
    const fixture = create();
    expect(fixture.componentInstance.getInitials()).toBe('JD');
  });

  it('onNewLocationConfirmed / onEditLocationConfirmed set coordinates and hide their pickers', () => {
    const fixture = create();
    fixture.componentInstance.showNewMapPicker.set(true);
    fixture.componentInstance.onNewLocationConfirmed({ lat: 1, lng: 2 });
    expect(fixture.componentInstance.newLat).toBe(1);
    expect(fixture.componentInstance.newLng).toBe(2);
    expect(fixture.componentInstance.showNewMapPicker()).toBeFalse();

    fixture.componentInstance.showEditMapPicker.set(true);
    fixture.componentInstance.onEditLocationConfirmed({ lat: 3, lng: 4 });
    expect(fixture.componentInstance.editLat).toBe(3);
    expect(fixture.componentInstance.editLng).toBe(4);
    expect(fixture.componentInstance.showEditMapPicker()).toBeFalse();
  });
});
