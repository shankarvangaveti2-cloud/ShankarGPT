-- ============================================================================
-- ShankarGPT — Initial Supabase Database Foundation
-- ============================================================================
-- Non-destructive migration creating:
--   1. public.profiles      (1:1 with auth.users)
--   2. public.conversations (owned by auth.users)
--   3. public.messages      (owned by auth.users + parent conversation)
--
-- Safety notes:
--   - Uses IF NOT EXISTS / pg_catalog existence guards so existing database
--     objects or user data are never dropped or blindly overwritten.
--   - Enforces Row Level Security (RLS) on every user-data table with
--     separate SELECT, INSERT, UPDATE, and DELETE policies scoped to
--     (select auth.uid()) for authenticated users only.
--   - Denies anonymous (anon) table access explicitly.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text check (full_name is null or char_length(full_name) <= 200),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 2048),
  preferred_theme text not null default 'light'
    check (preferred_theme in ('light', 'dark', 'system')),
  preferred_mode text not null default 'auto'
    check (preferred_mode in ('auto', 'reasoning', 'coding', 'general', 'fast')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default 'New chat'
    check (char_length(title) <= 500),
  title_source text not null default 'auto'
    check (title_source in ('auto', 'manual')),
  pinned boolean not null default false,
  archived boolean not null default false,
  folder_id text check (folder_id is null or char_length(folder_id) <= 128),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Composite uniqueness enables cross-table ownership verification on messages.
  constraint conversations_id_user_id_key unique (id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) <= 500000),
  status text check (status is null or status in ('streaming', 'error')),
  model_name text check (model_name is null or char_length(model_name) <= 200),
  requested_mode text check (
    requested_mode is null or
    requested_mode in ('auto', 'reasoning', 'coding', 'general', 'fast')
  ),
  category text check (
    category is null or
    category in ('reasoning', 'coding', 'general', 'fast')
  ),
  auto_routed boolean,
  fallback_used boolean,
  needs_regeneration boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  -- Composite FK guarantees every message's user_id matches its parent
  -- conversation's owner, and cascades cleanly on conversation deletion.
  constraint messages_conversation_owner_fkey
    foreign key (conversation_id, user_id)
    references public.conversations(id, user_id)
    on delete cascade
);

-- ----------------------------------------------------------------------------
-- 2. Performance Indexes
-- ----------------------------------------------------------------------------

create index if not exists profiles_email_idx
  on public.profiles (email)
  where email is not null;

-- Matches active sidebar listing order: pinned first, then newest updated_at.
create index if not exists conversations_user_sidebar_idx
  on public.conversations (user_id, archived, pinned desc, updated_at desc);

create index if not exists conversations_user_updated_idx
  on public.conversations (user_id, updated_at desc);

create index if not exists conversations_user_folder_idx
  on public.conversations (user_id, folder_id)
  where folder_id is not null;

-- Matches chronological message rendering inside a conversation.
create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at asc, id asc);

create index if not exists messages_user_created_idx
  on public.messages (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 3. Timestamp Maintenance & Safe Auth Profile Provisioning (Non-Overwriting)
-- ----------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'shankargpt_set_updated_at'
  ) then
    execute $fn$
      create function public.shankargpt_set_updated_at()
      returns trigger
      language plpgsql
      set search_path = ''
      as $body$
      begin
        new.updated_at := timezone('utc', now());
        return new;
      end;
      $body$;
    $fn$;
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_profiles_updated_at'
      and tgrelid = 'public.profiles'::regclass
  ) then
    create trigger trg_profiles_updated_at
      before update on public.profiles
      for each row
      execute function public.shankargpt_set_updated_at();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_conversations_updated_at'
      and tgrelid = 'public.conversations'::regclass
  ) then
    create trigger trg_conversations_updated_at
      before update on public.conversations
      for each row
      execute function public.shankargpt_set_updated_at();
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_messages_updated_at'
      and tgrelid = 'public.messages'::regclass
  ) then
    create trigger trg_messages_updated_at
      before update on public.messages
      for each row
      execute function public.shankargpt_set_updated_at();
  end if;
end
$$;

-- Automatically provision a minimal profile row when a new auth user is created.
do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'shankargpt_handle_new_user'
  ) then
    execute $fn$
      create function public.shankargpt_handle_new_user()
      returns trigger
      language plpgsql
      security definer
      set search_path = ''
      as $body$
      begin
        insert into public.profiles (id, email, full_name, avatar_url)
        values (
          new.id,
          new.email,
          coalesce(
            nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
            nullif(trim(new.raw_user_meta_data ->> 'name'), '')
          ),
          nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), '')
        )
        on conflict (id) do nothing;
        return new;
      end;
      $body$;
    $fn$;
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth'
      and c.relname = 'users'
      and t.tgname = 'on_auth_user_created_shankargpt_profile'
  ) then
    create trigger on_auth_user_created_shankargpt_profile
      after insert on auth.users
      for each row
      execute function public.shankargpt_handle_new_user();
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) & Explicit Privileges
-- ----------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

-- Revoke unauthenticated anon access explicitly; authenticated access is
-- scoped per-row by the RLS policies below.
revoke all on table public.profiles from anon;
revoke all on table public.conversations from anon;
revoke all on table public.messages from anon;

grant select, insert, update, delete on table public.profiles to authenticated;
grant select, insert, update, delete on table public.conversations to authenticated;
grant select, insert, update, delete on table public.messages to authenticated;

-- --- public.profiles policies -----------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own'
  ) then
    create policy profiles_select_own
      on public.profiles
      for select
      to authenticated
      using ((select auth.uid()) = id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_insert_own'
  ) then
    create policy profiles_insert_own
      on public.profiles
      for insert
      to authenticated
      with check ((select auth.uid()) = id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_update_own'
  ) then
    create policy profiles_update_own
      on public.profiles
      for update
      to authenticated
      using ((select auth.uid()) = id)
      with check ((select auth.uid()) = id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_delete_own'
  ) then
    create policy profiles_delete_own
      on public.profiles
      for delete
      to authenticated
      using ((select auth.uid()) = id);
  end if;
end
$$;

-- --- public.conversations policies ------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'conversations' and policyname = 'conversations_select_own'
  ) then
    create policy conversations_select_own
      on public.conversations
      for select
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'conversations' and policyname = 'conversations_insert_own'
  ) then
    create policy conversations_insert_own
      on public.conversations
      for insert
      to authenticated
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'conversations' and policyname = 'conversations_update_own'
  ) then
    create policy conversations_update_own
      on public.conversations
      for update
      to authenticated
      using ((select auth.uid()) = user_id)
      with check ((select auth.uid()) = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'conversations' and policyname = 'conversations_delete_own'
  ) then
    create policy conversations_delete_own
      on public.conversations
      for delete
      to authenticated
      using ((select auth.uid()) = user_id);
  end if;
end
$$;

-- --- public.messages policies -----------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_select_own'
  ) then
    create policy messages_select_own
      on public.messages
      for select
      to authenticated
      using (
        (select auth.uid()) = user_id
        and exists (
          select 1
          from public.conversations c
          where c.id = messages.conversation_id
            and c.user_id = (select auth.uid())
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert_own'
  ) then
    create policy messages_insert_own
      on public.messages
      for insert
      to authenticated
      with check (
        (select auth.uid()) = user_id
        and exists (
          select 1
          from public.conversations c
          where c.id = messages.conversation_id
            and c.user_id = (select auth.uid())
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_update_own'
  ) then
    create policy messages_update_own
      on public.messages
      for update
      to authenticated
      using (
        (select auth.uid()) = user_id
        and exists (
          select 1
          from public.conversations c
          where c.id = messages.conversation_id
            and c.user_id = (select auth.uid())
        )
      )
      with check (
        (select auth.uid()) = user_id
        and exists (
          select 1
          from public.conversations c
          where c.id = messages.conversation_id
            and c.user_id = (select auth.uid())
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_delete_own'
  ) then
    create policy messages_delete_own
      on public.messages
      for delete
      to authenticated
      using (
        (select auth.uid()) = user_id
        and exists (
          select 1
          from public.conversations c
          where c.id = messages.conversation_id
            and c.user_id = (select auth.uid())
        )
      );
  end if;
end
$$;
