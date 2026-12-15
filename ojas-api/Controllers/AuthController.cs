using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using OjasApi.Models;
using OjasApi.Services;

namespace OjasApi.Controllers;

[ApiController]
[Route("api/[controller]")]
[EnableRateLimiting("auth")]
public class AuthController : ControllerBase
{
    private const string AuthCookieName = "ojas_auth";
    private const string CsrfCookieName = "ojas_csrf";
    private const string RefreshCookieName = "ojas_refresh";
    private const string DeviceCookieName = "ojas_device";
    private const string PhoneTicketCookieName = "ojas_phone_ticket";

    // Deliberately long-lived: this cookie *is* the device binding, so it has to outlive
    // ordinary sessions - a staff member logging out at the end of a shift must not have to
    // re-enrol the next morning. 400 days is the maximum Chrome will honour.
    private static readonly TimeSpan DeviceCookieLifetime = TimeSpan.FromDays(400);

    // Must match AuthService's own lifetimes - these govern how long the browser keeps offering
    // each cookie; the token's claims and its stored expiry are what the server actually
    // enforces. A session's length now depends on whose it is, so these do too: a staff cookie
    // that outlived its token would leave a phone carrying a credential the server stopped
    // honouring hours ago.
    private const int AccessTokenMinutes = 15;

    // The cookie has to outlast the token it carries, or the browser would drop a credential the
    // server would still have honoured - so it tracks the *absolute* ceiling, not the sliding idle
    // window. Taken straight from AuthService so the two cannot drift apart.
    private static TimeSpan SessionCookieLifetimeFor(string? role) =>
        AuthService.MaxSessionLifetimeFor(role);

    private readonly AuthService _authService;
    private readonly OtpService _otpService;
    private readonly DeviceService _deviceService;
    private readonly StaffInviteService _inviteService;
    private readonly ITurnstileVerifier _turnstileVerifier;
    private readonly Msg91WidgetVerifier _phoneWidgetVerifier;
    private readonly IWebHostEnvironment _env;
    private readonly ILogger<AuthController> _logger;

    public AuthController(
        AuthService authService,
        OtpService otpService,
        DeviceService deviceService,
        StaffInviteService inviteService,
        ITurnstileVerifier turnstileVerifier,
        Msg91WidgetVerifier phoneWidgetVerifier,
        IWebHostEnvironment env,
        ILogger<AuthController> logger)
    {
        _authService = authService;
        _otpService = otpService;
        _deviceService = deviceService;
        _inviteService = inviteService;
        _turnstileVerifier = turnstileVerifier;
        _phoneWidgetVerifier = phoneWidgetVerifier;
        _env = env;
        _logger = logger;
    }

    private string? RawDeviceId =>
        Request.Cookies.TryGetValue(DeviceCookieName, out var id) && !string.IsNullOrWhiteSpace(id)
            ? id
            : null;

    private string CurrentDeviceLabel =>
        DeviceService.DescribeDevice(Request.Headers.UserAgent.ToString());

    private Task<bool> VerifyTurnstileAsync(string token) =>
        _turnstileVerifier.VerifyAsync(token, HttpContext.Connection.RemoteIpAddress?.ToString());

    private CookieOptions BuildAuthCookieOptions() => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.None,
        Path = "/",
        Expires = DateTimeOffset.UtcNow.AddMinutes(AccessTokenMinutes)
    };

    // Lives as long as the refresh token, not the access token - it needs to still be valid
    // whenever a silent /refresh call reissues a fresh access token partway through the session.
    private CookieOptions BuildCsrfCookieOptions(string? role) => new()
    {
        HttpOnly = false,
        Secure = true,
        SameSite = SameSiteMode.None,
        Path = "/",
        Expires = DateTimeOffset.UtcNow.Add(SessionCookieLifetimeFor(role))
    };

    // Scoped to /api/auth only (not "/") - it's never needed outside login/refresh/logout, so
    // there's no reason for it to ride along on every single API request.
    private CookieOptions BuildRefreshCookieOptions(string? role) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.None,
        Path = "/api/auth",
        Expires = DateTimeOffset.UtcNow.Add(SessionCookieLifetimeFor(role))
    };

    // HttpOnly is the whole point: script on the page can't read the device id, so an XSS bug
    // can't exfiltrate the thing that makes this device trusted. Scoped to /api/auth because
    // login, refresh and enrolment are the only endpoints that ever consult it.
    // Only the phone sign-in endpoint ever reads it, and it is worthless after fifteen minutes.
    private CookieOptions BuildPhoneTicketCookieOptions() => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.None,
        Path = "/api/auth/phone-signin",
        Expires = DateTimeOffset.UtcNow.Add(PhoneSignupTicket.Lifetime)
    };

    private CookieOptions BuildDeviceCookieOptions() => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.None,
        Path = "/api/auth",
        Expires = DateTimeOffset.UtcNow.Add(DeviceCookieLifetime)
    };

    /// <summary>Sets the auth+CSRF+refresh cookies for a verified session and returns the
    /// response body every login-equivalent endpoint (login, register-verify, refresh,
    /// bootstrap-admin) shares.</summary>
    private AuthResponse IssueSession(AuthResult result)
    {
        var csrfToken = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        Response.Cookies.Append(AuthCookieName, result.Token, BuildAuthCookieOptions());
        Response.Cookies.Append(RefreshCookieName, result.RefreshToken, BuildRefreshCookieOptions(result.User.Role));
        Response.Cookies.Append(CsrfCookieName, csrfToken, BuildCsrfCookieOptions(result.User.Role));

        // Only set when this session also bound a new device (enrolment or first-admin
        // bootstrap); ordinary logins reuse the cookie the browser already holds.
        if (result.RawDeviceId != null)
            Response.Cookies.Append(DeviceCookieName, result.RawDeviceId, BuildDeviceCookieOptions());

        return result.User with { CsrfToken = csrfToken };
    }

    /// <summary>The grace-replay half of a refresh: a new access token, and deliberately nothing
    /// else. No refresh cookie, because the browser's jar already holds the successor the other
    /// tab was issued and overwriting it would fork the session family (see
    /// AuthService.RefreshAsync); and no new CSRF token, because the two tabs share that cookie
    /// too and rotating it here would leave whichever tab didn't make this call holding a value
    /// the server no longer recognises.</summary>
    private AuthResponse RenewAccessTokenOnly(AuthResult result)
    {
        Response.Cookies.Append(AuthCookieName, result.Token, BuildAuthCookieOptions());

        if (Request.Cookies.TryGetValue(CsrfCookieName, out var csrfToken) &&
            !string.IsNullOrWhiteSpace(csrfToken))
        {
            return result.User with { CsrfToken = csrfToken };
        }

        // No CSRF cookie to preserve - issue one, otherwise this caller would be left unable to
        // make any mutating request at all.
        var freshCsrf = Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(32));
        Response.Cookies.Append(CsrfCookieName, freshCsrf, BuildCsrfCookieOptions(result.User.Role));
        return result.User with { CsrfToken = freshCsrf };
    }

    [HttpGet("ping")]
    [DisableRateLimiting]
    public IActionResult Ping() => Ok("pong");

    // Who the cookie in this browser actually belongs to. The frontend caches the signed-in
    // user in localStorage so the first paint isn't blank, but cookies and localStorage are
    // shared by every tab in a browser profile - sign into a second account in one tab and the
    // first tab's cache is describing someone the cookie no longer refers to. This is the
    // answer that cache gets reconciled against, on load and whenever a tab is brought back to
    // the foreground, so a stale cache can never be rendered over another account's data.
    //
    // It also still does the job it was originally added for: a session that expired
    // server-side is detected on load rather than at whatever moment the user happens to
    // trigger an authenticated request.
    [HttpGet("session")]
    [Authorize]
    [DisableRateLimiting]
    public async Task<ActionResult<SessionResponse>> Session()
    {
        var userId = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrWhiteSpace(userId))
            return Unauthorized();

        var user = await _authService.FindByIdAsync(userId);
        if (user == null)
            return Unauthorized();

        // The CSRF token comes back too, because a tab that discovers it was holding the wrong
        // account is also holding that account's CSRF token, and every mutating request it makes
        // from here would be rejected. This discloses nothing: ojas_csrf is deliberately not
        // HttpOnly, so same-origin script can already read it, and a cross-site caller can
        // neither read this response nor send the cookie that produced it. All this does is
        // hand back the value the caller itself just presented.
        Request.Cookies.TryGetValue(CsrfCookieName, out var csrfToken);

        return Ok(new SessionResponse(
            user.Id!,
            user.FullName,
            user.Email,
            user.Phone,
            user.Role,
            csrfToken ?? string.Empty));
    }

    // Creates the account but issues no session yet - VerifyEmailOtp is what actually logs
    // the user in, once they've proven the email address is real.
    [HttpPost("register")]
    public async Task<ActionResult<RegisterPendingResponse>> Register([FromBody] RegisterRequest request)
    {
        if (!await VerifyTurnstileAsync(request.TurnstileToken))
            return BadRequest(new { message = "Verification failed. Please try again." });

        var (user, conflictField) = await _authService.RegisterAsync(request);
        if (user == null)
        {
            var message = conflictField == "email"
                ? "Email already registered"
                : "Phone number already in use";
            return Conflict(new { message, field = conflictField });
        }

        // Deliberately sends no email code here. Registration is verified by phone alone: making a
        // customer clear two separate OTPs to buy flour is the kind of friction that loses the
        // sale, and this is a mobile-first shop where the number matters more than the address.
        // The account is created with IsEmailVerified false and the customer can verify the
        // address whenever they like from the account screen (resend-email-otp then
        // verify-email-otp) - the endpoints for that are unchanged and still live.
        return Ok(new RegisterPendingResponse(user.Email, "Now verify your mobile number.", null));
    }

    [HttpPost("verify-email-otp")]
    public async Task<ActionResult<RegistrationStepResponse>> VerifyEmailOtp([FromBody] VerifyEmailOtpRequest request)
    {
        var isValid = await _otpService.VerifyAsync(request.Email, OtpChannels.Email, request.Code);
        if (!isValid)
            return BadRequest(new { message = "That code is invalid or has expired." });

        var step = await _authService.CompleteEmailVerificationAsync(request.Email);
        if (step == null)
            return NotFound();

        return Ok(RegistrationStepResponseFor(step));
    }

    /// <summary>Step two of registration: a token from the MSG91 OTP Widget verifies the phone
    /// number given at signup. Anonymous, like verify-email-otp - no session exists until both
    /// steps are done. The token is checked against MSG91's own servers and bound to this exact
    /// phone by Msg91WidgetVerifier, never trusted on the strength of "MSG91 says it's valid"
    /// alone.</summary>
    [HttpPost("verify-phone-registration")]
    public async Task<ActionResult<RegistrationStepResponse>> VerifyPhoneRegistration([FromBody] VerifyPhoneRegistrationRequest request)
    {
        var verification = await _phoneWidgetVerifier.VerifyAsync(request.WidgetToken, request.Phone);
        if (!verification.Success)
        {
            _logger.LogWarning(
                "Phone registration rejected at the MSG91 verification step for {Phone}: {Error}",
                request.Phone, verification.Error);
            return BadRequest(new { message = verification.Error ?? "That code is invalid or has expired." });
        }

        if (!await _authService.ClaimPhoneTokenAsync(request.WidgetToken))
            return BadRequest(new { message = "That code has already been used. Please request a new one." });

        var step = await _authService.CompletePhoneVerificationAsync(request.Phone);
        if (step == null)
            return NotFound();

        return Ok(RegistrationStepResponseFor(step));
    }

    /// <summary>
    /// Signs in with a verified mobile number - step one of checkout for a customer who is not
    /// signed in. Only checkout sends these codes, since each one costs money; the login page stays
    /// on passwords. A number with an account opens it; a new number creates one from the name,
    /// email and password, as the registration page would. See
    /// AuthService.SignInWithVerifiedPhoneAsync for who gets what.
    ///
    /// Nothing about whether a number (or an email) has an account is said until the number has
    /// been proved: the widget token is checked with MSG91, bound to this number and claimed
    /// first. Answering earlier let anyone test any number against the customer list.
    ///
    /// A proved number with no account, sent without usable details, gets a
    /// <see cref="PhoneSignupTicket"/> in an HttpOnly cookie. The follow-up request carries the
    /// details and no widget token, and the ticket stands in for the code - so fixing a typo in
    /// the email never costs the customer a second text.
    /// </summary>
    [HttpPost("phone-signin")]
    public async Task<ActionResult<PhoneSignInResponse>> PhoneSignIn([FromBody] PhoneSignInRequest request)
    {
        string? ticket = null;
        if (string.IsNullOrWhiteSpace(request.WidgetToken))
        {
            // Every failure here reads the same, so the endpoint says nothing about why a ticket
            // was refused - only that the number has to be verified again.
            if (!Request.Cookies.TryGetValue(PhoneTicketCookieName, out ticket) ||
                string.IsNullOrWhiteSpace(ticket) ||
                !await _authService.UsePhoneSignupTicketAsync(ticket, request.Phone))
            {
                Response.Cookies.Delete(PhoneTicketCookieName, BuildPhoneTicketCookieOptions());
                return BadRequest(new { message = "Please verify your mobile number again.", verifyAgain = true });
            }
        }
        else
        {
            var verification = await _phoneWidgetVerifier.VerifyAsync(request.WidgetToken, request.Phone);
            if (!verification.Success)
            {
                _logger.LogWarning(
                    "Phone sign-in rejected at the MSG91 verification step for {Phone}: {Error}",
                    request.Phone, verification.Error);
                return BadRequest(new { message = verification.Error ?? "That code is invalid or has expired." });
            }

            if (!await _authService.ClaimPhoneTokenAsync(request.WidgetToken))
            {
                _logger.LogWarning("A MSG91 token was presented a second time for {Phone}.", request.Phone);
                return BadRequest(new { message = "That code has already been used. Please request a new one." });
            }
        }

        var result = await _authService.SignInWithVerifiedPhoneAsync(
            request.Phone, request.FullName, request.Email, request.Password);
        if (result.Session == null)
        {
            // Proved, but new and missing usable details: hand over a ticket (once - a follow-up
            // already holding one keeps it) so the details can be fixed without another code.
            if (ticket == null && result.Outcome is PhoneSignInOutcome.DetailsRequired or PhoneSignInOutcome.EmailTaken)
            {
                var issued = await _authService.IssuePhoneSignupTicketAsync(request.Phone);
                Response.Cookies.Append(PhoneTicketCookieName, issued, BuildPhoneTicketCookieOptions());
            }
            return PhoneSignInRefusal(result);
        }

        if (ticket != null)
        {
            await _authService.DeletePhoneSignupTicketAsync(ticket);
            Response.Cookies.Delete(PhoneTicketCookieName, BuildPhoneTicketCookieOptions());
        }

        if (result.Outcome == PhoneSignInOutcome.Created)
            _logger.LogInformation("Account {UserId} created by phone sign-in.", result.Session.User.Id);

        return Ok(new PhoneSignInResponse(
            IssueSession(result.Session),
            result.Outcome == PhoneSignInOutcome.Created,
            result.EmailVerified));
    }

    private ActionResult PhoneSignInRefusal(PhoneSignInResult refusal) => refusal.Outcome switch
    {
        PhoneSignInOutcome.EmailTaken => Conflict(new { message = refusal.Message, field = "email" }),
        PhoneSignInOutcome.StaffAccount => StatusCode(StatusCodes.Status403Forbidden, new { message = refusal.Message }),
        _ => BadRequest(new { message = refusal.Message, needsDetails = true, passwordOnly = refusal.PasswordOnly }),
    };

    private RegistrationStepResponse RegistrationStepResponseFor(RegistrationStepResult step)
    {
        if (step.Session != null)
        {
            return new RegistrationStepResponse(
                "Account verified.", step.EmailVerified, step.PhoneVerified, step.Email, step.Phone, IssueSession(step.Session));
        }

        var message = !step.EmailVerified
            ? "Phone verified. Now verify your email."
            : "Email verified. Now verify your phone.";
        return new RegistrationStepResponse(message, step.EmailVerified, step.PhoneVerified, step.Email, step.Phone);
    }

    // Doesn't reveal whether the email is registered - always returns the same generic message.
    //
    // devCode is a local testing convenience and does leak existence, so it is gated on
    // IsDevelopment rather than on "not Production". Those are not the same set: Staging, or an
    // ASPNETCORE_ENVIRONMENT someone mistyped on a real deployment, is not Production and would
    // have handed out live reset codes to anyone who asked. Only a developer's own machine
    // should ever see one.
    [HttpPost("resend-email-otp")]
    public async Task<IActionResult> ResendEmailOtp([FromBody] ResendEmailOtpRequest request)
    {
        string? devCode = null;
        if (await _authService.EmailExistsAsync(request.Email))
        {
            var code = await _otpService.SendEmailOtpAsync(request.Email);
            devCode = _env.IsDevelopment() ? code : null;
        }

        return Ok(new { message = "If that email is registered, a new code has been sent.", devCode });
    }

    [HttpPost("login")]
    public async Task<ActionResult<AuthResponse>> Login([FromBody] LoginRequest request)
    {
        if (!await VerifyTurnstileAsync(request.TurnstileToken))
            return BadRequest(new { message = "Verification failed. Please try again." });

        var login = await _authService.LoginAsync(request, RawDeviceId);

        switch (login.Outcome)
        {
            case LoginOutcome.NeedsEmailVerification:
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Please verify your email before signing in.",
                    needsEmailVerification = true,
                    // The resolved account's real email, not an echo of request.Identifier -
                    // that could have been the phone number instead.
                    email = login.Email,
                });

            // Registration was abandoned after the email step - the frontend resumes the same
            // phone-verification widget flow registration itself uses, rather than treating this
            // as a login failure.
            case LoginOutcome.NeedsPhoneVerification:
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "Please verify your phone number before signing in.",
                    needsPhoneVerification = true,
                    email = login.Email,
                    phone = login.Phone,
                });

            // Deliberately the same shape as the email-verification case: the password was
            // correct, but a session is withheld until the caller proves control of the
            // account's email from this device.
            case LoginOutcome.NeedsDeviceEnrollment:
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "This device isn't recognised. We'll email you a code to approve it.",
                    needsDeviceEnrollment = true,
                    email = login.Email,
                });

            case LoginOutcome.InvalidCredentials:
                return Unauthorized(new { message = "Invalid email/phone or password" });

            default:
                return Ok(IssueSession(login.Auth!));
        }
    }

    // Called automatically by the frontend's HTTP interceptor whenever the access token has
    // expired, so it needs more headroom than the 5/min "auth" policy - a user with several
    // tabs open can otherwise trip that limit just from ordinary background use. It has a policy
    // of its own, keyed by the refresh token (see "refresh" in Program.cs): under "general" it was
    // counted against the caller's address, which behind the proxy is shared by every anonymous
    // visitor, and a 429 here is what signed valid sessions out.
    [HttpPost("refresh")]
    [EnableRateLimiting("refresh")]
    public async Task<ActionResult<AuthResponse>> Refresh()
    {
        if (!Request.Cookies.TryGetValue(RefreshCookieName, out var rawRefreshToken) || string.IsNullOrWhiteSpace(rawRefreshToken))
            return Unauthorized();

        var result = await _authService.RefreshAsync(rawRefreshToken, RawDeviceId);

        if (result.Outcome != RefreshOutcome.Success)
        {
            if (result.Outcome == RefreshOutcome.ReuseDetected)
            {
                // Worth a loud log line: this is the one signal the system gets that a refresh
                // token escaped the browser it was issued to. The family is already revoked by
                // the time we're here; all that's left is to say so.
                _logger.LogWarning(
                    "Refresh token reuse detected from {Ip} - the session family has been revoked.",
                    HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown");
            }

            // Stale, expired, replayed, or no longer bound to its device - clear it so the
            // browser stops offering it.
            Response.Cookies.Delete(RefreshCookieName, new CookieOptions { Path = "/api/auth", Secure = true, SameSite = SameSiteMode.None });
            return Unauthorized();
        }

        return Ok(result.IsGraceReplay
            ? RenewAccessTokenOnly(result.Auth!)
            : IssueSession(result.Auth!));
    }

    [HttpPost("logout")]
    [DisableRateLimiting]
    public async Task<IActionResult> Logout()
    {
        if (Request.Cookies.TryGetValue(RefreshCookieName, out var rawRefreshToken) && !string.IsNullOrWhiteSpace(rawRefreshToken))
            await _authService.RevokeRefreshTokenAsync(rawRefreshToken);

        Response.Cookies.Delete(AuthCookieName, new CookieOptions
        {
            Path = "/",
            Secure = true,
            SameSite = SameSiteMode.None
        });
        Response.Cookies.Delete(CsrfCookieName, new CookieOptions
        {
            Path = "/",
            Secure = true,
            SameSite = SameSiteMode.None
        });
        Response.Cookies.Delete(RefreshCookieName, new CookieOptions
        {
            Path = "/api/auth",
            Secure = true,
            SameSite = SameSiteMode.None
        });
        return NoContent();
    }

    // One-time bootstrap for the first admin account. Works only while the Users
    // collection has zero admins; every call after that returns 409, so this can be
    // left in the deployed API without acting as a standing backdoor.
    [HttpPost("bootstrap-admin")]
    public async Task<ActionResult<AuthResponse>> BootstrapAdmin([FromBody] RegisterRequest request)
    {
        if (!await VerifyTurnstileAsync(request.TurnstileToken))
            return BadRequest(new { message = "Verification failed. Please try again." });

        var (result, conflictField, error) = await _authService.BootstrapAdminAsync(
            request, CurrentDeviceLabel, RawDeviceId);
        if (error != null)
            return Conflict(new { message = error });

        if (result == null)
        {
            var message = conflictField == "email"
                ? "Email already registered"
                : "Phone number already in use";
            return Conflict(new { message, field = conflictField });
        }

        return Ok(IssueSession(result));
    }


    [HttpPost("staff")]
    [Authorize(Roles = UserRoles.Admin)]
    public async Task<ActionResult<StaffUserResponse>> CreateStaff([FromBody] CreateStaffRequest request)
    {
        var (staff, conflictField, error) = await _authService.CreateStaffAsync(request);
        if (error != null)
            return BadRequest(new { message = error });

        if (staff == null)
        {
            var message = conflictField == "email"
                ? "Email already registered"
                : "Phone number already in use";
            return Conflict(new { message, field = conflictField });
        }

        var inviteToken = await _inviteService.IssueAsync(staff);
        _logger.LogInformation("Staff account {UserId} created and invited as {Role}.", staff.Id, staff.Role);

        return Ok(new
        {
            id = staff.Id!,
            fullName = staff.FullName,
            email = staff.Email,
            phone = staff.Phone,
            role = staff.Role,
            invitePending = true,
            // Same dev-only convenience as devCode: lets the flow be walked locally without a
            // working inbox. Never populated in Production.
            devInviteToken = _env.IsDevelopment() ? inviteToken : null,
        });
    }

    /// <summary>Re-sends the invite, invalidating the previous link. For an address that was
    /// mistyped, or an invite that expired before it was opened.</summary>
    [HttpPost("staff/{userId}/invite")]
    [Authorize(Roles = UserRoles.Admin)]
    public async Task<IActionResult> ResendStaffInvite(string userId)
    {
        var user = await _authService.FindByIdAsync(userId);
        if (user == null || !DeviceService.IsRestrictedRole(user.Role))
            return NotFound();

        if (!string.IsNullOrEmpty(user.PasswordHash))
            return BadRequest(new { message = "That account has already been set up." });

        var inviteToken = await _inviteService.IssueAsync(user);
        return Ok(new
        {
            message = "Invite sent.",
            devInviteToken = _env.IsDevelopment() ? inviteToken : null,
        });
    }

    /// <summary>Unauthenticated: the token is the credential. Returns just enough for the page
    /// to show whose account is being activated.</summary>
    [HttpGet("invite")]
    public async Task<ActionResult<InvitePreviewResponse>> GetInvite([FromQuery] string token)
    {
        var user = await _inviteService.ResolveAsync(token);
        if (user == null)
            return NotFound(new { message = "This invite link is invalid or has expired." });

        return Ok(new InvitePreviewResponse(user.FullName, user.Email, user.Role));
    }

    /// <summary>Sets the password and binds the device this was accepted on, then signs them in.
    /// The invite is consumed only after the password is stored, so a failure partway through
    /// leaves the link usable rather than stranding the account.</summary>
    [HttpPost("accept-invite")]
    public async Task<ActionResult<AuthResponse>> AcceptInvite([FromBody] AcceptInviteRequest request)
    {
        var user = await _inviteService.ResolveAsync(request.Token);
        if (user == null)
            return BadRequest(new { message = "This invite link is invalid or has expired." });

        if (!string.IsNullOrEmpty(user.PasswordHash))
            return BadRequest(new { message = "That account has already been set up. Please sign in." });

        var result = await _authService.AcceptInviteAsync(user, request.Password, CurrentDeviceLabel, RawDeviceId);
        await _inviteService.ConsumeAsync(request.Token);
        _logger.LogInformation("Staff invite accepted for {UserId}.", user.Id);

        return Ok(IssueSession(result));
    }

    /// <summary>Never reveals whether the address is registered - the response is identical
    /// either way, so this can't be used to enumerate accounts. Turnstile-gated because a
    /// correct password isn't required here, which would otherwise make it a free way to send
    /// mail to arbitrary addresses.</summary>
    [HttpPost("forgot-password")]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordRequest request)
    {
        if (!await VerifyTurnstileAsync(request.TurnstileToken))
            return BadRequest(new { message = "Verification failed. Please try again." });

        string? devCode = null;
        if (await _authService.EmailExistsAsync(request.Email))
        {
            var code = await _otpService.SendPasswordResetOtpAsync(request.Email);
            devCode = _env.IsDevelopment() ? code : null;
        }

        return Ok(new { message = "If that email is registered, we've sent a reset code.", devCode });
    }

    /// <summary>Redeems the code and sets the new password. Issues no session - the user signs
    /// in again afterwards, which for staff still means passing the device check.</summary>
    [HttpPost("reset-password")]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordRequest request)
    {
        var isValid = await _otpService.VerifyAsync(request.Email, OtpChannels.PasswordReset, request.Code);
        if (!isValid)
            return BadRequest(new { message = "That code is invalid or has expired." });

        var reset = await _authService.ResetPasswordAsync(request.Email, request.NewPassword);
        if (!reset)
            return BadRequest(new { message = "That code is invalid or has expired." });

        _logger.LogInformation("Password reset completed for {Email}.", request.Email);
        return Ok(new { message = "Your password has been updated. Please sign in." });
    }

    /// <summary>Step one of moving a staff account to a new device. Requires the correct
    /// password, so it can't be used to spray codes at staff inboxes, and returns the same
    /// generic response either way so it never reveals whether an account exists.</summary>
    [HttpPost("device/send-otp")]
    public async Task<IActionResult> SendDeviceOtp([FromBody] DeviceOtpRequest request)
    {
        string? devCode = null;
        var user = await _authService.FindByCredentialsAsync(request.Email, request.Password);

        if (user != null && DeviceService.IsRestrictedRole(user.Role))
        {
            // An admin already cleared this account's next device ahead of time - most likely
            // because email delivery is the very thing that's down - so there's no code to send
            // or wait for. The frontend calls device/enroll-preapproved instead of showing a
            // code-entry screen.
            if (AuthService.HasActiveDeviceApproval(user))
                return Ok(new { message = "This device has already been approved by an admin.", devCode, preApproved = true });

            var code = await _otpService.SendDeviceOtpAsync(user.Email);
            devCode = _env.IsDevelopment() ? code : null;
        }

        return Ok(new { message = "If those details are correct, we've sent a code to your email.", devCode, preApproved = false });
    }

    /// <summary>Completes enrollment on a standing admin approval instead of an emailed code -
    /// see AuthService.EnrollPreApprovedDeviceAsync.</summary>
    [HttpPost("device/enroll-preapproved")]
    public async Task<ActionResult<AuthResponse>> EnrollPreApprovedDevice([FromBody] PreApprovedEnrollRequest request)
    {
        var user = await _authService.FindByCredentialsAsync(request.Email, request.Password);
        if (user == null || !DeviceService.IsRestrictedRole(user.Role))
            return Unauthorized(new { message = "Invalid email or password" });

        var result = await _authService.EnrollPreApprovedDeviceAsync(user, CurrentDeviceLabel, RawDeviceId);
        if (result == null)
            return BadRequest(new { message = "No admin approval is pending for this account, or it has expired. Ask an admin to approve your next device again." });

        _logger.LogInformation("Staff device enrolled via admin pre-approval for user {UserId} ({Role}).", user.Id, user.Role);
        return Ok(IssueSession(result));
    }

    /// <summary>Step two: a correct code binds *this* device to the account and signs in. The
    /// password is re-checked rather than trusting anything carried over from step one.</summary>
    [HttpPost("device/enroll")]
    public async Task<ActionResult<AuthResponse>> EnrollDevice([FromBody] EnrollDeviceRequest request)
    {
        var user = await _authService.FindByCredentialsAsync(request.Email, request.Password);
        if (user == null || !DeviceService.IsRestrictedRole(user.Role))
            return Unauthorized(new { message = "Invalid email or password" });

        var isValid = await _otpService.VerifyAsync(user.Email, OtpChannels.Device, request.Code);
        if (!isValid)
            return BadRequest(new { message = "That code is invalid or has expired." });

        var result = await _authService.EnrollDeviceAndIssueSessionAsync(user, CurrentDeviceLabel, RawDeviceId);
        _logger.LogInformation("Staff device enrolled for user {UserId} ({Role}).", user.Id, user.Role);

        return Ok(IssueSession(result));
    }

    [HttpGet("staff/{userId}/devices")]
    [Authorize(Roles = UserRoles.Admin)]
    [DisableRateLimiting]
    public async Task<ActionResult<List<StaffDeviceResponse>>> GetStaffDevices(string userId)
    {
        var devices = await _deviceService.GetDevicesForUserAsync(userId);
        return Ok(devices
            .Select(d => new StaffDeviceResponse(d.Label, d.EnrolledVia, d.CreatedAt, d.LastSeenAt))
            .ToList());
    }

    /// <summary>Unbinds a staff member's device and ends their sessions - the recovery path for
    /// a lost or stolen phone. They re-enrol from their next device via email OTP.</summary>
    [HttpDelete("staff/{userId}/devices")]
    [Authorize(Roles = UserRoles.Admin)]
    public async Task<IActionResult> RevokeStaffDevice(string userId)
    {
        await _deviceService.RevokeAllDevicesForUserAsync(userId);
        _logger.LogInformation(
            "Admin {AdminId} revoked the bound device for user {UserId}.",
            User.FindFirstValue(ClaimTypes.NameIdentifier),
            userId);

        return NoContent();
    }

    /// <summary>Lets this staff member's next device enroll on password alone, with no OTP
    /// email - the break-glass path for when email delivery itself is down. Doesn't touch any
    /// currently-bound device; combine with the revoke endpoint above when the point is to move
    /// them off a lost device rather than approve an additional one.</summary>
    [HttpPost("staff/{userId}/approve-next-device")]
    [Authorize(Roles = UserRoles.Admin)]
    public async Task<IActionResult> ApproveNextDevice(string userId)
    {
        var user = await _authService.FindByIdAsync(userId);
        if (user == null || !DeviceService.IsRestrictedRole(user.Role))
            return NotFound();

        var expiresAt = await _authService.ApproveNextDeviceAsync(userId);
        _logger.LogInformation(
            "Admin {AdminId} pre-approved the next device for user {UserId}, expiring {ExpiresAt}.",
            User.FindFirstValue(ClaimTypes.NameIdentifier),
            userId,
            expiresAt);

        return Ok(new { message = "Their next device will be approved automatically.", expiresAt });
    }
}
