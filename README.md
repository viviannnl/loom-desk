# Loom

A ball of 6,000 strands that sits in the middle of a dashboard and watches your
Claude Code sessions. Each time a session does something (runs a command, edits a
file, replies), Loom reaches a tentacle over and touches that session's card.

![Loom, simulated demo](docs/demo.png)

*The picture is the simulated demo (`sim.html`), not real sessions.*

## Run it

Needs Node 18 or newer. There is nothing to install.

```
git clone https://github.com/viviannnl/loom-desk
cd loom-desk
node server.mjs
```

Then open <http://localhost:8421>.

No Claude Code on your machine? Open `sim.html` directly in a browser. It is the
same creature tending a made-up render farm, with no helper needed.

## What you see

- Up to eight cards, one per session that changed in the last 24 hours: title,
  folder, time since the last action, the last three actions, and a strip of the
  last 24 actions (dark = tool call, light = reply, grey = your message).
- A tag per card: `working` (an action in the last 25 seconds), `replied` (the
  last thing was a reply), `quiet` (nothing for 10 minutes).
- Loom touches a card when its session does something. Grab Loom and shake it and
  it gets dizzy. Pause and it sleeps. Click a panel and it pokes where you clicked.
- Twelve colours, light and dark.

## Loom as a desktop pet (macOS)

![Loom lying on a window edge](docs/pet.png)

Loom can also live on your desktop. It lies on the top edge of your frontmost
Terminal window, and when one of your sessions does something it reaches a
tentacle to that session: into the window if its tab is showing, or to its tab
in the tab bar if it is in the background.

```
cd pet
npm install
npm start
```

Start it from Terminal. A "Loom" item appears in the menu bar with Sleep,
Colour and Quit. The pet starts in Sakura, a pale pink; the colour you pick
is remembered. You can grab Loom, drag it, and shake it dizzy; everything
else on screen clicks through as normal.

What the pet needs and reads:

- macOS with the Xcode command line tools (it compiles a 40-line Swift helper
  that reports window positions; that part needs no permission).
- The built-in Terminal app. Tab positions come from the accessibility
  interface, so Terminal needs Accessibility permission (System Settings >
  Privacy & Security). Without it Loom still sits on the window but cannot find
  the tabs.
- `~/.claude/sessions/<pid>.json`, to learn which process runs which session,
  and `ps`, to learn which terminal device each process is on. Read-only.

Pet limits: main display only; other terminal apps are recognised as places to
sit but their tabs are not located; tab positions refresh every 1.5 seconds.

CPU: about 16% of one core on an M1 Mac,
counting all its processes. It draws only the area round Loom, at 20 frames a
second while resting and 60 while a tentacle is out. `LOOM_FPS=15 npm start`
sets a different resting frame rate.

## What the helper does, and does not do

`server.mjs` reads the session records Claude Code keeps under
`~/.claude/projects` and serves the page.

- It only reads. It never writes to or deletes a session record.
- It listens on `127.0.0.1` only and rejects requests for any other host name.
- It sends nothing off your machine. The page loads no outside scripts or fonts.
- For shell commands it shows the command's description, never the command text.
- It does show the first 72 characters of replies and of your own messages, so
  think before you screen-share it.

Settings, as environment variables: `PORT` (default 8421) and `LOOM_ROOT`
(default `~/.claude/projects`).

## Limits

- The session record format is not a public interface. This was written against
  the records one machine produced in December 2026 and may need changes when
  the format moves.
- Tested on macOS with Chrome. Nothing in it is Mac-specific, but other systems
  are untried.
- `replied` means the last recorded thing was a reply. Loom cannot tell whether a
  session is waiting on a permission prompt.
- The fur needs WebGL. Without it the tentacles and face still draw.

## Files

| File | What it is |
|---|---|
| `index.html` | The live board and the creature |
| `server.mjs` | The local read-only helper |
| `sim.html` | The simulated demo, no helper needed |
| `tokens.css` | Colour, spacing and type values both pages use |
| `watch.mjs` | Reads the session records; shared by the helper and the pet |
| `pet/` | The desktop pet: Electron shell, Swift window helper, tab locator |

## Licence

MIT. See `LICENSE`.
