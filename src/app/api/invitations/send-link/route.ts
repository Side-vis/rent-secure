import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { resolveInviteBaseUrl } from "@/lib/appUrl";
import {
  dispatchInvitationEmail,
  findInvitation,
  isInvitationExpired,
  maskEmail,
  resolveExistingTenantByEmail,
} from "@/lib/invitations";

type SendLinkBody = {
  code?: string;
  token?: string;
};

const RESEND_COOLDOWN_MS = 60 * 1000;

/**
 * Called from a shared invite link (WhatsApp, SMS, copied) by someone who is not signed in.
 * Emails a secure sign-in link to the invited address only, so holding the shared link never
 * gives access by itself: the tenant proves they own the email, then accepts as usual.
 */
export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as SendLinkBody;
    const invitation = await findInvitation({ code: body.code, token: body.token });

    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }

    if (invitation.status !== "pending") {
      return NextResponse.json(
        { error: `Invitation is already ${invitation.status}` },
        { status: 409 }
      );
    }

    if (isInvitationExpired(invitation)) {
      await supabaseAdmin
        .from("tenant_invitations")
        .update({ status: "expired" })
        .eq("id", invitation.id);

      return NextResponse.json(
        { error: "Invitation has expired. Ask your landlord to send a new one." },
        { status: 410 }
      );
    }

    if (
      invitation.link_sent_at &&
      Date.now() - new Date(invitation.link_sent_at).getTime() < RESEND_COOLDOWN_MS
    ) {
      return NextResponse.json(
        { error: "A link was just sent. Check your inbox and spam folder, or try again in a minute." },
        { status: 429 }
      );
    }

    const tenantEmail = invitation.tenant_email.toLowerCase();
    const existingTenant = await resolveExistingTenantByEmail(tenantEmail);

    if (existingTenant && existingTenant.role !== "tenant") {
      return NextResponse.json(
        {
          error:
            "This invitation's email belongs to a non-tenant account. Ask your landlord to invite a tenant email.",
        },
        { status: 409 }
      );
    }

    // Claim the cooldown slot before sending, so parallel requests send one email.
    const { data: claimed } = await supabaseAdmin
      .from("tenant_invitations")
      .update({ link_sent_at: new Date().toISOString() })
      .eq("id", invitation.id)
      .eq("status", "pending")
      .or(
        `link_sent_at.is.null,link_sent_at.lt."${new Date(
          Date.now() - RESEND_COOLDOWN_MS
        ).toISOString()}"`
      )
      .select("share_code")
      .maybeSingle();

    if (!claimed) {
      return NextResponse.json(
        { error: "A link was just sent. Check your inbox and spam folder, or try again in a minute." },
        { status: 429 }
      );
    }

    const { data: property } = await supabaseAdmin
      .from("properties")
      .select("title")
      .eq("id", invitation.property_id)
      .maybeSingle();

    const redirectTo = `${resolveInviteBaseUrl(request.nextUrl.origin)}/auth/invite?code=${encodeURIComponent(
      claimed.share_code as string
    )}`;

    const { error: sendError } = await dispatchInvitationEmail({
      tenantEmail,
      redirectTo,
      propertyTitle: property?.title ?? null,
      unitLabel: invitation.unit_label,
      expiresAtIso: invitation.expires_at,
      isResend: false,
      hasAccount: Boolean(existingTenant),
    });

    if (sendError) {
      await supabaseAdmin
        .from("tenant_invitations")
        .update({ link_sent_at: null })
        .eq("id", invitation.id);

      console.error("Failed to send invite sign-in link", sendError);
      return NextResponse.json(
        { error: "We couldn't send the email right now. Please try again shortly." },
        { status: 502 }
      );
    }

    return NextResponse.json({
      message: `We've emailed a secure link to ${maskEmail(tenantEmail)}. Open it to continue. If it hasn't arrived in a few minutes, check your spam or junk folder.`,
    });
  } catch (error) {
    console.error("Failed to send invite sign-in link", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
