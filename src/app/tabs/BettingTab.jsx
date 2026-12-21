import React, { useEffect, useRef, useState } from "react";
import { Clock, Coins, Plus, RotateCcw, Save, Trophy, Users, X } from "lucide-react";
import { parseStake, placeOddsFor } from "../lib/game.js";
import { MAX_BET } from "../lib/spectator.js";
import { OnboardingBanner } from "../ui/chrome.jsx";
import { JoinShare } from "../ui/common.jsx";
import { Card, Confetti, ConfirmButton, SectionTitle } from "../ui/layout.jsx";

// Reconstructs the race from the turn log, move by move, and animates it —
// a free payoff for data the app was already tracking. turnLog is
// newest-first (how it's displayed elsewhere), so it's reversed here for
// chronological playback. Already-undone moves aren't in the log at all, so
// replaying it exactly reproduces the real final positions.
const REPLAY_ROW_H = 28;

function ReplayView({ racers, turnLog, trackLength }) {
  const chronological = [...turnLog].reverse();
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    if (!playing) return;
    if (step >= chronological.length) {
      setPlaying(false);
      return;
    }
    timerRef.current = setTimeout(() => setStep((s) => s + 1), 550);
    return () => clearTimeout(timerRef.current);
  }, [playing, step, chronological.length]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const play = () => {
    if (step >= chronological.length) setStep(0);
    setPlaying(true);
  };
  const pause = () => setPlaying(false);
  const restart = () => {
    setStep(0);
    setPlaying(true);
  };

  const positions = {};
  racers.forEach((r) => {
    positions[r.name] = 0;
  });
  for (let i = 0; i < step; i++) {
    const move = chronological[i];
    const prev = positions[move.racerName] || 0;
    positions[move.racerName] = Math.max(0, Math.min(trackLength, prev + move.delta));
  }

  if (chronological.length === 0) {
    return (
      <Card>
        <SectionTitle icon={Clock}>Instant replay</SectionTitle>
        <p className="text-sm text-center py-4" style={{ color: "var(--muted)" }}>
          No moves were logged for this race.
        </p>
      </Card>
    );
  }

  const currentMove = step > 0 ? chronological[step - 1] : null;
  const sorted = [...racers].sort((a, b) => (positions[b.name] || 0) - (positions[a.name] || 0));
  const done = step >= chronological.length;

  return (
    <Card>
      <SectionTitle icon={Clock}>Instant replay</SectionTitle>
      {/* Rows keep a fixed DOM order and slide to their rank, so an overtake
          is a smooth swap instead of the rows jumping. */}
      <div className="mb-3 relative" style={{ height: racers.length * REPLAY_ROW_H }}>
        {racers.map((r) => {
          const pos = positions[r.name] || 0;
          const rank = sorted.indexOf(r);
          return (
            <div
              key={r.id}
              className="absolute left-0 right-0 flex items-center gap-2 text-sm"
              style={{
                height: REPLAY_ROW_H,
                transform: `translateY(${rank * REPLAY_ROW_H}px)`,
                transition: "transform 450ms cubic-bezier(0.34, 1.2, 0.5, 1)",
                zIndex: currentMove && currentMove.racerName === r.name ? 1 : 0,
              }}
            >
              <span
                className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                style={{ background: r.color }}
              />
              <span className="w-20 truncate shrink-0">{r.name}</span>
              <div
                className="relative h-2 rounded-full flex-1 overflow-hidden"
                style={{ background: "var(--highlight)" }}
              >
                <div
                  className="absolute top-0 left-0 h-full rounded-full"
                  style={{
                    width: `${(pos / trackLength) * 100}%`,
                    background: r.color,
                    transition: "width 450ms cubic-bezier(0.4, 0, 0.2, 1)",
                  }}
                />
              </div>
              <span
                className="font-mono text-xs w-12 text-right shrink-0"
                style={{ color: "var(--muted)" }}
              >
                {pos}/{trackLength}
              </span>
            </div>
          );
        })}
      </div>

      <div className="text-center mb-2" style={{ minHeight: 20 }}>
        {currentMove && (
          <p className="font-mono text-sm font-medium" style={{ color: "var(--ink)" }}>
            {currentMove.racerName} {currentMove.delta >= 0 ? "+" : ""}
            {currentMove.delta}
          </p>
        )}
      </div>

      <div className="flex gap-2 mb-1.5">
        {playing ? (
          <button
            onClick={pause}
            className="flex-1 py-2 rounded-lg text-sm font-bold"
            style={{ background: "var(--paper)", color: "var(--ink)", border: "2px solid var(--ink)" }}
          >
            Pause
          </button>
        ) : (
          <button
            onClick={play}
            className="flex-1 py-2 rounded-lg text-sm font-bold"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "2px solid var(--ink)" }}
          >
            {done ? "▶ Replay again" : step === 0 ? "▶ Play" : "▶ Resume"}
          </button>
        )}
        <button
          onClick={restart}
          className="px-4 py-2 rounded-lg text-sm font-medium"
          style={{ background: "var(--paper)", color: "var(--ink)", border: "2px solid var(--ink)" }}
          aria-label="Restart replay"
        >
          <RotateCcw size={15} />
        </button>
      </div>
      <p className="text-center font-mono text-xs" style={{ color: "var(--muted)" }}>
        Move {step} of {chronological.length}
      </p>
    </Card>
  );
}

export function BettingTab(props) {
  const {
    status,
    bettors,
    newBettorName,
    setNewBettorName,
    addBettor,
    removeBettor,
    racers,
    betBettor,
    setBetBettor,
    betRacer,
    setBetRacer,
    betAmount,
    setBetAmount,
    betType,
    setBetType,
    placeBet,
    bets,
    removeBet,
    totalPool,
    winner,
    runnerUp,
    results,
    winnerOdds,
    odds,
    rollOdds,
    oddsLocked,
    saveToHistory,
    savedThisRace,
    savingResult,
    saveError,
    newRaceKeepPeople,
    goldPoints,
    setGoldPoints,
    silverPoints,
    setSilverPoints,
    specEnabled,
    sessionPin,
    enableSpectatorBetting,
    disableSpectatorBetting,
    specBusy,
    specError,
    gameSession,
    bronzePoints,
    setBronzePoints,
    bankrolls,
    turnLog,
    trackLength,
    onboardingSeen,
    dismissOnboarding,
    houseRules,
  } = props;

  const [showReplay, setShowReplay] = useState(false);

  const bettingOn = houseRules ? houseRules.bettingEnabled !== false : true;
  const bronzeOn = houseRules ? houseRules.bronzeEnabled !== false : true;
  const bettingOpen = status === "setup";
  // On the last race of a tracked game, advancing ends the game rather than
  // starting another race — label it accordingly.
  const isFinalRace = !!gameSession && gameSession.raceNumber >= gameSession.totalRaces;
  // Distinct player labels in this race, for bronze chip attribution.
  const racePlayers = [...new Set(racers.map((r) => r.player).filter((p) => p && p.trim()))];

  if (status === "finished") {
    return (
      <div>
        <Confetti />
        <Card>
          <div className="text-center winner-pop">
            <Trophy size={36} color="var(--yellow)" className="mx-auto mb-2 trophy-glow" />
            <p className="font-mono text-xs uppercase tracking-widest" style={{ color: "var(--red)" }}>
              Winner
            </p>
            <p className="font-display font-bold text-3xl" style={{ color: "var(--ink)" }}>
              {winner ? winner.name : "—"}
            </p>
            {winner?.player && (
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                racing for {winner.player}
              </p>
            )}
            {runnerUp && (
              <p className="text-xs mt-1" style={{ color: "var(--muted)" }}>
                2nd: {runnerUp.name}
                {runnerUp.player ? ` (${runnerUp.player})` : ""}
              </p>
            )}
            {(bettingOn || results.length > 0) && (
              <p className="font-mono text-xs mt-1" style={{ color: "var(--mutedGreen)" }}>
                Winning odds were ×{winnerOdds ? winnerOdds.toFixed(2) : "0.00"} · {totalPool.toFixed(2)} total staked
              </p>
            )}
            <button
              onClick={() => setShowReplay((v) => !v)}
              className="mt-3 px-4 py-2 rounded-full text-sm font-medium"
              style={{ background: "var(--paper)", color: "var(--ink)", border: "2px solid var(--ink)" }}
            >
              {showReplay ? "Hide replay" : "▶ Watch instant replay"}
            </button>
          </div>
        </Card>

        {showReplay && <ReplayView racers={racers} turnLog={turnLog} trackLength={trackLength} />}

        <OnboardingBanner id="chips" seen={onboardingSeen} dismiss={dismissOnboarding}>
          Gold and silver are the real point values printed on your chips. Bronze is only for the
          Wild Wilds track's star spaces — leave it blank if you're not using that side.
        </OnboardingBanner>

        <Card>
          <SectionTitle icon={Trophy}>Chips awarded</SectionTitle>
          <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
            Enter the point value on the gold and silver chips you actually drew, so standings can
            track them across races.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-mono uppercase" style={{ color: "var(--red)" }}>
                Gold (1st)
              </label>
              <input
                type="number"
                min="0"
                value={goldPoints}
                onChange={(e) => setGoldPoints(e.target.value)}
                placeholder="points"
                className="w-full mt-0.5 px-2 py-1.5 rounded border"
                style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
              />
            </div>
            <div>
              <label className="text-xs font-mono uppercase" style={{ color: "var(--muted)" }}>
                Silver (2nd)
              </label>
              <input
                type="number"
                min="0"
                value={silverPoints}
                onChange={(e) => setSilverPoints(e.target.value)}
                placeholder="points"
                className="w-full mt-0.5 px-2 py-1.5 rounded border"
                style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
              />
            </div>
          </div>
          {bronzeOn && racePlayers.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "#9B6B4A" }}>
                Bronze chips (star spaces)
              </p>
              <p className="text-xs mb-1.5" style={{ color: "var(--muted)" }}>
                Any bonus points picked up mid-race on the Wild Wilds track. Leave blank if none.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {racePlayers.map((p) => (
                  <div key={p}>
                    <label className="text-xs" style={{ color: "var(--ink)" }}>
                      {p}
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={bronzePoints[p] ?? ""}
                      onChange={(e) =>
                        setBronzePoints((prev) => ({ ...prev, [p]: e.target.value }))
                      }
                      placeholder="0"
                      className="w-full mt-0.5 px-2 py-1.5 rounded border"
                      style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>

        {(bettingOn || results.length > 0) && (
        <Card>
          <SectionTitle icon={Coins}>Payouts</SectionTitle>
          {results.length === 0 && (
            <p className="text-sm" style={{ color: "var(--muted)" }}>
              No bets were placed on this race.
            </p>
          )}
          <div className="space-y-1.5">
            {results.map((r) => (
              <div
                key={r.name}
                className="flex items-center justify-between text-sm px-2 py-1.5 rounded"
                style={{ background: "var(--paper)" }}
              >
                <span className="font-medium">{r.name}</span>
                <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                  staked {r.staked.toFixed(2)}
                </span>
                <span
                  className="font-mono text-sm font-semibold"
                  style={{ color: r.net >= 0 ? "var(--green)" : "var(--red)" }}
                >
                  {r.net >= 0 ? "+" : ""}
                  {r.net.toFixed(2)}
                </span>
              </div>
            ))}
          </div>
          {Object.keys(bankrolls || {}).length > 0 && (
            <div className="mt-3 pt-2" style={{ borderTop: "1.5px solid var(--ink)" }}>
              <p className="text-xs font-mono uppercase mb-1" style={{ color: "var(--muted)" }}>
                Running bankrolls{savedThisRace ? "" : " (updates when the result is saved)"}
              </p>
              <div className="space-y-0.5">
                {Object.entries(bankrolls)
                  .sort((a, b) => b[1] - a[1])
                  .map(([name, total]) => (
                    <div key={name} className="flex justify-between text-xs font-mono">
                      <span>{name}</span>
                      <span style={{ color: total >= 0 ? "var(--green)" : "var(--red)" }}>
                        {total >= 0 ? "+" : ""}
                        {total.toFixed(2)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </Card>
        )}

        {saveError && (
          <p className="text-xs font-mono text-center mb-2" style={{ color: "var(--red)" }}>
            {saveError}
          </p>
        )}
        <div className="flex gap-2">
          <button
            onClick={saveToHistory}
            disabled={savedThisRace || savingResult}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg font-medium text-sm disabled:opacity-50"
            style={{ background: "var(--green)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
          >
            <Save size={15} />{" "}
            {savedThisRace ? "Saved to history" : savingResult ? "Saving…" : "Save result"}
          </button>
          {savedThisRace ? (
            <button
              onClick={newRaceKeepPeople}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg font-medium text-sm"
              style={{ background: "var(--yellow)", color: "var(--ink)", border: "2.5px solid var(--ink)" }}
            >
              {isFinalRace ? (
                <>
                  <Trophy size={15} /> Finish game
                </>
              ) : (
                <>
                  <RotateCcw size={15} /> New race
                </>
              )}
            </button>
          ) : (
            <ConfirmButton
              onConfirm={newRaceKeepPeople}
              armedLabel="Tap again to discard"
              className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg font-medium text-sm"
              style={{ background: "var(--yellow)", color: "var(--ink)", border: "2.5px solid var(--ink)" }}
            >
              {isFinalRace ? (
                <>
                  <Trophy size={15} /> Finish game
                </>
              ) : (
                <>
                  <RotateCcw size={15} /> New race
                </>
              )}
            </ConfirmButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      {!bettingOn ? (
        <Card>
          <SectionTitle icon={Coins}>Betting is off</SectionTitle>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            This table has betting turned off (⚙ House rules). Chip scoring still works as
            normal — you'll see the results screen once the race finishes.
          </p>
        </Card>
      ) : (
      <>
      <OnboardingBanner id="betting" seen={onboardingSeen} dismiss={dismissOnboarding}>
        Betting is an app-only feature, not in the physical rulebook. Post odds below, then anyone
        can bet — payouts settle automatically when the race ends.
      </OnboardingBanner>

      {bettingOpen && (
        <>
          <OnboardingBanner id="spectatorBetting" seen={onboardingSeen} dismiss={dismissOnboarding}>
            Spectators can open this same page on their own phone and enter a code — you don't
            need to pass your device around the table.
          </OnboardingBanner>
          <Card>
            <SectionTitle icon={Coins}>Bet from your own phone</SectionTitle>
            {!specEnabled ? (
              <>
                <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
                  Turn this on and spectators can join with a 4-digit code and place bets from
                their own device instead of passing yours around.
              </p>
              <button
                onClick={enableSpectatorBetting}
                disabled={specBusy}
                className="w-full py-2.5 rounded-lg text-sm font-bold"
                style={{
                  background: "var(--purple)",
                  color: "var(--paper2)",
                  border: "2.5px solid var(--ink)",
                  opacity: specBusy ? 0.6 : 1,
                }}
              >
                {specBusy ? "Starting…" : "📡 Enable spectator betting"}
              </button>
              {specError && (
                <p role="alert" className="text-xs mt-2" style={{ color: "var(--red)" }}>
                  {specError}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-xs mb-1" style={{ color: "var(--muted)" }}>
                Have spectators open this same page, tap "Join with a code," and enter — or send
                them the link below and the code fills in for them:
              </p>
              <JoinShare pin={sessionPin} />
              <button
                onClick={disableSpectatorBetting}
                className="w-full py-2 rounded-lg text-xs font-medium"
                style={{ background: "var(--paper)", color: "var(--muted)", border: "1.5px solid var(--ink)" }}
              >
                Stop hosting spectator betting
              </button>
            </>
          )}
        </Card>
        </>
      )}
      <Card>
        <SectionTitle icon={Users}>Spectators</SectionTitle>
        <p className="text-xs mb-2" style={{ color: "var(--muted)" }}>
          Anyone can bet on a racer, whether or not they're playing.
        </p>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {bettors.map((b) => {
            const bal = bankrolls?.[b.name];
            return (
              <span
                key={b.id}
                className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium"
                style={{ background: "var(--highlight)" }}
              >
                {b.name}
                {bal != null && bal !== 0 && (
                  <span
                    className="font-mono"
                    style={{ color: bal >= 0 ? "var(--green)" : "var(--red)" }}
                  >
                    {bal >= 0 ? "+" : ""}
                    {bal.toFixed(0)}
                  </span>
                )}
                <button onClick={() => removeBettor(b.id)} aria-label={`Remove ${b.name}`}>
                  <X size={11} />
                </button>
              </span>
            );
          })}
        </div>
        {bettingOpen && (
          <div className="flex gap-2">
            <input
              value={newBettorName}
              onChange={(e) => setNewBettorName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addBettor()}
              placeholder="Spectator name"
              maxLength={40}
              className="flex-1 px-2 py-1.5 rounded border"
              style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
            />
            <button
              onClick={addBettor}
              className="px-3 py-1.5 rounded-lg text-sm font-medium"
              style={{ background: "var(--green)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
            >
              <Plus size={14} />
            </button>
          </div>
        )}
      </Card>

      <Card>
        <SectionTitle icon={Coins}>Odds board</SectionTitle>
        {racers.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Add racers first.
          </p>
        ) : (
          <React.Fragment>
            <div className="flex items-center justify-between px-2 mb-1">
              <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                Racer
              </span>
              <div className="flex gap-3">
                <span className="font-mono text-xs w-14 text-right" style={{ color: "var(--muted)" }}>
                  Win
                </span>
                <span className="font-mono text-xs w-14 text-right" style={{ color: "var(--muted)" }}>
                  Place
                </span>
              </div>
            </div>
            <div className="space-y-1.5">
              {racers.map((r) => {
                const racerOdds = odds[r.id];
                return (
                  <div
                    key={r.id}
                    className="flex items-center justify-between text-sm px-2 py-1.5 rounded"
                    style={{ background: "var(--paper)" }}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                        style={{ background: r.color }}
                      />
                      <span className="truncate">{r.name}</span>
                    </span>
                    <div className="flex gap-3 shrink-0">
                      <span
                        className="font-mono text-sm font-semibold w-14 text-right"
                        style={{ color: "var(--red)" }}
                      >
                        {racerOdds ? `×${racerOdds.toFixed(2)}` : "—"}
                      </span>
                      <span
                        className="font-mono text-sm w-14 text-right"
                        style={{ color: "var(--muted)" }}
                      >
                        {racerOdds ? `×${placeOddsFor(racerOdds).toFixed(2)}` : "—"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            {bettingOpen && (
              <button
                onClick={rollOdds}
                disabled={oddsLocked}
                className="mt-3 w-full flex items-center justify-center gap-2 py-2 rounded-lg text-sm font-medium disabled:opacity-50"
                style={{ background: "var(--purple)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
              >
                🎲 {Object.keys(odds).length ? "Reroll odds" : "Post odds"}
              </button>
            )}
            {oddsLocked && bettingOpen && (
              <p className="text-center text-xs font-mono mt-1.5" style={{ color: "var(--red)" }}>
                {bets.length > 0
                  ? "Odds are locked in — bets are already down."
                  : "Odds are locked while spectator betting is live."}
              </p>
            )}
          </React.Fragment>
        )}
        <p className="font-mono text-xs mt-2" style={{ color: "var(--muted)" }}>
          Odds are randomized fresh each race and lock the moment the first bet lands. A win bet
          only pays if your racer finishes 1st; a place bet pays if they finish 1st or 2nd, at a
          lower rate.
        </p>
      </Card>

      {bettingOpen && Object.keys(odds).length === 0 && racers.length > 0 && (
        <Card>
          <p className="text-sm text-center py-2" style={{ color: "var(--muted)" }}>
            Post odds above before spectators can bet.
          </p>
        </Card>
      )}

      {bettingOpen && Object.keys(odds).length > 0 && (
        <Card>
          <SectionTitle icon={Plus}>Place a bet</SectionTitle>

          <p className="text-xs font-mono uppercase mb-1.5" style={{ color: "var(--muted)" }}>
            Who's betting?
          </p>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {bettors.map((b) => (
              <button
                key={b.id}
                onClick={() => setBetBettor(b.name)}
                className="px-3 py-2 rounded-full text-sm font-medium border-2"
                style={{
                  background: betBettor === b.name ? "var(--red)" : "var(--paper)",
                  color: betBettor === b.name ? "var(--paper2)" : "var(--ink)",
                  borderColor: betBettor === b.name ? "var(--red)" : "var(--ink)",
                }}
              >
                {b.name}
              </button>
            ))}
          </div>

          <OnboardingBanner id="betType" seen={onboardingSeen} dismiss={dismissOnboarding}>
            Win only pays if your racer finishes 1st. Place pays if they finish 1st or 2nd, at a
            lower rate.
          </OnboardingBanner>

          <p className="text-xs font-mono uppercase mb-1.5" style={{ color: "var(--muted)" }}>
            Win or place?
          </p>
          <div className="flex gap-1.5 mb-3">
            {[
              ["win", "Win (1st only)"],
              ["place", "Place (top 2)"],
            ].map(([id, label]) => (
              <button
                key={id}
                onClick={() => setBetType(id)}
                className="flex-1 px-3 py-2 rounded-full text-sm font-medium border-2"
                style={{
                  background: betType === id ? "var(--purple)" : "var(--paper)",
                  color: betType === id ? "var(--paper2)" : "var(--ink)",
                  borderColor: betType === id ? "var(--purple)" : "var(--ink)",
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <p className="text-xs font-mono uppercase mb-1.5" style={{ color: "var(--muted)" }}>
            On which racer?
          </p>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {racers.map((r) => {
              const shownOdds = betType === "win" ? odds[r.id] : placeOddsFor(odds[r.id]);
              return (
                <button
                  key={r.id}
                  onClick={() => setBetRacer(r.id)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-medium border-2"
                  style={{
                    background: betRacer === r.id ? "var(--green)" : "var(--paper)",
                    color: betRacer === r.id ? "var(--paper2)" : "var(--ink)",
                    borderColor: betRacer === r.id ? "var(--green)" : "var(--ink)",
                  }}
                >
                  <span className="w-2 h-2 rounded-full inline-block" style={{ background: r.color }} />
                  {r.name}
                  <span className="font-mono text-xs opacity-80">×{shownOdds ? shownOdds.toFixed(2) : "—"}</span>
                </button>
              );
            })}
          </div>

          <p className="text-xs font-mono uppercase mb-1.5" style={{ color: "var(--muted)" }}>
            Amount
          </p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {[5, 10, 20, 50].map((n) => (
              <button
                key={n}
                onClick={() => setBetAmount(String(n))}
                className="px-3 py-2 rounded-lg text-sm font-mono font-semibold border-2"
                style={{
                  background: betAmount === String(n) ? "var(--yellow)" : "var(--paper)",
                  borderColor: betAmount === String(n) ? "var(--yellow)" : "var(--ink)",
                  color: "var(--ink)",
                }}
              >
                {n}
              </button>
            ))}
            <input
              type="number"
              min="0"
              step="0.5"
              value={betAmount}
              onChange={(e) => setBetAmount(e.target.value)}
              placeholder="custom"
              className="flex-1 px-2 py-2 rounded-lg border"
              style={{ borderColor: "var(--ink)", background: "var(--paper)", minWidth: 80 }}
            />
          </div>

          {betAmount !== "" && parseStake(betAmount, MAX_BET) == null && (
            <p className="text-xs mb-2" role="status" style={{ color: "var(--red)" }}>
              Enter an amount above 0, up to {MAX_BET.toLocaleString()}.
            </p>
          )}
          <button
            onClick={placeBet}
            disabled={!betBettor || !betRacer || parseStake(betAmount, MAX_BET) == null}
            className="w-full py-3 rounded-lg text-sm font-bold disabled:opacity-40"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
          >
            Place bet
          </button>
        </Card>
      )}

      {bets.length > 0 && (
        <Card>
          <SectionTitle icon={Clock}>Bet slips</SectionTitle>
          <div className="space-y-1">
            {bets.map((b) => {
              const racer = racers.find((x) => x.id === b.racerId);
              const isWin = (b.betType || "win") === "win";
              return (
                <div key={b.id} className="flex items-center justify-between text-xs px-2 py-1">
                  <span className="flex items-center gap-1.5">
                    {b.bettorName} → {racer?.name}
                    <span
                      className="font-mono px-1 rounded"
                      style={{
                        background: isWin ? "var(--highlight)" : "var(--paper)",
                        border: "1px solid var(--ink)",
                        fontSize: "10px",
                      }}
                    >
                      {isWin ? "WIN" : "PLACE"}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 font-mono">
                    {b.amount.toFixed(2)}
                    {bettingOpen && (
                      <button onClick={() => removeBet(b.id)} aria-label="Cancel this bet">
                        <X size={12} />
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {!bettingOpen && status === "racing" && (
        <p className="text-center text-xs" style={{ color: "var(--yellow)" }}>
          Betting is locked — the race is on.
        </p>
      )}
      </>
      )}
    </div>
  );
}
