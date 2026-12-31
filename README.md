# GuacdoodleS: Portal Riffs

A 3D rhythm game that runs in the browser. Pick a character in SanctuSonuS, fly through the portal and play their track on a five-lane highway.

There is no build step. Every file in this repository is served as it is, and three.js and the fonts are included in `vendor`.

## Run it on your computer

Browsers block JavaScript modules on pages opened by double-clicking, so start a small web server in this folder:

```powershell
python -m http.server 8000
```

Then open <http://localhost:8000>. The chart editor is at <http://localhost:8000/editor.html>.

## Controls

| Action | Keyboard | Mouse | Touch |
| --- | --- | --- | --- |
| Five lanes | A S D F G | Click a lane, left or right button | Five pads |
| Portal Power, when the ring is full | Space | Click the ring, or middle button | Tap the ring |
| Pause | Esc | Pause button | Pause button |
| Strum, only in strum mode | Enter | | |

Easy uses three lanes, Medium four, and Hard and Expert five. With the mouse, one click plays both notes of a pair, and dragging onto a note with the button held plays it too.

Pressing when there is nothing to hit breaks the combo, drains the vibe and lowers accuracy, so mashing does not work. The riff in the song gets louder while you play it, rings on while you hold a long note, and drops out when you miss. The stage lights follow your playing too: each lane has its own spotlight, and a miss turns them off. On touch screens Expert leaves out the fastest runs so it can be played with two thumbs.

All keys and gamepad buttons can be changed in Settings. Guitar controllers that the browser reports as gamepads use green, red, yellow, blue and orange for the five lanes.

The first time someone presses Play, the game offers a short tutorial. It is also in Settings as **How to play**.

With No Fail on, a song counts as finished, earns stars and helps unlock the boss only if at least half the notes were hit or the vibe never ran out.

Playing on Bluetooth headphones? Open Settings and choose **Calibrate by tapping**.

## Add a real song

Characters without a song of their own play Tobias's. `SHARED_SONG` in `js/characters.js` sets whose song is shared; set it to `null` to lock those characters and mark them "Coming soon" instead. To give a character their own song:

1. Name your MP3 after the character's id and put it in `assets/songs`, for example `assets/songs/guac.mp3`. A file with that name is already there. It is empty, and you should overwrite it.
2. Reload the game. The character now plays it. The game finds the tempo and writes a chart the first time you play the song.

The ids are `guac`, `bodhi`, `gastamon`, `tobias`, `lionel`, `fabio`, `drazzy`, `braxton`, `jaylien`, `weston`, `regiogie`, `gandolph` and `strings`.

Dr. String Fingers is open for now. Once five other characters have songs of their own, players must finish five of them to unlock him.

The empty MP3 and `{}` chart files are placeholders. They mean "no song here yet" and stop the browser reporting missing files.

To set a title, artist or section, edit that character's `song(...)` entry in `js/characters.js`:

```js
song: song('guac', { title: 'Your title', artist: 'Your artist', startTime: 12, endTime: 192, bpm: 140, offset: 0.05 })
```

`startTime` and `endTime` are seconds. Without them the game plays the first 180 seconds. Leave out `bpm` and `offset` to detect them.

Only add music that you have the right to publish. Anything in the repository can be downloaded by anyone.

## Make a chart

A generated chart is a good start. A chart edited by hand plays better.

1. Open `editor.html` and pick a character, or open an audio file.
2. Press **Play** with **Beat clicks** on. If the clicks drift from the music, press **Tap beat** in time with it, or type the BPM and offset.
3. Press **Generate all four** after changing the beat.
4. Edit the notes:
   - Click an empty spot to add a note. Keep dragging right to make it a hold.
   - Drag a note to move it. Drag the end of a hold to change its length.
   - Right-click a note, or select it and press Delete, to remove it.
   - Shift-click selects several. The arrow keys nudge them, and Shift with left or right changes their length.
   - A S D F G add notes at the playhead, also while the song plays.
   - Space plays and pauses. Ctrl+Z undoes. Ctrl with the mouse wheel zooms.
5. Use **½ speed** to check fast parts. The pitch drops too.
6. Press **Export JSON** and save the file as `assets/charts/<id>.json`, replacing the placeholder.

Your edits are also kept in the browser until you clear its data.

Chart format, with times in seconds and lanes from 0 to 4:

```json
{ "bpm": 140, "offset": 0.05, "difficulties": { "easy": [{ "t": 1.2, "lane": 0, "len": 0 }], "medium": [], "hard": [], "expert": [] } }
```

An optional `"sections": [{ "t": 72.84, "energy": 1, "drop": 1 }]` marks the parts of the song. `energy` (0 to 1) sets how lively the world is, and `drop` (0 to 1) sets how hard the lights and camera hit when that part starts.

## Publish on GitHub Pages

1. Push this folder to the `main` branch of a GitHub repository.
2. On GitHub, open **Settings > Pages**.
3. Under **Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`, and save.
4. Wait a minute or two, then open the address shown on that page.

Every later push to `main` updates the site.

The picture and text shown when someone shares the link are in the `og:` lines of `index.html` and in `assets/share.jpg`. They contain the full site address and the game's name, so update them if either changes.

## Where things are

| Path | Contents |
| --- | --- |
| `js/config.js` | Game title, hub name, lanes and timing windows |
| `js/characters.js` | Characters, palettes, art and song settings |
| `js/songs.js`, `js/synth.js`, `js/render.js` | Generated stand-in tracks (used by the game only if an MP3 cannot be decoded), instruments and the mixer |
| `js/audio.js`, `js/scoring.js`, `js/input.js` | Playback and clock, judging, controls |
| `js/lesson.js` | The tutorial's steps |
| `js/chart.js` | Beat detection and chart generation |
| `js/highway.js`, `js/stage.js`, `js/worlds.js`, `js/effects.js` | Everything drawn in 3D |
| `js/ui.js`, `js/main.js` | Menus, HUD and game flow |
| `js/editor.js` | Chart editor |

Add `?autoplay` to the address to watch the game play itself. Scores are not saved in that mode.

three.js is MIT licensed. The fonts use the SIL Open Font License or Apache License 2.0. Their licence files are in `vendor`.
