"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  buildInviteShareMessage,
  buildInviteShareUrl,
  buildSmsUrl,
  buildWhatsAppUrl,
  type InviteShareDetails,
} from "@/lib/inviteShare";

const subscribeNoop = () => () => {};

type InviteSharePanelProps = {
  details: InviteShareDetails;
  onClose?: () => void;
};

export default function InviteSharePanel({ details, onClose }: InviteSharePanelProps) {
  // Browser-only values; empty / false during server rendering.
  const origin = useSyncExternalStore(subscribeNoop, () => window.location.origin, () => "");
  const canNativeShare = useSyncExternalStore(
    subscribeNoop,
    () => typeof navigator.share === "function",
    () => false
  );
  const [feedback, setFeedback] = useState<string | null>(null);

  const shareUrl = useMemo(
    () => (origin ? buildInviteShareUrl(details.shareCode, origin) : ""),
    [details.shareCode, origin]
  );
  const message = useMemo(
    () => (shareUrl ? buildInviteShareMessage(details, shareUrl) : ""),
    [details, shareUrl]
  );

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setFeedback("Link copied.");
    } catch {
      setFeedback("Couldn't copy automatically. Select the link above and copy it.");
    }
  };

  const nativeShare = async () => {
    try {
      await navigator.share({ title: "RentSecure invitation", text: message });
    } catch (error) {
      // AbortError means the user closed the share sheet: nothing to report.
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setFeedback("Sharing isn't available here. Use WhatsApp or Copy link instead.");
      }
    }
  };

  if (!shareUrl) {
    return null;
  }

  const buttonClass =
    "rounded-xl border px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.15em] transition";

  return (
    <div className="grid gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-500/5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-100">Share invite link</p>
          <p className="mt-1 text-xs text-slate-400">
            Anyone can open this link, but only the invited email can accept it.
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-400 transition hover:text-slate-200"
            aria-label="Close share options"
          >
            Close
          </button>
        ) : null}
      </div>

      <input
        readOnly
        value={shareUrl}
        onFocus={(event) => event.target.select()}
        className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300 outline-none"
        aria-label="Invite link"
      />

      <div className="flex flex-wrap gap-2">
        <a
          href={buildWhatsAppUrl(message, details.tenantPhone)}
          target="_blank"
          rel="noopener noreferrer"
          className={`${buttonClass} border-emerald-600/70 text-emerald-200 hover:bg-emerald-500/10`}
        >
          {details.tenantPhone ? "WhatsApp tenant" : "WhatsApp"}
        </a>
        {canNativeShare ? (
          <button
            type="button"
            onClick={nativeShare}
            className={`${buttonClass} border-slate-600 text-slate-200 hover:border-slate-400`}
          >
            Share…
          </button>
        ) : null}
        <button
          type="button"
          onClick={copyLink}
          className={`${buttonClass} border-slate-600 text-slate-200 hover:border-slate-400`}
        >
          Copy link
        </button>
        <a
          href={buildSmsUrl(message, details.tenantPhone)}
          className={`${buttonClass} border-slate-600 text-slate-200 hover:border-slate-400`}
        >
          SMS
        </a>
      </div>

      {feedback ? <p className="text-xs text-slate-400">{feedback}</p> : null}
    </div>
  );
}
