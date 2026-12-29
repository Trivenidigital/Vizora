import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { DatabaseService } from '../database/database.service';
import { RedisService } from '../redis/redis.service';
import { MailService } from '../mail/mail.service';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { RegisterDto, LoginDto } from './dto';
import { AUTH_CONSTANTS } from './constants/auth.constants';
import { getAccessTokenTtlSeconds } from './jwt-expiry';
import { GeoService } from '../common/services/geo.service';
import { BillingService } from '../billing/billing.service';
import { StorageService } from '../storage/storage.service';
import { getCleanupSafeMinioObjectKey, isMinioUrl } from '../storage/minio-object-key';
import { AlertRulesService } from '../notifications/alert-rules/alert-rules.service';
import { resolvePublicAppUrl } from '../common/utils/public-app-url';
import { MfaService } from './mfa/mfa.service';

// Account lockout constants
const MAX_LOGIN_ATTEMPTS = 10;
const LOCKOUT_TTL_SECONDS = 15 * 60; // 15 minutes
const MAX_LOGIN_CONTEXT_USER_AGENTS = 500;

interface LoginContext {
  ipAddress?: string;
  userAgent?: string | string[];
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  // Reuse a single OAuth2Client — it caches Google's JWKS public keys internally
  private readonly googleClient = new OAuth2Client();

  constructor(
    private databaseService: DatabaseService,
    private jwtService: JwtService,
    private redisService: RedisService,
    private mailService: MailService,
    private geoService: GeoService,
    private billingService: BillingService,
    private storageService: StorageService,
    private events: EventEmitter2,
    @Inject(forwardRef(() => AlertRulesService))
    private alertRulesService: AlertRulesService,
    private mfaService: MfaService,
  ) {}

  async register(dto: RegisterDto, clientIp?: string, userAgent?: string | string[]) {
    // Check if email already exists
    const existingUser = await this.databaseService.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email already exists');
    }

    // Generate slug if not provided
    const slug = dto.organizationSlug || this.generateSlug(dto.organizationName);

    // Check if organization slug already exists
    const existingOrg = await this.databaseService.organization.findUnique({
      where: { slug },
    });

    if (existingOrg) {
      throw new ConflictException('Organization slug already taken');
    }

    // Hash password using secure bcrypt rounds (OWASP 2025+ recommendation: 13-14 rounds)
    const bcryptRounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const passwordHash = await bcrypt.hash(dto.password, bcryptRounds);

    // Calculate trial end date (30 days from now)
    const trialEndsAt = new Date();
    trialEndsAt.setDate(trialEndsAt.getDate() + 30);

    // Detect country from client IP for regional pricing
    const geo = clientIp
      ? this.geoService.detect(clientIp)
      : { country: 'US', currency: 'USD', provider: 'stripe' };

    // Wrap all operations in transaction to ensure data consistency
    const result = await this.databaseService.$transaction(async (tx) => {
      // Create organization
      const organization = await tx.organization.create({
        data: {
          name: dto.organizationName,
          slug,
          subscriptionTier: 'free',
          screenQuota: 5,
          trialEndsAt,
          subscriptionStatus: 'trial',
          country: geo.country,
        },
      });

      // Create user
      const user = await tx.user.create({
        data: {
          email: dto.email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
          role: 'admin', // First user is always admin
          organizationId: organization.id,
          isActive: true,
        },
      });

      // Log audit event
      await tx.auditLog.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          action: 'user_registered',
          entityType: 'user',
          entityId: user.id,
          changes: {
            email: user.email,
            organizationName: organization.name,
          },
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: organization.id,
          userId: user.id,
          action: 'user_login',
          entityType: 'user',
          entityId: user.id,
          changes: { reason: 'registration' },
          ipAddress: clientIp || undefined,
          userAgent: this.normalizeHeaderValue(userAgent),
        },
      });

      return { organization, user };
    }).catch((error: unknown) => {
      // The preflight reads race other signups during bcrypt. Only translate
      // the two expected unique violations after the transaction rolls back.
      const conflict = error as { code?: string; meta?: { target?: unknown } };
      const target = conflict?.meta?.target;
      if (conflict?.code === 'P2002' && Array.isArray(target) && target.length === 1) {
        if (target[0] === 'email') throw new ConflictException('Email already exists');
        if (target[0] === 'slug') throw new ConflictException('Organization slug already taken');
      }
      throw error;
    });

    const { organization, user } = result;

    // Seed the default device-offline alert rule for this new org. Without
    // this, new orgs created post-O7 have NO default rule and silently lose
    // device-offline alerts (the old hard-coded handler was removed).
    // Idempotent + retry-safe: re-runs are no-ops via the (organizationId,
    // name) unique index. Errors are logged but never propagated — a failed
    // seed must not block registration.
    this.alertRulesService.seedDefaultRuleForOrg(organization.id, [user.id]).catch((err) => {
      this.logger.warn(
        `Failed to seed default alert rule for new org ${organization.id}: ${err instanceof Error ? err.message : 'unknown'}`,
      );
    });

    // Generate JWT token
    const token = this.generateToken(user, organization);

    // Send welcome email (non-blocking)
    this.mailService.sendWelcomeEmail(
      user.email,
      user.firstName || user.email.split('@')[0],
      30,
    ).catch((err) => {
      this.logger.warn(`Failed to send welcome email to ${user.email}: ${err}`);
    });

    // Emit onboarding event. organizationId comes from the DB record (authoritative).
    this.events.emit('user.welcomed', { organizationId: organization.id, userId: user.id });

    return {
      user: this.sanitizeUser(user),
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        subscriptionTier: organization.subscriptionTier,
        screenQuota: organization.screenQuota,
        trialEndsAt: organization.trialEndsAt,
      },
      token,
      expiresIn: getAccessTokenTtlSeconds(), // matches the token's real exp
    };
  }

  async googleLogin(credential: string, context: LoginContext = {}) {
    // C2: Audience must be configured — fail closed if missing.
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      throw new ServiceUnavailableException('Google OAuth is not configured');
    }

    // Cryptographically verify the Google ID token against Google's public keys (JWKS).
    // verifyIdToken() validates: RS256 signature, audience, issuer, and expiry.
    // The library caches Google's keys internally with TTL (~5ms typical verification).
    let payload: TokenPayload | undefined;
    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });
      payload = ticket.getPayload();
    } catch (error) {
      this.logger.warn(
        `Google token verification failed: ${error instanceof Error ? error.message : 'Unknown'}`,
      );
      throw new UnauthorizedException('Invalid Google token');
    }

    if (!payload) {
      throw new UnauthorizedException('Invalid Google token payload');
    }

    // Email must be verified by Google (we rely on this for account auto-registration)
    if (!payload.email || !payload.email_verified) {
      throw new UnauthorizedException('Email not verified by Google');
    }

    // Find existing user
    let user = await this.databaseService.user.findUnique({
      where: { email: payload.email },
      include: { organization: true },
    });

    if (user && !user.isActive) {
      throw new ForbiddenException('Account is inactive. Contact support.');
    }

    // C3: Prevent account takeover — don't merge OAuth into password accounts
    if (user && user.passwordHash && user.passwordHash !== '') {
      throw new UnauthorizedException(
        'This email is registered with a password. Please use email/password login, or reset your password first.',
      );
    }

    let isNewUser = false;

    if (!user) {
      // Auto-register: create org + user in a transaction
      isNewUser = true;
      const firstName = payload.given_name || payload.name?.split(' ')[0] || 'User';
      const lastName = payload.family_name || payload.name?.split(' ').slice(1).join(' ') || '';
      const orgName = `${firstName}'s Organization`;
      const slug = this.generateSlug(orgName) + '-' + crypto.randomBytes(3).toString('hex');

      const trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + 30);

      const result = await this.databaseService.$transaction(async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name: orgName,
            slug,
            subscriptionTier: 'free',
            screenQuota: 5,
            trialEndsAt,
            subscriptionStatus: 'trial',
          },
        });

        const newUser = await tx.user.create({
          data: {
            email: payload.email!,
            passwordHash: '', // OAuth users have no password
            firstName,
            lastName,
            role: 'admin',
            organizationId: organization.id,
            isActive: true,
          },
          include: { organization: true },
        });

        await tx.auditLog.create({
          data: {
            organizationId: organization.id,
            userId: newUser.id,
            action: 'user_registered',
            entityType: 'user',
            entityId: newUser.id,
            changes: {
              email: newUser.email,
              organizationName: organization.name,
              provider: 'google',
            },
          },
        });

        await tx.auditLog.create({
          data: {
            organizationId: organization.id,
            userId: newUser.id,
            action: 'user_login',
            entityType: 'user',
            entityId: newUser.id,
            changes: { provider: 'google', reason: 'registration' },
            ipAddress: this.normalizeHeaderValue(context.ipAddress),
            userAgent: this.normalizeHeaderValue(context.userAgent),
          },
        });

        return newUser;
      });

      user = result;

      // Send welcome email for new Google signups (non-blocking)
      this.mailService.sendWelcomeEmail(
        user.email,
        user.firstName || user.email.split('@')[0],
        30, // trial days
      ).catch((err) => {
        this.logger.warn(`Failed to send welcome email to ${user!.email}: ${err instanceof Error ? err.message : 'Unknown'}`);
      });

      // Emit onboarding event. organizationId is the user's JWT-derived org.
      this.events.emit('user.welcomed', { organizationId: user.organizationId, userId: user.id });
    }

    // MFA branch (auth #2) — route Google login through the SAME gate as
    // password login. Evaluated AFTER the user is resolved/created + validated
    // and BEFORE any session/token is minted. `organization` is loaded on both
    // the existing-user (findUnique include) and auto-register (create include)
    // branches, so resolveLoginBranch can see org.mfaRequired. For a user who is
    // NOT MFA-enrolled and whose org does NOT require MFA, resolveLoginBranch
    // returns { kind: 'none' } and Google login is unchanged: no lastLoginAt
    // bump and no token are performed here.
    const mfaBranch = this.mfaService.resolveLoginBranch(user);
    if (mfaBranch.kind === 'challenge') {
      return { mfaRequired: true as const, challengeToken: mfaBranch.challengeToken };
    }
    if (mfaBranch.kind === 'enroll') {
      return { mfaEnrollmentRequired: true as const, enrollmentToken: mfaBranch.enrollmentToken };
    }

    // Update last login
    await this.databaseService.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Generate JWT token
    const token = this.generateToken(user, user.organization);

    if (!isNewUser) {
      await this.createLoginAuditAndCheckUnrecognizedLogin(user, context, { provider: 'google' });
    }

    return {
      user: {
        ...this.sanitizeUser(user),
        organization: {
          name: user.organization.name,
          subscriptionTier: user.organization.subscriptionTier,
        },
      },
      token,
      expiresIn: getAccessTokenTtlSeconds(),
      isNewUser,
    };
  }

  private normalizeHeaderValue(value?: string | string[]): string | undefined {
    if (Array.isArray(value)) {
      return value.find(Boolean);
    }
    return value || undefined;
  }

  private normalizeUserAgentForLoginContext(userAgent: string): string {
    return userAgent
      .replace(/\brv:[\d.]+/gi, 'rv')
      .replace(/\b(AppleWebKit|Chrome|Chromium|Firefox|Version|Safari|EdgA|EdgiOS|Edg|OPR|CriOS|FxiOS|SamsungBrowser)\/[\d.]+/gi, '$1')
      .replace(/\bMobile\/[A-Za-z0-9.]+/gi, 'Mobile')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private hasRecognizedLoginContextUserAgent(
    currentUserAgent: string,
    priorLoginsFromSameIp: Array<{ userAgent: string | null }>,
  ): boolean {
    const normalizedCurrentUserAgent = this.normalizeUserAgentForLoginContext(currentUserAgent);

    return priorLoginsFromSameIp.some((login) => {
      if (!login.userAgent) {
        return false;
      }
      return this.normalizeUserAgentForLoginContext(login.userAgent) === normalizedCurrentUserAgent;
    });
  }

  private async sendUnrecognizedLoginEmailIfNeeded(
    user: { id: string; organizationId: string; email: string; firstName: string },
    currentAuditLogId: string,
    currentAuditLogCreatedAt: Date,
    details: { ipAddress: string; userAgent: string; occurredAt: Date },
  ): Promise<void> {
    const loginHistoryWhere = {
      organizationId: user.organizationId,
      userId: user.id,
      action: 'user_login',
      entityType: 'user',
      id: { not: currentAuditLogId },
      createdAt: { lt: currentAuditLogCreatedAt },
      ipAddress: { not: null },
      userAgent: { not: null },
    };

    const priorMetadataLogin = await this.databaseService.auditLog.findFirst({
      where: loginHistoryWhere,
      select: {
        id: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!priorMetadataLogin) {
      return;
    }

    const priorLoginsFromSameIp = await this.databaseService.auditLog.findMany({
      where: {
        ...loginHistoryWhere,
        ipAddress: details.ipAddress,
      },
      select: {
        userAgent: true,
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_LOGIN_CONTEXT_USER_AGENTS,
    });

    const isRecognizedLoginContext = this.hasRecognizedLoginContextUserAgent(
      details.userAgent,
      priorLoginsFromSameIp,
    );

    if (isRecognizedLoginContext) {
      return;
    }

    await this.mailService.sendUnrecognizedLoginEmail(user.email, user.firstName, details);
  }

  private checkUnrecognizedLoginInBackground(
    user: { id: string; organizationId: string; email: string; firstName: string },
    currentAuditLogId: string,
    currentAuditLogCreatedAt: Date,
    details: { ipAddress: string; userAgent: string; occurredAt: Date },
  ): void {
    void this.sendUnrecognizedLoginEmailIfNeeded(user, currentAuditLogId, currentAuditLogCreatedAt, details)
      .catch((err) => {
        this.logger.warn(
          `Failed to process unrecognized-login alert for user ${user.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  }

  private async createLoginAuditAndCheckUnrecognizedLogin(
    user: { id: string; organizationId: string; email: string; firstName: string },
    context: LoginContext,
    changes?: Record<string, unknown>,
  ): Promise<void> {
    const ipAddress = this.normalizeHeaderValue(context.ipAddress);
    const userAgent = this.normalizeHeaderValue(context.userAgent);

    const loginAuditLog = await this.databaseService.auditLog.create({
      data: {
        organizationId: user.organizationId,
        userId: user.id,
        action: 'user_login',
        entityType: 'user',
        entityId: user.id,
        changes,
        ipAddress,
        userAgent,
      },
    });

    // M12: alert on a successful login from a previously unseen login context.
    // Use the existing audit log as the history source so we don't introduce a
    // parallel device-history table. Run the history lookup after the required
    // audit write, in the background, and only compare against rows older than
    // this row so concurrent duplicate logins cannot mutually self-suppress.
    // Lookup/mail failures fail open: a security notification must not block a
    // successful login.
    if (ipAddress && userAgent) {
      this.checkUnrecognizedLoginInBackground(user, loginAuditLog.id, loginAuditLog.createdAt, {
        ipAddress,
        userAgent,
        occurredAt: new Date(),
      });
    }
  }

  async login(dto: LoginDto, context: LoginContext = {}) {
    // Normalize defensively so the lockout counter and the user lookup share one
    // canonical key. The DTO layer already lowercases+trims for HTTP callers;
    // this covers direct service callers and guarantees case-rotation can't
    // bypass the lockout or split the login into a different account.
    const email =
      typeof dto.email === 'string' ? dto.email.toLowerCase().trim() : dto.email;

    // Check account lockout — fail CLOSED if Redis is unreachable
    const lockoutKey = `login_attempts:${email}`;
    let attempts = 0;
    try {
      const attemptsStr = await this.redisService.get(lockoutKey);
      attempts = attemptsStr ? parseInt(attemptsStr, 10) : 0;
    } catch (error) {
      this.logger.error(`Redis unavailable during login lockout check: ${error instanceof Error ? error.message : 'Unknown'}`);
      throw new HttpException(
        'Authentication service temporarily unavailable. Please try again shortly.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    if (attempts >= MAX_LOGIN_ATTEMPTS) {
      throw new HttpException(
        'Account temporarily locked due to too many failed login attempts. Try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Find user with organization
    const user = await this.databaseService.user.findUnique({
      where: { email },
      include: { organization: true },
    });

    if (!user || !user.passwordHash) {
      // Increment failed login attempts even for non-existent users (prevent enumeration)
      await this.incrementLoginAttempts(lockoutKey);
      throw new UnauthorizedException('Invalid email or password');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);

    if (!isPasswordValid) {
      await this.incrementLoginAttempts(lockoutKey);
      throw new UnauthorizedException('Invalid email or password');
    }

    // Check if user is active
    if (!user.isActive) {
      throw new ForbiddenException('Account is inactive. Contact support.');
    }

    // MFA branch (auth #2). Evaluated AFTER password + isActive verification and
    // BEFORE any token issuance. For a user who is NOT MFA-enrolled and whose
    // org does NOT require MFA, resolveLoginBranch returns { kind: 'none' } and
    // this block is skipped entirely — every statement below runs UNCHANGED, so
    // non-MFA login is byte-for-byte identical to before this feature.
    const mfaBranch = this.mfaService.resolveLoginBranch(user);
    if (mfaBranch.kind !== 'none') {
      // The password was correct, so clear the password lockout counter exactly
      // as the normal success path does — a subsequent MFA failure must not be
      // compounded by the password lock. The login COMPLETES later, at
      // /auth/mfa/challenge (enrolled) or /auth/mfa/enable (forced enrollment);
      // no session token is issued here.
      try {
        await this.redisService.del(lockoutKey);
      } catch (error) {
        this.logger.error(`Failed to clear lockout counter (best-effort): ${error instanceof Error ? error.message : 'Unknown'}`);
      }
      if (mfaBranch.kind === 'challenge') {
        return { mfaRequired: true as const, challengeToken: mfaBranch.challengeToken };
      }
      return { mfaEnrollmentRequired: true as const, enrollmentToken: mfaBranch.enrollmentToken };
    }

    // Clear lockout counter on successful login (best-effort cleanup)
    try {
      await this.redisService.del(lockoutKey);
    } catch (error) {
      this.logger.error(`Failed to clear lockout counter (best-effort): ${error instanceof Error ? error.message : 'Unknown'}`);
    }

    // Update last login timestamp
    await this.databaseService.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Generate JWT token
    const token = this.generateToken(user, user.organization);

    // Log audit event and run the M12 unrecognized-login alert check.
    await this.createLoginAuditAndCheckUnrecognizedLogin(user, context);

    return {
      user: {
        ...this.sanitizeUser(user),
        organization: {
          name: user.organization.name,
          subscriptionTier: user.organization.subscriptionTier,
        },
      },
      token,
      expiresIn: getAccessTokenTtlSeconds(),
    };
  }

  /**
   * Complete a login for a user whose second factor has just been satisfied
   * (MFA challenge success, or forced-enrollment `enable`). Issues the session
   * EXACTLY as the tail of `login` does — same lastLoginAt update, same
   * generateToken, same audit + unrecognized-login check, same response shape —
   * so an MFA login is indistinguishable from a normal login downstream.
   * The password + second factor were both verified before this is called.
   */
  async issueSessionForUser(userId: string, context: LoginContext = {}) {
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      include: { organization: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    // Update last login timestamp
    await this.databaseService.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Generate JWT token
    const token = this.generateToken(user, user.organization);

    // Log audit event and run the M12 unrecognized-login alert check.
    await this.createLoginAuditAndCheckUnrecognizedLogin(user, context);

    return {
      user: {
        ...this.sanitizeUser(user),
        organization: {
          name: user.organization.name,
          subscriptionTier: user.organization.subscriptionTier,
        },
      },
      token,
      expiresIn: getAccessTokenTtlSeconds(),
    };
  }

  async refresh(userId: string, currentToken?: string) {
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      include: { organization: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User not found or inactive');
    }

    // Revoke the current token before issuing a new one
    if (currentToken) {
      await this.revokeToken(currentToken);
    }

    const token = this.generateToken(user, user.organization);

    return {
      token,
      expiresIn: getAccessTokenTtlSeconds(),
    };
  }

  async logout(userId: string, token?: string) {
    // Revoke the JWT token if provided
    if (token) {
      await this.revokeToken(token);
    }

    // Get user to find organizationId
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
    });

    if (user) {
      // Log audit event
      await this.databaseService.auditLog.create({
        data: {
          userId,
          organizationId: user.organizationId,
          action: 'user_logout',
          entityType: 'user',
          entityId: userId,
        },
      });
    }

    return { message: 'Logged out successfully' };
  }

  async forgotPassword(email: string): Promise<void> {
    // Normalize so a case-variant address can't bypass the per-email rate limit
    // or miss the (lowercased) stored account. Defense-in-depth alongside the
    // DTO @Transform, for any non-HTTP caller.
    const normalizedEmail = email.toLowerCase().trim();
    // Rate limit: 3 per hour per email
    const rateLimitKey = `password_reset:${normalizedEmail}`;
    const attempts = await this.redisService.get(rateLimitKey);
    if (attempts && parseInt(attempts, 10) >= 3) {
      // Don't throw — always return success to prevent enumeration
      return;
    }

    // Increment rate limit counter
    const count = await this.redisService.incr(rateLimitKey);
    if (count === 1) {
      await this.redisService.expire(rateLimitKey, 3600); // 1 hour TTL
    }

    // Find user
    const user = await this.databaseService.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user || !user.isActive) {
      // Don't reveal if email exists — always return silently
      return;
    }

    // Generate cryptographically random token (32 bytes = 64 hex chars)
    const rawToken = crypto.randomBytes(32).toString('hex');

    // Hash token before storing (SHA-256)
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Store hashed token in database
    await this.databaseService.passwordResetToken.create({
      data: {
        token: hashedToken,
        userId: user.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
      },
    });

    // Build reset URL
    const resetUrl = `${resolvePublicAppUrl()}/reset-password?token=${rawToken}`;

    // Send email (uses raw token, not hashed)
    await this.mailService.sendPasswordResetEmail(user.email, user.firstName, resetUrl);
  }

  async validateResetToken(rawToken: string): Promise<{ valid: boolean; email?: string }> {
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    const tokenRecord = await this.databaseService.passwordResetToken.findUnique({
      where: { token: hashedToken },
      include: { user: true },
    });

    if (!tokenRecord) {
      return { valid: false };
    }

    if (tokenRecord.usedAt) {
      return { valid: false };
    }

    if (new Date() > tokenRecord.expiresAt) {
      return { valid: false };
    }

    // Mask email for privacy
    const email = tokenRecord.user.email;
    const [local, domain] = email.split('@');
    const maskedLocal = local.charAt(0) + '***' + (local.length > 1 ? local.charAt(local.length - 1) : '');
    const maskedEmail = `${maskedLocal}@${domain}`;

    return { valid: true, email: maskedEmail };
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Hash new password before transaction to minimize lock duration
    const bcryptRounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const passwordHash = await bcrypt.hash(newPassword, bcryptRounds);

    // Lookup, validate, update user, and mark token used — all inside a
    // single transaction to prevent race conditions (double-use of token)
    const tokenRecord = await this.databaseService.$transaction(async (tx) => {
      const record = await tx.passwordResetToken.findUnique({
        where: { token: hashedToken },
        include: { user: true },
      });

      if (!record) {
        throw new UnauthorizedException('Invalid or expired reset token');
      }

      if (record.usedAt) {
        throw new UnauthorizedException('This reset link has already been used');
      }

      if (new Date() > record.expiresAt) {
        throw new UnauthorizedException('This reset link has expired');
      }

      // Update user's password
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      });

      // Mark token as used
      await tx.passwordResetToken.update({
        where: { id: record.id },
        data: { usedAt: new Date() },
      });

      // Log audit event
      await tx.auditLog.create({
        data: {
          organizationId: record.user.organizationId,
          userId: record.userId,
          action: 'password_reset',
          entityType: 'user',
          entityId: record.userId,
        },
      });

      return record;
    });

    // Clear login attempt counter for this user
    await this.redisService.del(`login_attempts:${tokenRecord.user.email}`);

    // Invalidate user cache + kill all sessions issued before this reset. This
    // is the primary account-takeover case: an attacker who resets a stolen
    // account must not leave the legitimate user's live sessions valid.
    await this.redisService.del(`user_auth:${tokenRecord.userId}`);
    await this.markPasswordChanged(tokenRecord.userId);

    // Revoke rotating refresh-token sessions issued before the reset — the
    // account-takeover case must not leave live refresh lineages valid.
    await this.databaseService.refreshToken.updateMany({
      where: { userId: tokenRecord.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Record the moment a user's password changed so JwtStrategy.validate can
   * reject any token minted before it (session invalidation). Stored as a
   * Redis epoch-seconds timestamp under `pwd_changed:${userId}` with the same
   * 7-day TTL as the token lifetime — by expiry, every pre-change token is
   * already dead, so the key self-cleans.
   *
   * Non-blocking: a Redis failure must never fail the password change. The
   * worst case on failure is the status quo (old tokens survive to natural
   * expiry), so we log and continue rather than throw.
   *
   * Uses `<` (strict) in the validate-side comparison, so the user's fresh
   * post-change login (iat >= this timestamp) is never rejected.
   */
  private async markPasswordChanged(userId: string): Promise<void> {
    try {
      await this.redisService.set(
        `pwd_changed:${userId}`,
        String(Math.floor(Date.now() / 1000)),
        AUTH_CONSTANTS.TOKEN_EXPIRY_SECONDS,
      );
    } catch (err) {
      this.logger.warn(
        `Failed to write pwd_changed marker for user ${userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const isValid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isValid) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const bcryptRounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const passwordHash = await bcrypt.hash(newPassword, bcryptRounds);

    await this.databaseService.user.update({
      where: { id: userId },
      data: { passwordHash },
    });

    // Invalidate user cache so next auth uses fresh data
    await this.redisService.del(`user_auth:${userId}`);

    // Kill all sessions issued before this change (other devices / a stolen
    // session). JwtStrategy.validate rejects tokens with iat < this timestamp;
    // the user's fresh re-login passes.
    await this.markPasswordChanged(userId);

    // Revoke rotating refresh-token sessions too, so a stolen refresh lineage
    // can't outlive the password change (defense in depth with the pwd_changed
    // marker that RefreshTokenService.rotate now re-checks).
    await this.databaseService.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    // Security notification (M12): tell the user their password changed, so an
    // unauthorized change is noticed. Non-blocking — sendMail already swallows
    // its own errors, but guard here too so a mail-layer throw can never fail
    // the password change itself.
    try {
      await this.mailService.sendPasswordChangedEmail(user.email, user.firstName);
    } catch (err) {
      this.logger.warn(
        `Failed to send password-changed email for user ${userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async updateProfile(userId: string, data: { firstName?: string; lastName?: string }) {
    const updated = await this.databaseService.user.update({
      where: { id: userId },
      data: {
        ...(data.firstName !== undefined && { firstName: data.firstName }),
        ...(data.lastName !== undefined && { lastName: data.lastName }),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        avatar: true,
        organizationId: true,
      },
    });

    // Invalidate user cache so next auth uses fresh data
    await this.redisService.del(`user_auth:${userId}`);

    return updated;
  }

  async uploadAvatar(userId: string, file: { buffer: Buffer; mimetype: string }): Promise<void> {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedMimes.includes(file.mimetype)) {
      throw new HttpException('Only JPEG, PNG, and WebP images are allowed', HttpStatus.BAD_REQUEST);
    }

    // Validate magic bytes — reject files that lie about their type
    const magicBytes = file.buffer.slice(0, 12);
    const isJpeg = magicBytes[0] === 0xFF && magicBytes[1] === 0xD8 && magicBytes[2] === 0xFF;
    const isPng = magicBytes[0] === 0x89 && magicBytes[1] === 0x50 && magicBytes[2] === 0x4E && magicBytes[3] === 0x47;
    const isWebp = magicBytes[0] === 0x52 && magicBytes[1] === 0x49 && magicBytes[2] === 0x46 && magicBytes[3] === 0x46
      && magicBytes[8] === 0x57 && magicBytes[9] === 0x45 && magicBytes[10] === 0x42 && magicBytes[11] === 0x50;

    if (!isJpeg && !isPng && !isWebp) {
      throw new BadRequestException('Invalid file type. Only JPEG, PNG, and WebP images are accepted.');
    }

    // Delete existing avatar if any
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      select: { avatar: true },
    });
    if (user?.avatar) {
      try {
        await this.storageService.deleteFile(user.avatar);
      } catch {
        // Ignore delete errors for old avatar
      }
    }

    // Determine extension from mimetype
    const extMap: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    };
    const ext = extMap[file.mimetype] || 'jpg';
    const objectKey = `avatars/${userId}.${ext}`;

    await this.storageService.uploadFile(file.buffer, objectKey, file.mimetype);

    // Store the object key in the user's avatar field
    await this.databaseService.user.update({
      where: { id: userId },
      data: { avatar: objectKey },
    });

    // Invalidate user cache
    await this.redisService.del(`user_auth:${userId}`);

    // The avatar is served through the authenticated middleware proxy
    // (GET /auth/me/avatar), not a presigned MinIO URL — in prod MinIO is only
    // reachable server-side, so a presigned localhost URL is dead in the
    // browser. The controller builds the stable proxied URL from the stored
    // object key (PR-7b).
  }

  async deleteAvatar(userId: string): Promise<void> {
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      select: { avatar: true },
    });

    if (user?.avatar) {
      try {
        await this.storageService.deleteFile(user.avatar);
      } catch {
        // Ignore storage errors
      }

      await this.databaseService.user.update({
        where: { id: userId },
        data: { avatar: null },
      });

      // Invalidate user cache
      await this.redisService.del(`user_auth:${userId}`);
    }
  }

  /**
   * Open a readable stream for a user's avatar so it can be proxied through the
   * authenticated middleware (GET /auth/me/avatar). Returns null when the user
   * has no avatar, storage is unavailable, or the object is missing — the
   * controller maps null to a 404.
   *
   * Replaces the old getAvatarUrl presigned-URL path: in prod MinIO is bound to
   * localhost and not publicly reachable, so a presigned URL was dead in the
   * browser (PR-7b).
   */
  async getAvatarStream(userId: string): Promise<{
    stream: NodeJS.ReadableStream;
    contentType: string;
    contentLength?: number;
  } | null> {
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      select: { avatar: true },
    });

    if (!user?.avatar) return null;
    if (!this.storageService.isMinioAvailable()) return null;

    try {
      const metadata = await this.storageService.getFileMetadata(user.avatar);
      const stream = await this.storageService.getObject(user.avatar);
      return {
        stream,
        contentType: metadata?.contentType || this.inferAvatarContentType(user.avatar),
        contentLength: metadata?.size,
      };
    } catch {
      return null;
    }
  }

  private inferAvatarContentType(objectKey: string): string {
    if (objectKey.endsWith('.png')) return 'image/png';
    if (objectKey.endsWith('.webp')) return 'image/webp';
    return 'image/jpeg';
  }

  async deleteAccount(userId: string, password: string): Promise<void> {
    // 1. Fetch user with organization
    const user = await this.databaseService.user.findUnique({
      where: { id: userId },
      include: { organization: true },
    });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('User not found');
    }

    // 2. Verify password — MUST fail if wrong
    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Incorrect password');
    }

    const originalEmail = user.email;
    const orgId = user.organizationId;

    // 3. Check if sole admin
    const adminCount = await this.databaseService.user.count({
      where: {
        organizationId: orgId,
        role: 'admin',
        isActive: true,
      },
    });

    const isSoleAdmin = adminCount <= 1 && user.role === 'admin';

    // Pre-compute bcrypt hash outside the transaction to avoid holding DB locks (~50-100ms)
    const bcryptRounds = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);
    const randomHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), bcryptRounds);

    if (isSoleAdmin) {
      // 4a. Cancel active subscription (best-effort)
      try {
        const org = user.organization;
        if (org.stripeSubscriptionId || org.razorpaySubscriptionId) {
          await this.billingService.cancelSubscription(orgId, true);
        }
      } catch (err) {
        this.logger.warn(`Failed to cancel subscription during account deletion for org ${orgId}: ${err instanceof Error ? err.message : 'Unknown'}`);
      }

      // 4b. Collect MinIO file keys before deleting DB records
      const contentWithUrls = await this.databaseService.content.findMany({
        where: { organizationId: orgId },
        select: { url: true, thumbnail: true },
      });

      // 4c. Delete all org data in a transaction, then delete the org
      // Note: org.delete cascades to users via FK onDelete, so we skip
      // user anonymization here (it would be immediately deleted anyway).
      await this.databaseService.$transaction(async (tx) => {
        // Delete support messages (depends on support requests)
        await tx.supportMessage.deleteMany({ where: { organizationId: orgId } });
        // Delete support requests
        await tx.supportRequest.deleteMany({ where: { organizationId: orgId } });
        // Delete notifications
        await tx.notification.deleteMany({ where: { organizationId: orgId } });
        // Delete API keys
        await tx.apiKey.deleteMany({ where: { organizationId: orgId } });
        // Delete billing transactions
        await tx.billingTransaction.deleteMany({ where: { organizationId: orgId } });
        // Delete content impressions
        await tx.contentImpression.deleteMany({ where: { organizationId: orgId } });
        // Delete promotion redemptions
        await tx.promotionRedemption.deleteMany({ where: { organizationId: orgId } });
        // Delete schedules
        await tx.schedule.deleteMany({ where: { organizationId: orgId } });
        // Delete display group members (via display groups)
        const groupIds = (await tx.displayGroup.findMany({ where: { organizationId: orgId }, select: { id: true } })).map(g => g.id);
        if (groupIds.length > 0) {
          await tx.displayGroupMember.deleteMany({ where: { displayGroupId: { in: groupIds } } });
        }
        // Delete display groups
        await tx.displayGroup.deleteMany({ where: { organizationId: orgId } });
        // Delete display tags
        const displayIds = (await tx.display.findMany({ where: { organizationId: orgId }, select: { id: true } })).map(d => d.id);
        if (displayIds.length > 0) {
          await tx.displayTag.deleteMany({ where: { displayId: { in: displayIds } } });
        }
        // Delete displays
        await tx.display.deleteMany({ where: { organizationId: orgId } });
        // Delete playlist items (via playlists)
        const playlistIds = (await tx.playlist.findMany({ where: { organizationId: orgId }, select: { id: true } })).map(p => p.id);
        if (playlistIds.length > 0) {
          await tx.playlistItem.deleteMany({ where: { playlistId: { in: playlistIds } } });
        }
        // Delete playlists
        await tx.playlist.deleteMany({ where: { organizationId: orgId } });
        // Delete content tags
        const contentIds = (await tx.content.findMany({ where: { organizationId: orgId }, select: { id: true } })).map(c => c.id);
        if (contentIds.length > 0) {
          await tx.contentTag.deleteMany({ where: { contentId: { in: contentIds } } });
        }
        // Delete content (clear self-references first)
        await tx.content.updateMany({
          where: { organizationId: orgId },
          data: { replacementContentId: null, previousVersionId: null },
        });
        await tx.content.deleteMany({ where: { organizationId: orgId } });
        // Delete content folders
        // Clear parent references first to avoid FK issues
        await tx.contentFolder.updateMany({ where: { organizationId: orgId }, data: { parentId: null } });
        await tx.contentFolder.deleteMany({ where: { organizationId: orgId } });
        // Delete tags
        await tx.tag.deleteMany({ where: { organizationId: orgId } });
        // Delete audit logs
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        // Delete password reset tokens for all users in org
        const userIds = (await tx.user.findMany({ where: { organizationId: orgId }, select: { id: true } })).map(u => u.id);
        if (userIds.length > 0) {
          await tx.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } });
        }
        // Delete all users in org (cascade from org.delete would do this too,
        // but explicit deletion ensures clean ordering)
        await tx.user.deleteMany({ where: { organizationId: orgId } });
        // Delete the organization
        await tx.organization.delete({ where: { id: orgId } });
      });

      // 4d. Delete files from MinIO after successful DB transaction (best-effort)
      await this.deleteStorageFiles(orgId, contentWithUrls);
    } else {
      // 5. Not sole admin — just remove user from org
      await this.databaseService.$transaction(async (tx) => {
        // Delete user's password reset tokens
        await tx.passwordResetToken.deleteMany({ where: { userId } });
        // Anonymize user record (preserved for audit trail)
        await tx.user.update({
          where: { id: userId },
          data: {
            firstName: 'Deleted',
            lastName: 'User',
            email: `deleted_${userId}@deleted.vizora.cloud`,
            passwordHash: randomHash,
            isActive: false,
            avatar: null,
          },
        });
        // Create audit log
        await tx.auditLog.create({
          data: {
            organizationId: orgId,
            userId,
            action: 'account_deleted',
            entityType: 'user',
            entityId: userId,
            changes: { reason: 'User requested account deletion' },
          },
        });
      });
    }

    // 7. Send confirmation email (best-effort)
    try {
      await this.mailService.sendAccountDeletionEmail(originalEmail, user.firstName);
    } catch (err) {
      this.logger.warn(`Failed to send account deletion email to ${originalEmail}: ${err instanceof Error ? err.message : 'Unknown'}`);
    }

    // 9. Invalidate all JWT tokens for this user via Redis. Uses the
    // shared `user_revoked:` key that JwtStrategy.validate now checks
    // on every request. Also write the legacy `user_deleted:` key so
    // any third-party tooling still reading it keeps working during a
    // transition window (safe to remove once external consumers move
    // to the canonical key).
    try {
      await this.redisService.set(`user_revoked:${userId}`, '1', AUTH_CONSTANTS.TOKEN_EXPIRY_SECONDS);
      await this.redisService.set(`user_deleted:${userId}`, '1', AUTH_CONSTANTS.TOKEN_EXPIRY_SECONDS);
      await this.redisService.del(`user_auth:${userId}`);
    } catch (err) {
      this.logger.warn(`Failed to invalidate tokens for deleted user ${userId}: ${err instanceof Error ? err.message : 'Unknown'}`);
    }

    // 10. Revoke the user's refresh-token sessions so no rotating lineage can
    // outlive the deletion. The anonymize path (non-sole-admin) keeps the user
    // row, so cascade deletion doesn't cover it. Best-effort — additive to the
    // JWT invalidation above.
    try {
      await this.databaseService.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } catch (err) {
      this.logger.warn(`Failed to revoke refresh tokens for deleted user ${userId}: ${err instanceof Error ? err.message : 'Unknown'}`);
    }

    this.logger.log(`Account deleted for user ${userId}`);
  }

  /**
   * Delete content files from MinIO storage (best-effort, non-blocking).
   * Deletes only canonical minio:// objects owned by this organization.
   */
  private async deleteStorageFiles(
    organizationId: string,
    contentRecords: Array<{ url: string | null; thumbnail: string | null }>,
  ): Promise<void> {
    const objectKeys: string[] = [];
    for (const record of contentRecords) {
      const key = getCleanupSafeMinioObjectKey(organizationId, record.url);
      if (key) objectKeys.push(key);
      else if (isMinioUrl(record.url)) {
        this.logger.warn('Skipping foreign MinIO content object during account deletion');
      }

      if (record.thumbnail) {
        const thumbKey = getCleanupSafeMinioObjectKey(organizationId, record.thumbnail);
        if (thumbKey) objectKeys.push(thumbKey);
        else if (isMinioUrl(record.thumbnail)) {
          this.logger.warn('Skipping foreign MinIO thumbnail object during account deletion');
        }
      }
    }

    for (const key of objectKeys) {
      try {
        await this.storageService.deleteFile(key);
      } catch (err) {
        this.logger.warn(`Failed to delete storage file ${key}: ${err instanceof Error ? err.message : 'Unknown'}`);
      }
    }

    if (objectKeys.length > 0) {
      this.logger.log(`Deleted ${objectKeys.length} storage files for account deletion`);
    }
  }

  private generateToken(user: { id: string; email: string; role: string; isSuperAdmin?: boolean }, organization: { id: string }): string {
    const payload = {
      sub: user.id,
      email: user.email,
      organizationId: organization.id,
      role: user.role,
      isSuperAdmin: user.isSuperAdmin === true,
      type: 'user',
      jti: crypto.randomUUID(),
    };

    return this.jwtService.sign(payload);
  }

  private async incrementLoginAttempts(lockoutKey: string): Promise<void> {
    try {
      const count = await this.redisService.incr(lockoutKey);
      // Set TTL only on the first attempt (when count becomes 1)
      if (count === 1) {
        await this.redisService.expire(lockoutKey, LOCKOUT_TTL_SECONDS);
      }
    } catch (error) {
      this.logger.error(`Failed to increment login attempts (best-effort): ${error instanceof Error ? error.message : 'Unknown'}`);
    }
  }

  private async revokeToken(token: string): Promise<void> {
    try {
      // Decode the token to extract jti and expiration
      const decoded = this.jwtService.decode(token) as Record<string, unknown> | null;
      if (!decoded) return;

      const jti = decoded.jti;
      if (!jti) {
        // Fallback: use token hash as identifier for tokens without jti
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
        const key = `revoked_token:${tokenHash}`;
        // Use the full token expiry as TTL since we can't determine remaining time without jti
        await this.redisService.set(key, '1', AUTH_CONSTANTS.TOKEN_EXPIRY_SECONDS);
        return;
      }

      const key = `revoked_token:${jti}`;

      // Calculate remaining TTL from the token's exp claim
      let ttl = AUTH_CONSTANTS.TOKEN_EXPIRY_SECONDS;
      if (decoded.exp) {
        const remainingSeconds = Number(decoded.exp) - Math.floor(Date.now() / 1000);
        if (remainingSeconds > 0) {
          ttl = remainingSeconds;
        }
      }

      await this.redisService.set(key, '1', ttl);
    } catch (error) {
      // Log warning — Redis failures mean the token won't be revoked
      this.logger.warn(`Failed to revoke token: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  private sanitizeUser(user: { passwordHash?: string | null; mfaSecret?: string | null; [key: string]: unknown }) {
    // Strip the password hash AND the encrypted MFA secret (auth #2) — the
    // ciphertext must never cross the wire in any response body. mfaEnabled /
    // mfaEnrolledAt are non-sensitive and kept for the UI.
    const { passwordHash: _pw, mfaSecret: _mfa, ...sanitized } = user;
    return sanitized;
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }
}
