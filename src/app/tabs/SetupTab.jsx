import React, { useEffect, useState } from "react";
import { Dices, Flag, Play, Plus, Users, X } from "lucide-react";
import { rollSingleDie } from "../lib/game.js";
import { PALETTE } from "../lib/racers.js";
import { STANDARD_TRACK_LENGTH } from "../lib/tracks.js";
import { OnboardingBanner } from "../ui/chrome.jsx";
import { Card, SectionTitle } from "../ui/layout.jsx";
import { RacerNameField, normName } from "../ui/RacerPicker.jsx";

// Between-races turn order, per the rulebook — the rule differs by variant:
// standard & 3-player-double use board position ("farthest behind racer
// goes first"); 2-player uses points ("lower points goes first, tied ->
// roll off"). Only the single starting player is rule-mandated — after that,
// play continues in normal seating order, which the app doesn't know.
function TurnOrderCard({ draftVariantId, lastRaceOrder, lastRacePoints }) {
  const [tieRolls, setTieRolls] = useState({});

  // Reset any in-progress roll-off whenever a new race's points come in.
  useEffect(() => {
    setTieRolls({});
  }, [lastRacePoints]);

  if (draftVariantId === "two_player" && lastRacePoints && lastRacePoints.length === 2) {
    const [a, b] = lastRacePoints;
    if (a.points !== b.points) {
      return (
        <Card>
          <SectionTitle icon={Flag}>Turn order</SectionTitle>
          <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
            {a.player} goes first — {a.points} points last race vs {b.player}'s {b.points}.
          </p>
        </Card>
      );
    }
    // Tied on points — roll off, per the rulebook.
    const rollA = tieRolls[a.player];
    const rollB = tieRolls[b.player];
    const bothRolled = rollA != null && rollB != null;
    const rollTied = bothRolled && rollA === rollB;
    const winnerPlayer = bothRolled && !rollTied ? (rollA > rollB ? a.player : b.player) : null;
    return (
      <Card>
        <SectionTitle icon={Flag}>Turn order — tied, roll off!</SectionTitle>
        <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
          Both scored {a.points} points last race. Roll to see who goes first.
        </p>
        <div className="flex gap-1.5 mb-2">
          {[a.player, b.player].map((p) => (
            <button
              key={p}
              onClick={() => setTieRolls((prev) => ({ ...prev, [p]: rollSingleDie() }))}
              className="flex-1 py-2.5 rounded-lg text-sm font-bold border-2"
              style={{ background: "var(--paper)", borderColor: "var(--ink)", color: "var(--ink)" }}
            >
              {p}
              {tieRolls[p] != null ? `: 🎲 ${tieRolls[p]}` : ": Roll"}
            </button>
          ))}
        </div>
        {rollTied && (
          <p className="text-xs font-medium" style={{ color: "var(--red)" }}>
            Tied again — roll again!
          </p>
        )}
        {winnerPlayer && (
          <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
            {winnerPlayer} goes first!
          </p>
        )}
      </Card>
    );
  }

  if (
    (draftVariantId === "standard" || draftVariantId === "three_double") &&
    lastRaceOrder &&
    lastRaceOrder.length > 0
  ) {
    const first = lastRaceOrder[0];
    return (
      <Card>
        <SectionTitle icon={Flag}>Turn order</SectionTitle>
        <p className="text-sm font-medium mb-1" style={{ color: "var(--ink)" }}>
          {first.player ? `${first.player} goes first` : `${first.name} goes first`} — their racer
          ({first.name}) was farthest behind last race.
        </p>
        <p className="text-xs" style={{ color: "var(--muted)" }}>
          After that, continue in your normal seating order. Full last-race order, for reference:{" "}
          {lastRaceOrder.map((r) => (r.player ? `${r.name} (${r.player})` : r.name)).join(" → ")}
        </p>
      </Card>
    );
  }

  return null;
}

// Read-only overview of every drafted player's racers: spent in earlier races,
// fielded for this one, and still saved for later. Racers are drafted in plain
// sight, so this mirrors what's already on the table — it just saves everyone
// from remembering who still holds what across four races.
function HoldingsCard({ draftPlayers, usedRacers, draftedTeams, racers }) {
  if (!draftPlayers || draftPlayers.length === 0) return null;
  const rows = draftPlayers.map((p) => {
    const used = (usedRacers && usedRacers[p]) || [];
    const now = racers.filter((r) => r.player === p && r.name.trim()).map((r) => r.name);
    const bench = (draftedTeams && draftedTeams.find((t) => t.player === p)?.racers) || [];
    return { player: p, used, now, bench };
  });
  if (rows.every((r) => r.used.length + r.now.length + r.bench.length === 0)) return null;

  const pill = {
    spent: {
      background: "transparent",
      color: "var(--muted)",
      border: "1.5px solid var(--muted)",
      textDecoration: "line-through",
      opacity: 0.8,
    },
    now: { background: "var(--yellow)", color: "var(--ink)", border: "2px solid var(--ink)", fontWeight: 700 },
    saved: { background: "var(--paper2)", color: "var(--ink)", border: "1.5px solid var(--ink)" },
  };

  return (
    <Card>
      <SectionTitle icon={Users}>Who's holding what</SectionTitle>
      <div className="flex flex-wrap gap-1.5 mb-2" aria-hidden="true">
        <span className="px-2 py-0.5 rounded-full text-xs font-mono" style={pill.spent}>spent</span>
        <span className="px-2 py-0.5 rounded-full text-xs font-mono" style={pill.now}>this race</span>
        <span className="px-2 py-0.5 rounded-full text-xs font-mono" style={pill.saved}>saved</span>
      </div>
      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.player} className="rounded-lg p-2" style={{ background: "var(--paper)" }}>
            <div className="flex items-center justify-between mb-1">
              <p className="font-display font-bold text-sm">{row.player}</p>
              <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                {row.bench.length} saved
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {row.used.map((u) => (
                <span
                  key={`${u.race}-${u.name}`}
                  className="px-2.5 py-1 rounded-full text-xs"
                  style={pill.spent}
                  title={`Raced in race ${u.race}`}
                >
                  {u.name} <span className="font-mono" style={{ fontSize: 10 }}>R{u.race}</span>
                </span>
              ))}
              {row.now.map((n) => (
                <span key={`now-${n}`} className="px-2.5 py-1 rounded-full text-xs" style={pill.now}>
                  {n}
                </span>
              ))}
              {row.now.length === 0 && row.bench.length > 0 && (
                <span
                  className="px-2.5 py-1 rounded-full text-xs font-mono"
                  style={{ border: "1.5px dashed var(--muted)", color: "var(--muted)" }}
                >
                  field one from the benches
                </span>
              )}
              {row.bench.map((n) => (
                <span key={`bench-${n}`} className="px-2.5 py-1 rounded-full text-xs" style={pill.saved}>
                  {n}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function SetupTab({
  racers,
  addRacer,
  updateRacer,
  removeRacer,
  trackLength,
  trackName = "mild",
  setTrackName = () => {},
  updateHouseRule = () => {},
  status,
  startRace,
  validCount,
  onStartDraft,
  draftedTeams,
  fieldDraftedRacer,
  gameSession,
  draftVariantId,
  lastRaceOrder,
  lastRacePoints,
  draftPlayers,
  usedRacers,
  onboardingSeen = {},
  dismissOnboarding = () => {},
}) {
  const locked = status !== "setup";
  const [expanded, setExpanded] = useState({});
  const toggleExpanded = (id) => setExpanded((e) => ({ ...e, [id]: !e[id] }));
  return (
    <div>
      {!locked && gameSession && (
        <Card>
          <SectionTitle icon={Flag}>
            Race {gameSession.raceNumber} of {gameSession.totalRaces}
          </SectionTitle>
        </Card>
      )}
      {!locked && (
        <TurnOrderCard
          draftVariantId={draftVariantId}
          lastRaceOrder={lastRaceOrder}
          lastRacePoints={lastRacePoints}
        />
      )}
      {!locked && draftedTeams && draftedTeams.length > 0 && (
        <Card>
          <SectionTitle icon={Users}>Drafted benches</SectionTitle>
          <OnboardingBanner id="fieldingTip" seen={onboardingSeen} dismiss={dismissOnboarding}>
            Strategy tip: a racer you field is spent for the rest of the game, so some players hold
            their strongest back for later races. Check "Who's holding what" below — your rivals may
            be doing the same.
          </OnboardingBanner>
          <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
            Field each player's next racer for this race. Their current racer swaps back to the bench.
          </p>
          <div className="space-y-2">
            {draftedTeams.map((t) => (
              <div key={t.player} className="rounded-lg p-2" style={{ background: "var(--paper)" }}>
                <p className="font-display font-bold text-sm mb-1">{t.player}</p>
                <div className="flex flex-wrap gap-1.5">
                  {t.racers.map((name) => (
                    <button
                      key={name}
                      onClick={() => fieldDraftedRacer(t.player, name)}
                      className="px-2.5 py-1.5 rounded-full text-xs font-medium border"
                      style={{ background: "var(--paper2)", borderColor: "var(--ink)", color: "var(--ink)" }}
                    >
                      Field {name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
      {!locked && (
        <HoldingsCard
          draftPlayers={draftPlayers}
          usedRacers={usedRacers}
          draftedTeams={draftedTeams}
          racers={racers}
        />
      )}
      {!locked && (
        <Card>
          <SectionTitle icon={Dices}>Draft teams</SectionTitle>
          <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
            Run the official pre-game draft — roll off for order, then snake-pick racers from the
            face-up line. The app fills in your roster when you're done.
          </p>
          <button
            onClick={onStartDraft}
            className="w-full py-2.5 rounded-lg text-sm font-bold"
            style={{ background: "var(--purple)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
          >
            Run a draft
          </button>
        </Card>
      )}
      <Card>
        <SectionTitle icon={Flag}>Track</SectionTitle>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Track">
          {[
            ["mild", "Mild Mile", "Plain track"],
            ["wild", "Wild Wilds", "Star, arrow & trip"],
          ].map(([id, label, sub]) => {
            const on = trackName === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={locked}
                onClick={() => {
                  setTrackName(id);
                  updateHouseRule("bronzeEnabled", id === "wild");
                }}
                className="rounded-lg px-3 py-2 text-left"
                style={{
                  background: on ? "var(--red)" : "var(--paper2)",
                  color: on ? "var(--paper2)" : "var(--ink)",
                  border: "2.5px solid var(--ink)",
                  opacity: locked && !on ? 0.5 : 1,
                }}
              >
                <span className="block text-sm font-bold">{label}</span>
                <span className="block font-mono text-xs">{STANDARD_TRACK_LENGTH} spaces · {sub}</span>
              </button>
            );
          })}
        </div>
        {gameSession && gameSession.raceNumber > 1 && (
          <p className="text-xs mt-2" style={{ color: "var(--muted)" }}>
            Board flipped after the last race — Race {gameSession.raceNumber} is on{" "}
            {trackName === "wild" ? "Wild Wilds" : "Mild Mile"}.
          </p>
        )}
      </Card>

      <Card>
        <SectionTitle icon={Users}>Racers</SectionTitle>
        <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
          Type a few letters and tap the match from the official 36 — or enter your own for a
          custom or expansion racer.
        </p>
        <div className="space-y-3">
          {racers.map((r, i) => (
            <div key={r.id} className="rounded-lg p-2" style={{ background: "var(--paper)" }}>
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div>
                    <span className="block font-mono text-[11px] mb-0.5" style={{ color: "var(--muted)" }}>
                      PLAYER (optional)
                    </span>
                    <input
                      value={r.player}
                      disabled={locked}
                      onChange={(e) => updateRacer(r.id, { player: e.target.value })}
                      placeholder="Who is racing?"
                      aria-label={`Racer ${i + 1} player`}
                      autoComplete="off"
                      className="w-full px-2 py-1.5 rounded border"
                      style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
                    />
                  </div>
                  <div>
                    <span className="block font-mono text-[11px] mb-0.5" style={{ color: "var(--muted)" }}>
                      RACER
                    </span>
                    <RacerNameField
                      value={r.name}
                      disabled={locked}
                      onChange={(v) => updateRacer(r.id, { name: v })}
                      exclude={new Set(racers.filter((o) => o.id !== r.id && o.name.trim()).map((o) => normName(o.name)))}
                      placeholder={`Racer ${i + 1} name`}
                      ariaLabel={`Racer ${i + 1} name`}
                      enterKeyHint="done"
                      className="w-full px-2 py-1.5 rounded border font-medium"
                      style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
                    />
                  </div>
                </div>
                {!locked && racers.length > 2 && (
                  <button
                    onClick={() => removeRacer(r.id)}
                    className="shrink-0 flex items-center justify-center"
                    aria-label={`Remove ${r.name || "racer"}`}
                  >
                    <X size={18} color="var(--red)" />
                  </button>
                )}
              </div>
              {/* Colour swatches: each button is a 48px hit area around a 26px dot.
                  A colour already worn by another racer is dimmed and can't be picked. */}
              <div className="flex flex-wrap items-center mt-1 mb-1">
                {PALETTE.map((c) => {
                  const takenBy = racers.find((o) => o.id !== r.id && o.color === c);
                  return (
                    <button
                      key={c}
                      type="button"
                      disabled={locked || !!takenBy}
                      onClick={() => !locked && !takenBy && updateRacer(r.id, { color: c })}
                      className="flex items-center justify-center"
                      aria-label={
                        takenBy
                          ? `Colour already used by ${takenBy.name || "another racer"}`
                          : `Set ${r.name || "racer"}'s color`
                      }
                      aria-pressed={r.color === c}
                      style={{ background: "transparent", opacity: takenBy ? 0.45 : 1 }}
                    >
                      <span
                        className="flex items-center justify-center rounded-full"
                        style={{
                          width: 26,
                          height: 26,
                          background: c,
                          border: "3px solid",
                          borderColor: r.color === c ? "var(--ink)" : "transparent",
                          color: "var(--ink)",
                          fontSize: 14,
                          fontWeight: 700,
                          lineHeight: 1,
                        }}
                      >
                        {takenBy ? "✕" : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                onClick={() => toggleExpanded(r.id)}
                className="text-xs font-mono px-1 py-1"
                style={{ color: "var(--muted)" }}
              >
                {expanded[r.id] ? "▲ hide notes" : "▼ add ability notes"}
              </button>
              {expanded[r.id] && (
                <input
                  value={r.notes}
                  disabled={locked}
                  onChange={(e) => updateRacer(r.id, { notes: e.target.value })}
                  placeholder="ability notes (optional)"
                  className="w-full mt-1.5 px-2 py-1 rounded border"
                  style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
                />
              )}
            </div>
          ))}
        </div>
        {!locked && (
          <button
            onClick={addRacer}
            className="mt-3 flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-lg"
            style={{ background: "var(--green)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
          >
            <Plus size={14} /> Add racer
          </button>
        )}
      </Card>

      {status === "setup" && (
        <div className="sticky ma-above-tabbar z-20 pt-1">
          <button
            onClick={startRace}
            disabled={validCount < 2}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg font-display font-bold text-base disabled:opacity-40 shadow-lg"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
          >
            <Play size={18} /> Lock roster &amp; start race
          </button>
        </div>
      )}
      {validCount < 2 && status === "setup" && (
        <p className="text-center text-xs mt-2" style={{ color: "var(--onBg)" }}>
          Add at least two named racers to start.
        </p>
      )}
    </div>
  );
}
