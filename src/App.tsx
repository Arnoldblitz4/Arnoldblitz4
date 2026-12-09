import React, { FormEvent, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import "./styles.css";
import { getCatalogue, getTitle, searchCatalogue, resolvePlayback, getWatchProviders, Media, ProviderOffer } from "./services/api";
import { authConfigured, supabase } from "./services/supabase";

type HistoryEntry = { tmdb_id: number; media_type: "movie" | "tv" };
type Detail = Media & {
  genres: string[];
  runtime: number | null;
  seasons: number | null;
  cast: string[];
  director: string | null;
  videos: { name: string; key: string; type: string }[];
};
type Tab = "discover" | "library" | "history" | "account";
type Settings = {
  playbackQuality: string;
  autoplayTrailers: boolean;
  wifiOnlyDownloads: boolean;
  reduceMotion: boolean;
};
const DEFAULT_SETTINGS: Settings = { playbackQuality: "Auto", autoplayTrailers: false, wifiOnlyDownloads: true, reduceMotion: false };

function readStored<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? { ...fallback as object, ...JSON.parse(raw) } as T : fallback; }
  catch { return fallback; }
}

export default function App() {
  const [titles, setTitles] = useState<Media[]>([]);
  const [searchResults, setSearchResults] = useState<Media[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>(() => {
    try { return JSON.parse(localStorage.getItem("plasma-history") || "[]") as HistoryEntry[]; } catch { return []; }
  });
  const [watchlist, setWatchlist] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("plasma-watchlist") || "[]") as string[]; } catch { return []; }
  });
  const [historyResults, setHistoryResults] = useState<Detail[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchLoading, setSearchLoading] = useState(false);
  const [error, setError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [tab, setTab] = useState<Tab>("discover");
  const [settings, setSettings] = useState<Settings>(() => readStored("plasma-settings", DEFAULT_SETTINGS));
  const [session, setSession] = useState<any>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [authError, setAuthError] = useState("");
  const [providerRegion, setProviderRegion] = useState("UG");
  const [providerOffers, setProviderOffers] = useState<ProviderOffer[]>([]);
  const [providerLink, setProviderLink] = useState<string | null>(null);
  const [providerLoading, setProviderLoading] = useState(false);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [playbackError, setPlaybackError] = useState("");
  const [player, setPlayer] = useState<{ url: string; mimeType: string; title: string } | null>(null);
  const [updateMessage, setUpdateMessage] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => { setSession(nextSession); setAuthReady(true); });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    getCatalogue(category).then(({ results }) => { if (active) setTitles(results); })
      .catch((reason: Error) => { if (active) setError(reason.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [category]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) { setSearchResults([]); setSearchError(""); setSearchLoading(false); return; }
    let active = true;
    const timer = window.setTimeout(() => {
      setSearchLoading(true); setSearchError("");
      searchCatalogue(trimmed).then(({ results }) => { if (active) setSearchResults(results); })
        .catch((reason: Error) => { if (active) setSearchError(reason.message); })
        .finally(() => { if (active) setSearchLoading(false); });
    }, 320);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query]);

  useEffect(() => {
    let active = true;
    if (!selected) { setProviderOffers([]); setProviderLink(null); return; }
    setProviderLoading(true);
    getWatchProviders(selected.mediaType, selected.id, providerRegion)
      .then((result) => { if (active) { setProviderOffers(result.offers); setProviderLink(result.link); } })
      .catch(() => { if (active) { setProviderOffers([]); setProviderLink(null); } })
      .finally(() => { if (active) setProviderLoading(false); });
    return () => { active = false; };
  }, [selected?.id, selected?.mediaType, providerRegion]);

  const historyKey = history.map((entry) => entry.tmdb_id + ":" + entry.media_type).join("|");
  useEffect(() => {
    localStorage.setItem("plasma-history", JSON.stringify(history));
    let active = true;
    async function loadHistoryTitles() {
      if (!historyKey) { setHistoryResults([]); return; }
      const entries = historyKey.split("|").map((entry) => {
        const [id, type] = entry.split(":");
        return { tmdb_id: Number(id), media_type: type as "movie" | "tv" };
      });
      const found = await Promise.all(entries.slice(0, 20).map((entry) => getTitle(entry.media_type, entry.tmdb_id).catch(() => null)));
      if (active) setHistoryResults(found.filter((item): item is Detail => item !== null));
    }
    loadHistoryTitles();
    return () => { active = false; };
  }, [historyKey]);

  useEffect(() => { localStorage.setItem("plasma-watchlist", JSON.stringify(watchlist)); }, [watchlist]);
  useEffect(() => { localStorage.setItem("plasma-settings", JSON.stringify(settings)); }, [settings]);
  useEffect(() => {
    document.documentElement.classList.toggle("plasma-reduce-motion", settings.reduceMotion);
    return () => document.documentElement.classList.remove("plasma-reduce-motion");
  }, [settings.reduceMotion]);

  useEffect(() => {
    const element = videoRef.current;
    if (!element || !player) return;
    const isHls = player.mimeType.includes("mpegurl") || player.url.toLowerCase().includes(".m3u8");
    let hls: Hls | null = null;
    if (isHls && Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, capLevelToPlayerSize: true });
      hls.loadSource(player.url);
      hls.attachMedia(element);
      hls.on(Hls.Events.MANIFEST_PARSED, () => { element.play().catch(() => undefined); });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) setPlaybackError("The stream could not be played. Check the provider connection and try again.");
      });
    } else {
      element.src = player.url;
      element.play().catch(() => undefined);
    }
    return () => { if (hls) hls.destroy(); element.pause(); element.removeAttribute("src"); element.load(); };
  }, [player]);

  async function openTitle(title: Media) {
    try {
      const detail = await getTitle(title.mediaType, title.id);
      setSelected(detail); setPlaybackError("");
      setHistory((current) => [{ tmdb_id: title.id, media_type: title.mediaType }, ...current.filter((entry) => !(entry.tmdb_id === title.id && entry.media_type === title.mediaType))].slice(0, 20));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load title."); }
  }

  function toggleSaved(title: Media) {
    const key = title.mediaType + ":" + title.id;
    setWatchlist((current) => current.includes(key) ? current.filter((item) => item !== key) : [key, ...current]);
  }

  async function submitAuth(event: FormEvent) {
    event.preventEvent();
  }

  async function signOut() {
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setAuthError(signOutError.message);
    else { setSession(null); setAuthMessage("You have signed out."); }
  }

  async function playTitle() {
    if (!selected) return;
    if (!session?.access_token) {
      setPlaybackError("Create a Plasma account or sign in before playing from a connected provider.");
      setTab("account");
      return;
    }
    setPlaybackBusy(true); setPlaybackError("");
    try {
      const result = await resolvePlayback(selected.mediaType, selected.id, session.access_token);
      setPlayer({ url: result.streamUrl, mimeType: result.mimeType, title: selected.title });
    } catch (reason) { setPlaybackError(reason instanceof Error ? reason.message : "Playback could not be started."); }
    finally { setPlaybackBusy(false); }
  }

  async function checkForUpdates() {
    setUpdateMessage("Checking for updates…");
    try {
      const response = await fetch((process.env.REACT_APP_API_BASE_URL || "") + "/api/app/version");
      if (!response.ok) throw new Error("Update service is unavailable.");
      const data = await response.json();
      setUpdateMessage("Latest version: " + data.latestVersion + (data.updateConfigured ? " · Update link available." : " · No download is configured."));
    } catch (reason) { setUpdateMessage(reason instanceof Error ? reason.message : "Could not check for updates."); }
  }

  const visibleTitles = query.trim() ? searchResults : tab === "library" ? titles.filter((title) => watchlist.includes(title.mediaType + ":" + title.id)) : titles;
  const userEmail = session?.user?.email || "";
  const initials = userEmail ? userEmail.slice(0, 1).toUpperCase() : "↗";

  return (
    <div className="plasma-app">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Plasma home" onClick={() => { setTab("discover"); setQuery(""); }}>
          <span className="brand-mark">P</span><span>PLASMA</span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={tab === "discover" ? "nav-link active" : "nav-link"} type="button" disabled={!session} onClick={() => setTab("discover")}>Discover</button>
          <button className={tab === "library" ? "nav-link active" : "nav-link"} type="button" disabled={!session} onClick={() => setTab("library")}>My List</button>
        </nav>
        <div className={searchOpen || query ? "search-box search-open" : "search-box"}>
          <button className="search-toggle" type="button" aria-label={searchOpen ? "Close search" : "Open search"} disabled={!session} onClick={() => { setSearchOpen((open) => !open); if (searchOpen) setQuery(""); }}>⌕</button>
          <input aria-label="Search movies and series" type="search" placeholder={session ? "Search movies, series…" : "Sign in to search"} value={query} disabled={!session} onFocus={() => setSearchOpen(true)} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <button className="profile-button account-avatar" type="button" aria-label="Open account" onClick={() => { if (session) setTab("account"); else document.getElementById("welcome-account")?.scrollIntoView({ behavior: "smooth" }); }}>{initials}</button>
      </header>

      <main id="top">
        {!authReady ? (
          <section className="welcome-screen"><div className="welcome-panel"><div className="welcome-orbit"><span className="brand-mark">P</span></div><p className="section-kicker">KIMULI PRESENTS</p><h1>Welcome to <em>Plasma</em></h1><p className="welcome-copy">Loading your account…</p></div></section>
        ) : !session ? (
          <section className="welcome-screen" id="welcome-account"><div className="welcome-panel">
            <div className="welcome-orbit"><span className="brand-mark">P</span></div><p className="section-kicker">KIMULI PRESENTS</p><h1>Welcome to <em>Plasma</em></h1>
            <p className="welcome-copy">Discover movies and series, build your personal list, and continue watching with a supported provider. Sign in or create your free account to enter Plasma.</p>
            <div className="welcome-tabs"><button type="button" className={authMode === "signin" ? "active" : ""} onClick={() => { setAuthMode("signin"); setAuthError(""); setAuthMessage(""); }}>Sign in</button><button type="button" className={authMode === "signup" ? "active" : ""} onClick={() => { setAuthMode("signup"); setAuthError(""); setAuthMessage(""); }}>Create account</button></div>
            <form className="account-form welcome-form" onSubmit={submitAuth}>
              <label>Email address<input type="email" autoComplete="email" required value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="you@example.com" /></label>
              <label>Password<input type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} minLength={8} required value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder="At least 8 characters" /></label>
              <button className="primary-button" type="submit" disabled={authBusy || !authConfigured}>{authBusy ? "Please wait…" : authMode === "signup" ? "Create free account" : "Sign in and continue"}</button>
            </form>
            {!authConfigured && <p className="inline-error">Account service is not connected yet. Configure the Supabase project URL and public anon key in the app&apos;s build environment before publishing.</p>}
            {authError && <p className="inline-error">{authError}</p>}{authMessage && <p className="inline-success">{authMessage}</p>}
            <p className="welcome-footnote">By continuing, you agree to use Plasma with content and playback providers you are authorized to access.</p>
          </div></section>
        ) : <>
        {!query.trim() && tab === "discover" && (
          <section className="hero" aria-label="Featured discovery">
            <div className="hero-image" /><div className="hero-shade" />
            <div className="hero-content"><p className="eyebrow"><span className="live-dot" /> YOUR NEXT DISCOVERY</p>
              <h1>Discover<br /><em>your next story</em></h1>
              <p className="hero-copy">Explore films and series, find something worth watching, and keep your favourites close.</p>
              <button className="primary-button" type="button" onClick={() => { setCategory("all"); document.getElementById("catalogue-heading")?.scrollIntoView({ behavior: settings.reduceMotion ? "auto" : "smooth", block: "start" }); }}>Explore the catalogue</button>
            </div><div className="hero-caption">A WORLD OF STORIES, IN ONE PLACE</div>
          </section>
        )}

        {tab === "account" ? (
          <section className="account-page">
            <div className="section-heading"><div><p className="section-kicker">YOUR PLASMA PROFILE</p><h2>Account</h2></div></div>
            <div className="account-layout">
              <section className="account-panel account-profile">
                <div className="account-symbol">{initials}</div><div><p className="section-kicker">SIGNED IN</p><h3>{userEmail}</h3><p>Your Plasma account is active on this device.</p></div>
                <button className="ghost-button" type="button" onClick={signOut}>Sign out</button>
              </section>
              <section className="account-panel settings-panel">
                <p className="section-kicker">APP PREFERENCES</p><h3>Settings</h3>
                <label className="settings-row"><span><strong>Playback quality</strong><small>Preferred quality when supported by your provider.</small></span><select value={settings.playbackQuality} onChange={(event) => setSettings((current) => ({ ...current, playbackQuality: event.target.value }))}><option>Auto</option><option>1080p</option><option>720p</option><option>480p</option></select></label>
                <label className="settings-row"><span><strong>Autoplay trailers</strong><small>Play previews automatically when available.</small></span><input type="checkbox" checked={settings.autoplayTrailers} onChange={(event) => setSettings((current) => ({ ...current, autoplayTrailers: event.target.checked }))} /></label>
                <label className="settings-row"><span><strong>Wi-Fi only downloads</strong><small>Applies when a download provider is supported.</small></span><input type="checkbox" checked={settings.wifiOnlyDownloads} onChange={(event) => setSettings((current) => ({ ...current, wifiOnlyDownloads: event.target.checked }))} /></label>
                <label className="settings-row"><span><strong>Reduce motion</strong><small>Reduce interface transitions and animations.</small></span><input type="checkbox" checked={settings.reduceMotion} onChange={(event) => setSettings((current) => ({ ...current, reduceMotion: event.target.checked }))} /></label>
                <div className="settings-update"><div><strong>App updates</strong><small>{updateMessage || "Check whether a newer Plasma version is available."}</small></div><button className="ghost-button" type="button" onClick={checkForUpdates}>Check for updates</button></div>
                <div className="settings-about"><p className="section-kicker">ABOUT</p><strong>Plasma · 1.2.0-test</strong><small>Published by KIMULI</small></div>
              </section>
            </div>
          </section>
        ) : tab === "history" ? (
          <section className="catalogue-section account-page"><div className="section-heading"><div><p className="section-kicker">YOUR ACTIVITY</p><h2>Recently viewed</h2></div><button className="text-button" type="button" onClick={() => setHistory([])}>Clear history</button></div>
            {historyResults.length === 0 ? <div className="empty-state"><h3>No viewing history yet</h3><p>Open a title to see it here.</p></div> : <div className="media-grid">{historyResults.map((title, index) => <article className="media-card" key={title.mediaType + "-" + title.id} style={{ animationDelay: Math.min(index, 12) * 35 + "ms" }}><button className="poster-button" type="button" onClick={() => openTitle(title)}><div className="poster-shell"><img src={title.posterUrl || ""} alt={title.title} /><span className="poster-rating">★ {title.rating}</span></div><div className="media-meta"><strong>{title.title}</strong><span>{title.year || ""} · {title.mediaType === "tv" ? "Series" : "Movie"}</span></div></button></article>)}</div>}
          </section>
        ) : (
          <>
            {!query.trim() && tab === "discover" && historyResults.length > 0 && <section className="media-shelf" aria-labelledby="continue-heading"><div className="shelf-heading"><h2 id="continue-heading">Continue watching</h2></div><div className="media-grid">{historyResults.slice(0, 5).map((title, index) => <article className="media-card" key={title.mediaType + "-" + title.id} style={{ animationDelay: Math.min(index, 12) * 35 + "ms" }}><button className="poster-button" type="button" onClick={() => openTitle(title)}><div className="poster-shell"><img src={title.posterUrl || ""} alt={title.title} /><span className="poster-rating">★ {title.rating}</span></div><div className="media-meta"><strong>{title.title}</strong><span>{title.year || ""}</span></div></button></article>)}</div></section>}
            <section className="catalogue-section" aria-labelledby="catalogue-heading">
              <div className="section-heading"><div><p className="section-kicker">{query.trim() ? "SEARCH" : tab === "library" ? "YOUR COLLECTION" : "THE COLLECTION"}</p><h2 id="catalogue-heading">{query.trim() ? "Search results" : tab === "library" ? "My List" : "Popular right now"}</h2></div>
                {!query.trim() && tab === "discover" && <div className="filters" aria-label="Catalogue filters">{([["all","All"],["movies","Movies"],["series","Series"],["anime","Anime"]] as const).map(([value, label]) => <button key={value} type="button" className={category === value ? "filter-chip active" : "filter-chip"} onClick={() => setCategory(value)}>{label}</button>)}</div>}
              </div>
              {query.trim() && searchLoading && <div className="empty-state"><h3>Searching the catalogue…</h3></div>}
              {query.trim() && !searchLoading && searchError && <div class="empty-state"><h3>Search unavailable</h3><p>{searchError}</p></div>}
              {!query.trim() && loading && tab === "discover" && <div className="empty-state"><h3>Loading catalogue…</h3></div>}
              {!query.trim() && error && tab === "discover" && <div className="empty-state"><h3>Catalogue unavailable</h3><p>{error}</p></div>}
              {((query.trim() && !searchLoading && !searchError && searchResults.length === 0) || (!query.trim() && tab === "library" && visibleTitles.length === 0) || (!query.trim() && tab === "discover" && !loading && !error && visibleTitles.length === 0)) && <div className="empty-state"><h3>{query.trim() ? "No matches found" : tab === "library" ? "Your list is empty" : "Nothing in this collection"}</h3><p>{query.trim() ? "Try another title or category." : tab === "library" ? "Save titles from the catalogue to find them here." : "Choose another category or try again later."}</p></div>}
              {((query.trim() && !searchLoading && !searchError && searchResults.length > 0) || (!query.trim() && visibleTitles.length > 0 && (tab === "library" || !loading))) && <div className="media-grid">{visibleTitles.map((title, index) => {
                const saved = watchlist.includes(title.mediaType + ":" + title.id);
                return <article className="media-card" key={title.mediaType + "-" + title.id} style={{ animationDelay: Math.min(index, 12) * 35 + "ms" }}><div className="poster-shell"><button className="poster-button" type="button" onClick={() => openTitle(title)}><img src={title.posterUrl || ""} alt={title.title} /><span className="poster-rating">★ {title.rating}</span></button><button className={saved ? "save-button saved" : "save-button"} type="button" aria-label={saved ? "Remove from My List" : "Add to My List"} onClick={() => toggleSaved(title)}>{saved ? "♥" : "＋"}</button></div><div className="media-meta"><strong>{title.title}</strong><span>{title.year || ""} · {title.mediaType === "tv" ? "Series" : "Movie"}</span></div></article>;
              })}</div>}
            </section>
          </>
        )}
        </>}
      </main>

      {session && selected && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><article className="detail-modal" role="dialog" aria-modal="true" aria-label={selected.title}>
        <button className="modal-close" type="button" aria-label="Close details" onClick={() => setSelected(null)}>×</button>
        {selected.backdropUrl && <div className="detail-backdrop" style={{ backgroundImage: `linear-gradient(0deg,#171220,transparent),url(${selected.backdropUrl})` }} />}
        <p className="section-kicker">{selected.mediaType === "tv" ? "SERIES" : "MOVIE"} · {selected.year || "—"} · ★ {selected.rating}</p><h2>{selected.title}</h2>
        {selected.genres.length > 0 && <p className="detail-genres">{selected.genres.join(" · ")}</p>}<p>{selected.overview || "No description is available."}</p>
        {selected.director && <p className="detail-cast"><strong>Director</strong> {selected.director}</p>}{selected.cast.length > 0 && <p className="detail-cast"><strong>Cast</strong> {selected.cast.slice(0,6).join(", ")}</p>}
        <div className="detail-actions"><button className="primary-button" type="button" onClick={() => document.querySelector(".provider-panel")?.scrollIntoView({ behavior: settings.reduceMotion ? "auto" : "smooth", block: "center" })}>⌕ Find where to watch</button><button className="ghost-button" type="button" onClick={() => toggleSaved(selected)}>{watchlist.includes(selected.mediaType + ":" + selected.id) ? "♥ Saved" : "＋ My List"}</button></div>
        {playbackError && <p className="inline-error playback-message">{playbackError}</p>}
        <section className="provider-panel" aria-label="Where to watch">
          <div className="provider-heading"><div><p className="section-kicker">STREAMING AVAILABILITY</p><h3>Where to watch</h3></div>
            <label className="provider-region">Country<select value={providerRegion} onChange={(event) => setProviderRegion(event.target.value)}><option value="UG">Uganda</option><option value="KE">Kenya</option><option value="TZ">Tanzania</option><option value="US">United States</option><option value="GB">United Kingdom</option></select></label>
          </div>
          {providerLoading ? <p className="provider-note">Checking availability…</p> : providerOffers.length ? <div className="provider-offers">{providerOffers.map((offer, index) => <div className="provider-offer" key={offer.provider + "-" + index}>{offer.logoUrl ? <img src={offer.logoUrl} alt="" /> : <span className="provider-fallback">▶</span>}<div><strong>{offer.provider}</strong><small>{offer.type === "flatrate" ? "Subscription" : offer.type === "rent" ? "Rent" : offer.type === "buy" ? "Buy" : "Watch"}</small></div>{offer.link ? <a href={offer.link} target="_blank" rel="noreferrer" aria-label={`Open ${offer.provider}`}>↗</a> : <span>—</span>}</div>)}</div> : <p className="provider-note">No streaming offers were found for this country.</p>}
          {providerLink && <a className="provider-directory-link" href={providerLink} target="_blank" rel="noreferrer">View provider options ↗</a>}
          <p className="provider-attribution">Streaming availability data provided by JustWatch via TMDB. Providers handle playback; a subscription or rental may be required.</p>
        </section>
      </article></div>}

      {session && player && <div className="player-overlay"><div className="player-top"><div><p className="section-kicker">NOW PLAYING</p><strong>{player.title}</strong></div><button className="modal-close" type="button" aria-label="Close player" onClick={() => setPlayer(null)}>×</button></div><video ref={videoRef} controls autoPlay /></div>}

      {session && <nav className="bottom-nav" aria-label="App navigation">
        <button className={tab === "discover" ? "bottom-nav-item active" : "bottom-nav-item"} type="button" onClick={() => { setTab("discover"); setQuery(""); }}><span className="bottom-nav-icon">⌂</span><span>Discover</span></button>
        <button className={tab === "library" ? "bottom-nav-item active" : "bottom-nav-item"} type="button" onClick={() => { setTab("library"); setQuery(""); }}><span className="bottom-nav-icon">＋</span><span>My List</span></button>
        <button className={tab === "history" ? "bottom-nav-item active" : "bottom-nav-item"} type="button" onClick={() => { setTab("history"); setQuery(""); }}><span className="bottom-nav-icon">◷</span><span>History</span></button>
        <button className={tab === "account" ? "bottom-nav-item active" : "bottom-nav-item"} type="button" onClick={() => { setTab("account"); setQuery(""); }}><span className="bottom-nav-icon">⚙</span><span>Account</span></button>
      </nav>}
    </div>
  );
}
