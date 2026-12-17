# Supabase setup — Elite Trading Club

The site already talks to Supabase **when the env vars exist**. Until then it
keeps saving to Vercel Blob exactly like before, so nothing breaks.

## Christian's 4 steps (~5 minutes)

1. Go to **supabase.com** → sign in → **New project** (name: `elite-trading-club`, pick a strong database password and save it in your password manager — never paste it in chat).
2. In the project: **SQL Editor → New query**, paste everything from
   `supabase/schema.sql` in this repo, click **Run**. That creates the
   `profiles` table (id, email, display name, ghost, points, tier) with RLS.
3. **Project Settings → API**: copy the **Project URL** and the **anon public** key.
   (Not the `service_role` key — that one never goes in chat or the browser.)
4. **Vercel → elite-trading-club → Settings → Environment Variables**, add:
   - `SUPABASE_URL` = the Project URL
   - `SUPABASE_ANON_KEY` = the anon public key
   
   Then **Deployments → ⋯ → Redeploy** so the new vars load.

## What happens after

- Every ghost pick / profile save also upserts a row in `profiles`.
- Check it in Supabase → **Table Editor → profiles**.
- Inventory/deals still live in Blob for now; moving them to Supabase tables
  is the next backend step once profiles are flowing.
