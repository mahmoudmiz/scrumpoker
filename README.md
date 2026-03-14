# Scrum Poker

Simple scrum poker app with React (Vite) + Node + Socket.IO.

## Local development

1. Install dependencies:
   - `npm install`
2. Start dev servers:
   - `npm run dev`
3. Open `http://localhost:5173`.

The Socket.IO server runs on `http://localhost:3000` in dev. If needed, set:

```
VITE_SOCKET_URL=http://localhost:3000
```

## Production build

1. `npm run build`
2. `npm start`

The server serves the Vite `dist` folder and Socket.IO on the same port.

## Render free deployment notes

Render free services sleep after idle time. Expect a cold start and room drops after inactivity.
