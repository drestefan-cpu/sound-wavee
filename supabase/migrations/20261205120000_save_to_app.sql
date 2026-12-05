-- "Also save to my music app": when you save a song in PLAI, add it to your Liked Songs / library /
-- favourites in your music app too. null = not asked yet, true = always, false = no.
-- (Readable through get_my_profile; the owner can update it like their other profile settings.)
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS save_to_app boolean;
