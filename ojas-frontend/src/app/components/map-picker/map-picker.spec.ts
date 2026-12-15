import { TestBed } from '@angular/core/testing';
import { MapPicker } from './map-picker';

describe('MapPicker', async () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [MapPicker],
    });
  });

  function create() {
    const fixture = TestBed.createComponent(MapPicker);
    return fixture;
  }

  /** The map is built a frame after the first render (so the page around it paints first). */
  function mapStarted(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  }

  afterEach(() => {
    // Ensure any created Leaflet map instances don't leak between tests.
  });

  it('should create and initialize the map at the default center when no initial lat/lng given', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake((success: PositionCallback) => {
      // Don't resolve, simulate a pending geolocation request.
    });
    const fixture = create();
    fixture.detectChanges();
    await mapStarted();

    expect(fixture.componentInstance).toBeTruthy();
    expect(fixture.componentInstance.centerLat).toBeCloseTo(18.5204, 3);
    expect(fixture.componentInstance.centerLng).toBeCloseTo(73.8567, 3);

    fixture.destroy();
  });

  it('uses the provided initialLat/initialLng and skips useCurrentLocation()', async () => {
    const geoSpy = spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 19.076;
    fixture.componentInstance.initialLng = 72.8777;
    fixture.detectChanges();
    await mapStarted();

    expect(fixture.componentInstance.centerLat).toBeCloseTo(19.076, 3);
    expect(fixture.componentInstance.centerLng).toBeCloseTo(72.8777, 3);
    expect(geoSpy).not.toHaveBeenCalled();

    fixture.destroy();
  });

  it('useCurrentLocation() success sets locating false and updates the map view', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake(
      (success: PositionCallback) => {
        success({
          coords: { latitude: 20, longitude: 74, accuracy: 1 } as GeolocationCoordinates,
          timestamp: Date.now(),
        } as GeolocationPosition);
      },
    );
    const fixture = create();
    fixture.detectChanges();
    await mapStarted();

    expect(fixture.componentInstance.locating()).toBeFalse();
    expect(fixture.componentInstance.locateError()).toBe('');

    fixture.destroy();
  });

  it('useCurrentLocation() failure sets locateError and locating false', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake(
      (_success: PositionCallback, error?: PositionErrorCallback) => {
        // A real GeolocationPositionError carries these constants; the component
        // distinguishes a denied permission from a failed fix by them.
        error?.({
          code: 1,
          message: 'denied',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
      },
    );
    const fixture = create();
    fixture.detectChanges();
    await mapStarted();

    expect(fixture.componentInstance.locating()).toBeFalse();
    expect(fixture.componentInstance.locateError()).toBe(
      'Location permission denied. Search for your area or pin it manually.',
    );

    fixture.destroy();
  });

  it('useCurrentLocation() reports a vague fix differently from a denied one', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake(
      (_success: PositionCallback, error?: PositionErrorCallback) => {
        error?.({
          code: 3,
          message: 'timeout',
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
      },
    );
    const fixture = create();
    fixture.detectChanges();
    await mapStarted();

    expect(fixture.componentInstance.locateError()).toBe(
      'Could not get an accurate fix. Search for your area or pin it manually.',
    );

    fixture.destroy();
  });

  it('useCurrentLocation() sets an error when geolocation is unsupported', async () => {
    const fixture = create();
    fixture.componentInstance.initialLat = 19; // skip auto-locate in ngAfterViewInit
    fixture.componentInstance.initialLng = 72;
    fixture.detectChanges();
    await mapStarted();

    const originalGeolocation = navigator.geolocation;
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });

    fixture.componentInstance.useCurrentLocation();

    expect(fixture.componentInstance.locateError()).toBe('Location access is not supported on this device.');

    Object.defineProperty(navigator, 'geolocation', { value: originalGeolocation, configurable: true });
    fixture.destroy();
  });

  it('confirm() emits locationConfirmed with the current center', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 21;
    fixture.componentInstance.initialLng = 75;
    fixture.detectChanges();
    await mapStarted();

    let emitted: { lat: number; lng: number; address?: string } | undefined;
    fixture.componentInstance.locationConfirmed.subscribe((v) => (emitted = v));

    fixture.componentInstance.confirm();

    // address is omitted until reverse geocoding resolves a label for the pin.
    expect(emitted).toEqual({ lat: 21, lng: 75, address: undefined });
    fixture.destroy();
  });

  it('cancel() emits cancelled', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 21;
    fixture.componentInstance.initialLng = 75;
    fixture.detectChanges();
    await mapStarted();

    let called = false;
    fixture.componentInstance.cancelled.subscribe(() => (called = true));

    fixture.componentInstance.cancel();

    expect(called).toBeTrue();
    fixture.destroy();
  });

  it('does not build the map inside the first render, so the page around it can paint first', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 21;
    fixture.componentInstance.initialLng = 75;
    fixture.detectChanges();

    expect((fixture.componentInstance as any).map).toBeNull();
    // Already pinned where it will open, so confirming in that frame is still right.
    expect(fixture.componentInstance.centerLat).toBe(21);

    await mapStarted();
    expect((fixture.componentInstance as any).map).toBeTruthy();
    fixture.destroy();
  });

  it('reports where the pin rests, for a page that prices delivery live', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 21;
    fixture.componentInstance.initialLng = 75;
    const settled: { lat: number; lng: number }[] = [];
    fixture.componentInstance.pinSettled.subscribe((p) => settled.push(p));
    fixture.detectChanges();
    await mapStarted();
    await new Promise((r) => setTimeout(r, 300));

    expect(settled).toEqual([{ lat: 21, lng: 75 }]);
    fixture.destroy();
  });

  it('ngOnDestroy removes the underlying map', async () => {
    spyOn(navigator.geolocation, 'getCurrentPosition');
    const fixture = create();
    fixture.componentInstance.initialLat = 21;
    fixture.componentInstance.initialLng = 75;
    fixture.detectChanges();
    await mapStarted();

    const map = (fixture.componentInstance as any).map;
    expect(map).toBeTruthy();
    const removeSpy = spyOn(map, 'remove').and.callThrough();

    fixture.componentInstance.ngOnDestroy();

    expect(removeSpy).toHaveBeenCalled();
    expect((fixture.componentInstance as any).map).toBeNull();
  });
});
