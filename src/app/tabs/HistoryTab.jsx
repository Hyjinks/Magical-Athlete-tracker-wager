import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, Clock, Download, Save, Trophy, Upload } from "lucide-react";
import { BOARD_NAMES, bettorProfile, filterRaces, racerProfile, racesWithoutBoard } from "../lib/history.js";
import { CareerStatsCard } from "../screens/GameComplete.jsx";
import { Card, ConfirmButton, SectionTitle } from "../ui/layout.jsx";
import {
  KEYS,
  deleteRace,
  hasKey,
  loadRaces,
  loadText,
  raceKey,
  saveHistoryIndex,
  saveRace,
  saveText,
} from "../services/storage.js";

// --- Backup and restore (History tab) ---
// Saved games live only in this browser's storage, which a phone can wipe.
// A backup file holds every saved race plus the rosters and house rules; a
// restore merges it back in without overwriting or deleting anything.
export const BACKUP_FORMAT = "magical-athlete-backup";
const BACKUP_SETTING_KEYS = [KEYS.roster, KEYS.bettorRoster, KEYS.houseRules, KEYS.theme];
const HISTORY_CAP = 100;

async function buildBackup() {
  // Records go into the file exactly as stored; restoring upgrades them.
  const read = (k) => loadText(k, null);
  let ids = [];
  try {
    ids = JSON.parse((await read(KEYS.historyIndex)) || "[]");
  } catch (e) {
    ids = [];
  }
  const races = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const v = await read(raceKey(id));
    if (!v) continue;
    try {
      races.push(JSON.parse(v));
    } catch (e) {
      // skip a damaged record
    }
  }
  const settings = {};
  for (const k of BACKUP_SETTING_KEYS) {
    const v = await read(k);
    if (v != null) settings[k] = v;
  }
  return { format: BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(), races, settings };
}

// Works out a restore without touching storage. `existing` is the races
// already here ({ id, date }, newest first); `existingSettings` which setting
// keys this phone already has. Throws "not-a-backup" for anything else.
export function planRestore(backup, existing, existingSettings = {}) {
  if (!backup || backup.format !== BACKUP_FORMAT || backup.version !== 1 || !Array.isArray(backup.races)) {
    throw new Error("not-a-backup");
  }
  const have = new Set(existing.map((r) => r.id));
  const incoming = new Map();
  for (const r of backup.races) {
    if (!r || typeof r.id !== "string" || !/^[A-Za-z0-9]{1,40}$/.test(r.id) || typeof r.date !== "string") continue;
    if (have.has(r.id) || incoming.has(r.id)) continue;
    incoming.set(r.id, r);
  }
  const all = [...existing.map((r) => ({ id: r.id, date: r.date || "" })), ...[...incoming.values()].map((r) => ({ id: r.id, date: r.date }))];
  all.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const kept = all.slice(0, HISTORY_CAP).map((r) => r.id);
  const keptSet = new Set(kept);
  const writes = [...incoming.values()].filter((r) => keptSet.has(r.id));
  const deletes = existing.map((r) => r.id).filter((id) => !keptSet.has(id));
  const settings = {};
  const src = backup.settings && typeof backup.settings === "object" ? backup.settings : {};
  for (const k of BACKUP_SETTING_KEYS) {
    if (typeof src[k] === "string" && !existingSettings[k]) settings[k] = src[k];
  }
  return { index: kept, writes, deletes, settings, added: writes.length, alreadyHere: backup.races.length - incoming.size };
}

// Hands the file over: inside claude.ai through the viewer's own save prompt
// (the artifact can't download by itself), else the phone's share sheet where
// there is one (Save to Files, email…), else a plain download.
async function deliverBackupFile(json, filename) {
  const host = typeof window !== "undefined" ? window.claude : null;
  if (host && typeof host.use === "function") {
    const downloads = await host.use("downloads").catch(() => null);
    if (downloads) {
      try {
        await downloads.save({ filename, data: json });
        return "saved";
      } catch (e) {
        if (e && e.code === "declined") return "cancelled";
        throw e;
      }
    }
  }
  const blob = new Blob([json], { type: "application/json" });
  try {
    const file = new File([blob], filename, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Magical Athlete backup" });
      return "shared";
    }
  } catch (e) {
    if (e && e.name === "AbortError") return "cancelled";
    // fall through to a download
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return "downloaded";
}

// `msg` / `setMsg` live in HistoryTab: a restore reloads the history, which
// briefly replaces this card with "Loading history…", and the message must
// survive that.
function BackupCard({ historyIndex, setHistoryIndex, records, msg, setMsg }) {
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const backUp = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const backup = await buildBackup();
      const date = new Date().toISOString().slice(0, 10);
      const how = await deliverBackupFile(JSON.stringify(backup), `magical-athlete-backup-${date}.json`);
      if (how !== "cancelled") {
        const n = backup.races.length;
        setMsg({
          ok: true,
          text: `Backup of ${n} saved race${n === 1 ? "" : "s"} made. Keep the file somewhere safe, like Files or an email to yourself.`,
        });
      }
    } catch (e) {
      setMsg({ ok: false, text: "Couldn't make the backup. Try again." });
    } finally {
      setBusy(false);
    }
  };

  const restore = async (file) => {
    if (!file || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      let backup;
      try {
        backup = JSON.parse(await file.text());
      } catch (e) {
        throw new Error("not-a-backup");
      }
      const existingSettings = {};
      for (const k of BACKUP_SETTING_KEYS) {
        try {
          existingSettings[k] = await hasKey(k);
        } catch (e) {
          existingSettings[k] = false;
        }
      }
      const known = new Map(records.map((r) => [r.id, r.date]));
      const plan = planRestore(
        backup,
        historyIndex.map((id) => ({ id, date: known.get(id) || "" })),
        existingSettings
      );
      // Races first, the index last: if anything fails part-way, nothing
      // visible has changed.
      for (const r of plan.writes) await saveRace(r);
      await saveHistoryIndex(plan.index);
      for (const [k, v] of Object.entries(plan.settings)) await saveText(k, v);
      plan.deletes.forEach((id) => deleteRace(id).catch(() => {}));
      setHistoryIndex(plan.index);
      const extra = Object.keys(plan.settings).length
        ? " Restored rosters and house rules apply next time the app opens."
        : "";
      setMsg({
        ok: true,
        text: `Added ${plan.added} race${plan.added === 1 ? "" : "s"}${
          plan.alreadyHere ? ` (${plan.alreadyHere} ${plan.alreadyHere === 1 ? "was" : "were"} already here)` : ""
        }.${extra}`,
      });
    } catch (e) {
      setMsg({
        ok: false,
        text:
          e && e.message === "not-a-backup"
            ? "That file isn't a Magical Athlete backup. Nothing was changed."
            : "Couldn't restore. Nothing was changed. Try again.",
      });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Card>
      <SectionTitle icon={Save}>Backup</SectionTitle>
      <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
        Saved games are kept only on this phone. Back them up to a file now and then, and restore it on this or
        another phone. Restoring adds races; it never deletes any.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={backUp}
          disabled={busy}
          className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-bold disabled:opacity-50"
          style={{ background: "var(--purple)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          <Download size={15} /> Back up
        </button>
        <button
          onClick={() => fileRef.current && fileRef.current.click()}
          disabled={busy}
          className="flex items-center justify-center gap-1.5 py-2 rounded-lg text-sm font-bold disabled:opacity-50"
          style={{ background: "var(--paper)", color: "var(--ink)", border: "2.5px solid var(--ink)" }}
        >
          <Upload size={15} /> Restore
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        aria-label="Backup file to restore"
        className="hidden"
        onChange={(e) => restore(e.target.files && e.target.files[0])}
      />
      {msg && (
        <p
          role={msg.ok ? "status" : "alert"}
          className="text-sm font-semibold mt-2"
          style={{ color: msg.ok ? "var(--green)" : "var(--red)" }}
        >
          {msg.text}
        </p>
      )}
    </Card>
  );
}

// --- Race history: filters and per-racer / per-bettor pages ---
const shortDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const money = (n) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}`;

// Pick-one chips. Each button is the 48px tap area; the pill is drawn inside.
function FilterChips({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-x-1" role="group" aria-label="Show races">
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className="flex items-center"
        >
          <span
            className="px-3 rounded-full text-xs font-mono font-semibold flex items-center"
            style={{
              height: 28,
              background: value === id ? "var(--red)" : "var(--paper)",
              color: value === id ? "var(--paper2)" : "var(--ink)",
              border: "1.5px solid var(--ink)",
            }}
          >
            {label}
          </span>
        </button>
      ))}
    </div>
  );
}

function Figure({ label, value, color }) {
  return (
    <div className="rounded-lg px-2 py-2 text-center" style={{ background: "var(--paper)" }}>
      <p className="font-mono text-lg font-bold" style={{ color: color || "var(--ink)" }}>
        {value}
      </p>
      <p className="text-[11px] font-mono uppercase" style={{ color: "var(--muted)" }}>
        {label}
      </p>
    </div>
  );
}

function BackButton({ onBack }) {
  return (
    <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm font-semibold -ml-1 mb-1">
      <ChevronLeft size={18} aria-hidden="true" /> All races
    </button>
  );
}

function RacerPage({ records, name, onBack }) {
  const p = racerProfile(records, name);
  return (
    <Card>
      <BackButton onBack={onBack} />
      <SectionTitle icon={Trophy}>{name}</SectionTitle>
      {p.players.length > 0 && (
        <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
          Raced by {p.players.join(", ")}
        </p>
      )}
      <div className="grid grid-cols-4 gap-2 mb-3">
        <Figure label="Races" value={p.entered} />
        <Figure label="Wins" value={p.wins} color="var(--red)" />
        <Figure label="2nd" value={p.seconds} />
        <Figure label="Win %" value={`${Math.round(p.winRate * 100)}`} />
      </div>
      {p.bestStreak > 1 && (
        <p className="text-sm mb-3">
          Best run: <strong>{p.bestStreak} wins in a row</strong>
        </p>
      )}
      <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
        Race by race
      </p>
      <div className="space-y-1">
        {p.recent.map((r) => (
          <div key={r.id} className="flex items-center justify-between text-sm px-2 py-1.5 rounded" style={{ background: "var(--paper)" }}>
            <span>
              {r.place === 1 ? "🥇 Won" : r.place === 2 ? "🥈 2nd" : "Unplaced"}
              {r.player ? <span style={{ color: "var(--muted)" }}> · {r.player}</span> : null}
            </span>
            <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
              {r.board ? `${BOARD_NAMES[r.board]} · ` : ""}
              {shortDate(r.date)}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function BettorPage({ records, name, onBack }) {
  const p = bettorProfile(records, name);
  return (
    <Card>
      <BackButton onBack={onBack} />
      <SectionTitle icon={Trophy}>{name}</SectionTitle>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <Figure label="Races bet" value={p.races} />
        <Figure label="Staked" value={p.staked.toFixed(2)} />
        <Figure label="Net" value={money(p.net)} color={p.net >= 0 ? "var(--green)" : "var(--red)"} />
      </div>
      {p.best && (
        <p className="text-sm mb-3">
          Biggest win: <strong>{p.best.payout.toFixed(2)}</strong>
          {p.best.winner ? ` when ${p.best.winner} won` : ""}, {shortDate(p.best.date)}
        </p>
      )}
      <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
        Race by race
      </p>
      <div className="space-y-1">
        {p.recent.map((r) => (
          <div key={r.id} className="flex items-center justify-between text-sm px-2 py-1.5 rounded" style={{ background: "var(--paper)" }}>
            <span>
              {r.winner ? `${r.winner} won` : "Race"}
              <span style={{ color: "var(--muted)" }}> · {shortDate(r.date)}</span>
            </span>
            <span className="font-mono text-xs font-semibold" style={{ color: r.net >= 0 ? "var(--green)" : "var(--red)" }}>
              {money(r.net)}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function HistoryTab({ historyIndex, setHistoryIndex, activeSessionId }) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [standingsScope, setStandingsScope] = useState(activeSessionId ? "session" : "all");
  const [backupMsg, setBackupMsg] = useState(null); // { ok, text }, see BackupCard
  // Which races the history shows, and whose page is open ({ kind, name } | null).
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(null);

  useEffect(() => {
    (async () => {
      setLoading(true);
      setRecords(await loadRaces(historyIndex));
      setLoading(false);
    })();
  }, [historyIndex]);

  const deleteRecord = async (id) => {
    const next = historyIndex.filter((x) => x !== id);
    setHistoryIndex(next);
    setRecords((prev) => prev.filter((r) => r.id !== id));
    try {
      await saveHistoryIndex(next);
      await deleteRace(id);
    } catch (e) {
      // best effort
    }
  };

  if (loading) {
    return (
      <Card>
        <p className="text-sm text-center py-6" style={{ color: "var(--muted)" }}>
          Loading history…
        </p>
      </Card>
    );
  }

  const backupCard = (
    <BackupCard
      historyIndex={historyIndex}
      setHistoryIndex={setHistoryIndex}
      records={records}
      msg={backupMsg}
      setMsg={setBackupMsg}
    />
  );

  if (records.length === 0) {
    return (
      <div>
        <Card>
          <p className="text-sm text-center py-6" style={{ color: "var(--muted)" }}>
            No saved races yet. Finish a race and save it to build a history here.
          </p>
        </Card>
        {backupCard}
      </div>
    );
  }

  const scopedRecords =
    standingsScope === "session" && activeSessionId
      ? records.filter((r) => r.sessionId === activeSessionId)
      : records;

  const standings = {};
  scopedRecords.forEach((r) => {
    (r.placements || []).forEach((p) => {
      if (!p.player) return;
      standings[p.player] = (standings[p.player] || 0) + (p.points || 0);
    });
    (r.bonuses || []).forEach((b) => {
      if (!b.player) return;
      standings[b.player] = (standings[b.player] || 0) + (b.points || 0);
    });
  });
  const standingsList = Object.entries(standings).sort((a, b) => b[1] - a[1]);

  const filterOptions = [
    ["all", "All"],
    ...(activeSessionId ? [["session", "This game"]] : []),
    ["mild", BOARD_NAMES.mild],
    ["wild", BOARD_NAMES.wild],
  ];
  const shown = filterRaces(records, filter, activeSessionId);
  const unknownBoards = racesWithoutBoard(records);
  const pickFilter = (id) => {
    setFilter(id);
    setPage(null);
  };

  return (
    <div>
      {standingsList.length > 0 && (
        <Card>
          <div className="flex items-center justify-between mb-1">
            <SectionTitle icon={Trophy}>Standings</SectionTitle>
            {activeSessionId && (
              <div
                className="inline-flex rounded-full p-0.5 gap-0.5"
                style={{ background: "var(--paper)", border: "1.5px solid var(--ink)" }}
              >
                {[
                  ["session", "This game"],
                  ["all", "All-time"],
                ].map(([id, lbl]) => (
                  <button
                    key={id}
                    onClick={() => setStandingsScope(id)}
                    className="px-2.5 py-1 rounded-full text-xs font-mono font-semibold"
                    style={{
                      background: standingsScope === id ? "var(--red)" : "transparent",
                      color: standingsScope === id ? "var(--paper2)" : "var(--muted)",
                    }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
            {standingsScope === "session" && activeSessionId
              ? "Total gold/silver chip points across this game's saved races."
              : "Total gold/silver chip points across every saved race — your running tournament score."}
          </p>
          <div className="space-y-1">
            {standingsList.map(([player, pts], i) => (
              <div
                key={player}
                className="flex items-center justify-between text-sm px-2 py-1.5 rounded"
                style={{ background: i === 0 ? "var(--highlight)" : "var(--paper)" }}
              >
                <span className="font-medium">
                  {i === 0 ? "🥇 " : i === 1 ? "🥈 " : i === 2 ? "🥉 " : ""}
                  {player}
                </span>
                <span className="font-mono font-semibold" style={{ color: "var(--red)" }}>
                  {pts}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Card>
        <SectionTitle icon={Clock}>Race history</SectionTitle>
        <FilterChips options={filterOptions} value={filter} onChange={pickFilter} />
        <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
          {shown.length} race{shown.length === 1 ? "" : "s"}
          {(filter === "mild" || filter === "wild") && unknownBoards > 0
            ? ` · ${unknownBoards} older race${unknownBoards === 1 ? "" : "s"} didn't record the board`
            : ""}
        </p>
      </Card>
      {page && page.kind === "racer" && <RacerPage records={shown} name={page.name} onBack={() => setPage(null)} />}
      {page && page.kind === "bettor" && <BettorPage records={shown} name={page.name} onBack={() => setPage(null)} />}
      {!page && shown.length > 0 && (
        <CareerStatsCard
          records={shown}
          onPickRacer={(name) => setPage({ kind: "racer", name })}
          onPickBettor={(name) => setPage({ kind: "bettor", name })}
        />
      )}
      {!page && shown.length === 0 && (
        <Card>
          <p className="text-sm text-center py-4" style={{ color: "var(--muted)" }}>
            No saved races match this filter.
          </p>
        </Card>
      )}
      {!page && shown.map((r) => (
        <Card key={r.id}>
          <div className="flex items-center justify-between mb-1">
            <span className="font-display font-bold text-base">{r.winner}</span>
            <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
              {r.board ? `${BOARD_NAMES[r.board]} · ` : ""}
              {new Date(r.date).toLocaleDateString()}
            </span>
          </div>
          <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
            {r.finishOrder.join(" → ")}
          </p>
          {(r.placements || []).some((p) => p.player) && (
            <p className="text-xs mb-2 font-mono" style={{ color: "var(--mutedGreen)" }}>
              {r.placements
                .filter((p) => p.player)
                .map((p) => `${p.player} +${p.points}`)
                .join(" · ")}
            </p>
          )}
          {r.results.length > 0 && (
            <div className="space-y-0.5 mb-2">
              {r.results.map((res, i) => (
                <div key={i} className="flex justify-between text-xs font-mono">
                  <span>{res.name}</span>
                  <span style={{ color: res.net >= 0 ? "var(--green)" : "var(--red)" }}>
                    {res.net >= 0 ? "+" : ""}
                    {res.net.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          )}
          <ConfirmButton
            onConfirm={() => deleteRecord(r.id)}
            armedLabel="Tap again to delete this race"
            className="text-xs font-mono px-2 py-1 rounded"
            style={{ color: "var(--red)", background: "transparent" }}
          >
            Delete this race
          </ConfirmButton>
        </Card>
      ))}
      {backupCard}
    </div>
  );
}
