-- split_artists kept artists in alphabetical order (DISTINCT sorts), so [1] wasn't always the main
-- artist ("Future, Drake" → Drake). Keep the credited order.
CREATE OR REPLACE FUNCTION public.split_artists(p_artist text)
RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  s text := coalesce(p_artist, '');
  n record;
  parts text[];
BEGIN
  -- 1. Shield protected names: swap their separators for placeholders
  FOR n IN SELECT name FROM protected_artist_names ORDER BY length(name) DESC LOOP
    IF position(lower(n.name) IN lower(s)) > 0 THEN
      s := regexp_replace(s, '(?i)' || regexp_replace(n.name, '([.*+?^${}()|\[\]\\])', '\\\1', 'g'),
             replace(replace(replace(replace(n.name, ',', '§c'), '&', '§a'), '+', '§p'), ' x ', ' §x '), 'g');
    END IF;
  END LOOP;
  -- 2. Split on collaboration separators
  s := regexp_replace(s, '\s+(feat\.?|ft\.?|featuring|with|&|x|vs\.?)\s+', ',', 'gi');
  parts := regexp_split_to_array(s, '\s*,\s*');
  -- 3. Restore the shielded characters, drop empties
  -- (in the order they're credited: the first is the main artist; repeats dropped)
  RETURN ARRAY(
    SELECT name FROM (
      SELECT DISTINCT ON (lower(name)) name, ord
        FROM (SELECT trim(replace(replace(replace(replace(p, '§c', ','), '§a', '&'), '§p', '+'), '§x', 'x')) AS name, ord
                FROM unnest(parts) WITH ORDINALITY AS u(p, ord)) x
       WHERE name <> ''
       ORDER BY lower(name), ord
    ) d ORDER BY ord
  );
END;
$$;

-- Recap extras: also the week's artists with how many songs each (most first), so the recap can
-- feature any of them and name them all. ("New to you" can't be trusted: PLAI only sees liked songs.)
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
    'artists', (SELECT jsonb_agg(jsonb_build_object('name', main, 'n', n) ORDER BY n DESC, last_at DESC)
                  FROM (SELECT min(w.main) AS main, count(*) n, max(w.at) last_at FROM week w WHERE w.main IS NOT NULL
                         GROUP BY lower(w.main) ORDER BY 2 DESC, 3 DESC LIMIT 20) a),
    'artist_count', (SELECT count(DISTINCT lower(main)) FROM week WHERE main IS NOT NULL),
    'songs', (SELECT jsonb_agg(jsonb_build_object('title', title, 'artist', artist, 'art', album_art_url) ORDER BY at DESC)
                FROM (SELECT * FROM week ORDER BY at DESC LIMIT 20) s),
    'song_count', (SELECT count(*) FROM week)
  ));
$$;
REVOKE ALL ON FUNCTION public.my_recap_extras(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_recap_extras(timestamptz) TO authenticated;

