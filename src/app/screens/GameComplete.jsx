import React, { useEffect, useState } from "react";
import { ChevronRight, Trophy } from "lucide-react";
import { computeCareerStats } from "../lib/game.js";
import { Card, Confetti, SectionTitle } from "../ui/layout.jsx";
import { loadRaces } from "../services/storage.js";

export function GameCompleteScreen({ historyIndex, sessionId, onNewGame, onKeepRacing }) {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const loaded = (await loadRaces(historyIndex)).filter((rec) => rec.sessionId === sessionId);
      setRecords(loaded);
      setLoading(false);
    })();
  }, [historyIndex, sessionId]);

  const standings = {};
  records.forEach((r) => {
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
  const topScore = standingsList[0]?.[1];
  const champions = standingsList.filter(([, pts]) => pts === topScore).map(([name]) => name);

  const championText =
    champions.length === 0
      ? null
      : champions.length === 1
      ? `${champions[0]} wins!`
      : champions.length === 2
      ? `${champions[0]} & ${champions[1]} tie — celebrate together!`
      : `${champions.slice(0, -1).join(", ")}, & ${champions[champions.length - 1]} tie — celebrate together!`;

  return (
    <div>
      <Confetti />
      <Card>
        <div className="text-center winner-pop">
          <Trophy size={44} color="var(--yellow)" className="mx-auto mb-2 trophy-glow" />
          <p className="font-mono text-xs uppercase tracking-widest" style={{ color: "var(--red)" }}>
            Game complete
          </p>
          {loading ? (
            <p className="text-sm mt-2" style={{ color: "var(--muted)" }}>
              Tallying the final scores…
            </p>
          ) : championText ? (
            <p className="font-display font-bold text-3xl" style={{ color: "var(--ink)" }}>
              {championText}
            </p>
          ) : (
            <p className="text-sm mt-2" style={{ color: "var(--muted)" }}>
              No scored races were saved this game.
            </p>
          )}
        </div>
      </Card>

      {standingsList.length > 0 && (
        <Card>
          <SectionTitle icon={Trophy}>Final standings</SectionTitle>
          <div className="space-y-1">
            {standingsList.map(([player, pts], i) => {
              // Dense rank by score, not row index, so tied scores share a medal.
              const rank = standingsList.findIndex(([, p]) => p === pts);
              return (
                <div
                  key={player}
                  className="flex items-center justify-between text-sm px-2 py-1.5 rounded"
                  style={{ background: rank === 0 ? "var(--highlight)" : "var(--paper)" }}
                >
                  <span className="font-medium">
                    {rank === 0 ? "🥇 " : rank === 1 ? "🥈 " : rank === 2 ? "🥉 " : ""}
                    {player}
                  </span>
                  <span className="font-mono font-semibold" style={{ color: "var(--red)" }}>
                    {pts}
                  </span>
                </div>
              );
            })}
          </div>
          <p className="text-xs mt-2" style={{ color: "var(--muted)" }}>
            {records.length} of 4 races from this game were saved to history.
          </p>
        </Card>
      )}

      <Card>
        <button
          onClick={onNewGame}
          className="w-full py-3 rounded-lg text-sm font-bold mb-2"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          Start a new game
        </button>
        <button
          onClick={onKeepRacing}
          className="w-full py-2.5 rounded-lg text-sm font-medium"
          style={{ background: "var(--paper)", color: "var(--ink)", border: "1.5px solid var(--ink)" }}
        >
          Keep racing casually (no more race counter)
        </button>
      </Card>
    </div>
  );
}

// A name and its figure. With onPick it's a button (a full 48px row) that
// opens that name's page; without, plain text as before.
function StatRow({ label, onPick, children }) {
  if (!onPick) {
    return (
      <div className="flex items-center justify-between text-sm">
        <span>{label}</span>
        {children}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`${label}: open their history`}
      className="w-full flex items-center justify-between text-sm text-left rounded px-1 -mx-1"
    >
      <span className="underline decoration-dotted underline-offset-4">{label}</span>
      <span className="flex items-center gap-1">
        {children}
        <ChevronRight size={14} color="var(--muted)" aria-hidden="true" />
      </span>
    </button>
  );
}

// onPickRacer / onPickBettor (optional): tapping a name opens their page.
export function CareerStatsCard({ records, onPickRacer, onPickBettor }) {
  const [expanded, setExpanded] = useState(false);
  const stats = computeCareerStats(records);
  const topRacers = stats.racerList.filter((r) => r.entered >= 1).slice(0, 5);
  const topBettors = stats.bettorList.slice(0, 5);

  return (
    <Card>
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between"
      >
        <SectionTitle icon={Trophy}>Career stats</SectionTitle>
        <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
          {expanded ? "▲" : "▼"} {stats.totalRaces} races
        </span>
      </button>
      {expanded && (
        <div className="mt-2 space-y-4">
          {stats.longestStreak && stats.longestStreak.length > 1 && (
            <div>
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
                Longest win streak
              </p>
              <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
                {stats.longestStreak.name} — {stats.longestStreak.length} races in a row
              </p>
            </div>
          )}

          {stats.biggestPayout && (
            <div>
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
                Biggest single payout
              </p>
              <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>
                {stats.biggestPayout.name} won {stats.biggestPayout.payout.toFixed(2)} on{" "}
                {new Date(stats.biggestPayout.date).toLocaleDateString()}
              </p>
            </div>
          )}

          {topRacers.length > 0 && (
            <div>
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
                Racer win rates
              </p>
              <div className="space-y-1">
                {topRacers.map((r) => (
                  <StatRow key={r.name} onPick={onPickRacer && (() => onPickRacer(r.name))} label={r.name}>
                    <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                      {r.wins}/{r.entered} · {Math.round(r.winRate * 100)}%
                    </span>
                  </StatRow>
                ))}
              </div>
            </div>
          )}

          {topBettors.length > 0 && (
            <div>
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
                All-time bettor leaderboard
              </p>
              <div className="space-y-1">
                {topBettors.map((b) => (
                  <StatRow key={b.name} onPick={onPickBettor && (() => onPickBettor(b.name))} label={b.name}>
                    <span
                      className="font-mono text-xs font-semibold"
                      style={{ color: b.net >= 0 ? "var(--green)" : "var(--red)" }}
                    >
                      {b.net >= 0 ? "+" : ""}
                      {b.net.toFixed(2)}
                    </span>
                  </StatRow>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
