(function () {
  "use strict";

  // Local-only cosmetics for Unbound. Nothing here is sent to Discord; nobody else sees it.
  // No UI by design. Edit CFG, re-host, reinstall. Native pickers (frame, effect, theme colors)
  // are intercepted: your pick is kept locally instead of being sent to the server.

  const CFG = {
    username: null,            // string = local username override
    displayName: null,         // string = local display name override
    premiumType: 2,            // 2 = Nitro, 3 = Nitro Basic, 0 = off
    includeStaff: false,       // STAFF flag: client may gate dev menus on it // unverified
    badges: [
      "PARTNER", "HYPESQUAD", "BUG_HUNTER_1", "BUG_HUNTER_2",
      "HOUSE_BRAVERY", "HOUSE_BRILLIANCE", "HOUSE_BALANCE",
      "EARLY_SUPPORTER", "VERIFIED_DEV", "CERT_MOD", "ACTIVE_DEV"
    ],
    hide: [],                  // flag names to hide, e.g. ["HOUSE_BALANCE"]
    nitroSince: "2019-01-01T00:00:00.000Z",  // drives the Nitro tier badge; null = leave
    boostSince: "2020-01-01T00:00:00.000Z",  // drives the Boost badge; null = leave
    // Defaults used until you pick something in the native pickers. null = untouched.
    avatar_decoration_data: null,  // FILL: { asset: "a_...", sku_id: "..." } read off a user wearing it: UserStore.getUser(id).avatarDecorationData
    profile_effect_id: null,       // FILL: effect id string, read off a profile wearing it: UserProfileStore.getUserProfile(id).profileEffectId
    theme_colors: null,            // [primaryInt, accentInt], e.g. [5793266, 15418782]
    display_name_styles: null,     // FILL: raw object as Discord sends it // unverified
    extraBadges: []                // FILL: { id, description, icon } icon = <hash> in cdn.discordapp.com/badge-icons/<hash>.png
  };

  // Request keys that normally need Nitro/ownership server-side. Kept locally instead.
  const LOCAL_KEYS = ["avatar_decoration_data", "profile_effect_id", "theme_colors", "display_name_styles"];

  const FLAG = {
    STAFF: 1 << 0, PARTNER: 1 << 1, HYPESQUAD: 1 << 2, BUG_HUNTER_1: 1 << 3,
    HOUSE_BRAVERY: 1 << 6, HOUSE_BRILLIANCE: 1 << 7, HOUSE_BALANCE: 1 << 8,
    EARLY_SUPPORTER: 1 << 9, BUG_HUNTER_2: 1 << 14, VERIFIED_DEV: 1 << 17,
    CERT_MOD: 1 << 18, ACTIVE_DEV: 1 << 22
  };
  const mask = (names) => names.reduce((m, n) => m | (FLAG[n] || 0), 0);
  const ADD = mask(CFG.badges) | (CFG.includeStaff ? FLAG.STAFF : 0);
  const HIDE = mask(CFG.hide);

  // ---- Unbound globals (scope injects unbound/patcher/logger) ----
  const U = typeof unbound !== "undefined" ? unbound : (typeof window !== "undefined" ? window.unbound : undefined);
  const PATCHER = typeof patcher !== "undefined" ? patcher : (U && U.patcher);
  const LOGGER = typeof logger !== "undefined" ? logger : null;
  const log = (...a) => {
    try { const f = LOGGER && (LOGGER.error || LOGGER.log); (f ? f.bind(LOGGER) : console.log)("[local-nitro]", ...a); } catch (e) {}
  };

  // Callback shapes differ between patch libs: (ctx) with ctx.args/result/original, or (args, result|original).
  function unpack(a, b) {
    if (a && typeof a === "object" && !Array.isArray(a) && ("args" in a || "result" in a || "original" in a)) {
      return { args: a.args || [], result: a.result, original: a.original };
    }
    return { args: Array.isArray(a) ? a : [], result: typeof b === "function" ? undefined : b, original: typeof b === "function" ? b : undefined };
  }

  const offs = [];
  function hook(kind, target, name, cb) {
    if (!target || !PATCHER) { log("no target/patcher for", name); return; }
    try { const off = PATCHER[kind](target, name, cb); if (typeof off === "function") offs.push(off); }
    catch (e1) {
      try { const off = PATCHER[kind](name, target, cb); if (typeof off === "function") offs.push(off); }
      catch (e2) { log("hook failed", name, (e2 && e2.message) || e2); }
    }
  }

  function store(name) {
    const m = U && U.metro;
    const tries = [() => m.findStore(name), () => m.stores && m.stores[name], () => m.findByStoreName(name)];
    for (const t of tries) { try { const s = t(); if (s) return s; } catch (e) {} }
    log("store not found", name);
    return null;
  }

  function findHttp() {
    const m = U && U.metro;
    const tries = [() => m.findByProps("getAPIBaseURL", "get"), () => m.findByProps("patch", "post", "get")];
    for (const t of tries) { try { const s = t(); if (s) return s; } catch (e) {} }
    log("http module not found");
    return null;
  }

  // ---- local state (picks made in native pickers) ----
  let state = {};
  function bucket() { try { return U.storage.getBucket(); } catch (e) { return null; } }
  function loadState() {
    try {
      const b = bucket();
      const raw = b && (typeof b.get === "function" ? b.get("state") : b.state);
      if (raw) state = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch (e) { state = {}; }
  }
  function saveState() {
    try {
      const b = bucket(); if (!b) return;
      if (typeof b.set === "function") b.set("state", JSON.stringify(state)); else b.state = JSON.stringify(state);
    } catch (e) {}
  }
  // false = user cleared it in the picker; null/undefined = untouched
  const eff = (k) => (k in state ? state[k] : CFG[k]);

  // ---- patches ----
  let selfId = null;
  let selfUser = null;
  let started = false;
  let UserStore = null;
  let ProfileStore = null;

  function patchUser(u) {
    try {
      u.premiumType = CFG.premiumType;                                // unverified: field name
      u.publicFlags = (((u.publicFlags | 0) | ADD) & ~HIDE);          // unverified: field name
      if (CFG.username) u.username = CFG.username;
      if (CFG.displayName) u.globalName = CFG.displayName;            // unverified: field name
      const dec = eff("avatar_decoration_data");
      if (dec === false) u.avatarDecorationData = null;               // unverified: field name
      else if (dec) u.avatarDecorationData = { asset: dec.asset, skuId: dec.sku_id || dec.skuId, expiresAt: dec.expires_at || null };
      const dns = eff("display_name_styles");
      if (dns === false) u.displayNameStyles = null;                  // unverified
      else if (dns) u.displayNameStyles = dns;                        // unverified
    } catch (e) { log("patchUser failed", e); }
    return u;
  }

  function patchProfile(p) {
    try {
      p.premiumType = CFG.premiumType;                                       // unverified
      if (CFG.nitroSince) p.premiumSince = new Date(CFG.nitroSince);         // unverified: field name/type
      if (CFG.boostSince) p.premiumGuildSince = new Date(CFG.boostSince);    // unverified: field name/type
      const fx = eff("profile_effect_id");
      if (fx === false) { p.profileEffectId = null; p.profileEffect = null; } // unverified
      else if (fx) { p.profileEffectId = fx; p.profileEffect = { id: fx, expiresAt: null }; } // unverified
      const tc = eff("theme_colors");
      if (tc === false) p.themeColors = undefined;                           // unverified
      else if (tc) p.themeColors = tc;                                       // unverified
      if (CFG.extraBadges.length) {
        const have = Array.isArray(p.badges) ? p.badges : [];
        const add = CFG.extraBadges.filter((b) => !have.some((x) => x && x.id === b.id));
        if (add.length) p.badges = have.concat(add);
      }
    } catch (e) { log("patchProfile failed", e); }
    return p;
  }

  const emit = (s) => { try { s && typeof s.emitChange === "function" && s.emitChange(); } catch (e) {} }; // unverified

  function remember(k, v) {
    state[k] = v === null ? false : v;
    saveState();
  }

  function fakeUserBody() {
    const u = selfUser || {};
    const dec = eff("avatar_decoration_data");
    return {
      id: selfId, username: u.username, discriminator: u.discriminator, global_name: u.globalName,
      avatar: u.avatar, public_flags: u.publicFlags, premium_type: CFG.premiumType,
      avatar_decoration_data: dec && dec !== false ? { asset: dec.asset, sku_id: dec.sku_id || dec.skuId } : null
    };
  }

  function onPatchRequest(a, b) {
    const { args, original } = unpack(a, b);
    try {
      const req = args[0];
      const path = req && typeof req.url === "string" ? req.url.split("?")[0].replace(/^\//, "") : "";
      if ((path === "users/@me" || path === "users/@me/profile") && req.body && typeof req.body === "object") {
        const keys = Object.keys(req.body);
        const local = keys.filter((k) => LOCAL_KEYS.indexOf(k) !== -1);
        if (local.length) {
          for (const k of local) remember(k, req.body[k]);
          emit(UserStore); emit(ProfileStore);
          const rest = keys.filter((k) => LOCAL_KEYS.indexOf(k) === -1);
          if (!rest.length) {
            return Promise.resolve({ ok: true, status: 200, headers: {}, body: path === "users/@me" ? fakeUserBody() : {} });
          }
          const body = {}; for (const k of rest) body[k] = req.body[k];
          args[0] = Object.assign({}, req, { body });
        }
      }
    } catch (e) { log("intercept failed", e); }
    return original ? original(...args) : undefined;
  }

  function start() {
    if (started) return;
    started = true;
    loadState();
    UserStore = store("UserStore");
    ProfileStore = store("UserProfileStore");
    const http = findHttp();

    hook("after", UserStore, "getCurrentUser", (a, b) => {
      const { result } = unpack(a, b);
      if (result) { selfId = result.id; selfUser = result; patchUser(result); }
      return result;
    });
    hook("after", UserStore, "getUser", (a, b) => {
      const { result } = unpack(a, b);
      if (result && selfId && result.id === selfId) patchUser(result);
      return result;
    });
    hook("after", ProfileStore, "getUserProfile", (a, b) => {
      const { args, result } = unpack(a, b);
      if (result && selfId && (args[0] === selfId || result.userId === selfId)) patchProfile(result);
      return result;
    });
    hook("instead", http, "patch", onPatchRequest);
  }

  function stop() {
    started = false;
    for (const off of offs) { try { off(); } catch (e) {} }
    offs.length = 0; // scoped patcher also disposes; mutated fields persist until app restart
  }

  // Works whether the loader wants an object, a default export, or a callable start().
  const entry = function () { start(); };
  entry.start = start;
  entry.stop = stop;
  entry.default = entry;
  return entry;
})()
