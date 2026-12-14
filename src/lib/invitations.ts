import "server-only";
import crypto from "crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendTenantInviteEmail } from "@/lib/mailer";

export type ExistingTenantIdentity = {
  id: string;
  role: string;
  email: string | null;
};

export type InvitationRecord = {
  id: string;
  landlord_id: string;
  property_id: string;
  tenant_email: string;
  tenant_user_id: string | null;
  unit_label: string | null;
  status: "pending" | "accepted" | "expired" | "revoked";
  expires_at: string;
  link_sent_at: string | null;
};

const invitationColumns =
  "id, landlord_id, property_id, tenant_email, tenant_user_id, unit_label, status, expires_at, link_sent_at";

export function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function createTokenPair() {
  const rawToken = crypto.randomBytes(24).toString("hex");
  return { rawToken, tokenHash: hashToken(rawToken) };
}

export function getBearerToken(request: Request) {
  const authHeader = request.headers.get("authorization") || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    return null;
  }
  return authHeader.slice(7);
}

/**
 * Finds an invitation by the emailed token or by the shareable code.
 * Both identify the invite only; accepting it still requires signing in as the invited email.
 */
export async function findInvitation(ref: { token?: string | null; code?: string | null }) {
  const token = ref.token?.trim();
  const code = ref.code?.trim();

  if (!token && !code) {
    return null;
  }

  const query = supabaseAdmin.from("tenant_invitations").select(invitationColumns);
  const { data, error } = token
    ? await query.eq("token_hash", hashToken(token)).maybeSingle()
    : await query.eq("share_code", code as string).maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as InvitationRecord;
}

export function isInvitationExpired(invitation: Pick<InvitationRecord, "expires_at">) {
  return new Date(invitation.expires_at).getTime() < Date.now();
}

export async function resolveExistingTenantByEmail(tenantEmail: string) {
  const { data: existingProfile } = await supabaseAdmin
    .from("profiles")
    .select("id, role, email")
    .ilike("email", tenantEmail)
    .maybeSingle();

  let existingTenant: ExistingTenantIdentity | null =
    (existingProfile as ExistingTenantIdentity | null) ?? null;

  if (!existingTenant) {
    const { data: listedUsers, error: listUsersError } =
      await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });

    if (listUsersError) {
      throw new Error(listUsersError.message);
    }

    const matchedAuthUser =
      listedUsers?.users?.find(
        (candidate) => candidate.email?.toLowerCase() === tenantEmail
      ) ?? null;

    if (matchedAuthUser) {
      const metadataRole =
        typeof matchedAuthUser.user_metadata?.role === "string"
          ? matchedAuthUser.user_metadata.role
          : "tenant";

      existingTenant = {
        id: matchedAuthUser.id,
        role: metadataRole,
        email: matchedAuthUser.email ?? tenantEmail,
      };
    }
  }

  return existingTenant;
}

export type InviteEmailPayload = {
  tenantEmail: string;
  redirectTo: string;
  propertyTitle?: string | null;
  unitLabel?: string | null;
  expiresAtIso?: string;
  isResend?: boolean;
  /** The email already has an account: send a sign-in link instead of an invite link. */
  hasAccount?: boolean;
};

export async function dispatchInvitationEmail(payload: InviteEmailPayload) {
  const providerMode = (process.env.EMAIL_PROVIDER_MODE || "nodemailer").toLowerCase();

  if (providerMode === "supabase") {
    const { error } = payload.hasAccount
      ? await supabaseAdmin.auth.signInWithOtp({
          email: payload.tenantEmail,
          options: {
            emailRedirectTo: payload.redirectTo,
            shouldCreateUser: false,
          },
        })
      : await supabaseAdmin.auth.admin.inviteUserByEmail(payload.tenantEmail, {
          redirectTo: payload.redirectTo,
          data: {
            role: "tenant",
          },
        });

    return {
      error,
      providerMode,
    };
  }

  const { data, error: linkError } = payload.hasAccount
    ? await supabaseAdmin.auth.admin.generateLink({
        type: "magiclink",
        email: payload.tenantEmail,
        options: {
          redirectTo: payload.redirectTo,
        },
      })
    : await supabaseAdmin.auth.admin.generateLink({
        type: "invite",
        email: payload.tenantEmail,
        options: {
          redirectTo: payload.redirectTo,
          data: {
            role: "tenant",
          },
        },
      });

  if (linkError) {
    return {
      error: linkError,
      providerMode,
    };
  }

  const actionLink = data.properties?.action_link;
  if (!actionLink) {
    return {
      error: new Error("Supabase did not return an auth action link"),
      providerMode,
    };
  }

  try {
    await sendTenantInviteEmail({
      to: payload.tenantEmail,
      inviteLink: actionLink,
      propertyTitle: payload.propertyTitle,
      unitLabel: payload.unitLabel,
      expiresAtIso: payload.expiresAtIso,
      isResend: payload.isResend,
    });

    return {
      error: null,
      providerMode,
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error : new Error("Failed to send invitation email"),
      providerMode,
    };
  }
}

/** "jane.doe@gmail.com" -> "ja******@gmail.com" */
export function maskEmail(email: string) {
  const [local, domain] = email.split("@");
  if (!domain) {
    return "***";
  }
  const visible = local.slice(0, Math.min(2, Math.max(1, local.length - 1)));
  return `${visible}${"*".repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

/**
 * Normalizes an optional phone number to international digits for wa.me / sms links.
 * Returns null for empty input, or an error message when the number is unusable.
 */
export function normalizeTenantPhone(
  input: string | null | undefined
): { phone: string | null; error?: string } {
  const raw = input?.trim();
  if (!raw) {
    return { phone: null };
  }

  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) {
    digits = digits.slice(1);
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    return {
      phone: null,
      error: "Enter the phone number with its country code, e.g. +233 24 123 4567.",
    };
  }

  digits = digits.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) {
    return { phone: null, error: "Enter a valid phone number with its country code." };
  }

  return { phone: digits };
}
