import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight, Clock, Minus, RotateCcw, Sparkles, X } from "lucide-react";
import { buzz, prefersReducedMotion } from "../lib/device.js";
import { OnboardingBanner } from "../ui/chrome.jsx";
import { usePersistentFlag } from "../ui/common.jsx";
import { Card, ConfirmButton, SectionTitle } from "../ui/layout.jsx";

// Full-screen prompt when a racer stops on a Wild Wilds effect space (or when a
// tripped racer's turn comes round), so nothing printed on the physical board
// gets skipped. The primary button applies the effect in the app; "Not this
// space" closes it without changing anything, and Undo covers the move itself.
export function SpaceEffectPrompt({ racer, pos, effect, trackLength, onConfirm, onDismiss }) {
  const primaryRef = useRef(null);
  useEffect(() => {
    buzz([40, 60, 40]);
    if (primaryRef.current) primaryRef.current.focus();
  }, []);

  const player = (racer.player || "").trim();
  let emoji = "⭐";
  let title = "";
  let header = "";
  let color = "var(--yellow)";
  let textColor = "var(--ink)";
  let body = null;
  let action = "Got it";

  if (effect.type === "arrow") {
    const steps = Math.abs(effect.delta);
    const forward = effect.delta > 0;
    const target = Math.max(0, Math.min(trackLength, pos + effect.delta));
    emoji = forward ? "⏩" : "⏪";
    title = `Arrow: ${forward ? "forward" : "back"} ${steps}`;
    header = `Arrow space · ${pos}`;
    color = "var(--purple)";
    textColor = "#FFFCF5";
    body = (
      <>
        Move {racer.name} <strong>{forward ? "forward" : "back"} {steps}</strong>{" "}
        {steps === 1 ? "space" : "spaces"} to {target >= trackLength ? "the finish line" : `space ${target}`}.
        This is a separate move, not part of the main move.
      </>
    );
    action = `Move ${forward ? "forward" : "back"} ${steps}`;
  } else if (effect.type === "trip") {
    emoji = "🤕";
    title = "Trip!";
    header = `Trip space · ${pos}`;
    color = "var(--red)";
    textColor = "#FFFCF5";
    body = (
      <>
        {racer.name} <strong>skips their next main move</strong> — no die roll. Their powers can still
        trigger and they can still move in other ways. Finish this move first, then lay the token face down.
      </>
    );
    action = "Got it — mark as tripped";
  } else if (effect.type === "tripSkip") {
    emoji = "🤕";
    title = "Tripped: skip main move";
    header = "Turn skipped";
    color = "var(--red)";
    textColor = "#FFFCF5";
    body = (
      <>
        {racer.name} is tripped. <strong>Skip their main move</strong> — don't roll. Their powers can still
        trigger. Stand their token back upright.
      </>
    );
    action = "Done — next turn";
  } else {
    emoji = "⭐";
    title = "Star space!";
    header = `Star space · ${pos}`;
    body = (
      <>
        {racer.name} stopped on a star. <strong>Take a bronze {effect.chips} point chip.</strong>
        {player ? ` It's added to ${player}'s bronze tally.` : ""}
      </>
    );
    action = "Got the chip";
  }

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="space-effect-title"
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: "rgba(10,6,0,0.72)" }}
    >
      <div
        className="lp-rise w-full rounded-2xl overflow-hidden"
        style={{
          maxWidth: 360,
          background: "var(--paper2)",
          border: "4px solid var(--ink)",
          boxShadow: "6px 6px 0px var(--ink)",
        }}
      >
        <div
          className="px-4 py-1.5 flex items-center justify-between"
          style={{ background: color, borderBottom: "4px solid var(--ink)" }}
        >
          <span className="font-mono text-xs font-semibold tracking-widest uppercase" style={{ color: textColor }}>
            {header}
          </span>
          <span className="font-mono text-xs font-semibold" style={{ color: textColor }}>
            Wild Wilds
          </span>
        </div>

        <div className="px-6 pt-6 pb-3 text-center">
          <span
            className="mx-auto flex items-center justify-center rounded-full text-5xl"
            style={{ width: 88, height: 88, background: "var(--highlight)", border: "3px solid var(--ink)" }}
            aria-hidden="true"
          >
            {emoji}
          </span>
          <p id="space-effect-title" className="font-display text-2xl mt-3" style={{ color: "var(--ink)" }}>
            {title}
          </p>
          <p className="flex items-center justify-center gap-1.5 text-xs mt-1" style={{ color: "var(--muted)" }}>
            <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: racer.color }} />
            <span className="font-medium" style={{ color: "var(--ink)" }}>{racer.name}</span>
            {player && <span>· {player}</span>}
          </p>
          <p className="text-sm mt-3" style={{ color: "var(--ink)" }}>
            {body}
          </p>
        </div>

        <div className="px-4 pb-4">
          <button
            ref={primaryRef}
            type="button"
            onClick={onConfirm}
            className="lp-press w-full inline-flex items-center justify-center gap-1 rounded-lg font-display text-base px-5"
            style={{
              minHeight: 52,
              background: "var(--red)",
              color: "var(--paper2)",
              border: "3px solid var(--ink)",
              boxShadow: "3px 3px 0px var(--ink)",
            }}
          >
            {action}
          </button>
          {effect.type !== "tripSkip" && (
            <button
              type="button"
              onClick={onDismiss}
              className="w-full mt-1 text-xs font-mono underline"
              style={{ color: "var(--muted)", minHeight: 48 }}
            >
              Not this space — dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function MoveControls({ racer, others, trackLength, moveRacer, setPositionDirect }) {
  const [goValue, setGoValue] = useState("");

  const submitGo = () => {
    if (goValue === "") return;
    const target = parseInt(goValue, 10);
    if (Number.isNaN(target)) return;
    setPositionDirect(racer.id, target);
    setGoValue("");
  };

  // Racers not yet finished, sorted by board position (leader first), so the
  // picker reads like the field ahead/behind this racer.
  const targetable = [...others]
    .filter((o) => !o.finished)
    .sort((a, b) => b.position - a.position);

  return (
    <div className="px-2.5 pb-2.5 space-y-2">
      {/* Step buttons */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          onClick={() => moveRacer(racer.id, -1)}
          className="rounded flex items-center justify-center"
          style={{ background: "var(--highlight)", minWidth: 48, minHeight: 48 }}
          aria-label={`Move ${racer.name} back 1 space`}
        >
          <Minus size={16} />
        </button>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <button
            key={n}
            onClick={() => moveRacer(racer.id, n)}
            className="rounded text-sm font-mono font-bold flex items-center justify-center"
            style={{ background: "var(--green)", color: "var(--paper2)", minWidth: 48, minHeight: 48 }}
          >
            +{n}
          </button>
        ))}
      </div>

      {/* Go to an exact space */}
      <div className="flex items-center gap-1.5">
        <span className="font-mono text-xs shrink-0" style={{ color: "var(--muted)" }}>
          Go to space
        </span>
        <input
          type="number"
          min="0"
          max={trackLength}
          inputMode="numeric"
          value={goValue}
          onChange={(e) => setGoValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitGo();
          }}
          placeholder={`0–${trackLength}`}
          className="flex-1 px-2 rounded border"
          style={{ borderColor: "var(--ink)", background: "var(--paper)", minHeight: 48, minWidth: 60 }}
        />
        <button
          onClick={submitGo}
          disabled={goValue === ""}
          className="rounded px-3 text-sm font-bold disabled:opacity-40"
          style={{ background: "var(--yellow)", color: "var(--ink)", border: "2px solid var(--ink)", minHeight: 48 }}
        >
          Go
        </button>
      </div>

      {/* Move to another racer's space (for relational abilities) */}
      {targetable.length > 0 && (
        <div>
          <p className="font-mono text-xs mb-1" style={{ color: "var(--muted)" }}>
            Move to another racer's space
          </p>
          <div className="flex flex-wrap gap-1.5">
            {targetable.map((o) => (
              <button
                key={o.id}
                onClick={() => setPositionDirect(racer.id, o.position)}
                className="flex items-center gap-1.5 px-2.5 rounded-full text-sm border"
                style={{ background: "var(--paper)", borderColor: "var(--ink)", minHeight: 48 }}
                aria-label={`Move ${racer.name} to ${o.name}'s space (${o.position})`}
              >
                <span className="w-2 h-2 rounded-full inline-block" style={{ background: o.color }} />
                {o.name}
                <span className="font-mono text-xs" style={{ color: "var(--muted)" }}>
                  {o.position}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// "Resolve in order" reminder for the mid-turn pile-up of effects. The order
// (track space, then the mover's ability, then everyone else clockwise) comes
// from the Meeples Corner strategy guide. "Clockwise" follows roster order —
// the same rotation the Next turn button uses — since the app doesn't know
// real seating; tap a racer to correct whose turn it is.
function ResolutionOrder({ racers, activeRacerId }) {
  const [open, setOpen] = usePersistentFlag("pref-resolution-open", true);
  const idx = racers.findIndex((r) => r.id === activeRacerId);
  if (idx === -1) return null;
  const active = racers[idx];
  const others = [...racers.slice(idx + 1), ...racers.slice(0, idx)];

  return (
    <Card className="!p-0 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-3 text-left"
        style={{ minHeight: 48 }}
      >
        <span className="flex items-center gap-2 min-w-0">
          <Sparkles size={16} color="var(--red)" className="shrink-0" />
          <span className="font-display font-bold text-base" style={{ color: "var(--ink)" }}>
            Resolve in order
          </span>
        </span>
        <span className="font-mono text-xs shrink-0" style={{ color: "var(--muted)" }}>
          {open ? "▲ hide" : "▼ show"}
        </span>
      </button>

      {!open && (
        <p className="px-3 pb-3 -mt-1 text-xs truncate" style={{ color: "var(--muted)" }}>
          Space → {active.name} → {others.map((o) => o.name).join(", ") || "—"}
        </p>
      )}

      {open && (
        <div className="px-3 pb-3">
          <ol className="space-y-2">
            <li className="flex items-start gap-2.5">
              <span className="font-mono text-xs font-bold w-5 h-5 shrink-0 rounded-full flex items-center justify-center" style={{ background: "var(--ink)", color: "var(--paper2)", minWidth: 0, minHeight: 0 }}>1</span>
              <div>
                <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>Track space</p>
                <p className="text-xs" style={{ color: "var(--muted)" }}>
                  Anything on the space {active.name} landed on goes first.
                </p>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="font-mono text-xs font-bold w-5 h-5 shrink-0 rounded-full flex items-center justify-center" style={{ background: "var(--ink)", color: "var(--paper2)", minWidth: 0, minHeight: 0 }}>2</span>
              <div>
                <p className="text-sm font-medium flex items-center gap-1.5" style={{ color: "var(--ink)" }}>
                  <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: active.color }} />
                  {active.name}'s own ability
                </p>
                <p className="text-xs" style={{ color: "var(--muted)" }}>The mover's power resolves next.</p>
              </div>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="font-mono text-xs font-bold w-5 h-5 shrink-0 rounded-full flex items-center justify-center" style={{ background: "var(--ink)", color: "var(--paper2)", minWidth: 0, minHeight: 0 }}>3</span>
              <div className="min-w-0">
                <p className="text-sm font-medium" style={{ color: "var(--ink)" }}>Everyone else, clockwise</p>
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  {others.length === 0 && (
                    <span className="text-xs" style={{ color: "var(--muted)" }}>No other racers.</span>
                  )}
                  {others.map((o, i) => (
                    <React.Fragment key={o.id}>
                      {i > 0 && <span className="text-xs" style={{ color: "var(--muted)" }} aria-hidden="true">→</span>}
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs"
                        style={{
                          background: "var(--paper)",
                          border: "1.5px solid var(--ink)",
                          opacity: o.finished ? 0.55 : 1,
                        }}
                      >
                        <span className="w-2 h-2 rounded-full inline-block" style={{ background: o.color }} />
                        {o.name}
                        {o.finished && <span aria-label="finished">🏁</span>}
                      </span>
                    </React.Fragment>
                  ))}
                </div>
              </div>
            </li>
          </ol>
          <p className="text-xs mt-2" style={{ color: "var(--muted)" }}>
            Order per the Meeples Corner strategy guide — check the rulebook for tricky timing.
          </p>
        </div>
      )}
    </Card>
  );
}

export function TrackTab({
  racers,
  trackLength,
  status,
  moveRacer,
  setPositionDirect,
  turnLog,
  endRaceNow,
  cancelRace,
  podiumTie,
  pickPodium,
  clearPodiumTie,
  finishOrder,
  resetRace,
  savedThisRace,
  moveHistory,
  undoLastMove,
  gameSession,
  activeRacerId,
  setActiveRacer,
  advanceTurn,
  turnHasMoved,
  onboardingSeen = {},
  dismissOnboarding = () => {},
}) {
  // Nobody has left Start (and nobody crossed): there's no result to settle,
  // so the only way out is calling the race off.
  const anyoneMoved = finishOrder.length > 0 || racers.some((r) => r.position > 0);
  const [expandedId, setExpandedId] = useState(null);
  const isFinalRace = !!gameSession && gameSession.raceNumber >= gameSession.totalRaces;

  // Auto-expand whoever's turn it is, whenever that changes (race start,
  // "Next turn", or the active racer finishing mid-move).
  useEffect(() => {
    if (activeRacerId) setExpandedId(activeRacerId);
  }, [activeRacerId]);

  // Sorted before the early return below so the hooks that depend on the
  // order always run in the same sequence.
  const sorted = [...racers].sort((a, b) => b.position - a.position);
  const orderKey = sorted.map((r) => r.id).join(",");

  // Rank-change cues. Each time the order changes mid-race: (1) rows slide
  // from their old spot to the new one (FLIP — measured with offsetTop so an
  // in-flight transform never skews the numbers), and (2) racers who moved
  // up/down get a ▲/▼ for a couple of seconds. Expanding or collapsing a
  // row changes heights but not the order, so it never triggers either.
  const rowRefs = useRef({});
  const prevTops = useRef({});
  const prevRanks = useRef(null);
  const prevOrderKey = useRef(null);
  const flashTimer = useRef(null);
  const [rankFlash, setRankFlash] = useState({});

  // Runs after every render on purpose: it re-measures row positions each
  // time. setRankFlash only fires when the order changed, so it can't loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const tops = {};
    Object.entries(rowRefs.current).forEach(([id, el]) => {
      if (el) tops[id] = el.offsetTop;
    });
    const ranks = {};
    sorted.forEach((r, i) => {
      ranks[r.id] = i;
    });

    const orderChanged = prevOrderKey.current !== null && prevOrderKey.current !== orderKey;
    if (orderChanged && status === "racing") {
      if (!prefersReducedMotion()) {
        Object.entries(tops).forEach(([id, top]) => {
          const el = rowRefs.current[id];
          const old = prevTops.current[id];
          if (el && old != null && old !== top) {
            el.style.transition = "none";
            el.style.transform = `translateY(${old - top}px)`;
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                el.style.transition = "transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1)";
                el.style.transform = "";
              })
            );
          }
        });
      }

      if (prevRanks.current) {
        const flash = {};
        Object.keys(ranks).forEach((id) => {
          const before = prevRanks.current[id];
          if (before == null) return;
          if (ranks[id] < before) flash[id] = "up";
          else if (ranks[id] > before) flash[id] = "down";
        });
        if (Object.keys(flash).length > 0) {
          setRankFlash(flash);
          clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => setRankFlash({}), 2500);
        }
      }
    }

    prevTops.current = tops;
    prevRanks.current = ranks;
    prevOrderKey.current = orderKey;
  });

  useEffect(() => () => clearTimeout(flashTimer.current), []);

  if (status === "setup") {
    return (
      <Card>
        <p className="text-sm text-center py-6" style={{ color: "var(--muted)" }}>
          Start the race from the Racers tab to begin tracking positions.
        </p>
      </Card>
    );
  }

  // Gap to whoever is currently ahead. Finished racers get their 1st/2nd badge
  // instead, and nothing shows once the race is over.
  const leaderPos = sorted.length > 0 ? sorted[0].position : 0;
  const leaderCount = sorted.filter((r) => r.position === leaderPos).length;

  return (
    <div>
      {status === "racing" && (
        <OnboardingBanner id="resolutionTip" seen={onboardingSeen} dismiss={dismissOnboarding}>
          Tip: after each move, resolve effects in order — the track space, then the mover's ability,
          then everyone else's, clockwise. The "Resolve in order" panel below keeps it handy.
        </OnboardingBanner>
      )}
      <Card className="!p-2">
        {sorted.map((r, i) => {
          const place = finishOrder.indexOf(r.id);
          const isOpen = expandedId === r.id;
          const canMove = status === "racing" && !r.finished;
          const isActive = canMove && r.id === activeRacerId;
          const gapLabel =
            status !== "racing" || r.finished
              ? null
              : r.position === leaderPos
              ? leaderCount > 1
                ? "tied lead"
                : "lead"
              : `−${leaderPos - r.position}`;
          const flash = rankFlash[r.id];
          return (
            <div
              key={r.id}
              ref={(el) => {
                rowRefs.current[r.id] = el;
              }}
              className="rounded-lg mb-1.5 last:mb-0 overflow-hidden"
              style={{
                background: "var(--paper)",
                border: isActive ? "2.5px solid var(--red)" : "2.5px solid transparent",
              }}
            >
              <button
                onClick={() => {
                  if (!canMove) return;
                  setExpandedId(isOpen ? null : r.id);
                  setActiveRacer(r.id);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2.5 text-left"
                style={{ minHeight: 48 }}
              >
                <span
                  className="font-mono text-xs font-bold w-4 text-center shrink-0"
                  style={{ color: "var(--red)" }}
                >
                  {i + 1}
                </span>
                <span
                  className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                  style={{ background: r.color }}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    {isActive && <span aria-hidden="true">🎲</span>}
                    <span className="font-display font-bold text-sm truncate">{r.name}</span>
                    {r.player && (
                      <span className="text-xs truncate" style={{ color: "var(--muted)" }}>
                        {r.player}
                      </span>
                    )}
                    {isActive && (
                      <span
                        className="font-mono text-xs px-1.5 py-0.5 rounded shrink-0"
                        style={{ background: "var(--red)", color: "var(--paper2)" }}
                      >
                        Their turn
                      </span>
                    )}
                    {r.tripped && !r.finished && (
                      <span
                        className="font-mono text-xs px-1.5 py-0.5 rounded shrink-0"
                        style={{ background: "var(--ink)", color: "var(--paper2)" }}
                      >
                        Tripped
                      </span>
                    )}
                    {r.finished && (
                      <span
                        className="font-mono text-xs px-1.5 py-0.5 rounded shrink-0"
                        style={{ background: "var(--yellow)", color: "var(--ink)" }}
                      >
                        {place === 0 ? "1st" : "2nd"}
                      </span>
                    )}
                    {flash && (
                      <span
                        className="rank-pop font-mono text-xs font-bold shrink-0"
                        aria-label={flash === "up" ? "moved up" : "moved down"}
                        style={{ color: flash === "up" ? "var(--green)" : "var(--red)" }}
                      >
                        {flash === "up" ? "▲" : "▼"}
                      </span>
                    )}
                  </div>
                  <div
                    className="relative h-1.5 rounded-full mt-1 overflow-hidden"
                    style={{ background: "var(--highlight)" }}
                  >
                    <div
                      className="absolute top-0 left-0 h-full rounded-full transition-all"
                      style={{ width: `${(r.position / trackLength) * 100}%`, background: r.color }}
                    />
                  </div>
                </div>
                <span className="flex flex-col items-end shrink-0">
                  <span className="font-mono text-xs font-semibold" style={{ color: "var(--red)" }}>
                    {r.position}/{trackLength}
                  </span>
                  {gapLabel && (
                    <span
                      className="font-mono font-semibold"
                      style={{
                        fontSize: 10,
                        color: gapLabel.startsWith("−") ? "var(--muted)" : "var(--mutedGreen)",
                      }}
                    >
                      {gapLabel}
                    </span>
                  )}
                </span>
              </button>

              {isOpen && canMove && (
                <MoveControls
                  racer={r}
                  others={racers.filter((o) => o.id !== r.id)}
                  trackLength={trackLength}
                  moveRacer={moveRacer}
                  setPositionDirect={setPositionDirect}
                />
              )}
            </div>
          );
        })}
      </Card>

      {status === "racing" && <ResolutionOrder racers={racers} activeRacerId={activeRacerId} />}

      {moveHistory.length > 0 &&
        !savedThisRace &&
        (status === "racing" || moveHistory[0].racesJustEnded) && (
        <button
          onClick={undoLastMove}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium mb-3"
          style={{ background: "var(--paper)", color: "var(--ink)", border: "2px solid var(--ink)" }}
        >
          <RotateCcw size={15} /> Undo: {undoLabel(moveHistory[0])}
        </button>
      )}

      <div className="sticky ma-above-tabbar z-20">
        {status === "racing" && activeRacerId && (
          <button
            onClick={advanceTurn}
            className={`w-full flex items-center justify-center gap-2 py-3.5 rounded-lg text-base font-bold mb-2 shadow-lg ${
              turnHasMoved ? "next-turn-ready" : ""
            }`}
            style={{
              background: "var(--red)",
              color: "var(--paper2)",
              border: "3px solid var(--ink)",
              boxShadow: "5px 5px 0px var(--ink)",
            }}
          >
            {turnHasMoved ? "✓ Next turn →" : "Next turn →"}
          </button>
        )}
        {status === "racing" && podiumTie && (
          <PodiumTiePicker tie={podiumTie} racers={racers} onPick={pickPodium} onBack={clearPodiumTie} />
        )}
        {status === "racing" && !podiumTie && anyoneMoved && (
          <ConfirmButton
            onConfirm={endRaceNow}
            armedLabel="Tap again to end the race now"
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg font-medium text-sm mb-2 shadow-lg"
            style={{ background: "var(--red)", color: "var(--paper2)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
          >
            <ChevronRight size={16} /> End race &amp; settle bets
          </ConfirmButton>
        )}
        {status === "racing" && !podiumTie && (
          <ConfirmButton
            onConfirm={cancelRace}
            armedLabel="Tap again: no result, back to setup"
            className="w-full flex items-center justify-center gap-2 py-3 rounded-lg font-medium text-sm mb-4"
            style={{ background: "var(--paper)", color: "var(--ink)", border: "2px solid var(--ink)" }}
          >
            <X size={16} /> Call off this race (no result)
          </ConfirmButton>
        )}
        {status === "finished" && !savedThisRace && (
          <>
            <p className="text-center text-xs font-mono mb-1.5" style={{ color: "var(--onBg)" }}>
              This race hasn't been saved to history yet.
            </p>
            <ConfirmButton
              onConfirm={resetRace}
              armedLabel="Tap again to discard this result"
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg font-medium text-sm mb-4 shadow-lg"
              style={{ background: "var(--yellow)", color: "var(--ink)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
            >
              <RotateCcw size={16} /> {isFinalRace ? "Finish game" : "Edit roster for next race"}
            </ConfirmButton>
          </>
        )}
        {status === "finished" && savedThisRace && (
          <button
            onClick={resetRace}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-lg font-medium text-sm mb-4 shadow-lg"
            style={{ background: "var(--yellow)", color: "var(--ink)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
          >
            <RotateCcw size={16} /> {isFinalRace ? "Finish game" : "Edit roster for next race"}
          </button>
        )}
      </div>

      {turnLog.length > 0 && (
        <Card>
          <SectionTitle icon={Clock}>Move log</SectionTitle>
          <div className="space-y-1 max-h-52 overflow-y-auto">
            {turnLog.map((t) => (
              <div key={t.id} className="flex items-center gap-2 text-xs">
                <span className="w-2 h-2 rounded-full inline-block" style={{ background: t.color }} />
                <span className="font-medium">{t.racerName}</span>
                <span className="font-mono" style={{ color: t.delta >= 0 ? "var(--green)" : "var(--red)" }}>
                  {t.delta >= 0 ? `+${t.delta}` : t.delta}
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

// Ending early with racers level on a space that decides a place: the host
// says who takes it (the rules have nothing for this, so the app won't guess).
function PodiumTiePicker({ tie, racers, onPick, onBack }) {
  const level = tie.ids.map((id) => racers.find((r) => r.id === id)).filter(Boolean);
  const place = tie.place === 1 ? "1st" : "2nd";
  return (
    <div
      role="dialog"
      aria-label={`Who takes ${place}?`}
      className="rounded-lg p-3 mb-4 shadow-lg"
      style={{ background: "var(--paper2)", color: "var(--ink)", border: "3px solid var(--ink)", boxShadow: "5px 5px 0px var(--ink)" }}
    >
      <p className="font-bold text-base mb-1">Who takes {place}?</p>
      <p className="text-sm mb-3" style={{ color: "var(--muted)" }}>
        {level.map((r) => r.name).join(" and ")} are level on space {tie.position}. Pick who places {place}.
      </p>
      <div className="flex flex-wrap gap-2 mb-2">
        {level.map((r) => (
          <button
            key={r.id}
            onClick={() => onPick(r.id)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-sm"
            style={{ background: "var(--paper)", border: "2px solid var(--ink)" }}
          >
            <span className="w-3 h-3 rounded-full inline-block" style={{ background: r.color }} />
            {r.name}
          </button>
        ))}
      </div>
      <button onClick={onBack} className="text-sm underline py-2" style={{ color: "var(--ink)" }}>
        Back to the race
      </button>
    </div>
  );
}

// What the Undo button will undo, in a few words.
function undoLabel(entry) {
  const kind = entry.kind || "move";
  if (kind === "turn") return entry.toName ? `Next turn (${entry.toName})` : "Next turn";
  if (kind === "skip") return `${entry.racerName}'s skip`;
  return `${entry.racerName} ${entry.delta >= 0 ? `+${entry.delta}` : entry.delta}`;
}
