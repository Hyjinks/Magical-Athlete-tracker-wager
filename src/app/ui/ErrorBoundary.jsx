import React from "react";
import { setAsideSession } from "../services/storage.js";

// Catches a crash anywhere in the app, so the table sees a way out instead of
// a blank screen. The game in progress is saved as you play, so "Try again"
// and "Reload" usually pick up where things were. If the saved game itself is
// what crashes the app, "Set this game aside" keeps a copy and opens fresh.
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, busy: false };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("Magical Athlete crashed:", error, info && info.componentStack);
  }

  setAside = async () => {
    this.setState({ busy: true });
    try {
      await setAsideSession();
    } catch (e) {
      // still reload — the reload may work anyway
    }
    window.location.reload();
  };

  render() {
    const { error, busy } = this.state;
    if (!error) return this.props.children;
    const btn = {
      display: "block",
      width: "100%",
      minHeight: 52,
      marginTop: 12,
      padding: "12px 16px",
      fontSize: 18,
      fontWeight: 700,
      border: "3px solid #1a1a1a",
      borderRadius: 12,
      boxShadow: "3px 3px 0 #1a1a1a",
      cursor: "pointer",
    };
    return (
      <div
        role="alert"
        style={{
          minHeight: "100vh",
          padding: "calc(env(safe-area-inset-top, 0px) + 32px) 20px 32px",
          background: "#E5402A",
          color: "#1a1a1a",
          fontFamily: "system-ui, -apple-system, sans-serif",
          boxSizing: "border-box",
        }}
      >
        <div style={{ maxWidth: 440, margin: "0 auto", background: "#FFF6E5", border: "3px solid #1a1a1a", borderRadius: 16, padding: 20 }}>
          <h1 style={{ fontSize: 26, fontWeight: 800, margin: "0 0 8px" }}>Something went wrong</h1>
          <p style={{ fontSize: 17, lineHeight: 1.45, margin: 0 }}>
            The app hit a problem. Your game is saved as you play, so trying again usually picks up where you were.
          </p>
          <button type="button" style={{ ...btn, background: "#FFD43B" }} onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button type="button" style={{ ...btn, background: "#fff" }} onClick={() => window.location.reload()}>
            Reload the app
          </button>
          <p style={{ fontSize: 15, lineHeight: 1.45, margin: "20px 0 0" }}>
            Still stuck? This keeps a copy of the current game on this phone and opens the app fresh. Saved races in History aren't touched.
          </p>
          <button type="button" style={{ ...btn, background: "#fff" }} disabled={busy} onClick={this.setAside}>
            {busy ? "Setting it aside…" : "Set this game aside"}
          </button>
          <p style={{ fontSize: 13, opacity: 0.75, margin: "16px 0 0", wordBreak: "break-word" }}>
            Error: {String((error && error.message) || error)}
          </p>
        </div>
      </div>
    );
  }
}
