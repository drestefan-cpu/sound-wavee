-- Extra recap details, worked out for the signed-in person's 7 days ending at p_end:
--  top_genre:   the genre of most songs they liked that week (from Apple's genre for each song)
--  new_artists: artists they liked for the first time that week (main artist of each song)
CREATE OR REPLACE FUNCTION public.my_recap_extras(p_end timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT auth.uid() AS uid),
  week AS (
    SELECT l.track_id, t.genres, (split_artists(t.artist))[1] AS main
      FROM likes l JOIN tracks t ON t.id = l.track_id, me
     WHERE l.user_id = me.uid
       AND coalesce(l.liked_at, l.created_at) > p_end - interval '7 days'
       AND coalesce(l.liked_at, l.created_at) <= p_end
  ),
  earlier AS (
    SELECT DISTINCT lower((split_artists(t.artist))[1]) AS main
      FROM likes l JOIN tracks t ON t.id = l.track_id, me
     WHERE l.user_id = me.uid AND coalesce(l.liked_at, l.created_at) <= p_end - interval '7 days'
  )
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'top_genre', (SELECT g FROM (SELECT w.genres[1] AS g, count(*) n FROM week w
                    WHERE w.genres IS NOT NULL AND w.genres[1] IS NOT NULL AND w.genres[1] <> 'Music'
                    GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 1) x),
    'new_artists', (SELECT count(DISTINCT lower(w.main)) FROM week w
                     WHERE w.main IS NOT NULL AND lower(w.main) NOT IN (SELECT main FROM earlier WHERE main IS NOT NULL))
  ));
$$;
REVOKE ALL ON FUNCTION public.my_recap_extras(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_recap_extras(timestamptz) TO authenticated;
