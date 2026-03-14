import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import { nanoid } from "nanoid";
import { ALLOWED_VOTES, MAX_NAME_LENGTH } from "./shared/constants.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const corsOrigin = process.env.CORS_ORIGIN || "*";
const io = new Server(server, {
  cors: {
    origin: corsOrigin
  }
});

const allowedVotes = new Set(ALLOWED_VOTES);
const rooms = new Map();
const ROOM_TTL_MS = 4 * 60 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms.entries()) {
    if (room.users.size === 0 && now - room.lastActivity > ROOM_TTL_MS) {
      rooms.delete(id);
    }
  }
}, 60 * 1000);

function createRoom() {
  const id = nanoid(8);
  const room = {
    id,
    users: new Map(),
    votes: new Map(),
    revealed: false,
    lastActivity: Date.now(),
    timerStart: Date.now(),
    timerVersion: 0,
    ticketTitle: ""
  };
  rooms.set(id, room);
  return room;
}

function serializeRoom(room) {
  const users = Array.from(room.users.values());
  const votes = {};
  for (const [userId, value] of room.votes.entries()) {
    votes[userId] = room.revealed ? value : null;
  }
  return {
    roomId: room.id,
    users,
    votes,
    votedUserIds: Array.from(room.votes.keys()),
    revealed: room.revealed,
    ownerName: room.ownerName || null,
    timerElapsed: Math.floor((Date.now() - room.timerStart) / 1000),
    timerVersion: room.timerVersion,
    ticketTitle: room.ticketTitle
  };
}

function broadcastRoom(room) {
  room.lastActivity = Date.now();
  io.to(room.id).emit("room:state", serializeRoom(room));
}

function reply(ack, data) {
  if (typeof ack === "function") ack(data);
}

function getRoom(socket, ack) {
  const room = rooms.get(socket.data.roomId);
  if (!room) { reply(ack, { error: "Room not found." }); return null; }
  if (!room.users.has(socket.id)) { reply(ack, { error: "You are not in this room." }); return null; }
  return room;
}

io.on("connection", (socket) => {
  socket.on("room:create", (ack) => {
    const room = createRoom();
    reply(ack, { roomId: room.id });
  });

  socket.on("room:join", ({ roomId, name } = {}, ack) => {
    const room = rooms.get(roomId);
    if (!room) { reply(ack, { error: "Room not found." }); return; }
    const trimmedName = String(name || "").trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmedName) { reply(ack, { error: "Name is required." }); return; }

    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = trimmedName;

    const toRemove = [];
    for (const [userId, user] of room.users.entries()) {
      if (user.name === trimmedName) {
        toRemove.push(userId);
      }
    }
    for (const userId of toRemove) {
      room.users.delete(userId);
      room.votes.delete(userId);
    }

    room.users.set(socket.id, { id: socket.id, name: trimmedName });
    room.votes.delete(socket.id);

    // First person to join becomes the room owner (the creator auto-joins first)
    if (!room.ownerName) {
      room.ownerName = trimmedName;
    }

    reply(ack, { state: serializeRoom(room) });
    broadcastRoom(room);
  });

  socket.on("vote:cast", ({ value } = {}, ack) => {
    const room = getRoom(socket, ack);
    if (!room) return;
    if (room.revealed) { reply(ack, { error: "Votes are revealed. Reset to vote again." }); return; }
    if (!allowedVotes.has(value)) { reply(ack, { error: "Invalid vote value." }); return; }
    room.votes.set(socket.id, value);
    reply(ack, { ok: true });
    broadcastRoom(room);
  });

  socket.on("room:reveal", (ack) => {
    const room = getRoom(socket, ack);
    if (!room) return;
    if (socket.data.name !== room.ownerName) {
      reply(ack, { error: "Only the room owner can reveal votes." });
      return;
    }
    room.revealed = true;
    reply(ack, { ok: true });
    broadcastRoom(room);
  });

  socket.on("room:reset", (ack) => {
    const room = getRoom(socket, ack);
    if (!room) return;
    if (socket.data.name !== room.ownerName) {
      reply(ack, { error: "Only the room owner can reset votes." });
      return;
    }
    room.revealed = false;
    room.votes.clear();
    room.timerStart = Date.now();
    room.timerVersion += 1;
    room.ticketTitle = "";
    reply(ack, { ok: true });
    broadcastRoom(room);
  });

  socket.on("room:title", ({ title } = {}, ack) => {
    const room = getRoom(socket, ack);
    if (!room) return;
    if (socket.data.name !== room.ownerName) {
      reply(ack, { error: "Only the room owner can set the title." });
      return;
    }
    room.ticketTitle = String(title || "").trim().slice(0, 100);
    reply(ack, { ok: true });
    broadcastRoom(room);
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    const room = rooms.get(roomId);
    if (!room) {
      return;
    }
    room.users.delete(socket.id);
    room.votes.delete(socket.id);
    if (room.users.size === 0) {
      rooms.delete(roomId);
      return;
    }
    broadcastRoom(room);
  });
});

const distPath = path.join(__dirname, "dist");
app.use(express.static(distPath));
app.get("*", (req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log(`Server listening on port ${port}`);
});
