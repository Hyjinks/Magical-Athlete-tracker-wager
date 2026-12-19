import React, { useState } from "react";
import { BASE_RACER_NAMES, RACER_SETS, useRoster } from "../lib/racers.js";

// ---------------------------------------------------------------------------
// Racer name entry: fast, thumb-friendly search over the official 36.
// Matching ignores case, spaces and punctuation ("mouth" finds M.O.U.T.H.),
// ranks "starts with" above "contains", and offers "Did you mean…?" for typos.
// ---------------------------------------------------------------------------
export const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const NO_EXCLUDE = new Set();

function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// exclude: Set of normalized names to leave out of the suggestions.
// names: the racers to search (the owned sets' racers).
export function suggestRacers(query, exclude = NO_EXCLUDE, limit = 4, names = BASE_RACER_NAMES) {
  const q = normName(query);
  if (!q) return { matches: [], didYouMean: null, exact: null };
  const pool = names.filter((n) => !exclude.has(normName(n)));
  const exact = pool.find((n) => normName(n) === q) || null;
  const starts = pool.filter((n) => normName(n).startsWith(q));
  const has = pool.filter((n) => !starts.includes(n) && normName(n).includes(q));
  const matches = [...starts, ...has].slice(0, limit);
  let didYouMean = null;
  if (!matches.length && q.length >= 3) {
    let bestD = 3;
    pool.forEach((n) => {
      const d = editDistance(q, normName(n));
      if (d < bestD) {
        bestD = d;
        didYouMean = n;
      }
    });
  }
  return { matches, didYouMean, exact };
}

export function RacerNameField({
  value,
  onChange,
  onAccept,
  exclude,
  placeholder,
  disabled,
  className,
  style,
  inputRef,
  ariaLabel,
  enterKeyHint = "next",
}) {
  const [focused, setFocused] = useState(false);
  const rosterPool = useRoster().pool;
  const poolNames = rosterPool.map((r) => r.name);
  const q = (value || "").trim();
  const { matches, didYouMean, exact } = suggestRacers(q, exclude || NO_EXCLUDE, 4, poolNames);
  const showChips = focused && !!q && !exact && !disabled;
  const pick = (name) => {
    onChange(name);
    if (onAccept) onAccept(name);
  };
  const chipStyle = {
    background: "var(--paper2)",
    border: "2px solid var(--ink)",
    color: "var(--ink)",
    minHeight: 48,
  };
  return (
    <div>
      <input
        ref={inputRef}
        value={value || ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          // Tidy typed names: "banana" -> "Banana", "mouth" -> "M.O.U.T.H."
          const hit = poolNames.find((n) => normName(n) === normName(value));
          if (hit && hit !== value) onChange(hit);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (matches[0]) pick(matches[0]);
          else if (q && onAccept) onAccept(q);
        }}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="words"
        spellCheck={false}
        enterKeyHint={enterKeyHint}
        className={className}
        style={style}
      />
      {showChips && (
        <div className="flex flex-wrap gap-1.5 mt-1.5" role="listbox" aria-label="Racer suggestions">
          {matches.map((n) => (
            <button
              key={n}
              type="button"
              role="option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(n)}
              className="px-4 rounded-full text-sm font-bold"
              style={chipStyle}
            >
              {n}
            </button>
          ))}
          {!matches.length && didYouMean && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(didYouMean)}
              className="px-4 rounded-full text-sm font-bold"
              style={{ ...chipStyle, background: "var(--highlight)" }}
            >
              Did you mean {didYouMean}?
            </button>
          )}
          {!matches.length && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onAccept && onAccept(q)}
              className="px-4 rounded-full text-sm font-medium"
              style={{ ...chipStyle, borderStyle: "dashed", color: "var(--muted)" }}
            >
              Use “{q}” as a custom racer
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Bottom sheet with every racer as a big tap target. Tap to add to the next
// free card slot, tap again to take it off the line.
export function RacerBrowseSheet({ open, onClose, values, count, onToggle, blocked, tagFor }) {
  const [search, setSearch] = useState("");
  const [setFilter, setSetFilter] = useState("all");
  const { owned, pool } = useRoster();
  if (!open) return null;
  const q = normName(search);
  const chosen = new Set(values.map((v) => normName(v)).filter(Boolean));
  const filled = chosen.size;
  // With more than one set's racers on offer, show set chips and group the list.
  const listedSets = RACER_SETS.filter((s) => pool.some((r) => r.set === s.id));
  const grouped = listedSets.length > 1;
  const filterSet = grouped && listedSets.some((s) => s.id === setFilter) ? setFilter : "all";
  const groups = listedSets
    .filter((s) => filterSet === "all" || s.id === filterSet)
    .map((s) => ({
      set: s,
      names: pool.filter((r) => r.set === s.id && (!q || normName(r.name).includes(q))).map((r) => r.name),
    }))
    .filter((g) => g.names.length);
  const anyListed = groups.length > 0;
  const unlistedOwned = RACER_SETS.filter((s) => owned.includes(s.id) && !pool.some((r) => r.set === s.id));
  const filterChips = [{ id: "all", name: "All" }, ...listedSets];
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ background: "rgba(0,0,0,0.45)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Pick racers from the full list"
    >
      <div
        className="w-full max-w-xl rounded-t-2xl p-3 flex flex-col"
        style={{
          background: "var(--paper2)",
          border: "3px solid var(--ink)",
          borderBottom: "none",
          maxHeight: "82vh",
          paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <p className="font-display font-bold text-lg" style={{ color: "var(--ink)" }}>
            Pick racers
          </p>
          <span className="font-mono font-semibold text-sm" style={{ color: "var(--red)" }}>
            {filled} of {count}
          </span>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search racers"
          aria-label="Search racers"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full px-3 py-2 rounded-lg border mb-2"
          style={{ borderColor: "var(--ink)", background: "var(--paper)" }}
        />
        {grouped && (
          <div className="flex flex-wrap items-center gap-x-1 mb-1" role="group" aria-label="Show racers from">
            {filterChips.map((c) => {
              const on = filterSet === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSetFilter(c.id)}
                  aria-pressed={on}
                  className="flex items-center"
                  style={{ background: "transparent", border: "none", padding: 0 }}
                >
                  <span
                    className="px-3 rounded-full text-sm font-bold flex items-center"
                    style={{
                      height: 32,
                      background: on ? "var(--ink)" : "var(--paper)",
                      color: on ? "var(--paper2)" : "var(--ink)",
                      border: "2px solid var(--ink)",
                    }}
                  >
                    {c.name}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5 flex-1 content-start" style={{ minHeight: 0 }}>
          {groups.map((g) => (
            <React.Fragment key={g.set.id}>
              {grouped && (
                <p
                  className="col-span-full font-mono text-xs font-semibold uppercase tracking-wide pt-1"
                  style={{ color: "var(--muted)" }}
                >
                  {g.set.name} · {g.names.length}
                </p>
              )}
              {g.names.map((n) => {
                const on = chosen.has(normName(n));
                const isBlocked = blocked.has(normName(n));
                const full = !on && filled >= count;
                const tag = tagFor ? tagFor(n) : null;
                return (
                  <button
                    key={n}
                    type="button"
                    disabled={isBlocked || full}
                    onClick={() => onToggle(n)}
                    aria-pressed={on}
                    className="px-2 rounded-lg text-sm font-bold text-left disabled:opacity-35"
                    style={{
                      minHeight: 48,
                      background: on ? "var(--green)" : "var(--paper)",
                      color: on ? "var(--paper2)" : "var(--ink)",
                      border: "2px solid var(--ink)",
                    }}
                  >
                    <span className="block leading-tight">{on ? "✓ " : ""}{n}</span>
                    {isBlocked ? (
                      <span className="block font-mono text-[10px] font-medium">drafted already</span>
                    ) : tag ? (
                      <span className="block font-mono text-[10px] font-medium opacity-75">{tag}</span>
                    ) : null}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
          {!anyListed && (
            <p className="col-span-full text-xs py-3 text-center" style={{ color: "var(--muted)" }}>
              {q
                ? `No racer matches “${search}”. Close this and type it in to add a custom racer.`
                : "No racers listed for these sets yet. Close this and type names in as custom racers."}
            </p>
          )}
          {unlistedOwned.length > 0 && (
            <p className="col-span-full text-xs py-2 text-center" style={{ color: "var(--muted)" }}>
              {unlistedOwned.map((s) => s.name).join(" and ")} racers aren’t listed yet. Close this and type them in as custom racers.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-full mt-2 py-3 rounded-lg text-sm font-bold"
          style={{ background: "var(--red)", color: "var(--paper2)", border: "2.5px solid var(--ink)" }}
        >
          {filled >= count ? "Done — all cards filled" : `Done (${count - filled} to go)`}
        </button>
      </div>
    </div>
  );
}
