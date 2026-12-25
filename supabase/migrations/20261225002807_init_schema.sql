-- 0.5a: initial schema. Policies come in 0.5b; RLS is enabled here so every table starts deny-all.
-- Conventions (ADR-0012): uuid keys, text + CHECK instead of enums, timestamptz, FKs cascade from the owning parent.

create extension if not exists vector with schema extensions;

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- People -------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  email text,
  face_matching_consent boolean not null default false,
  hidden_from_awards boolean not null default false,
  created_at timestamptz not null default now()
);

-- Create a profile row for every new auth user (display_name is set on first sign-in, task 1.1).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Groups and events --------------------------------------------------------

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index group_members_user_id_idx on public.group_members (user_id);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  title text not null,
  date date not null,
  status text not null default 'open' check (status in ('open', 'processing', 'ready')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index events_group_id_idx on public.events (group_id);

create table public.event_attendees (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index event_attendees_user_id_idx on public.event_attendees (user_id);

-- Photos -------------------------------------------------------------------

create table public.photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  uploader_id uuid references public.profiles (id) on delete set null,
  storage_key text not null,
  thumb_key text,
  original_filename text,
  mime_type text,
  bytes bigint,
  width integer,
  height integer,
  sha256 text not null,
  phash text,
  taken_at_local timestamp,          -- EXIF DateTimeOriginal, wall-clock time, no zone
  taken_at_offset smallint,          -- EXIF OffsetTime in minutes east of UTC; null if absent
  blur_score real,
  status text not null default 'processing'
    check (status in ('processing', 'ready', 'failed', 'duplicate')),
  duplicate_of uuid references public.photos (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (event_id, sha256)
);
create index photos_uploader_id_idx on public.photos (uploader_id);

-- Faces --------------------------------------------------------------------

create table public.face_clusters (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  suggested_user_id uuid references public.profiles (id) on delete set null,
  suggested_by uuid references public.profiles (id) on delete set null,
  confirmed_user_id uuid references public.profiles (id) on delete set null,
  status text not null default 'unnamed' check (status in ('unnamed', 'suggested', 'confirmed')),
  created_at timestamptz not null default now()
);
create index face_clusters_event_id_idx on public.face_clusters (event_id);

create table public.faces (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.photos (id) on delete cascade,
  bbox jsonb not null,               -- {"x":..,"y":..,"w":..,"h":..} in original-image pixels
  embedding extensions.vector(512) not null,
  det_score real,
  cluster_id uuid references public.face_clusters (id) on delete set null,
  user_id uuid references public.profiles (id) on delete cascade, -- deleting a user deletes their faces
  created_at timestamptz not null default now()
);
create index faces_photo_id_idx on public.faces (photo_id);
create index faces_cluster_id_idx on public.faces (cluster_id);
create index faces_user_id_idx on public.faces (user_id);

create table public.user_face_profiles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  centroid extensions.vector(512) not null,
  n_faces integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, group_id)
);
create trigger user_face_profiles_updated_at before update on public.user_face_profiles
  for each row execute function public.set_updated_at();

create table public.person_attributes (
  face_id uuid not null references public.faces (id) on delete cascade,
  holding_drink boolean,
  drink_type text,
  smiling boolean,
  sunglasses boolean,
  raw_json jsonb,
  model text not null,
  prompt_version text not null,
  created_at timestamptz not null default now(),
  primary key (face_id, model, prompt_version) -- cache key (task 3.2)
);

-- Jobs (ADR-0002) ----------------------------------------------------------

create table public.jobs (
  id bigint generated always as identity primary key,
  type text not null,
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  error text,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index jobs_queued_idx on public.jobs (run_after) where status = 'queued';
create index jobs_running_idx on public.jobs (locked_at) where status = 'running';
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

-- Awards -------------------------------------------------------------------

create table public.awards (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  title text not null,
  user_id uuid references public.profiles (id) on delete cascade,
  value numeric,
  detail jsonb,
  hidden boolean not null default false,
  computed_at timestamptz not null default now(),
  algo_version text not null
);
create index awards_event_id_idx on public.awards (event_id);

-- Deny-all until 0.5b adds policies ----------------------------------------

alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.events enable row level security;
alter table public.event_attendees enable row level security;
alter table public.photos enable row level security;
alter table public.face_clusters enable row level security;
alter table public.faces enable row level security;
alter table public.user_face_profiles enable row level security;
alter table public.person_attributes enable row level security;
alter table public.jobs enable row level security;
alter table public.awards enable row level security;
