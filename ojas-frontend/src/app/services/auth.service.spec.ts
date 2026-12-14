import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { environment } from '../../environments/environment';
import { AuthResponse } from '../models/interfaces';

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;
  let router: Router;
  let reloadPage: jasmine.Spy;

  /** Must match SESSION_SWITCH_NOTICE_MS in auth.service.ts. */
  const SESSION_SWITCH_NOTICE_MS = 1600;
  /** Must match LOGOUT_TIMEOUT_MS in auth.service.ts. */
  const LOGOUT_TIMEOUT_MS = 6000;

  const authResponse: AuthResponse = {
    id: 'u1',
    fullName: 'Jane Doe',
    email: 'jane@example.com',
    phone: '9876543210',
    role: 'customer',
    csrfToken: 'csrf-abc',
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    // The app is zoneless, so fakeAsync/tick aren't available - Jasmine's own clock is what
    // stands in for the delay between the switch notice appearing and the page reloading.
    // It has to be installed before any setTimeout this suite cares about is scheduled.
    jasmine.clock().install();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  afterEach(() => {
    sessionStorage.clear();
    jasmine.clock().uninstall();
    httpMock?.verify();
    localStorage.clear();
  });

  function setup() {
    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    // A resync ends in a real page reload, which inside a test runner takes the whole suite
    // down with it. Every test that starts one must also run the timer out on Jasmine's clock, so
    // the call lands on this spy while it is still installed rather than on the real thing
    // after Jasmine has restored it.
    reloadPage = spyOn(service as unknown as { reloadPage: () => void }, 'reloadPage');
  }

  it('should be created with no user when localStorage is empty', () => {
    setup();
    expect(service.user()).toBeNull();
    expect(service.isLoggedIn()).toBeFalse();
    expect(service.role()).toBe('customer');
    expect(service.isAdmin()).toBeFalse();
    expect(service.isDelivery()).toBeFalse();
  });

  it('should seed the user signal from localStorage on construction', () => {
    localStorage.setItem('ojas_user', JSON.stringify(authResponse));
    setup();
    expect(service.user()).toEqual(authResponse);
    expect(service.isLoggedIn()).toBeTrue();
  });

  it('should remove legacy shared-cart keys on construction', () => {
    localStorage.setItem('ojas_cart', '[{"old":true}]');
    localStorage.setItem('ojas_checkout', '[{"old":true}]');
    setup();
    expect(localStorage.getItem('ojas_cart')).toBeNull();
    expect(localStorage.getItem('ojas_checkout')).toBeNull();
  });

  it('isAdmin/isDelivery reflect role from user', () => {
    setup();
    service.saveAuth({ ...authResponse, role: 'admin' });
    expect(service.isAdmin()).toBeTrue();
    expect(service.isDelivery()).toBeFalse();

    service.saveAuth({ ...authResponse, role: 'delivery' });
    expect(service.isAdmin()).toBeFalse();
    expect(service.isDelivery()).toBeTrue();
  });

  it('register() posts to /auth/register', () => {
    setup();
    const req = { fullName: 'A', email: 'a@b.com', phone: '9999999999', password: 'secret', turnstileToken: 'tok' };
    const pending = { email: 'a@b.com', message: 'Check your inbox' };
    service.register(req).subscribe((res) => expect(res).toEqual(pending));
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/register`);
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual(req);
    call.flush(pending);
  });

  it('verifyEmailOtp() posts to /auth/verify-email-otp', () => {
    setup();
    const req = { email: 'a@b.com', code: '123456' };
    const step = {
      message: 'ok',
      emailVerified: true,
      phoneVerified: true,
      email: 'a@b.com',
      phone: '9876543210',
      session: authResponse,
    };
    service.verifyEmailOtp(req).subscribe((res) => expect(res).toEqual(step));
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/verify-email-otp`);
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual(req);
    call.flush(step);
  });

  it('resendEmailOtp() posts to /auth/resend-email-otp', () => {
    setup();
    const req = { email: 'a@b.com' };
    const res = { message: 'ok' };
    service.resendEmailOtp(req).subscribe((r) => expect(r).toEqual(res));
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/resend-email-otp`);
    expect(call.request.method).toBe('POST');
    expect(call.request.body).toEqual(req);
    call.flush(res);
  });

  it('login() posts to /auth/login', () => {
    setup();
    const req = { identifier: 'a@b.com', password: 'secret', turnstileToken: 'tok' };
    service.login(req).subscribe((res) => expect(res).toEqual(authResponse));
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/login`);
    expect(call.request.method).toBe('POST');
    call.flush(authResponse);
  });

  it('createStaff() posts to /auth/staff', () => {
    setup();
    const req = {
      fullName: 'Staff',
      email: 's@b.com',
      phone: '9999999999',
      password: 'secret',
      role: 'delivery' as const,
    };
    service.createStaff(req).subscribe();
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/staff`);
    expect(call.request.method).toBe('POST');
    call.flush({ id: 's1', fullName: 'Staff', email: 's@b.com', phone: '9999999999', role: 'delivery' });
  });

  it('ping() fires a GET and swallows errors', () => {
    setup();
    service.ping();
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/ping`);
    expect(call.request.method).toBe('GET');
    // Should not throw even on error response, since subscribe has error: () => {}
    expect(() => call.flush('boom', { status: 500, statusText: 'Server Error' })).not.toThrow();
  });

  it('saveAuth() persists to localStorage and sets the user signal', () => {
    setup();
    service.saveAuth(authResponse);
    expect(service.user()).toEqual(authResponse);
    expect(JSON.parse(localStorage.getItem('ojas_user')!)).toEqual(authResponse);
  });

  it('logout() holds the local session until the server has answered, then clears and navigates', () => {
    // The wait is what stops a slow logout response landing on top of a subsequent login and
    // deleting its brand-new cookies - see the comment on AuthService.logout.
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    service.logout();

    const call = httpMock.expectOne(`${environment.apiUrl}/auth/logout`);
    expect(call.request.method).toBe('POST');
    expect(service.user()).withContext('still signed in until the server confirms').toEqual(authResponse);
    expect(router.navigateByUrl).not.toHaveBeenCalled();

    call.flush('');

    expect(localStorage.getItem('ojas_user')).toBeNull();
    expect(service.user()).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('logout() still completes locally when the server call fails', () => {
    // A logout must never be something the user can be denied.
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    service.logout();

    const call = httpMock.expectOne(`${environment.apiUrl}/auth/logout`);
    expect(() => call.flush('boom', { status: 500, statusText: 'Server Error' })).not.toThrow();

    expect(localStorage.getItem('ojas_user')).toBeNull();
    expect(service.user()).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('logout() cancels the request when the server is too slow, so it cannot land later', () => {
    // This is the whole point of the ceiling. On a cold Render instance the logout response can
    // take far longer than the user takes to sign in again, and it carries expired Set-Cookie
    // headers - landing after a fresh sign-in it would delete that new session's cookies.
    // Unsubscribing cancels the request, so an abandoned logout is aborted rather than left in
    // flight to arrive at the worst possible moment.
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    service.logout();
    const call = httpMock.expectOne(`${environment.apiUrl}/auth/logout`);
    expect(call.cancelled).toBeFalse();

    jasmine.clock().tick(LOGOUT_TIMEOUT_MS + 1);

    expect(call.cancelled).withContext('the abandoned request must be aborted').toBeTrue();
    // And the user is signed out locally regardless - a logout must never be deniable.
    expect(service.user()).toBeNull();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('syncSession() adopts a newer profile from the server without disturbing the session', () => {
    setup();
    service.saveAuth(authResponse);

    service.syncSession(true);

    httpMock.expectOne(`${environment.apiUrl}/auth/session`).flush({
      ...authResponse,
      fullName: 'Jane Renamed',
      csrfToken: 'csrf-abc',
    });

    expect(service.user()?.fullName).toBe('Jane Renamed');
    expect(service.sessionChange()).toBeNull();
  });

  it('syncSession() ignores an empty session body instead of treating it as a stranger', () => {
    // An API that predates /auth/session describing the session answers 200 with no body, which
    // parses to null. That is exactly what a new frontend gets while the old backend is still
    // live during a split deploy - and reading an id off it would make every signed-in tab
    // decide it belonged to someone else and reload itself, over and over.
    setup();
    service.saveAuth(authResponse);

    service.syncSession(true);
    httpMock.expectOne(`${environment.apiUrl}/auth/session`).flush(null);

    expect(service.sessionChange()).toBeNull();
    expect(service.user()).toEqual(authResponse);

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('syncSession() makes no request when nobody is signed in', () => {
    setup();
    service.syncSession(true);
    httpMock.expectNone(`${environment.apiUrl}/auth/session`);
  });

  it('onServerIdentity() ignores a response served for the account already signed in', () => {
    setup();
    service.saveAuth(authResponse);

    service.onServerIdentity(authResponse.id);

    httpMock.expectNone(`${environment.apiUrl}/auth/session`);
    expect(service.sessionChange()).toBeNull();
  });

  it('onServerIdentity() resynchronises when the cookie turns out to belong to someone else', () => {
    // This is the two-tab data leak: the cached user says one person, the cookie says another,
    // and without this the page renders the first name over the second person's data.
    setup();
    service.saveAuth(authResponse);

    service.onServerIdentity('someone-else');

    httpMock.expectOne(`${environment.apiUrl}/auth/session`).flush({
      id: 'someone-else',
      fullName: 'Rajesh Kumar',
      email: 'rajesh@example.com',
      phone: '7057428881',
      role: 'customer',
      csrfToken: 'csrf-xyz',
    });

    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Rajesh' });
    // The reloaded app must come up as the account the cookie actually belongs to.
    expect(service.user()?.id).toBe('someone-else');
    expect(service.user()?.csrfToken).toBe('csrf-xyz');

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).toHaveBeenCalled();
  });

  it('onServerIdentity() only ever starts one resync, however many signals arrive', () => {
    setup();
    service.saveAuth(authResponse);

    service.onServerIdentity('someone-else');
    httpMock.expectOne(`${environment.apiUrl}/auth/session`).flush({
      id: 'someone-else',
      fullName: 'Rajesh Kumar',
      email: 'rajesh@example.com',
      phone: '7057428881',
      role: 'customer',
      csrfToken: 'csrf-xyz',
    });

    // The identity header rides on every response, so this fires repeatedly while the notice
    // is up. It must not queue a second reload or a second /auth/session call.
    service.onServerIdentity('someone-else');
    httpMock.expectNone(`${environment.apiUrl}/auth/session`);

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('onServerIdentity() still covers the page when the new identity cannot be fetched', () => {
    setup();
    service.saveAuth(authResponse);

    service.onServerIdentity('someone-else');

    httpMock
      .expectOne(`${environment.apiUrl}/auth/session`)
      .flush('nope', { status: 500, statusText: 'Server Error' });

    // Who it is now is unknown, but it is definitely not who this tab was showing.
    expect(service.sessionChange()).toEqual({ kind: 'switched', name: '' });

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).toHaveBeenCalled();
  });

  // ---------------------------------------------------------------------------------------
  // Signing into a second account and straight back into the first.
  //
  // All three of these came out of a real report: a tab left sitting on "Switching to <name>"
  // that never resolved. It was not one hang but a reload loop - the notice reappearing on every
  // fresh load - and the engine driving it was a stale identity header being acted on after the
  // situation it described had already been undone.
  // ---------------------------------------------------------------------------------------

  it('onServerIdentity() does not switch when the server says this tab was right all along', () => {
    setup();
    service.saveAuth(authResponse);

    // A response served for another account arrives - true when it was sent, but the user has
    // signed back into this account by the time we can ask about it.
    service.onServerIdentity('someone-else');
    httpMock
      .expectOne(`${environment.apiUrl}/auth/session`)
      .flush({ ...authResponse, csrfToken: 'csrf-rotated' });

    // Nothing to adopt: no notice, and above all no reload. Acting here is what looped.
    expect(service.sessionChange()).toBeNull();
    expect(service.user()?.id).toBe(authResponse.id);
    // The newer CSRF token is still taken - that is the one thing the response did know better.
    expect(service.user()?.csrfToken).toBe('csrf-rotated');

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS + 50);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('a sign-in arriving during the sign-out notice supersedes it', () => {
    setup();
    service.saveAuth(authResponse);

    // The login screen clears the session and writes the new one back to back, well inside the
    // 1.6s notice window.
    service.onOtherTabSessionChange(null);
    expect(service.sessionChange()).toEqual({ kind: 'signed-out' });

    const rajesh = { ...authResponse, id: 'u2', fullName: 'Rajesh Kumar' };
    service.onOtherTabSessionChange(JSON.stringify(rajesh));

    // The later event wins. Dropping it used to send a browser that had just signed in to the
    // login screen instead, signed out.
    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Rajesh' });

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS + 50);
    expect(reloadPage).toHaveBeenCalled();
  });

  it('a second switch during the notice reloads into the latest account, not the first', () => {
    setup();
    service.saveAuth(authResponse);

    service.onOtherTabSessionChange(JSON.stringify({ ...authResponse, id: 'u2', fullName: 'Rajesh Kumar' }));
    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Rajesh' });

    // They switch again before the first reload has fired.
    jasmine.clock().tick(400);
    service.onOtherTabSessionChange(JSON.stringify({ ...authResponse, id: 'u3', fullName: 'Leena Kulkarni' }));
    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Leena' });

    // The reload is re-armed from the later change, so it is still pending at the point the
    // first one would have fired.
    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS - 500);
    expect(reloadPage).not.toHaveBeenCalled();

    jasmine.clock().tick(600);
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('gives up on reloading rather than cycling forever', () => {
    setup();
    service.saveAuth(authResponse);
    const navigate = spyOn(router, 'navigateByUrl');

    // Stand in for a tab that has already reloaded its way to the ceiling without ever settling.
    sessionStorage.setItem('ojas_resync_streak', '3');

    service.onOtherTabSessionChange(JSON.stringify({ ...authResponse, id: 'u2', fullName: 'Rajesh Kumar' }));
    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS + 50);

    // A screen that says "Switching to ..." while the tab reloads behind it is a worse failure
    // than the mismatch it is fixing, because nothing the visitor does can escape it. The login
    // screen is somewhere they can actually act.
    expect(reloadPage).not.toHaveBeenCalled();
    expect(service.sessionChange()).toBeNull();
    expect(service.user()).toBeNull();
    // A customer stays on the page they were on - here the home page - rather than being sent
    // to sign in. See the leaveEndedSession tests below.
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('ojas_resync_streak')).toBeNull();
  });

  it('retires the resync streak once the server confirms who this tab is', () => {
    setup();
    service.saveAuth(authResponse);
    sessionStorage.setItem('ojas_resync_streak', '2');

    service.syncSession(true);
    httpMock.expectOne(`${environment.apiUrl}/auth/session`).flush(authResponse);

    // The reload that got here worked, so an unrelated switch weeks later must start from zero.
    expect(sessionStorage.getItem('ojas_resync_streak')).toBeNull();
  });

  it('onOtherTabSessionChange() resynchronises when another tab signs in as someone else', () => {
    setup();
    service.saveAuth(authResponse);

    service.onOtherTabSessionChange(
      JSON.stringify({ ...authResponse, id: 'u2', fullName: 'Rajesh Kumar', csrfToken: 'csrf-2' }),
    );

    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Rajesh' });

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).toHaveBeenCalled();
  });

  it('onOtherTabSessionChange() takes a rotated CSRF token from the same account without reloading', () => {
    // The token rotates on every silent refresh and only the tab that made that call learns the
    // new value; without this every mutating request from this tab would be rejected as forged.
    setup();
    service.saveAuth(authResponse);

    service.onOtherTabSessionChange(JSON.stringify({ ...authResponse, csrfToken: 'csrf-rotated' }));

    expect(service.getCsrfToken()).toBe('csrf-rotated');
    expect(service.sessionChange()).toBeNull();

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('onOtherTabSessionChange() signs this tab out when another tab signs out', () => {
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    service.onOtherTabSessionChange(null);

    expect(service.sessionChange()).toEqual({ kind: 'signed-out' });
    expect(service.user()).toBeNull();
    expect(localStorage.getItem('ojas_user')).toBeNull();

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    // A customer on a public page stays on it, signed out.
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(service.sessionChange()).toBeNull();
    // Signing out is not a resync - the app is not rebuilt, it just leaves.
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('onOtherTabSessionChange() does nothing when nobody was signed in here anyway', () => {
    setup();

    service.onOtherTabSessionChange(null);

    expect(service.sessionChange()).toBeNull();
  });

  it('treats an unparseable cached user as signed out rather than throwing', () => {
    // A corrupt entry would otherwise take the app down at construction, before a single route
    // renders, with no way to clear it short of the browser's own devtools.
    localStorage.setItem('ojas_user', 'not-json{');
    setup();

    expect(service.user()).toBeNull();
    expect(service.isLoggedIn()).toBeFalse();
  });

  it('getDefaultRouteForRole() maps roles to routes', () => {
    setup();
    expect(service.getDefaultRouteForRole('admin')).toBe('/admin');
    expect(service.getDefaultRouteForRole('delivery')).toBe('/delivery/orders');
    expect(service.getDefaultRouteForRole('customer')).toBe('/');
  });

  it('getDefaultRouteForRole() defaults to the current role when no argument given', () => {
    setup();
    service.saveAuth({ ...authResponse, role: 'admin' });
    expect(service.getDefaultRouteForRole()).toBe('/admin');
  });

  it('getCsrfToken() returns the token from the current user, or null when logged out', () => {
    setup();
    expect(service.getCsrfToken()).toBeNull();
    service.saveAuth(authResponse);
    expect(service.getCsrfToken()).toBe('csrf-abc');
  });

  it('getToken() always returns null', () => {
    setup();
    expect(service.getToken()).toBeNull();
  });

  it('updateUserInfo() merges updates into the current user and persists them', () => {
    setup();
    service.saveAuth(authResponse);
    service.updateUserInfo({ fullName: 'New Name' });
    expect(service.user()?.fullName).toBe('New Name');
    expect(service.user()?.email).toBe(authResponse.email);
    expect(JSON.parse(localStorage.getItem('ojas_user')!).fullName).toBe('New Name');
  });

  it('updateUserInfo() is a no-op when there is no current user', () => {
    setup();
    service.updateUserInfo({ fullName: 'New Name' });
    expect(service.user()).toBeNull();
  });

  // ---------- a silent refresh that fails ----------

  function failRefresh(status: number) {
    service.refreshOnce().subscribe({ error: () => {} });
    httpMock
      .expectOne(`${environment.apiUrl}/auth/refresh`)
      .flush('refused', { status, statusText: 'Refused' });
  }

  it('a customer whose session ends on an account-only page goes home, not to sign in', () => {
    setup();
    service.saveAuth(authResponse);
    spyOnProperty(router, 'url', 'get').and.returnValue('/my-orders?order=o1');
    spyOn(router, 'navigateByUrl');

    failRefresh(401);

    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('staff whose session ends go to the sign-in screen they work from', () => {
    setup();
    service.saveAuth({ ...authResponse, role: 'admin' });
    spyOn(router, 'navigateByUrl');

    failRefresh(401);

    expect(router.navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('staff sign out to the sign-in screen; customers back to the shop', () => {
    setup();
    service.saveAuth({ ...authResponse, role: 'delivery' });
    spyOn(router, 'navigateByUrl');

    service.logout();
    httpMock.expectOne(`${environment.apiUrl}/auth/logout`).flush('');

    expect(router.navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('a refused refresh ends the session here without asking the server to log out', () => {
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    failRefresh(401);

    // Logout revokes whichever session the browser's cookie belongs to by the time it arrives,
    // which may be a sign-in another tab has only just made. The server already cleared the
    // cookie that failed, so there is nothing on its side left to end.
    httpMock.expectNone(`${environment.apiUrl}/auth/logout`);
    expect(service.user()).toBeNull();
    expect(localStorage.getItem('ojas_user')).toBeNull();
    // Left where they were: the shop works signed out, and a sign-in form in place of the
    // product they were looking at was the first thing a returning visitor saw.
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('a refused refresh moves onto the account another tab has since signed into', () => {
    // The case behind "logging into another account in a second tab signed both out": this tab's
    // refresh is refused because the browser's session now belongs to somebody else.
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');
    // Another tab's write - the storage event only fires elsewhere, never in the tab that wrote.
    localStorage.setItem(
      'ojas_user',
      JSON.stringify({ ...authResponse, id: 'u2', fullName: 'Rajesh Kumar', csrfToken: 'csrf-other' }),
    );

    failRefresh(401);

    httpMock.expectNone(`${environment.apiUrl}/auth/logout`);
    expect(service.sessionChange()).toEqual({ kind: 'switched', name: 'Rajesh' });
    expect(router.navigateByUrl).not.toHaveBeenCalled();

    jasmine.clock().tick(SESSION_SWITCH_NOTICE_MS);
    expect(reloadPage).toHaveBeenCalled();
  });

  it('a refused refresh takes the same account\'s newer tokens from a tab that refreshed first', () => {
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');
    localStorage.setItem('ojas_user', JSON.stringify({ ...authResponse, csrfToken: 'csrf-newer' }));

    failRefresh(401);

    expect(service.user()?.id).toBe('u1');
    expect(service.getCsrfToken()).toBe('csrf-newer');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('a throttled refresh leaves the session exactly as it was', () => {
    setup();
    service.saveAuth(authResponse);
    spyOn(router, 'navigateByUrl');

    failRefresh(429);

    httpMock.expectNone(`${environment.apiUrl}/auth/logout`);
    expect(service.user()).toEqual(authResponse);
    expect(JSON.parse(localStorage.getItem('ojas_user')!)).toEqual(authResponse);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
});
