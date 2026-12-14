-- Keep property_units.is_available in step with tenancies.
--   * A unit becomes unavailable when an active tenancy is created for it.
--   * It becomes available again when that tenancy ends, is moved to another unit,
--     or is deleted, unless another active tenancy still occupies the unit.
--   * A tenancy cannot become active on a unit another active tenancy occupies.
-- Tenancies are created in several places (direct assignment of an existing tenant,
-- invite acceptance, force relink), so this lives in the database rather than the API.
-- Units are matched by property and case-insensitive unit_number = unit_label,
-- the same way the invitation API matches them.

-- Replace the earlier mark-only version of this trigger, if it was applied.
drop trigger if exists tenancies_mark_unit_unavailable on public.tenancies;
drop function if exists public.mark_tenancy_unit_unavailable();

create or replace function public.sync_tenancy_unit_availability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_occupies boolean := false;
  new_occupies boolean := false;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    old_occupies := old.status = 'active' and nullif(trim(old.unit_label), '') is not null;
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    new_occupies := new.status = 'active' and nullif(trim(new.unit_label), '') is not null;
  end if;

  -- Release the unit this tenancy used to occupy, if it no longer occupies it.
  if old_occupies and not (
    new_occupies
    and new.property_id = old.property_id
    and lower(trim(new.unit_label)) = lower(trim(old.unit_label))
  ) then
    update public.property_units u
    set is_available = true
    where u.property_id = old.property_id
      and lower(u.unit_number) = lower(trim(old.unit_label))
      and not u.is_available
      and not exists (
        select 1
        from public.tenancies t
        where t.id <> old.id
          and t.status = 'active'
          and t.property_id = u.property_id
          and lower(trim(t.unit_label)) = lower(u.unit_number)
      );
  end if;

  -- Occupy the unit this tenancy now uses.
  if new_occupies then
    update public.property_units
    set is_available = false
    where property_id = new.property_id
      and lower(unit_number) = lower(trim(new.unit_label))
      and is_available;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists tenancies_sync_unit_availability on public.tenancies;
create trigger tenancies_sync_unit_availability
  after insert or update of status, unit_label, property_id or delete on public.tenancies
  for each row execute function public.sync_tenancy_unit_availability();

-- Refuse to make a tenancy active on a unit that another active tenancy occupies,
-- e.g. re-activating an ended tenancy after its unit was given to someone else.
create or replace function public.guard_tenancy_unit_double_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  unit_key text := lower(trim(new.unit_label));
begin
  if new.status <> 'active' or nullif(unit_key, '') is null then
    return new;
  end if;

  -- Already occupying this same unit: nothing new to check.
  if tg_op = 'UPDATE'
    and old.status = 'active'
    and old.property_id = new.property_id
    and lower(trim(old.unit_label)) = unit_key then
    return new;
  end if;

  -- Serialize concurrent claims on the same unit until this transaction ends.
  perform pg_advisory_xact_lock(hashtext(new.property_id::text || ':' || unit_key));

  if exists (
    select 1
    from public.tenancies t
    where t.id <> new.id
      and t.status = 'active'
      and t.property_id = new.property_id
      and lower(trim(t.unit_label)) = unit_key
  ) then
    raise exception 'Unit % is already occupied by another active tenancy.', trim(new.unit_label)
      using errcode = 'unique_violation';
  end if;

  return new;
end;
$$;

drop trigger if exists tenancies_guard_unit_double_booking on public.tenancies;
create trigger tenancies_guard_unit_double_booking
  before insert or update of status, unit_label, property_id on public.tenancies
  for each row execute function public.guard_tenancy_unit_double_booking();

-- Backfill: units that already have an active tenancy.
update public.property_units u
set is_available = false
where u.is_available
  and exists (
    select 1
    from public.tenancies t
    where t.status = 'active'
      and t.property_id = u.property_id
      and lower(trim(t.unit_label)) = lower(u.unit_number)
  );
