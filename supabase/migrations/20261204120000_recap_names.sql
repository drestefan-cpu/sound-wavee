-- Recap extras, now with names: the new artists (by name) and the week's songs, for the recap
-- sheet and its share picture (shown as pills, with "+N more" past a cutoff).
CREATE OR REPLACE FUNCTION public.my_recap_extras(p_end timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT auth.uid() AS uid),
  week AS (
    SELECT l.track_id, t.title, t.artist, t.album_art_url, t.genres, (split_artists(t.artist))[1] AS main,
           coalesce(l.liked_at, l.created_at) AS at
      FROM likes l JOIN tracks t ON t.id = l.track_id, me
     WHERE l.user_id = me.uid
       AND coalesce(l.liked_at, l.created_at) > p_end - interval '7 days'
       AND coalesce(l.liked_at, l.created_at) <= p_end
  ),
  earlier AS (
    SELECT DISTINCT lower((split_artists(t.artist))[1]) AS main
      FROM likes l JOIN tracks t ON t.id = l.track_id, me
     WHERE l.user_id = me.uid AND coalesce(l.liked_at, l.created_at) <= p_end - interval '7 days'
  ),
  new_artists AS (
    -- one row per new artist, newest first
    SELECT DISTINCT ON (lower(w.main)) w.main, w.at
      FROM week w
     WHERE w.main IS NOT NULL AND lower(w.main) NOT IN (SELECT main FROM earlier WHERE main IS NOT NULL)
     ORDER BY lower(w.main), w.at DESC
  )
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'top_genre', (SELECT g FROM (SELECT w.genres[1] AS g, count(*) n FROM week w
                    WHERE w.genres IS NOT NULL AND w.genres[1] IS NOT NULL AND w.genres[1] <> 'Music'
                    GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 1) x),
    'new_artists', (SELECT count(*) FROM new_artists),
    'new_artist_names', (SELECT jsonb_agg(main ORDER BY at DESC) FROM (SELECT * FROM new_artists ORDER BY at DESC LIMIT 20) n),
    'songs', (SELECT jsonb_agg(jsonb_build_object('title', title, 'artist', artist, 'art', album_art_url) ORDER BY at DESC)
                FROM (SELECT * FROM week ORDER BY at DESC LIMIT 20) s),
    'song_count', (SELECT count(*) FROM week)
  ));
$$;
REVOKE ALL ON FUNCTION public.my_recap_extras(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_recap_extras(timestamptz) TO authenticated;

-- Jan's Tidal accounts were merged into @janniechang (2026-12-04): point old recaps at it
UPDATE public.weekly_recaps
   SET data = jsonb_set(data, '{top_friend}', (data->'top_friend') || '{"username": "janniechang", "name": "Jan Chang"}'::jsonb)
 WHERE data->'top_friend'->>'username' IN ('jantidal', 'janchang');
