-- Tips you've seen, kept on your account (not just one device: on iPhone the home-screen app and
-- Safari keep separate storage, so tips used to come back in each).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tips_seen text[] NOT NULL DEFAULT '{}';
-- (private: not in the public column list, read and written only through these functions)

CREATE OR REPLACE FUNCTION public.my_tips_seen()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(tips_seen, '{}') FROM profiles WHERE id = auth.uid();
$$;
CREATE OR REPLACE FUNCTION public.mark_tips_seen(p_ids text[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE profiles SET tips_seen = ARRAY(SELECT DISTINCT unnest(coalesce(tips_seen, '{}') || p_ids))
   WHERE id = auth.uid();
$$;
CREATE OR REPLACE FUNCTION public.reset_tips()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE profiles SET tips_seen = '{}' WHERE id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.my_tips_seen() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_tips_seen(text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reset_tips() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_tips_seen() TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_tips_seen(text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_tips() TO authenticated;
