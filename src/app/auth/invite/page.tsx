"use client";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase/client";

type InvitePreview = {
  status: "pending" | "accepted" | "expired" | "revoked";
  propertyTitle: string | null;
  unitLabel: string | null;
  expiresAt: string;
  maskedEmail: string;
  session: { email: string | null; isInvitee: boolean } | null;
};

type InviteState =
  | "loading"
  | "needs-sign-in"
  | "wrong-account"
  | "ready"
  | "checking"
  | "accepted"
  | "error";

export default function InviteAcceptPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 px-6 py-16 text-slate-100">
          <div className="mx-auto w-full max-w-xl rounded-3xl border border-slate-900 bg-slate-900/40 p-8">
            <p className="text-sm text-slate-300">Loading invitation...</p>
          </div>
        </div>
      }
    >
      <InviteAcceptContent />
    </Suspense>
  );
}

function InviteAcceptContent() {
  const searchParams = useSearchParams();
  // Email links carry ?token=..., shared links (WhatsApp, SMS, copied) carry ?code=...
  const inviteRef = useMemo<Record<string, string> | null>(() => {
    const token = searchParams.get("token");
    const code = searchParams.get("code");
    if (token) return { token } as Record<string, string>;
    if (code) return { code } as Record<string, string>;
    return null;
  }, [searchParams]);

  const [state, setState] = useState<InviteState>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [linkNotice, setLinkNotice] = useState<string | null>(null);

  const loadInvite = useCallback(async () => {
    if (!inviteRef) {
      setState("error");
      setMessage("Invitation link is incomplete. Ask your landlord to share it again.");
      return;
    }

    setState("loading");
    setMessage(null);

    const {
      data: { session },
    } = await supabase.auth.getSession();

    const response = await fetch(
      `/api/invitations/preview?${new URLSearchParams(inviteRef).toString()}`,
      {
        headers: session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : undefined,
      }
    );
    const payload = await response.json();

    if (!response.ok) {
      setState("error");
      setMessage(payload.error || "Invitation not found.");
      return;
    }

    const data = payload as InvitePreview;
    setPreview(data);

    if (data.status === "accepted") {
      setState(data.session?.isInvitee ? "accepted" : "error");
      setMessage(
        data.session?.isInvitee
          ? "You've already accepted this invitation."
          : "This invitation has already been accepted."
      );
      return;
    }

    if (data.status !== "pending") {
      setState("error");
      setMessage(
        data.status === "expired"
          ? "This invitation has expired. Ask your landlord to send a new one."
          : "This invitation is no longer active."
      );
      return;
    }

    if (!data.session) {
      setState("needs-sign-in");
      return;
    }

    if (!data.session.isInvitee) {
      setState("wrong-account");
      return;
    }

    setState("ready");
  }, [inviteRef]);

  useEffect(() => {
    loadInvite();
  }, [loadInvite]);

  const completeInvite = async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (!session?.access_token) {
      setState("needs-sign-in");
      return;
    }

    setState("checking");
    setMessage(null);

    const response = await fetch("/api/invitations/accept", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify(inviteRef),
    });

    const payload = await response.json();

    if (!response.ok) {
      setState("error");
      setMessage(payload.error || "Failed to accept invite.");
      return;
    }

    setState("accepted");
    setMessage(payload.message || "Invitation accepted.");
  };

  const handleSendLink = async () => {
    if (!inviteRef) return;
    setIsSubmitting(true);
    setLinkNotice(null);

    try {
      const response = await fetch("/api/invitations/send-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(inviteRef),
      });
      const payload = await response.json();
      setLinkNotice(
        response.ok
          ? payload.message ||
              "Check your email for a secure link. If it hasn't arrived in a few minutes, check your spam or junk folder."
          : payload.error || "We couldn't send the link. Please try again."
      );
    } catch {
      setLinkNotice("We couldn't send the link. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setIsSubmitting(true);
    try {
      await supabase.auth.signOut();
      await loadInvite();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreatePasswordAndContinue = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    setMessage(null);

    if (password.length < 8) {
      setMessage("Password must be at least 8 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setMessage("Password confirmation does not match.");
      return;
    }

    setIsSubmitting(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        setMessage(error.message);
        return;
      }

      await completeInvite();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleContinueWithoutPasswordChange = async () => {
    setIsSubmitting(true);

    try {
      await completeInvite();
    } finally {
      setIsSubmitting(false);
    }
  };

  const expiryText = preview
    ? new Date(preview.expiresAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  return (
    <div className="min-h-screen bg-slate-950 px-6 py-16 text-slate-100">
      <div className="mx-auto w-full max-w-xl rounded-3xl border border-slate-900 bg-slate-900/40 p-8">
        <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
          Tenant Invitation
        </p>
        <h1 className="mt-2 text-3xl font-semibold text-white">Join rental</h1>

        {preview && state !== "error" ? (
          <div className="mt-5 rounded-2xl border border-slate-800 bg-slate-950/50 px-4 py-4 text-sm">
            <p className="font-semibold text-slate-100">
              {preview.propertyTitle || "Rental property"}
            </p>
            <p className="mt-1 text-slate-300">
              {preview.unitLabel ? `Unit ${preview.unitLabel}` : "Unit assigned by landlord"}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Invited email: {preview.maskedEmail}
              {preview.status === "pending" && expiryText
                ? ` • Expires ${expiryText}`
                : ""}
            </p>
          </div>
        ) : null}

        {state === "loading" ? (
          <p className="mt-4 text-sm text-slate-300">Loading invitation...</p>
        ) : null}

        {state === "checking" ? (
          <p className="mt-4 text-sm text-slate-300">Finalizing your invite...</p>
        ) : null}

        {state === "needs-sign-in" ? (
          <div className="mt-5 grid gap-4">
            <p className="text-sm text-slate-300">
              To accept, confirm it&apos;s you: we&apos;ll email a secure link to the
              invited address. Open it, set your password, and you&apos;re in.
            </p>
            <button
              type="button"
              onClick={handleSendLink}
              disabled={isSubmitting}
              className="rounded-2xl bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting ? "Sending..." : "Email me my secure link"}
            </button>
            {linkNotice ? (
              <p className="rounded-2xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
                {linkNotice}
              </p>
            ) : null}
          </div>
        ) : null}

        {state === "wrong-account" ? (
          <div className="mt-5 grid gap-4">
            <p className="rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              You&apos;re signed in as {preview?.session?.email || "another account"}, but
              this invitation is for {preview?.maskedEmail}. Sign out to continue as the
              invited tenant.
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={isSubmitting}
              className="rounded-2xl border border-slate-700 px-4 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-200 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting ? "Signing out..." : "Sign out"}
            </button>
          </div>
        ) : null}

        {state === "ready" ? (
          <form onSubmit={handleCreatePasswordAndContinue} className="mt-5 grid gap-4">
            <div className="rounded-2xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-3 text-sm text-cyan-100">
              Create your password first to secure your tenant account.
            </div>

            <label className="grid gap-2 text-sm text-slate-200">
              New password
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={8}
                placeholder="At least 8 characters"
                className="rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-slate-100 outline-none ring-slate-600 focus:ring"
              />
            </label>

            <label className="grid gap-2 text-sm text-slate-200">
              Confirm password
              <input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={8}
                placeholder="Repeat your password"
                className="rounded-2xl border border-slate-800 bg-slate-950 px-4 py-3 text-slate-100 outline-none ring-slate-600 focus:ring"
              />
            </label>

            {message ? (
              <p className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
                {message}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-2xl bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isSubmitting ? "Saving..." : "Create password and continue"}
            </button>

            <button
              type="button"
              onClick={handleContinueWithoutPasswordChange}
              disabled={isSubmitting}
              className="rounded-2xl border border-slate-700 px-4 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-200 transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-70"
            >
              I already have a password
            </button>
          </form>
        ) : null}

        {state === "accepted" ? (
          <div className="mt-5 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100">
            {message}
          </div>
        ) : null}

        {state === "error" ? (
          <div className="mt-5 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {message}
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/auth"
            className="rounded-2xl border border-slate-700 px-4 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-200 transition hover:border-slate-500"
          >
            Go to Auth
          </Link>

          {state === "accepted" ? (
            <Link
              href="/dashboards/tenant"
              className="rounded-2xl bg-slate-100 px-4 py-3 text-xs font-semibold uppercase tracking-[0.2em] text-slate-950 transition hover:bg-white"
            >
              Open Tenant Dashboard
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
