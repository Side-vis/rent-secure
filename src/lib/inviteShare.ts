import { resolveInviteBaseUrl } from "@/lib/appUrl";

export type InviteShareDetails = {
  shareCode: string;
  propertyTitle: string | null;
  unitLabel: string | null;
  expiresAt: string;
  /** International digits only (no "+"), or null. */
  tenantPhone: string | null;
};

/** Link to the app's own invite page. Safe to forward: it does not sign anyone in. */
export function buildInviteShareUrl(shareCode: string, origin: string) {
  return `${resolveInviteBaseUrl(origin)}/auth/invite?code=${encodeURIComponent(shareCode)}`;
}

export function buildInviteShareMessage(details: InviteShareDetails, shareUrl: string) {
  const place = [
    details.unitLabel ? `Unit ${details.unitLabel}` : null,
    details.propertyTitle,
  ]
    .filter(Boolean)
    .join(" at ");

  const expiry = new Date(details.expiresAt);
  const expiryText = Number.isNaN(expiry.getTime())
    ? ""
    : ` (expires ${expiry.toLocaleDateString(undefined, { day: "numeric", month: "short" })})`;

  return [
    `Hi! You've been invited to rent ${place || "a property"} on RentSecure.`,
    `Accept your invitation here${expiryText}: ${shareUrl}`,
    "",
    "You'll confirm it with the email address your landlord invited. If our email doesn't arrive, please check your spam or junk folder.",
  ].join("\n");
}

export function buildWhatsAppUrl(message: string, phone: string | null) {
  const base = phone ? `https://wa.me/${phone}` : "https://wa.me/";
  return `${base}?text=${encodeURIComponent(message)}`;
}

export function buildSmsUrl(message: string, phone: string | null) {
  // "?&body=" is understood by both iOS and Android messaging apps.
  return `sms:${phone ? `+${phone}` : ""}?&body=${encodeURIComponent(message)}`;
}
