using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.Tokens;
using MongoDB.Bson;
using MongoDB.Driver;
using OjasApi.Models;

namespace OjasApi.Services;

public class AuthService
{
    // Short-lived access token, meant to be silently renewed via the refresh token rather
    // than re-authenticated - a leaked one is only useful for a few minutes. The refresh
    // token is the one that's actually revocable (server-tracked, deleted on logout/rotation),
    // which is the capability a bare long-lived JWT never had.
    private const int AccessTokenMinutes = 15;

    // How long a session may live. Two clocks, not one, because they answer different questions.
    //
    // The **idle window** is how long a session survives without being used, and it slides: every
    // refresh pushes it out again. This is the one that has to be generous enough to cover a
    // working day, because expiring it against the wall clock rather than against use is simply
    // wrong - an admin who signs in at noon and comes back to their desk at 7:50pm should not be
    // thrown out at 8pm mid-task. They are actively working; the session is not abandoned.
    //
    // The **absolute ceiling** is the longest a single sign-in may live no matter how much it is
    // used, and it does not slide. It is the half that actually constrains a thief: an idle window
    // on its own renews forever as long as the stolen token keeps being used.
    //
    // Staff are tighter on both counts. An admin session reads every customer's data and can change
    // prices; a delivery session sees addresses and phone numbers. Those live on phones that get
    // shared, lost and left unlocked, so one sign-in covers a shift and a day at the outside.
    //
    // Customers were on 24 hours idle and 7 days absolute until 2026-12-14, which signed out anyone
    // who came back the next day - a second ad, a reminder to reorder - and dropped them on the
    // login page. A customer who checked out by text code may have no password at all, so that
    // meant paying for another code to see their own order. Shops of this kind keep customers
    // signed in for weeks; rotation and reuse detection (below) are what protect a long-lived
    // refresh token, not a short life.
    private static readonly TimeSpan CustomerIdleWindow = TimeSpan.FromDays(30);
    private static readonly TimeSpan CustomerAbsoluteSessionLifetime = TimeSpan.FromDays(90);
    private static readonly TimeSpan StaffIdleWindow = TimeSpan.FromHours(8);
    private static readonly TimeSpan StaffAbsoluteSessionLifetime = TimeSpan.FromHours(24);

    /// <summary>The longest any session of this role can run, used for cookie expiry too.</summary>
    public static TimeSpan MaxSessionLifetimeFor(string? role) => AbsoluteLifetimeFor(role);

    private static TimeSpan RollingLifetimeFor(string? role) =>
        DeviceService.IsRestrictedRole(role) ? StaffIdleWindow : CustomerIdleWindow;

    private static TimeSpan AbsoluteLifetimeFor(string? role) =>
        DeviceService.IsRestrictedRole(role) ? StaffAbsoluteSessionLifetime : CustomerAbsoluteSessionLifetime;

    /// <summary>
    /// When a token issued now must expire: the idle window from this moment, but never later
    /// than the absolute ceiling measured from the original sign-in. Whichever comes first.
    /// </summary>
    private static DateTime RefreshTokenExpiryFor(string? role, DateTime familyStartedAt)
    {
        var rolling = DateTime.UtcNow.Add(RollingLifetimeFor(role));
        var absolute = familyStartedAt.Add(AbsoluteLifetimeFor(role));
        return rolling < absolute ? rolling : absolute;
    }

    // How long after a refresh token is spent a second presentation of it still reads as two
    // tabs racing rather than as theft. Long enough to cover a slow request against a cold
    // Render instance; far shorter than any window an attacker could rely on.
    private static readonly TimeSpan RotationGrace = TimeSpan.FromSeconds(60);

    // How long a spent token stays on file so that reuse remains detectable. Beyond this the
    // TTL index removes it and a replay simply looks unknown, which is a 401 either way.
    private static readonly TimeSpan ReuseDetectionWindow = TimeSpan.FromDays(7);

    private readonly IMongoDbService _db;
    private readonly IConfiguration _config;
    private readonly DeviceService _devices;

    public AuthService(IMongoDbService db, IConfiguration config, DeviceService devices)
    {
        _db = db;
        _config = config;
        _devices = devices;
    }

    internal static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();
    private static string NormalizePhone(string phone) => phone.Trim();

    public async Task<bool> EmailExistsAsync(string email) =>
        await _db.Users.Find(u => u.Email == NormalizeEmail(email)).AnyAsync();

    public async Task<bool> PhoneExistsAsync(string phone) =>
        await _db.Users.Find(u => u.Phone == NormalizePhone(phone)).AnyAsync();

    /// <summary>Creates the account but issues no session - the account isn't usable until
    /// the caller drives it through email OTP verification (see CompleteEmailVerificationAsync).</summary>
    public async Task<(User? User, string? ConflictField)> RegisterAsync(RegisterRequest request)
    {
        var normalizedEmail = NormalizeEmail(request.Email);
        var normalizedPhone = NormalizePhone(request.Phone);

        var byEmail = await _db.Users
            .Find(u => u.Email == normalizedEmail)
            .FirstOrDefaultAsync();
        if (byEmail != null)
            return (null, "email");

        var byPhone = await _db.Users
            .Find(u => u.Phone == normalizedPhone)
            .FirstOrDefaultAsync();
        if (byPhone != null)
            return (null, "phone");

        var user = new User
        {
            FullName = request.FullName.Trim(),
            Email = normalizedEmail,
            Phone = normalizedPhone,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            Role = UserRoles.Customer
        };

        await _db.Users.InsertOneAsync(user);
        return (user, null);
    }

    /// <summary>Marks email verified. Registration now requires both email and phone to be
    /// verified before a session exists - if phone already is (whichever order the customer
    /// completed them in), this is the step that issues it; otherwise it reports what's still
    /// outstanding. Called both right after registration and when a user who abandoned that
    /// step comes back through the login screen.</summary>
    public async Task<RegistrationStepResult?> CompleteEmailVerificationAsync(string email)
    {
        var normalizedEmail = NormalizeEmail(email);
        var user = await _db.Users.Find(u => u.Email == normalizedEmail).FirstOrDefaultAsync();
        if (user == null)
            return null;

        if (!user.IsEmailVerified)
        {
            await _db.Users.UpdateOneAsync(
                Builders<User>.Filter.Eq(u => u.Id, user.Id),
                Builders<User>.Update.Set(u => u.IsEmailVerified, true));
            user.IsEmailVerified = true;
        }

        return await CompleteRegistrationStepAsync(user);
    }

    /// <summary>Marks phone verified via a widget token Msg91WidgetVerifier has already checked
    /// and bound to this exact number - mirrors CompleteEmailVerificationAsync, and either step
    /// may finish first.</summary>
    public async Task<RegistrationStepResult?> CompletePhoneVerificationAsync(string phone)
    {
        var normalizedPhone = NormalizePhone(phone);
        var user = await _db.Users.Find(u => u.Phone == normalizedPhone).FirstOrDefaultAsync();
        if (user == null)
            return null;

        if (!user.IsPhoneVerified)
        {
            await _db.Users.UpdateOneAsync(
                Builders<User>.Filter.Eq(u => u.Id, user.Id),
                Builders<User>.Update.Set(u => u.IsPhoneVerified, true));
            user.IsPhoneVerified = true;
        }

        return await CompleteRegistrationStepAsync(user);
    }

    /// <summary>The phone is what gates a session, not the email. Verifying a mobile number is
    /// the meaningful check for this shop - it is how a customer is reached about a delivery, and
    /// it is the harder of the two to fake in volume - whereas an unverified email costs the
    /// customer only the ability to receive mail we send. Email verification is therefore offered
    /// on demand rather than required up front. No device to bind either way; only staff are
    /// device-restricted, and staff accounts are created with both flags already true.</summary>
    private async Task<RegistrationStepResult> CompleteRegistrationStepAsync(User user)
    {
        var session = user.IsPhoneVerified ? await IssueSessionAsync(user, null) : null;
        return new RegistrationStepResult(session, user.IsEmailVerified, user.IsPhoneVerified, user.Email, user.Phone);
    }

    public async Task<User?> FindByPhoneAsync(string phone) =>
        await _db.Users.Find(u => u.Phone == NormalizePhone(phone)).FirstOrDefaultAsync();

    /// <summary>Matches RegisterRequest's rule for the password.</summary>
    private const int MinPasswordLength = 10;

    private static readonly System.Text.RegularExpressions.Regex EmailShape =
        new(@"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$", System.Text.RegularExpressions.RegexOptions.Compiled);

    private static bool IsUsablePassword(string? password) =>
        !string.IsNullOrEmpty(password) && password.Length >= MinPasswordLength;

    private static PhoneSignInResult PasswordRequired(bool passwordOnly = false) =>
        new(PhoneSignInOutcome.DetailsRequired,
            Message: $"Please choose a password of at least {MinPasswordLength} characters.",
            PasswordOnly: passwordOnly);

    /// <summary>
    /// Everything about a phone sign-in that can be settled before a text code is spent on it:
    /// a staff number; an account with no password yet, which is asked for one; and - for a number
    /// with no account yet - a missing name or email, a missing or short password, or an email that
    /// already belongs to someone else. Returns null when the sign-in may go ahead.
    ///
    /// Only ever consulted once the number has been proved - see AuthController.PhoneSignIn. Its
    /// answers say whether the number and the email have accounts, which is nobody's business but
    /// the number's owner.
    /// </summary>
    public async Task<PhoneSignInResult?> CheckPhoneSignInAsync(
        string phone, string? fullName, string? email, string? password)
    {
        var existing = await FindByPhoneAsync(phone);
        if (existing != null)
        {
            if (DeviceService.IsRestrictedRole(existing.Role))
                return new PhoneSignInResult(PhoneSignInOutcome.StaffAccount,
                    Message: "Staff accounts sign in with their password.");

            // An account made at checkout while the password was optional, or a registration
            // abandoned before its code (claimed below, which wipes the old password): either way
            // it leaves here with a password, so the customer can sign in next time without a text.
            var needsPassword = string.IsNullOrEmpty(existing.PasswordHash) || !existing.IsPhoneVerified;
            return needsPassword && !IsUsablePassword(password) ? PasswordRequired(passwordOnly: true) : null;
        }

        var name = fullName?.Trim() ?? string.Empty;
        var normalizedEmail = NormalizeEmail(email ?? string.Empty);
        if (name.Length < 2 || !EmailShape.IsMatch(normalizedEmail))
        {
            return new PhoneSignInResult(PhoneSignInOutcome.DetailsRequired,
                Message: "Please enter your name and a valid email address.");
        }

        // Required again since 2026-12-16, on the owner's call. Briefly optional (2026-12-14), but a
        // customer with no password can only get back in by spending a text code at checkout or
        // going through "Forgot password" - every return visit became a support question.
        if (!IsUsablePassword(password))
            return PasswordRequired();

        if (await EmailExistsAsync(normalizedEmail))
        {
            return new PhoneSignInResult(PhoneSignInOutcome.EmailTaken,
                Message: "This email is already on another Ojas account. Use a different email, or sign in to that account.");
        }

        return null;
    }

    /// <summary>Issues a <see cref="PhoneSignupTicket"/> for a number this browser has just
    /// proved, and returns the raw ticket for the controller to put in its cookie.</summary>
    public async Task<string> IssuePhoneSignupTicketAsync(string phone)
    {
        var raw = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        await _db.PhoneSignupTickets.InsertOneAsync(new PhoneSignupTicket
        {
            TicketHash = HashToken(raw),
            Phone = phone,
            ExpiresAt = DateTime.UtcNow.Add(PhoneSignupTicket.Lifetime),
        });
        return raw;
    }

    /// <summary>
    /// Spends one use of a sign-up ticket. True only if it exists, was issued for this number, has
    /// not expired and has uses left. The check and the count are one atomic update, so a burst of
    /// parallel requests cannot all slip in under the limit on the same stale count.
    /// </summary>
    public async Task<bool> UsePhoneSignupTicketAsync(string rawTicket, string phone)
    {
        var hash = HashToken(rawTicket);
        var now = DateTime.UtcNow;
        var used = await _db.PhoneSignupTickets.FindOneAndUpdateAsync(
            t => t.TicketHash == hash && t.Phone == phone && t.ExpiresAt > now && t.Uses < PhoneSignupTicket.MaxUses,
            Builders<PhoneSignupTicket>.Update.Inc(t => t.Uses, 1));
        return used != null;
    }

    public Task DeletePhoneSignupTicketAsync(string rawTicket)
    {
        var hash = HashToken(rawTicket);
        return _db.PhoneSignupTickets.DeleteOneAsync(t => t.TicketHash == hash);
    }

    /// <summary>
    /// Records a MSG91 widget token as spent. True only for the first caller to present it; the
    /// insert is atomic on the token's hash, so two requests racing with the same token cannot
    /// both win. A day comfortably outlives any token MSG91 would still honour.
    /// </summary>
    public async Task<bool> ClaimPhoneTokenAsync(string widgetToken)
    {
        try
        {
            await _db.UsedPhoneTokens.InsertOneAsync(new UsedPhoneToken
            {
                TokenHash = HashToken(widgetToken),
                ExpiresAt = DateTime.UtcNow.AddDays(1),
            });
            return true;
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            return false;
        }
    }

    /// <summary>
    /// Signs a customer in on a mobile number whose text code has been checked and bound to this
    /// number - opening the account that number belongs to, or creating one with the same details
    /// the registration page asks for.
    ///
    /// <para><b>Existing, verified account.</b> Opened as it is. The name, email and password typed
    /// at checkout are ignored; moving an account's email goes through its own code check on the
    /// profile, and a checkout form must not be a way round that.</para>
    ///
    /// <para><b>Existing account whose phone was never verified.</b> A registration somebody
    /// started with this number and abandoned before the code step. Whoever has just proved the
    /// number is its real owner; the person who typed it in has proved nothing. So the account
    /// is claimed rather than simply opened: the password set by that earlier person is replaced
    /// by the one typed now (one is required), any sessions are ended, and an email nobody
    /// ever verified is replaced by the one typed now. Otherwise anyone could pre-register a stranger's number, wait for them to shop, and
    /// then sign into their orders and addresses with the password they chose.</para>
    ///
    /// <para><b>Existing, verified account with no password.</b> Made at checkout while the
    /// password was optional. Opened, and the password typed now becomes its first one - the
    /// number was just proved, so it is the owner setting it.</para>
    ///
    /// <para><b>New number.</b> An account is created from the name, email and password given,
    /// with the phone verified and the email not. The customer can confirm the email whenever they
    /// like, and signs in next time with the password, without spending a text code.</para>
    /// </summary>
    public async Task<PhoneSignInResult> SignInWithVerifiedPhoneAsync(
        string phone, string? fullName, string? email, string? password)
    {
        var refusal = await CheckPhoneSignInAsync(phone, fullName, email, password);
        var existing = await FindByPhoneAsync(phone);

        if (existing != null)
        {
            if (refusal != null)
                return refusal;

            if (!existing.IsPhoneVerified)
                existing = await ClaimUnverifiedAccountAsync(existing, fullName, email, password);
            else if (string.IsNullOrEmpty(existing.PasswordHash))
                existing = await SetFirstPasswordAsync(existing, password!);

            if (string.IsNullOrWhiteSpace(existing.Role))
                existing.Role = UserRoles.Customer;

            return new PhoneSignInResult(
                PhoneSignInOutcome.SignedIn, await IssueSessionAsync(existing, null), existing.IsEmailVerified);
        }

        if (refusal != null)
            return refusal;

        var user = new User
        {
            FullName = fullName!.Trim(),
            Email = NormalizeEmail(email!),
            Phone = NormalizePhone(phone),
            // Required since 2026-12-16 - CheckPhoneSignInAsync refuses a new number without one.
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(password),
            Role = UserRoles.Customer,
            IsPhoneVerified = true,
            IsEmailVerified = false,
        };

        try
        {
            await _db.Users.InsertOneAsync(user);
        }
        catch (MongoWriteException ex) when (ex.WriteError?.Category == ServerErrorCategory.DuplicateKey)
        {
            // Lost a race: the same number or email was registered between the check above and
            // this insert. If it was this number, it is the same person on a second tab - open
            // whatever now holds it. If it was the email, say so.
            var winner = await FindByPhoneAsync(phone);
            if (winner != null && !DeviceService.IsRestrictedRole(winner.Role) && winner.IsPhoneVerified)
                return new PhoneSignInResult(
                    PhoneSignInOutcome.SignedIn, await IssueSessionAsync(winner, null), winner.IsEmailVerified);

            return new PhoneSignInResult(PhoneSignInOutcome.EmailTaken,
                Message: "This email is already on another Ojas account. Use a different email, or sign in to that account.");
        }

        return new PhoneSignInResult(PhoneSignInOutcome.Created, await IssueSessionAsync(user, null), false);
    }

    private async Task<User> SetFirstPasswordAsync(User user, string password)
    {
        var hash = BCrypt.Net.BCrypt.HashPassword(password);
        // Only while it is still empty: a password set in another tab meanwhile is not overwritten.
        await _db.Users.UpdateOneAsync(
            u => u.Id == user.Id && (u.PasswordHash == null || u.PasswordHash == string.Empty),
            Builders<User>.Update.Set(u => u.PasswordHash, hash));
        user.PasswordHash = hash;
        return user;
    }

    private async Task<User> ClaimUnverifiedAccountAsync(User user, string? fullName, string? email, string? password)
    {
        // CheckPhoneSignInAsync has already refused a claim without a usable password.
        var passwordHash = BCrypt.Net.BCrypt.HashPassword(password);

        var update = Builders<User>.Update
            .Set(u => u.IsPhoneVerified, true)
            .Set(u => u.PasswordHash, passwordHash)
            .Set(u => u.FailedLoginCount, 0)
            .Set(u => u.LoginBlockedUntil, (DateTime?)null);

        var name = fullName?.Trim() ?? string.Empty;
        if (name.Length >= 2)
        {
            update = update.Set(u => u.FullName, name);
            user.FullName = name;
        }

        // Only an email nobody ever proved is replaced, and only by one no other account holds.
        var normalizedEmail = NormalizeEmail(email ?? string.Empty);
        if (!user.IsEmailVerified &&
            EmailShape.IsMatch(normalizedEmail) &&
            normalizedEmail != user.Email &&
            !await EmailExistsAsync(normalizedEmail))
        {
            update = update.Set(u => u.Email, normalizedEmail);
            user.Email = normalizedEmail;
        }

        await _db.Users.UpdateOneAsync(Builders<User>.Filter.Eq(u => u.Id, user.Id), update);
        await RevokeAllRefreshTokensForUserAsync(user.Id!);

        user.IsPhoneVerified = true;
        user.PasswordHash = passwordHash;
        return user;
    }

    public async Task<LoginServiceResult> LoginAsync(LoginRequest request, string? rawDeviceId)
    {
        var user = await FindByCredentialsAsync(request.Identifier, request.Password);
        if (user == null)
            return new LoginServiceResult(LoginOutcome.InvalidCredentials);

        // No email-verified gate here on purpose: registration no longer sends an email code, so
        // an ordinary customer's address is unverified until they choose to confirm it, and
        // refusing them a login for that would lock out every account the new flow creates.
        // LoginOutcome.NeedsEmailVerification is kept - the controller and the frontend still
        // handle it - so that requiring email again is a one-line change here rather than a
        // reconstruction of the path.

        // Staff are always created with IsPhoneVerified already true (invite-accept is what
        // activates them, not this flow), so this only ever gates a customer registration that
        // was abandoned before the phone step. Without it, that account could sign in with
        // password forever and never actually finish the phone verification registration
        // requires.
        if (!user.IsPhoneVerified)
            return new LoginServiceResult(LoginOutcome.NeedsPhoneVerification, Email: user.Email, Phone: user.Phone);

        if (string.IsNullOrWhiteSpace(user.Role))
            user.Role = UserRoles.Customer;

        // Staff may only sign in from the single device bound to their account. Anything else -
        // an unbound account, a replaced phone, or someone with a stolen password on their own
        // machine - has to prove control of the account's email before a session is issued.
        if (DeviceService.IsRestrictedRole(user.Role) &&
            !await _devices.IsDeviceTrustedAsync(user.Id!, rawDeviceId))
        {
            return new LoginServiceResult(LoginOutcome.NeedsDeviceEnrollment, Email: user.Email);
        }

        var deviceIdHash = DeviceService.IsRestrictedRole(user.Role) && rawDeviceId != null
            ? DeviceService.HashDeviceId(rawDeviceId)
            : null;

        return new LoginServiceResult(LoginOutcome.Success, await IssueSessionAsync(user, deviceIdHash));
    }

    /// <summary>Shared by login and the device-enrollment endpoints, which re-check the password
    /// rather than carrying a half-authenticated session between the two steps. identifier is
    /// either the account's email or its phone number - both are unique and both are verified at
    /// registration, so checking either field is unambiguous; normalising the same string both
    /// ways (email-form and phone-form) and matching on either avoids needing to guess which kind
    /// was typed.</summary>
    public async Task<User?> FindByCredentialsAsync(string identifier, string password)
    {
        var emailForm = NormalizeEmail(identifier);
        var phoneForm = NormalizePhone(identifier);
        var user = await _db.Users
            .Find(u => u.Email == emailForm || u.Phone == phoneForm)
            .FirstOrDefaultAsync();

        // A staff account whose invite hasn't been accepted has no password yet. Bail before
        // BCrypt.Verify, which throws rather than returning false on an empty hash.
        if (user == null || string.IsNullOrEmpty(user.PasswordHash))
            return null;

        // Too many recent wrong guesses, so this account is not answering passwords at all just
        // now - not even the right one. Deliberately indistinguishable from a wrong password: a
        // distinct "this account is locked" answer would confirm the address is registered, and
        // would tell an attacker exactly when to come back.
        if (user.LoginBlockedUntil is { } blockedUntil && blockedUntil > DateTime.UtcNow)
            return null;

        // Counted before the password is checked, atomically, with the cooldown written in the
        // same update - see ReserveLoginAttemptAsync. Null means the account went into cooldown
        // between the read above and now.
        if (await ReserveLoginAttemptAsync(user.Id!) == null)
            return null;

        if (!BCrypt.Net.BCrypt.Verify(password, user.PasswordHash))
            return null;

        // The right password: the attempt just counted, and any cooldown it pessimistically set,
        // are both cleared.
        await _db.Users.UpdateOneAsync(
            u => u.Id == user.Id,
            Builders<User>.Update
                .Set(u => u.FailedLoginCount, 0)
                .Set(u => u.LoginBlockedUntil, (DateTime?)null));

        return user;
    }

    /// <summary>Wrong passwords an account will answer before it stops answering for a while.
    /// High enough that a customer mistyping theirs a few times never notices.</summary>
    private const int FailedLoginsBeforeCooldown = 5;

    /// <summary>The first cooldown, and the ceiling it doubles towards.
    ///
    /// Both ends matter. Short enough that someone who has genuinely forgotten their password is
    /// inconvenienced rather than locked out - and that a stranger who knows their email address
    /// cannot use this to keep them out for long, which is the cost of any account-scoped throttle.
    /// Long enough that guessing at scale stops being possible: five tries then a doubling wait
    /// takes an attacker from thousands of guesses an hour to a handful a day.</summary>
    private static readonly TimeSpan FirstLoginCooldown = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan MaxLoginCooldown = TimeSpan.FromMinutes(15);

    /// <summary>
    /// Counts a login attempt before its password is checked, and refuses it if the account is
    /// cooling down. One atomic update: the filter refuses a blocked account, the count goes up,
    /// and - once it reaches the threshold - the cooldown is written there and then, doubling
    /// from <see cref="FirstLoginCooldown"/> to <see cref="MaxLoginCooldown"/>. A correct
    /// password clears both afterwards.
    ///
    /// Reading the count, checking the password and writing count + 1 afterwards (as this used
    /// to) let a parallel burst of wrong passwords all read the same count, so the account was
    /// never seen to pass one failure and a burst of any size was checked in full. Now the
    /// sixth request of a burst finds the cooldown already written and is refused unchecked.
    /// </summary>
    private Task<User?> ReserveLoginAttemptAsync(string userId)
    {
        var now = DateTime.UtcNow;
        var filter = Builders<User>.Filter.And(
            Builders<User>.Filter.Eq(u => u.Id, userId),
            Builders<User>.Filter.Or(
                Builders<User>.Filter.Eq(u => u.LoginBlockedUntil, null),
                Builders<User>.Filter.Lte(u => u.LoginBlockedUntil, now)));

        var count = new BsonDocument("$add", new BsonArray { new BsonDocument("$ifNull", new BsonArray { "$failedLoginCount", 0 }), 1 });
        // min(first * 2^min(count - threshold, 8), max), in milliseconds.
        var cooldownMs = new BsonDocument("$min", new BsonArray
        {
            new BsonDocument("$multiply", new BsonArray
            {
                FirstLoginCooldown.TotalMilliseconds,
                new BsonDocument("$pow", new BsonArray
                {
                    2,
                    new BsonDocument("$min", new BsonArray
                    {
                        new BsonDocument("$subtract", new BsonArray { "$failedLoginCount", FailedLoginsBeforeCooldown }),
                        8,
                    }),
                }),
            }),
            MaxLoginCooldown.TotalMilliseconds,
        });

        var pipeline = PipelineDefinition<User, User>.Create(
            new BsonDocument("$set", new BsonDocument("failedLoginCount", count)),
            new BsonDocument("$set", new BsonDocument("loginBlockedUntil", new BsonDocument("$cond", new BsonArray
            {
                new BsonDocument("$gte", new BsonArray { "$failedLoginCount", FailedLoginsBeforeCooldown }),
                new BsonDocument("$add", new BsonArray { now, cooldownMs }),
                BsonNull.Value,
            }))));

        return _db.Users.FindOneAndUpdateAsync(
            filter,
            Builders<User>.Update.Pipeline(pipeline),
            new FindOneAndUpdateOptions<User> { ReturnDocument = ReturnDocument.After });
    }

    /// <summary>Binds the calling device to a staff account and issues a session on it. Because
    /// the cap is one device, this replaces whatever was bound before and logs that device out.</summary>
    public async Task<AuthResult> EnrollDeviceAndIssueSessionAsync(
        User user, string deviceLabel, string? presentedRawDeviceId)
    {
        var rawDeviceId = await _devices.EnrollDeviceAsync(
            user.Id!, deviceLabel, DeviceEnrollmentMethods.EmailOtp, presentedRawDeviceId);
        var result = await IssueSessionAsync(user, DeviceService.HashDeviceId(rawDeviceId));
        return result with { RawDeviceId = rawDeviceId };
    }

    // Long enough that a staff member locked out overnight can act on it the next morning;
    // short enough that a forgotten approval doesn't sit open indefinitely. Grants password-only
    // enrollment, so it deliberately doesn't linger the way a normal OTP window (10 minutes)
    // wouldn't need to.
    private static readonly TimeSpan DeviceApprovalLifetime = TimeSpan.FromHours(12);

    /// <summary>Grants this staff account's next device enrollment with no OTP email required.
    /// Only ever reachable by an already-authenticated admin, which is where the trust comes
    /// from - see PreApprovedEnrollRequest.</summary>
    public async Task<DateTime> ApproveNextDeviceAsync(string userId)
    {
        var expiresAt = DateTime.UtcNow.Add(DeviceApprovalLifetime);
        await _db.Users.UpdateOneAsync(
            Builders<User>.Filter.Eq(u => u.Id, userId),
            Builders<User>.Update.Set(u => u.PendingDeviceApprovalExpiresAt, expiresAt));
        return expiresAt;
    }

    public static bool HasActiveDeviceApproval(User user) =>
        user.PendingDeviceApprovalExpiresAt is { } expiresAt && expiresAt > DateTime.UtcNow;

    /// <summary>Redeems a standing admin approval instead of an OTP code. Consumes it either way
    /// - even a failed/expired check clears a stale grant rather than leaving it to be found
    /// later - so this is safe to call speculatively once the caller already has credentials.</summary>
    public async Task<AuthResult?> EnrollPreApprovedDeviceAsync(
        User user, string deviceLabel, string? presentedRawDeviceId)
    {
        var wasApproved = HasActiveDeviceApproval(user);

        await _db.Users.UpdateOneAsync(
            Builders<User>.Filter.Eq(u => u.Id, user.Id),
            Builders<User>.Update.Set(u => u.PendingDeviceApprovalExpiresAt, null));

        if (!wasApproved)
            return null;

        var rawDeviceId = await _devices.EnrollDeviceAsync(
            user.Id!, deviceLabel, DeviceEnrollmentMethods.AdminPreApproval, presentedRawDeviceId);
        var result = await IssueSessionAsync(user, DeviceService.HashDeviceId(rawDeviceId));
        return result with { RawDeviceId = rawDeviceId };
    }

    private async Task<AuthResult> IssueSessionAsync(User user, string? deviceIdHash)
    {
        var token = GenerateToken(user);
        var refreshToken = await IssueRefreshTokenAsync(user.Id!, user.Role, deviceIdHash);
        return new AuthResult(
            token,
            new AuthResponse(user.Id!, user.FullName, user.Email, user.Phone, user.Role),
            refreshToken);
    }

    // Email verification enforcement ships from here on. Accounts created before this date
    // never went through an OTP step, so they're grandfathered in rather than locked out -
    // this only ever widens who *can* log in, never narrows it, and only touches accounts
    // that predate the cutoff, so it can safely run on every startup.
    private static readonly DateTime EmailVerificationEnforcedFrom = new(2026, 8, 17, 0, 0, 0, DateTimeKind.Utc);

    public async Task GrandfatherPreExistingUsersAsync()
    {
        var filter = Builders<User>.Filter.And(
            Builders<User>.Filter.Eq(u => u.IsEmailVerified, false),
            Builders<User>.Filter.Lt(u => u.CreatedAt, EmailVerificationEnforcedFrom));

        await _db.Users.UpdateManyAsync(filter, Builders<User>.Update.Set(u => u.IsEmailVerified, true));
    }

    /// <summary>
    /// Sets a new password and ends every existing session by revoking all refresh tokens - if
    /// the reset was triggered by someone who had gained access, this is what actually evicts
    /// them rather than leaving their session alive for another 30 days.
    ///
    /// Staff device bindings are deliberately left intact. Keeping them means a compromised
    /// email inbox still isn't enough to reach an admin account: whoever resets the password
    /// must also be on the bound device to use it.
    /// </summary>
    public async Task<bool> ResetPasswordAsync(string email, string newPassword)
    {
        var normalizedEmail = NormalizeEmail(email);
        var user = await _db.Users.Find(u => u.Email == normalizedEmail).FirstOrDefaultAsync();
        if (user == null)
            return false;

        await _db.Users.UpdateOneAsync(
            Builders<User>.Filter.Eq(u => u.Id, user.Id),
            Builders<User>.Update
                .Set(u => u.PasswordHash, BCrypt.Net.BCrypt.HashPassword(newPassword))
                // An account that never finished email verification has now proven control of
                // the address by redeeming a code sent to it, so there's nothing left to verify.
                .Set(u => u.IsEmailVerified, true)
                // Whoever redeemed that code holds the mailbox, so they are not the attacker the
                // cooldown was counting. Leaving it set would lock a customer out of the account
                // they have just proved is theirs - and the wrong-password failures that raised it
                // were, by definition, against a password that no longer exists.
                .Set(u => u.FailedLoginCount, 0)
                .Set(u => u.LoginBlockedUntil, (DateTime?)null));

        await RevokeAllRefreshTokensForUserAsync(user.Id!);
        return true;
    }

    /// <summary>
    /// Creates the account dormant - no password at all. It can't be signed into until the staff
    /// member accepts their emailed invite and sets one, which means an admin never handles
    /// somebody else's credentials.
    /// </summary>
    public async Task<(User? Staff, string? ConflictField, string? Error)> CreateStaffAsync(CreateStaffRequest request)
    {
        var normalizedRole = request.Role.Trim().ToLowerInvariant();
        if (normalizedRole is not (UserRoles.Admin or UserRoles.Delivery))
            return (null, null, "Role must be either 'admin' or 'delivery'.");

        var normalizedEmail = NormalizeEmail(request.Email);
        var normalizedPhone = NormalizePhone(request.Phone);

        var byEmail = await _db.Users.Find(u => u.Email == normalizedEmail).FirstOrDefaultAsync();
        if (byEmail != null)
            return (null, "email", null);

        var byPhone = await _db.Users.Find(u => u.Phone == normalizedPhone).FirstOrDefaultAsync();
        if (byPhone != null)
            return (null, "phone", null);

        var user = new User
        {
            FullName = request.FullName.Trim(),
            Email = normalizedEmail,
            Phone = normalizedPhone,
            PasswordHash = string.Empty,
            Role = normalizedRole,
            // The invite link is sent to this address, so accepting it proves the address works.
            IsEmailVerified = true,
            IsPhoneVerified = true
        };

        await _db.Users.InsertOneAsync(user);
        return (user, null, null);
    }

    /// <summary>
    /// Sets the password on a dormant account and binds the device it was accepted on, in one
    /// step. Opening a single-use link sent to the account's own address proves control of that
    /// address just as an emailed code would, so there's nothing left for a separate device
    /// approval to establish.
    /// </summary>
    public async Task<AuthResult> AcceptInviteAsync(User user, string password, string deviceLabel, string? presentedRawDeviceId)
    {
        var passwordHash = BCrypt.Net.BCrypt.HashPassword(password);
        await _db.Users.UpdateOneAsync(
            Builders<User>.Filter.Eq(u => u.Id, user.Id),
            Builders<User>.Update.Set(u => u.PasswordHash, passwordHash));
        user.PasswordHash = passwordHash;

        var rawDeviceId = await _devices.EnrollDeviceAsync(
            user.Id!, deviceLabel, DeviceEnrollmentMethods.Invite, presentedRawDeviceId);
        var result = await IssueSessionAsync(user, DeviceService.HashDeviceId(rawDeviceId));
        return result with { RawDeviceId = rawDeviceId };
    }

    public async Task<User?> FindByIdAsync(string userId) =>
        await _db.Users.Find(u => u.Id == userId).FirstOrDefaultAsync();

    // Lets the very first admin account be created through the API instead of a manual
    // Atlas edit. Self-disables the moment any admin exists, so it can't be used as a
    // standing backdoor once the team has a real admin account.
    public async Task<(AuthResult? Result, string? ConflictField, string? Error)> BootstrapAdminAsync(
        RegisterRequest request,
        string deviceLabel,
        string? presentedRawDeviceId)
    {
        var adminExists = await _db.Users.Find(u => u.Role == UserRoles.Admin).AnyAsync();
        if (adminExists)
            return (null, null, "An admin account already exists; this endpoint is now disabled.");

        var normalizedEmail = NormalizeEmail(request.Email);
        var normalizedPhone = NormalizePhone(request.Phone);

        var byEmail = await _db.Users.Find(u => u.Email == normalizedEmail).FirstOrDefaultAsync();
        if (byEmail != null)
            return (null, "email", null);

        var byPhone = await _db.Users.Find(u => u.Phone == normalizedPhone).FirstOrDefaultAsync();
        if (byPhone != null)
            return (null, "phone", null);

        var user = new User
        {
            FullName = request.FullName.Trim(),
            Email = normalizedEmail,
            Phone = normalizedPhone,
            PasswordHash = BCrypt.Net.BCrypt.HashPassword(request.Password),
            Role = UserRoles.Admin,
            IsEmailVerified = true,
            IsPhoneVerified = true
        };

        await _db.Users.InsertOneAsync(user);

        // The machine that bootstraps the first admin is, by definition, a trusted one - binding
        // it here means the very first admin never has to enrol through email OTP, and there is
        // never a window where an admin account exists with no device bound to it.
        var rawDeviceId = await _devices.EnrollDeviceAsync(
            user.Id!, deviceLabel, DeviceEnrollmentMethods.Bootstrap, presentedRawDeviceId);
        var result = await IssueSessionAsync(user, DeviceService.HashDeviceId(rawDeviceId));
        return (result with { RawDeviceId = rawDeviceId }, null, null);
    }

    private string GenerateToken(User user)
    {
        var role = string.IsNullOrWhiteSpace(user.Role) ? UserRoles.Customer : user.Role;

        var key = new SymmetricSecurityKey(
            Encoding.UTF8.GetBytes(_config["Jwt:Key"]!));
        var credentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);

        var claims = new[]
        {
            new Claim(ClaimTypes.NameIdentifier, user.Id!),
            new Claim(ClaimTypes.Email, user.Email),
            new Claim(ClaimTypes.Name, user.FullName),
            new Claim("phone", user.Phone),
            new Claim(ClaimTypes.Role, role),
        };

        var token = new JwtSecurityToken(
            issuer: _config["Jwt:Issuer"],
            audience: _config["Jwt:Audience"],
            claims: claims,
            expires: DateTime.UtcNow.AddMinutes(AccessTokenMinutes),
            signingCredentials: credentials
        );

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    private async Task<string> IssueRefreshTokenAsync(
        string userId,
        string? role,
        string? deviceIdHash = null,
        string? familyId = null,
        DateTime? familyStartedAt = null)
    {
        // A rotation inherits the original sign-in's timestamp; a fresh sign-in starts the clock.
        // Inheriting it is what stops a session from renewing itself past its ceiling.
        var startedAt = familyStartedAt ?? DateTime.UtcNow;

        var rawToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var record = new RefreshToken
        {
            TokenHash = HashToken(rawToken),
            UserId = userId,
            // A fresh sign-in starts a new family; a rotation continues the one it came from.
            FamilyId = familyId ?? Guid.NewGuid().ToString("N"),
            DeviceIdHash = deviceIdHash,
            FamilyStartedAt = startedAt,
            ExpiresAt = RefreshTokenExpiryFor(role, startedAt),
        };
        await _db.RefreshTokens.InsertOneAsync(record);
        return rawToken;
    }

    /// <summary>Verifies the presented refresh token and rotates it: a successor is issued in
    /// the same family alongside the new access token, so a stolen-but-unused refresh token
    /// stops working the moment the legitimate owner's client refreshes again.
    ///
    /// The spent token is marked rather than deleted, which is what makes the three cases below
    /// distinguishable at all.
    ///
    /// <para><b>Rotation.</b> The mark is claimed with a conditional update rather than written
    /// after the earlier read, because two tabs can read the same unrotated row at the same
    /// instant. Exactly one caller wins that update, and only the winner mints a successor.</para>
    ///
    /// <para><b>Grace replay.</b> Two tabs in one browser share a cookie jar, so when the access
    /// token expires they both notice and both refresh with the same value. That is ordinary,
    /// honest behaviour and must not sign anyone out. The loser gets a fresh access token and
    /// deliberately <em>no</em> refresh token: the jar already holds the successor the winner was
    /// issued, so the tabs converge on one token instead of forking into two independently
    /// rotating branches. That distinction is the whole security of the grace window - a fork
    /// would hand a token thief a session that renews itself forever and never trips the check
    /// below, whereas this grants at most one more access token, which expires in minutes and
    /// cannot be renewed.</para>
    ///
    /// <para><b>Reuse.</b> Presented again after the grace window, nobody's browser sits on a
    /// spent token for a minute and then tries it. Someone else has a copy, and the thief's
    /// request can't be told apart from the owner's, so the only safe move is to revoke the
    /// entire family: every token descended from that sign-in dies and the real user signs in
    /// again. Their other browsers and devices have their own families and are untouched.</para>
    /// </summary>
    public async Task<RefreshResult> RefreshAsync(string rawRefreshToken, string? rawDeviceId)
    {
        var tokenHash = HashToken(rawRefreshToken);
        var record = await _db.RefreshTokens.Find(r => r.TokenHash == tokenHash).FirstOrDefaultAsync();
        if (record == null || record.ExpiresAt < DateTime.UtcNow)
            return new RefreshResult(RefreshOutcome.Invalid);

        // Rows written before families existed have no family id; treat such a token as a
        // family of one so revoking it still means something.
        var familyId = record.FamilyId ?? record.TokenHash;

        if (record.RotatedAt is { } rotatedAt && DateTime.UtcNow - rotatedAt > RotationGrace)
        {
            await RevokeFamilyAsync(familyId);
            return new RefreshResult(RefreshOutcome.ReuseDetected);
        }

        var user = await _db.Users.Find(u => u.Id == record.UserId).FirstOrDefaultAsync();
        if (user == null)
            return new RefreshResult(RefreshOutcome.Invalid);

        // The absolute ceiling, re-checked against the user's *current* role rather than the
        // role they had when the token was minted. Promoting someone to admin has to shorten
        // their existing session immediately; leaving them on a customer's 30-day window until
        // it happens to lapse would be a standing hole every promotion quietly opens.
        if (record.FamilyStartedAt is { } startedAt &&
            DateTime.UtcNow > startedAt.Add(AbsoluteLifetimeFor(user.Role)))
        {
            await RevokeFamilyAsync(familyId);
            return new RefreshResult(RefreshOutcome.Invalid);
        }

        // Without this, a refresh token lifted from a staff session would keep minting access
        // tokens on the attacker's machine for the next 30 days, silently bypassing the whole
        // device restriction - the token itself must be pinned to the device it was issued to,
        // and that device must still be the bound one.
        if (DeviceService.IsRestrictedRole(user.Role))
        {
            if (string.IsNullOrWhiteSpace(rawDeviceId) ||
                record.DeviceIdHash != DeviceService.HashDeviceId(rawDeviceId) ||
                !await _devices.IsDeviceTrustedAsync(user.Id!, rawDeviceId))
            {
                return new RefreshResult(RefreshOutcome.Invalid);
            }
        }

        var userResponse = new AuthResponse(user.Id!, user.FullName, user.Email, user.Phone, user.Role);

        // Claim the rotation. The row is marked rather than deleted so a later replay is still
        // recognisable, and its own expiry is pulled in to ReuseDetectionWindow so the evidence
        // self-cleans through the existing TTL index instead of lingering for the full 30 days.
        var spentUntil = DateTime.UtcNow.Add(ReuseDetectionWindow);
        var claimed = await _db.RefreshTokens.FindOneAndUpdateAsync(
            Builders<RefreshToken>.Filter.And(
                Builders<RefreshToken>.Filter.Eq(r => r.TokenHash, tokenHash),
                Builders<RefreshToken>.Filter.Eq(r => r.RotatedAt, null)),
            Builders<RefreshToken>.Update
                .Set(r => r.RotatedAt, DateTime.UtcNow)
                .Set(r => r.ExpiresAt, record.ExpiresAt < spentUntil ? record.ExpiresAt : spentUntil));

        if (claimed == null)
            return new RefreshResult(
                RefreshOutcome.Success,
                new AuthResult(GenerateToken(user), userResponse, string.Empty),
                IsGraceReplay: true);

        // The successor inherits the original sign-in's timestamp, so the ceiling holds however
        // many times the session is refreshed. A row written before this field existed has no
        // timestamp to inherit; starting its clock now gives those sessions one more full window
        // rather than signing everyone out the moment this ships.
        var newRefreshToken = await IssueRefreshTokenAsync(
            user.Id!, user.Role, record.DeviceIdHash, familyId, record.FamilyStartedAt ?? DateTime.UtcNow);
        return new RefreshResult(
            RefreshOutcome.Success,
            new AuthResult(GenerateToken(user), userResponse, newRefreshToken));
    }

    /// <summary>Signs this browser out. Revoking the whole family rather than the single
    /// presented token matters because rotation's grace window can leave a sibling successor
    /// alive in another tab - deleting only what was handed in would leave that sibling able to
    /// keep minting access tokens after the user pressed Log out.</summary>
    public async Task RevokeRefreshTokenAsync(string rawRefreshToken)
    {
        var tokenHash = HashToken(rawRefreshToken);
        var record = await _db.RefreshTokens.Find(r => r.TokenHash == tokenHash).FirstOrDefaultAsync();

        if (record == null)
        {
            await _db.RefreshTokens.DeleteOneAsync(r => r.TokenHash == tokenHash);
            return;
        }

        await RevokeFamilyAsync(record.FamilyId ?? record.TokenHash);
    }

    /// <summary>Deletes every token descended from one sign-in. Matches on the family id or on
    /// the row's own hash, so a legacy row with no family id is still caught by its own id.</summary>
    private async Task RevokeFamilyAsync(string familyId)
    {
        await _db.RefreshTokens.DeleteManyAsync(r => r.FamilyId == familyId || r.TokenHash == familyId);
    }

    /// <summary>Signs the user out everywhere, on every device. Used when a staff device binding
    /// moves, and available as a defensive measure on password change.</summary>
    public async Task RevokeAllRefreshTokensForUserAsync(string userId)
    {
        await _db.RefreshTokens.DeleteManyAsync(r => r.UserId == userId);
    }

    private static string HashToken(string token) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}
