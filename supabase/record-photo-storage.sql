begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('record-photos', 'record-photos', false, 5242880, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/webp'];

create or replace function public.can_manage_record_photo(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_profile as profile
    join public.staff as administrator on administrator.user_id = profile.user_id
    where profile.user_id = (select auth.uid())
      and profile.role = 'ADMIN'
      and profile.account_status = 'ACTIVE'
      and administrator.employment_status = 'ACTIVE'
  ) and object_name ~ '^(staff|vehicles)/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$'
  and (
    (split_part(object_name, '/', 1) = 'staff' and exists (
      select 1 from public.staff as person
      where person.staff_id::text = split_part(split_part(object_name, '/', 2), '.', 1)
    )) or
    (split_part(object_name, '/', 1) = 'vehicles' and exists (
      select 1 from public.vehicle as vehicle
      where vehicle.vehicle_id::text = split_part(split_part(object_name, '/', 2), '.', 1)
    ))
  );
$$;

revoke all on function public.can_manage_record_photo(text) from public;
revoke all on function public.can_manage_record_photo(text) from anon;
grant execute on function public.can_manage_record_photo(text) to authenticated;

drop policy if exists record_photos_active_administrators on storage.objects;
create policy record_photos_active_administrators on storage.objects
for all to authenticated
using (bucket_id = 'record-photos' and public.can_manage_record_photo(name))
with check (bucket_id = 'record-photos' and public.can_manage_record_photo(name));

commit;
