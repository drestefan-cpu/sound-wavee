import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { usePlatform } from "@/contexts/PlatformContext";
import { loadSavePref, setSavePref, SAVE_APP_LABEL, type SavePref } from "@/lib/saveToApp";

/** Settings → "add songs I save to my Spotify / Apple Music / Tidal" */
const SaveToAppSetting = () => {
  const { user, signInWithSpotify } = useAuth();
  const { preferredPlatform } = usePlatform();
  const [pref, setPref] = useState<SavePref | null>(null);

  // (re-read when the preferred app changes: that decides where saves go)
  useEffect(() => {
    if (user) loadSavePref(true).then(setPref);
  }, [user, preferredPlatform]);

  if (!user || !pref) return null;
  if (!pref.app) {
    return (
      <p id="save-to-app" className="scroll-mt-20 text-[11px] leading-relaxed text-muted-foreground">
        Connect Spotify, Apple Music or Tidal and songs you save in PLAI can be added there too.
      </p>
    );
  }
  const label = SAVE_APP_LABEL[pref.app];
  const place = pref.app === "spotify" ? "Liked Songs" : pref.app === "apple" ? "library" : "favourites";
  const on = pref.on === true;
  const toggle = () => {
    setPref({ ...pref, on: !on });
    setSavePref(user.id, !on);
  };

  return (
    <div id="save-to-app" className="scroll-mt-20 rounded-2xl border border-border bg-card/60 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="save-to-app-switch" className="text-sm text-foreground">
          add songs I save to my {label} {place}
        </label>
        <button
          id="save-to-app-switch"
          role="switch"
          aria-checked={on}
          onClick={toggle}
          style={{ touchAction: "manipulation" }}
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-150 ${on ? "bg-primary" : "bg-muted"}`}
        >
          <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform duration-150 ${on ? "translate-x-5" : "translate-x-1"}`} />
        </button>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
        When you tap the heart in PLAI, the song is added in {label} too. Unsaving in PLAI leaves it there.
        {pref.app === "spotify" && (
          <>
            {" "}Connected Spotify before this existed?{" "}
            <button onClick={() => signInWithSpotify({ force: true })} className="font-medium text-primary">
              reconnect once
            </button>{" "}
            to allow it.
          </>
        )}
      </p>
    </div>
  );
};

export default SaveToAppSetting;
