import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  findInvitation,
  getBearerToken,
  isInvitationExpired,
  maskEmail,
} from "@/lib/invitations";

/**
 * Public summary of an invitation for the /auth/invite page, looked up by the shared code or
 * the emailed token. Returns only what the person holding the link needs to see: the property,
 * unit, expiry and a masked copy of the invited email. When the caller sends a session token,
 * it also says whether that session belongs to the invited tenant, so the page never asks the
 * wrong account (for example the landlord testing the link) to set a password.
 */
export async function GET(request: NextRequest) {
  try {
    const code = request.nextUrl.searchParams.get("code");
    const token = request.nextUrl.searchParams.get("token");

    const invitation = await findInvitation({ code, token });
    if (!invitation) {
      return NextResponse.json({ error: "Invitation not found" }, { status: 404 });
    }

    const { data: property } = await supabaseAdmin
      .from("properties")
      .select("title")
      .eq("id", invitation.property_id)
      .maybeSingle();

    const status =
      invitation.status === "pending" && isInvitationExpired(invitation)
        ? "expired"
        : invitation.status;

    let session: { email: string | null; isInvitee: boolean } | null = null;
    const bearer = getBearerToken(request);
    if (bearer) {
      const {
        data: { user },
      } = await supabaseAdmin.auth.getUser(bearer);

      if (user) {
        const emailMatch =
          !!user.email &&
          user.email.toLowerCase() === invitation.tenant_email.toLowerCase();
        session = {
          email: user.email ?? null,
          isInvitee: emailMatch || invitation.tenant_user_id === user.id,
        };
      }
    }

    return NextResponse.json({
      status,
      propertyTitle: property?.title ?? null,
      unitLabel: invitation.unit_label,
      expiresAt: invitation.expires_at,
      maskedEmail: maskEmail(invitation.tenant_email),
      session,
    });
  } catch (error) {
    console.error("Failed to load invitation preview", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
