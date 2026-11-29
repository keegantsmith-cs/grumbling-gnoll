import { Component, type ReactNode } from "react";

/** If one screen breaks, show a friendly message and a reload button instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.error(error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card" style={{ maxWidth: 480, margin: "60px auto", textAlign: "center" }} role="alert">
        <h2>Something tripped up the page 🎲</h2>
        <p className="muted">Your work is saved on the server. Reloading usually fixes it. If it keeps happening, tell the DM what you were doing.</p>
        <button className="primary" onClick={() => location.reload()}>Reload the page</button>
      </div>
    );
  }
}
