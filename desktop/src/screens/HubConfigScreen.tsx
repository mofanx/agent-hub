import { useEffect, useMemo, useState } from "react";
import { Globe, Laptop, Pencil, PlugZap, Trash2 } from "lucide-react";
import { useHubStore } from "../hub/store";
import { stringsFor } from "../hub/strings";
import type { ConnProfile } from "../hub/types";
import { FormRow } from "../components/FormRow";

function profileKey(p: ConnProfile) {
  return p.address;
}

function isRemote(p: ConnProfile) {
  return p.address.startsWith("wss://") || p.address.startsWith("https://");
}

/** 解析 agenthub://connect?u=<url>&t=<token>&mode=<lan|gateway> 接入链接（与 android 同构校验） */
function parseConnectUri(raw: string): { address: string; token: string; publicToken: string } | null {
  try {
    const t = raw.trim();
    if (!t.startsWith("agenthub://connect")) return null;
    const q = new URLSearchParams(t.slice("agenthub://connect".length).replace(/^\?/, ""));
    let u = (q.get("u") ?? "").trim();
    const tok = (q.get("t") ?? "").trim();
    if (!u || !tok) return null;
    if (!u.startsWith("ws://") && !u.startsWith("wss://")) u = `ws://${u}`;
    // mode=gateway（或 URL 含 /hub/）时 t 是 PUBLIC_TOKEN，走 X-Public-Token Header
    const mode = q.get("mode");
    const gateway = mode === "gateway" || u.includes("/hub/");
    return { address: u, token: gateway ? "" : tok, publicToken: gateway ? tok : "" };
  } catch {
    return null;
  }
}


function preserveEditedProfileUntilAuthenticated(previousProfile: ConnProfile, newProfile: ConnProfile) {
  const oldAddress = profileKey(previousProfile);
  const newAddress = profileKey(newProfile);
  const initialProfiles = useHubStore.getState().profiles;
  const initialCurrentProfile = useHubStore.getState().currentProfile;
  const initialIndex = initialProfiles.findIndex((p) => profileKey(p) === oldAddress);
  let attemptClient: unknown;
  let done = false;
  let restoring = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const finish = () => {
    if (done) return;
    done = true;
    unsubscribe();
    if (timeout !== undefined) clearTimeout(timeout);
  };
  const withoutTransactionProfiles = (profiles: ConnProfile[]) =>
    profiles.filter((p) => profileKey(p) !== oldAddress && profileKey(p) !== newAddress);
  const insertAtOriginalPosition = (profiles: ConnProfile[], profile: ConnProfile) => {
    const at = Math.min(initialIndex >= 0 ? initialIndex : profiles.length, profiles.length);
    return [...profiles.slice(0, at), profile, ...profiles.slice(at)];
  };
  const restorePreviousProfile = (persist = false) => {
    if (restoring) return;
    restoring = true;
    try {
      useHubStore.setState({
        profiles: initialProfiles,
        currentProfile: initialCurrentProfile,
      });
    } finally {
      restoring = false;
    }
    if (persist) void useHubStore.getState().persistConfig();
  };
  const commitNewProfile = () => {
    if (restoring) return;
    restoring = true;
    try {
      const state = useHubStore.getState();
      useHubStore.setState({
        profiles: insertAtOriginalPosition(withoutTransactionProfiles(state.profiles), newProfile),
        currentProfile: newProfile,
      });
    } finally {
      restoring = false;
    }
    void useHubStore.getState().persistConfig();
  };
  const unsubscribe = useHubStore.subscribe((state) => {
    if (restoring || attemptClient == null || state.client !== attemptClient) return;
    if (state.deliveryReady) {
      finish();
      commitNewProfile();
      return;
    }
    if (state.connectError) {
      finish();
      restorePreviousProfile(true);
      return;
    }
    if (state.currentProfile?.address === newAddress) restorePreviousProfile();
  });
  timeout = setTimeout(finish, 30000);
  return (client: unknown) => {
    attemptClient = client;
  };
}

export function HubConfigScreen() {
  const store = useHubStore();
  const S = stringsFor(store.lang);
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [token, setToken] = useState("dev-token");
  const [publicToken, setPublicToken] = useState("");
  const [uriErr, setUriErr] = useState("");
  const [editing, setEditing] = useState<ConnProfile | null>(null);

  const last = useMemo(() => {
    const p = store.currentProfile;
    if (p) return p;
    return store.profiles[store.profiles.length - 1];
  }, [store.currentProfile, store.profiles]);

  useEffect(() => {
    if (last) {
      setName(last.name);
      setHost(last.address);
      setToken(last.token);
      setPublicToken(last.publicToken ?? "");
      setEditing(null);
    }
  }, [last]);

  const reset = () => {
    setName("");
    setHost("");
    setToken("dev-token");
    setPublicToken("");
    setEditing(null);
  };

  const fill = (p: ConnProfile, edit = false) => {
    setName(p.name);
    setHost(p.address);
    setToken(p.token);
    setPublicToken(p.publicToken ?? "");
    setEditing(edit ? p : null);
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedHost = host.trim();
    const trimmedToken = token.trim();
    const trimmedPublicToken = publicToken.trim();
    const bindProfileTransaction = editing && (profileKey(editing) !== trimmedHost || editing.token !== trimmedToken || editing.name !== trimmedName || (editing.publicToken ?? "") !== trimmedPublicToken)
      ? preserveEditedProfileUntilAuthenticated(editing, { name: trimmedName, address: trimmedHost, token: trimmedToken, ...(trimmedPublicToken ? { publicToken: trimmedPublicToken } : {}) })
      : null;
    store.connect(trimmedHost, trimmedToken, trimmedName, trimmedPublicToken || undefined);
    bindProfileTransaction?.(useHubStore.getState().client);
  };

  const onDelete = (p: ConnProfile) => {
    if (!window.confirm(S.confirmDeleteNamedFmt.replace("%s", p.name))) return;
    store.deleteProfile(p);
    if (editing && profileKey(editing) === profileKey(p)) reset();
  };

  return (
    <div className="connect-screen">
      <div className="connect-brand">
        <img src="/logo.svg" alt="Agent Hub" />
        <h1>Agent Hub</h1>
        <p>{S.hubTagline}</p>
      </div>

      <div className="card connect-card">
        <h2>{editing ? S.editHubConfig : S.addConnectHub}</h2>
        <form onSubmit={onSubmit}>
          <FormRow label={S.nameLabel}>
            <input
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              placeholder={S.hubNamePlaceholder}
              required
            />
          </FormRow>
          <FormRow label={S.hubAddressLabel}>
            <input
              value={host}
              onChange={(e) => setHost(e.currentTarget.value)}
              placeholder={S.hubAddressPlaceholder}
              required
            />
          </FormRow>
          <FormRow label={S.tokenLabel}>
            <input
              value={token}
              onChange={(e) => setToken(e.currentTarget.value)}
              placeholder="HUB_TOKEN"
              required={!publicToken.trim()}
            />
          </FormRow>
          <FormRow label={S.gatewayTokenLabel}>
            <input
              value={publicToken}
              onChange={(e) => setPublicToken(e.currentTarget.value)}
              placeholder={S.gatewayTokenPlaceholder}
            />
          </FormRow>
          <FormRow label={S.pasteUriLabel}>
            <input
              placeholder="agenthub://connect?u=…&t=…"
              onChange={(e) => {
                const v = e.currentTarget.value;
                if (!v) return;
                const p = parseConnectUri(v);
                if (p) {
                  setHost(p.address);
                  setToken(p.token);
                  setPublicToken(p.publicToken);
                  setUriErr("");
                  e.currentTarget.value = "";
                } else {
                  setUriErr(S.invalidConnectUri);
                }
              }}
            />
          </FormRow>
          {uriErr && <div className="error">{uriErr}</div>}
          {store.connectError && (
            <>
              <div className="error">{store.connectError}</div>
              <div className="connect-share-sub">{S.connectFailHint}</div>
            </>
          )}
          <div className="form-actions">
            {editing && (
              <button type="button" className="secondary" onClick={reset}>
                {S.cancelEdit}
              </button>
            )}
            <button type="submit" className="primary" disabled={store.connecting}>
              {store.connecting ? S.connectingLabel : editing ? S.saveAndConnect : S.addAndConnect}
            </button>
          </div>
        </form>
      </div>

      {store.profiles.length > 0 && (
        <div className="card connect-card">
          <h3>{S.savedHubs}</h3>
          <div className="profile-list">
            {store.profiles.map((p) => {
              const active = store.currentProfile && profileKey(store.currentProfile) === profileKey(p);
              return (
                <div key={profileKey(p)} className={`profile-item ${active ? "selected" : ""}`}>
                  <span className="profile-icon">{isRemote(p) ? <Globe size={15} /> : <Laptop size={15} />}</span>
                  <div className="title-wrap">
                    <span className="title">{p.name}</span>
                    <span className="subtitle">
                      {isRemote(p) ? S.remoteWss : S.lanLabel} · {p.address}
                    </span>
                  </div>
                  <div className="actions" onClick={(e) => e.stopPropagation()}>
                    <button className="icon-btn" title={S.editTitle} onClick={() => fill(p, true)}>
                      <Pencil size={13} />
                    </button>
                    <button
                      className="icon-btn"
                      title={S.connectTitle}
                      onClick={() => store.switchProfile(p)}
                      disabled={!!active}
                    >
                      <PlugZap size={13} />
                    </button>
                    <button className="icon-btn danger" title={S.deleteLabel} onClick={() => onDelete(p)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
