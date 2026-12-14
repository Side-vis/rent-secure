-- Shareable tenant invitations (WhatsApp, SMS, copy link, native share).
--   share_code: random code in the shared link (/auth/invite?code=...). Unlike token_hash it is
--     stored as-is so the landlord can re-share a pending invite at any time. It does not sign
--     anyone in: accepting still requires signing in as the invited email.
--   tenant_phone: optional international number (digits only) used to open WhatsApp/SMS
--     directly in the tenant's chat.
--   link_sent_at: when the invite page last emailed a sign-in link, to rate-limit requests.

alter table public.tenant_invitations
  add column if not exists share_code text,
  add column if not exists tenant_phone text,
  add column if not exists link_sent_at timestamptz;

update public.tenant_invitations
set share_code = replace(gen_random_uuid()::text, '-', '')
where share_code is null;

alter table public.tenant_invitations
  alter column share_code set default replace(gen_random_uuid()::text, '-', ''),
  alter column share_code set not null;

create unique index if not exists tenant_invitations_share_code_key
  on public.tenant_invitations(share_code);
