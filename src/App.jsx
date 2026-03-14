import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { ALLOWED_VOTES, MAX_NAME_LENGTH } from "../shared/constants.js";
const socketUrl =
  import.meta.env.VITE_SOCKET_URL ||
  (import.meta.env.DEV ? "http://localhost:3000" : undefined);
const socket = io(socketUrl || undefined, {
  autoConnect: false
});

function usePath() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return [path, setPath];
}

function navigate(to, setPath) {
  window.history.pushState({}, "", to);
  setPath(to);
}

function useTimer(serverElapsed, version, paused) {
  const baseRef = useRef({ serverVal: 0, localStart: Date.now() });
  const [elapsed, setElapsed] = useState(serverElapsed || 0);

  useEffect(() => {
    baseRef.current = { serverVal: serverElapsed || 0, localStart: Date.now() };
    setElapsed(serverElapsed || 0);
  }, [serverElapsed, version]);

  useEffect(() => {
    if (paused) return;
    const id = setInterval(() => {
      const { serverVal, localStart } = baseRef.current;
      const localDelta = Math.floor((Date.now() - localStart) / 1000);
      setElapsed(serverVal + localDelta);
    }, 1000);
    return () => clearInterval(id);
  }, [paused, version]);

  const mins = String(Math.floor(elapsed / 60)).padStart(2, "0");
  const secs = String(elapsed % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function Home({ onCreate, setPath }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="card">
      <h1>Scrum Poker</h1>
      <p>Quick story point estimation with Fibonacci cards.</p>
      {error ? <div className="error">{error}</div> : null}
      <button
        className="primary"
        onClick={async () => {
          setError("");
          setCreating(true);
          const roomId = await onCreate();
          setCreating(false);
          if (roomId) {
            navigate(`/room/${roomId}`, setPath);
          } else {
            setError("Unable to create a room. Is the server running?");
          }
        }}
        disabled={creating}
      >
        {creating ? "Creating..." : "Create Room"}
      </button>
    </div>
  );
}

function JoinForm({ roomId, onJoin, error }) {
  const [name, setName] = useState(localStorage.getItem("sp_name") || "");
  return (
    <div className="card">
      <h2>Join Room</h2>
      <p>Room code: <strong>{roomId}</strong></p>
      {error ? <div className="error">{error}</div> : null}
      <input
        placeholder="Your name"
        value={name}
        maxLength={MAX_NAME_LENGTH}
        onChange={(event) => setName(event.target.value)}
      />
      <button
        className="primary"
        onClick={() => {
          const trimmed = name.trim();
          if (!trimmed) {
            return;
          }
          localStorage.setItem("sp_name", trimmed);
          onJoin(trimmed);
        }}
      >
        Join
      </button>
    </div>
  );
}

function Room({ roomId, onBack }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [name, setName] = useState(localStorage.getItem("sp_name") || "");
  const [joining, setJoining] = useState(true);
  const [selectedVote, setSelectedVote] = useState(null);
  const [copied, setCopied] = useState(false);
  const [connected, setConnected] = useState(false);
  const sessionRef = useRef({ name: "", joined: false });

  useEffect(() => {
    socket.connect();
    const onState = (next) => setState(next);
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onReconnect = () => {
      const { name: savedName, joined } = sessionRef.current;
      if (savedName && joined) {
        socket.emit("room:join", { roomId, name: savedName }, (res) => {
          if (res?.state) setState(res.state);
        });
      }
    };
    socket.on("room:state", onState);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect", onReconnect);

    return () => {
      socket.off("room:state", onState);
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect", onReconnect);
      socket.disconnect();
    };
  }, [roomId]);

  const joinRoom = (displayName) => {
    setError("");
    sessionRef.current.name = displayName;
    socket.emit("room:join", { roomId, name: displayName }, (res) => {
      if (res?.error) {
        setError(res.error);
        return;
      }
      setState(res?.state || null);
      setJoining(false);
      sessionRef.current.joined = true;
      setSelectedVote(null);
    });
  };

  useEffect(() => {
    const saved = name.trim();
    if (saved) {
      joinRoom(saved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  const users = state?.users || [];
  const votes = state?.votes || {};
  const votedUserIds = state?.votedUserIds || [];
  const revealed = state?.revealed || false;
  const isOwner = state?.ownerName === name;
  const timer = useTimer(state?.timerElapsed, state?.timerVersion, revealed);
  const ticketTitle = state?.ticketTitle || "";
  const [titleDraft, setTitleDraft] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);

  if (joining) {
    return (
      <JoinForm
        roomId={roomId}
        error={error}
        onJoin={(displayName) => {
          setName(displayName);
          joinRoom(displayName);
        }}
      />
    );
  }

  return (
    <div className="room">
      <div className="room-header">
        <div>
          <h1>Room {roomId}</h1>
          <p>{revealed ? "Votes revealed" : "Voting in progress"} <span className="timer">{timer}</span></p>
          {isOwner && !editingTitle && (
            <button className="title-btn" onClick={() => { setTitleDraft(ticketTitle); setEditingTitle(true); }}>
              {ticketTitle || "Add ticket title..."}
            </button>
          )}
          {isOwner && editingTitle && (
            <form className="title-form" onSubmit={(e) => {
              e.preventDefault();
              socket.emit("room:title", { title: titleDraft }, (res) => {
                if (res?.error) { setError(res.error); return; }
                setEditingTitle(false);
              });
            }}>
              <input
                className="title-input"
                placeholder="e.g. JIRA-123 Login page redesign"
                value={titleDraft}
                maxLength={100}
                autoFocus
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape") setEditingTitle(false); }}
              />
              <button type="submit" className="primary">Set</button>
            </form>
          )}
          {!isOwner && ticketTitle && (
            <div className="ticket-title">
              <span className="ticket-label">Estimating</span>
              {ticketTitle}
            </div>
          )}
        </div>
        <div className="room-actions">
          <button
            onClick={() => {
              navigator.clipboard?.writeText(window.location.href).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}
          >
            {copied ? "Copied!" : "Copy Link"}
          </button>
          <button onClick={onBack}>Leave</button>
        </div>
      </div>

      {!connected && <div className="warning">Reconnecting...</div>}
      {error ? <div className="error">{error}</div> : null}

      <section className="panel">
        <h2>Participants</h2>
        <ul className="participants">
          {users.map((user) => {
            const voted = votedUserIds.includes(user.id);
            const value = votes[user.id];
            return (
              <li key={user.id} className={voted ? "voted" : ""}>
                <span>{user.name}</span>
                <span className="vote">
                  {revealed ? (value ?? "-") : voted ? "voted" : "-"}
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {revealed && (() => {
        const values = Object.values(votes).filter((v) => v != null);
        if (values.length === 0) return null;
        const avg = values.reduce((a, b) => a + b, 0) / values.length;
        const min = Math.min(...values);
        const max = Math.max(...values);
        const allSame = values.every((v) => v === values[0]);
        return (
          <section className="panel stats">
            <h2>Results</h2>
            <div className="stats-grid">
              <div className="stat"><span className="stat-label">Avg</span><span className="stat-value">{avg.toFixed(1)}</span></div>
              <div className="stat"><span className="stat-label">Min</span><span className="stat-value">{min}</span></div>
              <div className="stat"><span className="stat-label">Max</span><span className="stat-value">{max}</span></div>
              <div className="stat"><span className="stat-label">Votes</span><span className="stat-value">{values.length}</span></div>
            </div>
            {allSame && <p className="consensus">Consensus reached!</p>}
          </section>
        );
      })()}

      <section className="panel">
        <h2>Pick a card</h2>
        <div className="cards">
          {ALLOWED_VOTES.map((value) => (
            <button
              key={value}
              className={selectedVote === value ? "vote-card selected" : "vote-card"}
              onClick={() => {
                setSelectedVote(value);
                socket.emit("vote:cast", { value }, (res) => {
                  if (res?.error) {
                    setError(res.error);
                    return;
                  }
                  setError("");
                });
              }}
              disabled={revealed}
            >
              {value}
            </button>
          ))}
        </div>
      </section>

      {isOwner && (
        <section className="panel actions">
          <button
            className="primary"
            onClick={() =>
              socket.emit("room:reveal", (res) => {
                if (res?.error) {
                  setError(res.error);
                  return;
                }
                setError("");
              })
            }
          >
            Reveal
          </button>
          <button
            onClick={() =>
              socket.emit("room:reset", (res) => {
                if (res?.error) {
                  setError(res.error);
                  return;
                }
                setError("");
                setSelectedVote(null);
              })
            }
          >
            Reset
          </button>
        </section>
      )}
    </div>
  );
}

export default function App() {
  const [path, setPath] = usePath();
  const roomMatch = path.match(/^\/room\/([a-zA-Z0-9_-]+)$/);
  const roomId = roomMatch?.[1];

  return (
    <div className="app">
      <nav className="top-nav">
        <a className="nav-brand" href="/" onClick={(e) => { e.preventDefault(); navigate("/", setPath); }}>
          HD Scrum Poker
        </a>
        <p className="nav-tagline">
          Set up your planning poker in seconds, start estimating story points now
        </p>
      </nav>
      <main className="app-content">
      {!roomId ? (
        <Home
          setPath={setPath}
          onCreate={() =>
            new Promise((resolve) => {
              let settled = false;
              const finish = (value) => {
                if (settled) {
                  return;
                }
                settled = true;
                socket.disconnect();
                resolve(value);
              };
              const timer = setTimeout(() => finish(null), 4000);
              socket.once("connect_error", () => {
                clearTimeout(timer);
                finish(null);
              });
              socket.connect();
              socket.emit("room:create", (res) => {
                clearTimeout(timer);
                finish(res?.roomId || null);
              });
            })
          }
        />
      ) : (
        <Room
          roomId={roomId}
          onBack={() => {
            navigate("/", setPath);
          }}
        />
      )}
      </main>
    </div>
  );
}
