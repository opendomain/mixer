# Web Audio Mixer: the full prompt

Part 1 is a single prompt that describes the whole app as it is now. Paste it into an AI coding tool to rebuild
the app or to give it the background for further work. Part 2 lists the requests that shaped it, word for word.

Some files cannot be made from text: the two Creative Commons songs, the pitch-shifting library and the icon images.
**Files to fetch**, at the end of Part 1, says where each comes from.

---

## Part 1: Ready-to-use prompt

Build a multitrack audio mixer that runs entirely in the browser. It can also match one song to another, and play two
songs at once.

### Constraints

- Plain JavaScript (ES modules), HTML and CSS. No framework and no build step.
- Hosted as static files on GitHub Pages from a subfolder (`/mixer/`), so all URLs are relative. No server code.
  Include `.nojekyll`.
- The only library is Signalsmith Stretch (MIT), included in the repo with its license, for speed and pitch.
- Works on desktop and phones, and with the keyboard and screen readers.
- Keep the code small and readable, with one file per concern.

### Files

| File | Purpose |
|---|---|
| `index.html`, `styles.css` | The page, with `<template>`s for a track row and for the settings of one song of a pair |
| `js/app.js` | Loading songs, versions of the mix, saving, links, export, keyboard |
| `js/engine.js` | Web Audio graph, playback, loop, speed and pitch, offline render |
| `js/automation.js` | Numbered sections that remember changes, and the state of the controls at any time |
| `js/history.js` | Undo and redo of one version |
| `js/lanes.js`, `js/strip.js`, `js/knob.js`, `js/waveform.js` | Track rows, their controls, `<rotary-knob>`, `<wave-form>` |
| `js/meter-worklet.js` | Peak meter |
| `js/match.js`, `js/match-panel.js` | Tempo, key and bar sums, estimates from audio, and the match panel |
| `js/pair.js`, `js/pair-panel.js` | Two songs on one timeline, and their panel |
| `js/share.js` | Mixes in links |
| `js/stream.js` | Tracks kept in storage, and scheduling their pieces |
| `js/store.js` | Cache Storage, IndexedDB and localStorage |
| `js/drop.js`, `js/wav.js` | Dropped files and folders, WAV encoder |
| `js/vendor/` | Signalsmith Stretch and its license |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installable, offline app |
| `songs.json`, `audio/<song>/` | The songs of the site |
| `tools/make_demo_audio.py` | Makes the two demo songs |

### Look

- Dark: background `#16181b`, panels `#24272c`, lines `#3a3f47`, green accent `#4cc38a`, `system-ui` at 14 px.
- Pressed buttons are dark green (`#23704e`); SOLO amber (`#b58900`), MUTE red (`#b33a3a`), HPF blue (`#2f6fb3`).
  Knobs are grey (EQ high and low), blue (MID, FREQ), violet (COMP, REVERB) or red (PAN). Violet is `#b48cff`.
- A 220 px side panel and the main area. In each row the controls take 300 px and the waveform the rest; below 900 px the
  controls go above the waveform, and below 640 px the side panel goes above the main area. On wide screens a folded row
  puts its controls on one line.

### Page

The main area has, from top to bottom:

1. Play/Pause, Stop, Loop, the time (`00:00.0 / 00:00.0`), Undo, Redo, A/B, Export WAV, Share mix, Reset mix, and
   Remove song for imported songs.
2. **Second song**, and below it, for a pair, the panel **Timing and match of the two songs**.
3. Fold all, **Tracks show** (how much of the song), and the slider that scrolls the tracks.
4. The full mix, and one row per track.
5. Speed and Pitch.
6. The panel **Match to another song**, for a single song.
7. A line for messages, the credit of the song, and three short paragraphs of instructions.

The playback and mix controls are disabled until the song is loaded. Everything has a tooltip that says what it does, in
plain words, with the keyboard shortcut and what a double-click does. Knobs also show their value, and disabled buttons
say what is needed first.

### Songs

- `songs.json` lists the songs of the site. `credit`, `sections`, `match` and the `track` of a section are optional:

      { "songs": [ {
        "id": "my-song", "title": "My Song",
        "credit": { "artist": "…", "url": "…", "license": "CC BY 3.0", "licenseUrl": "…" },
        "match": { "bpm": 104, "key": "Am", "meter": "4/4" },
        "sections": [ { "name": "Solo", "track": "Lead Guitar", "start": 60, "end": 75.5 } ],
        "tracks": [ { "name": "Lead Guitar", "url": "audio/my-song/lead-guitar.mp3" } ]
      } ] }

- Its four songs, in this order (ids and file names are the titles and track names in lower case with hyphens):

| Title | Tracks | Extra |
|---|---|---|
| Night Drive | Drums, Bass, Keys, Lead | demo; `match` 104, `Am`, `4/4`; sections `Bars 1–4` 0–9.231, `Bars 5–8` 9.231–18.462 |
| Sunday Morning | Drums, Bass, Keys, Lead | demo; `match` 86, `C`, `4/4`; sections `Bars 1–4` 0–11.163, `Bars 5–8` 11.163–22.326 |
| Free Music and Free Beer | Drums, Bass, Rhythm Guitar, Lead Guitar, Piano, Organ, Vocals | Admiral Bob feat. SackJo22, CC BY 3.0, https://ccmixter.org/files/admiralbob77/38104 |
| A Spatial Voyage From A To B | Drums, Bass Guitar, Guitars, Synths, FX, Vocals | Kamihamiha, remixing Hans Atom, CC BY 3.0, https://ccmixter.org/files/Kamihamiha/39405 |

- The demos are made by a Python script (standard library and ffmpeg): 8 bars of 4/4 and 1 s of tail, mono 44.1 kHz,
  96 kbit/s MP3, with synthesized sounds and the folder name as random seed.
  - Drums: kick on beats 1 and 3, snare on 2 and 4, hi-hat in eighths.
  - Bass: eighths on the root of the chord, two octaves down, with every fourth one an octave higher. Keys: the chord,
    held for the bar.
  - Lead: a pattern of eighths, where step `n` is note `n % 3` of the chord, `1 + n // 3` octaves up.
  - Night Drive: 104 BPM, chords Am F C G, lead `0 – 1 2 – 3 2 –`. Sunday Morning: 86 BPM, C Am Dm G,
    lead `2 – – 1 0 – 1 –` (`–` is a rest).
- Show the credit of Creative Commons songs, with links to the song and the license; for a pair, both.
- The side panel lists all songs and highlights the open one, or both of a pair. For each it shows the number of tracks,
  and how many are downloaded or that the song is on this device. The first song opens with the page.
- People can add their own songs with an **Add song…** button, or by dropping files or a folder anywhere on the page.
  - For a drop: show an overlay while files are over the page, read subfolders, ignore hidden files and files that are
    not audio, and sort by name with numbers in order (2 before 10).
  - Ask for a title. Suggest the folder name, and show the number of tracks so that a wrong drop can be cancelled.
  - Name the tracks after the files, without the extension and with spaces for underscores. Number equal names.
- Store imported songs in IndexedDB, and ask the browser not to clear them. **Remove song** asks for confirmation,
  because it cannot be undone, and also deletes the saved mix, sections, match and folded waveforms of the song.
- Keep downloaded tracks in Cache Storage by their URL, so a changed file needs a new URL. **Clear downloaded tracks**
  deletes them, and the panel shows the storage used.
- Download the tracks of a song at the same time, but decode two at a time to limit memory use.
- Show progress and clear error messages. Opening another song cancels the one that is loading.

### Play from storage

- A **Play from storage (saves memory)** checkbox in the side panel. It applies to single songs and pairs. On devices with
  a coarse pointer it is on by itself when the song or pair would be more than 200 MB decoded, judged by the first track
  of each song. Remember the visitor's choice.
- Decode one track at a time, and store it in IndexedDB `mixer-pieces` as 5-second pieces of 16-bit samples, scaled by
  its peak when that is over full scale. Then store its length, sample rate, channels, scale and waveform power, last, so
  that only complete tracks are used. The key is the URL (or song id and track name for imports) and the sample rate or
  `lite`. A stored track is not downloaded or decoded again.
- Keep at most 4 pieces of a track in memory. During playback, schedule the pieces one after another on the audio clock,
  4 s ahead, from the meter messages. Keep loops, speed and the start of a later song exact; no silence is added in
  memory. Start the clock only when the first pieces are read. A piece that is late starts further on, to stay in time.
- Export with `OfflineAudioContext.suspend`, reading more every 5 s; where that is missing, read everything first.
- Estimates read the first 120 s from storage.
- If storing fails, load the tracks in memory and say so. **Clear downloaded tracks** also empties the pieces, and
  **Remove song** deletes those of the song.
- A module of its own, `js/stream.js`.

### Mixer

- One horizontal row per track, with the controls to the left of the waveform.
  - Always visible: the name, SOLO, MUTE, **MORE**, the fader with its meter and level in dB, and **+ Section**. MORE
    opens the other controls in a row below, and turns green when one of them is in use.
  - The full mix is the first row, and has only the master fader, its meter and **+ Section**.
- The controls behind MORE:
  - EQ: HIGH (10 kHz shelf), MID (peaking, with a FREQ knob from 100 Hz to 10 kHz, default 1 kHz) and LOW (90 Hz shelf),
    each ±20 dB.
  - COMP and REVERB knobs, 0 to 100%, off by default.
  - PAN (-1 to 1), and an 80 Hz high-pass filter (HPF).
- Faders go from -60 dB, which is silent and shown as -∞, to +6 dB in steps of 0.5. Double-click sets 0 dB.
- Several tracks can be soloed at once. MUTE wins over SOLO.
- Knobs turn 270°. Drag up or down (160 px for the whole range, 800 px with Shift), mouse wheel or arrow keys (2.5% a
  step). Double-click or Home resets. FREQ is logarithmic.
- Signal path: high-pass filter (10 Hz when off), low, mid, high, pan, compressor, fader, master fader, limiter. The
  reverb is fed after the fader, so mutes, solos and the fader also apply to it.
- The compressor is a one-knob control: with `c` from 0 to 1, threshold -30c dB, knee 10c, ratio 1 + 3c, attack 10 ms,
  release 200 ms, and -5c dB of gain to make up for the level the browser adds. It delays the sound slightly, so put one
  in every channel or in none, to keep the stems in sync. It comes after the panner, which keeps the panning right.
- The reverb is a synthetic room of 2 seconds: seeded noise that fades by 60 dB and gets duller, starting after 12 ms, so
  it is the same every time and exports match playback. A 180 Hz high-pass keeps the bass out. The send gain is
  `2.5 × (reverb / 100)²`.
- A safety limiter on the output: threshold -1 dB, ratio 20, attack 3 ms, release 100 ms. Changes to the controls are
  smoothed (time constant 15 ms), so that they do not click.
- Meters run in an AudioWorklet, about 30 times a second, from -60 to 0 dB: yellow above -18, red above -6.
- Save the mix of each song with its sections on the device automatically: 300 ms after a change, and when another song
  is opened or the page closes. Opening a song loads its own mix and sections. Saved mixes name their tracks, so they
  survive a change in the order of the tracks. Limit every stored value to the range of its control.

### Playback

- Play, pause, stop and a time display. All stems are scheduled for the same instant and stay sample-accurate.
- Stop returns to the start of the song, or of the loop when it is on. So does the end of the song.
- **Loop**: repeat a selected part or the whole song, exact to the sample. Pad shorter stems with silence so that they
  stay in sync.
  - Turning the loop on outside the part jumps to its start. Turning it off keeps the part selected.
  - Playback that starts after the loop runs on to the end of the song.
- **Speed** from 50 to 150% without changing the pitch, in steps of 1, and **Pitch** of ±12 semitones without changing
  the speed. They apply when the slider is released, and a double-click resets them.
  - Play the stems at the chosen speed (`playbackRate`), and correct the pitch with one shifter for each song:
    `semitones = pitch - 12·log2(speed)`, with `tonalityHz` 8000 at normal speed and 0 otherwise.
  - Load the shifter when it is first used, and bypass it at 100% and 0 semitones. If it cannot be loaded, say so and
    go back to normal.
  - Account for its delay in the playhead and in exports, and multiply the filter frequencies by the speed.
  - They are not part of the mix: they are not saved, shared or reset with it.
- Speed, pitch and loops go back to normal when another song is opened, unless that song has a match that is on.

### Match to another song

A panel that is closed at first, to make the whole of one song fit another one, as for a mashup.

- **This song:** BPM (20 to 400), key (12 major and 12 minor), meter (4/4, 3/4, 6/8 or 12/8) and the time of bar 1. Fill
  them from this device, else from `songs.json`. They can also be typed, set with **Set at playhead** (bar 1), or guessed
  with **Estimate from audio**.
- **Make it fit:** BPM, key and meter of the other song, typed in, or with **Copy from** a song whose BPM is known.
- **Apply match** sets speed and pitch. A report says in plain words what changes, marked ✓ or !.
  - Speed is target BPM ÷ song BPM. Also try counting the target in half or double time, and in three times or a third
    when either meter is 6/8 or 12/8, and take the smallest change. Limit it to 50–150% and say when the tempos are too
    far apart. Warn above 8%.
  - Pitch is -6 to +5 semitones, so that the notes of the key signatures agree. Major and minor stay, so they meet as
    relatives. Name the relation before the shift: same key, relative, neighbouring or clashing. Warn above 3 semitones.
  - 6/8 and 12/8 fit each other. Other different meters get a warning. Meter and chords are never changed.
  - Keep the exact matched speed, although the slider shows whole percents. Moving a speed or pitch slider, or
    **Turn off**, ends the match. While it is on, a change in the panel applies at once.
- **Bar sections** every 4, 8 or 16 bars from bar 1, as sections of the full mix named `Grid 1–4`, `Grid 5–8` and so on.
  A bar has 4, 3, 2 or 4 beats in 4/4, 3/4, 6/8 and 12/8. Leave out a last part shorter than half, and any that doubles a
  named section.
- **Export from bar 1** starts the WAV on the downbeat.
- Keep all this on the device for each song. It is not part of the mix or of links.

**Estimates from audio**, from the first 120 s of all stems, mono, at about 11 kHz:

- BPM: the rise of the log spectrum (window 512, hop 128), then autocorrelation from 45 to 200 BPM, favouring tempos near
  100, refined over 4, 8 and 16 beats. Bar 1 is at the phase of the beat where the rises are strongest.
- Key: add the spectral peaks from 65 to 2000 Hz (window 8192) to 12 notes, and take the best correlation with the
  Krumhansl–Kessler major and minor profiles. Leave out tracks named like drums or percussion.

### Two songs together

- **Second song** plays another song with the open one on one timeline; **none** goes back. All tracks of both are rows,
  named `1 · …` and `2 · …`, and the rows of the second have a blue left border. Everything that works on tracks works on
  them. The pair has the id `a+b` and the title `A + B`.
- **Timing:** seconds from the start of song 1 to the start of song 2, negative when song 2 starts first (-3600 to 3600):
  typed, or nudged by -1, -0.05, +0.05 and +1 s. **Line up** puts bar 1 of song 2 on a chosen bar of song 1; it needs the
  BPM and meter of song 1. Put silence before the later song.
- **Match:** change song 2 to fit song 1, song 1 to fit song 2, or neither. The report says which song changes. Each song
  has its own speed, pitch shifter and reverb; delay an unshifted song by the latency of the shifter, so that both stay
  in time. The global sliders apply on top to both.
- Each song has its own BPM, key, meter, bar 1 and **Estimate from audio**, shared with its match panel.
- Changes and named sections of a track move with its song. Those of the full mix stay. Start undo again when the timing
  or match changes. Store where each song was, so that saved times can be moved when the pair is opened again.
- Show the named sections of both songs, and optional bar sections counted as in the song that is not changed.
- **Save memory (mono),** off unless chosen: decode both songs at 32 kHz (on an `OfflineAudioContext`) and fold stereo
  to mono, 3 dB louder to make up for what the panner takes off a mono signal. They play and export that way.
- The pair has its own mix and settings, saved on the device. At first it has the track controls of each song's own mix.

### Waveforms and sections

- Show a waveform of the full mix, and a separate waveform for every track, next to its controls.
- The full mix always shows the whole song. The tracks show 5, 10, 20, 30 or 60 seconds or the whole song. The default is
  10 seconds, and the choice is remembered.
- The tracks scroll from left to right by themselves: the playhead runs to the middle, and then the waveforms move under
  it.
  - A slider and Shift with the mouse wheel scroll by hand. Playback takes over again after 3 seconds.
  - Mark the part in view on the full mix. When the device asks for reduced motion, jump instead of scrolling.
- Each waveform can be collapsed by clicking its name, and all of them with a **Fold all** button that becomes
  **Unfold all**. Remember this per song. The controls of a folded track stay visible.
- Draw bars 2 px wide with 1 px gaps on a canvas, redrawn only when something changed.
- The full mix follows the faders, mutes and solos, also their changes during the song. The waveform of a silent track is
  dimmed. The part that has been played is green.
- Click any waveform to jump, also while playing. Drag across it to select and loop a part of at least 0.1 seconds, which
  is highlighted on all of them. Double-click clears the selection.
- With the keyboard, the full mix is a slider: the arrow keys move 5 seconds, and Home and End go to the start and end.
- The full mix and every track have their own sections, shown as buttons above their waveform in the order of the song.
  The button of the selected part is highlighted, and its tooltip shows the times.
  - Clicking a section loops that part of the song, with all tracks playing.
  - **+ Section** asks for a name for the selected part, on the full mix or on one track, and saves it on the device.
    It is disabled when nothing is selected, or when that row already has a section for the part.
  - Named sections are saved per song and included in shared links. They are the same for A and B, and stay after a
    reset. People can remove the ones they added.
  - Sections for everyone are listed in `songs.json`, with an optional `track`.

### Changes during the song

- Every change of a control automatically makes a new section on that track, named by a counter with 3 digits: 001, 002
  and so on, with one counter for the whole song. The master fader makes sections on the full mix. Speed and pitch make none.
- The section starts at the playhead and ends at the next change on that track, or at the end of the song.
- The section remembers the change and makes it again whenever the song gets there. The controls on the page move along.
  - At any place, the controls are the mix without sections plus all changes up to that place. So before the first section
    of a track, its controls are as they were, and jumping, looping and stopping always give the right values.
  - Store points as `[seconds, control, value]`. A drag is one change, and is repeated as the same movement (points at
    least 0.05 s apart).
  - Changes within 0.05 s of a section's start, such as while the song is paused, share it. This is also how to edit one.
  - A new change replaces the rest of an earlier drag of the same control. Later sections stay as they are.
- Schedule the changes 0.2 s ahead on the audio clock, driven by the meter messages, so that they are on time in loops,
  at other speeds, in hidden tabs and in exports.
- Show these sections in violet among the named ones, highlight the current one, and mark their starts on the waveform.
  The tooltip shows the change. Clicking a section loops it, and × removes it together with its change.
- Keep the sections in one line that is always there and can be scrolled, so that the page does not move during use.
- The sections are part of the mix: saved, shared, undone, reset and exported with it, and separate for A and B.

### Working on a mix

- **Undo** and **Redo** for every mix change, including **Reset mix**. One drag of a control is one step (a pause of 1 s
  ends it). Keep up to 100 steps for each version, until the song is closed.
- **Reset mix** asks for confirmation, and then puts all controls of the current version back to their defaults and
  removes its numbered sections.
- **A/B**: two saved versions of the mix that can be switched while playing. B starts as a copy of A. Each has its own
  undo steps, and the version last used opens with the song.
- **Export WAV**: render the mix as heard to a 16-bit stereo file, faster than real time, including mutes, solos,
  effects, changes during the song, speed and pitch. Add 2 seconds when reverb is used, so that it can fade out.
  - Always export the whole song, also when a loop is on.
  - Name the file after the song, with the speed and pitch if they are changed: `Night Drive (75%).wav`.
  - The mixer stays usable during an export, and people can open another song.

### Share mix

Copy a link that holds everything after the `#`, so that no server is needed:
`#song=<title>&mix=<data>`, and for two songs also `&two=<data>`. If copying fails, show the link. Warn when it is longer
than 4000 characters. It works for songs of the site and pairs of them, not for imported songs.

`mix` is a row of bytes, compressed with zlib (`CompressionStream('deflate')`) and written in base64url without padding:

- A number is 7 bits per byte, lowest first, with the high bit set when more follow. A signed number is zigzag encoded
  (0, -1, 1, -2 become 0, 1, 2, 3). A text is its length and UTF-8 bytes. A list is its count and items.
- Times are in milliseconds, settings in thousandths, and booleans 0 or 1. Controls are numbered in this order, which may
  only grow at the end: `fader mute solo high mid midFreq low comp reverb pan hpf`.
- In order: the format number 2; song id; list of track names; signed master volume; section counter; for each track a
  list of (control, signed value) for the settings that are not the default; and a list of sections.
- A section is: track number (0 is the full mix), name, start minus the start of the section before, length, and a list of
  runs. A run is a control and a list of points, each a signed time and a signed value, both as the difference from the
  point before. Times count from the section start through all runs; values start at 0 in each run. Named sections have no
  runs.

`two` is base64url of UTF-8 JSON:
`{ "direction": "none" | "2to1" | "1to2", "offset", "bar", "bars", "songs": [ { "bpm", "key", "meter", "downbeat" } × 2 ] }`.

Older links have only `mix`, which is base64url JSON `{ id, master, strips, sections, count, named }`; keep them working.

Opening a link:

- Find the song or pair by id, or else by title. Make its sections again and save them with the song. Add named sections
  to the visitor's own, without doubles.
- Open a shared mix next to the visitor's own mix, as the other version, instead of replacing it. If the visitor uses
  both versions, do not save it, or any timing from the link, until they change something. If they already have the same
  mix, just show that version.
- For a pair, use the timing, match and song values of the link for that pair only, without overwriting what the visitor
  knows of each song.
- Limit all values to the range of the controls, and the unpacked data to 1 MB, because anyone can edit a link. A damaged
  link opens its song without the mix and says so.
- After a change, remove the mix from the page address. A link that is pasted into the open page works too.

### Keyboard shortcuts

- Space plays or pauses, unless a button or other control has the focus. L turns the loop on or off.
- `[` and `]` set the start and end of the loop at the playhead.
- Ctrl+Z undoes. Ctrl+Y or Ctrl+Shift+Z redoes. On a Mac, Cmd works too.

### Storage

- IndexedDB `mixer`, version 1: `songs` (imported, by id) and `mixes` (by song or pair id:
  `{ master, strips by track name, sections, count, version, other }`; named sections under `sections:<id>`).
- localStorage: `mixer-closed:<id>`, `mixer-match:<id>` (for a song
  `{ song, target, bars, applied, fromBar1 }`, for a pair `{ direction, offset, bar, bars, layout, songs }`) and
  `mixer-zoom`, `mixer-lite` and `mixer-stored`. The app works when storage fails.
- Cache Storage `mixer-tracks-v1` for downloaded tracks.

### App

- Installable on phones and computers, with a manifest (name Web Audio Mixer, short name Mixer, standalone) and an icon
  of three faders, green on dark, also as 180, 192 and 512 px PNG and a maskable one.
- A service worker stores the app files, including the library and `songs.json`, so it works offline, with speed and
  pitch, and with songs that have been opened before. Add every new file to its list.
- When online, always load the newest version of the app, and use the stored one only when offline.

### Files to fetch

- Signalsmith Stretch 1.3.2: `SignalsmithStretch.mjs` from the npm package `signalsmith-stretch`, saved unchanged as
  `js/vendor/signalsmith-stretch.js`, with its MIT license.
- The stems of the two Creative Commons songs, and the PNG icons: copy them from
  https://github.com/opendomain/mixer (`audio/`, `icons/`). The stems are the original ccMixter files, renamed only.

### Way of working

- Commit each feature separately, with a clear message, on a branch. When it is tested, merge it into `main` and push
  without asking, which also publishes the site.
- Test in a real browser before each commit: compare rendered audio with the expected result, check that stems
  stay in sync, and check the layout on desktop and phone.
- With each change, update this file to match, add the request to Part 2, and check both in with the change.
- Keep the README up to date.

---

## Part 2: Original requests

The mixer already existed when these began, with songs, channel strips, meters, saved mixes and offline use.
Short replies and housekeeping, such as deleting branches, are left out.

**1.**

> look for other mixer apps on the web and suggest any new features

**2.**

> ask me each possible new feature step by step.  If i say yes, make the change and commit it and move onto the next

| # | Feature offered | Answer |
|---|---|---|
| 1 | Export the mix as a WAV file | Yes, build it |
| 2 | Waveform seek bar and section looping | Yes, both |
| 3 | Share a mix by link | Yes, build it |
| 4 | Undo/redo and A/B versions | Yes, both |
| 5 | Compressor and reverb on each channel | Yes, both |
| 6 | Speed and pitch controls | Yes, both |
| 7 | Section markers | No, skip it. Then "ask feature 7 again": Yes, and let users add |
| 8 | Add songs by drag and drop | Yes, build it |
| 9 | Install as an app | Yes, build it |

**3.**

> yes, merge it into main and push

**4.**

> i was a seperate visualizer for each track as well as the complete.  each one is collapsible.  allow the ability to create sections on each track

**5.**

> export the full prompt as a MD file

**6.**

> add a fold all button for the waveforms

**7.**

> put the track controls to the left of each track.  make each track control horizontal instead of vertical.  each trach control should have the major buttons of volume control for that track, plus the solo and mute buttons.  all the other controls can be viewed with an expander.  the full mix track uses the master control of just the volume.  make the track wave forms visuals automacically scrollable from left to right

**8.**

> cross check all functionality and make sure it is in the pmompt

**9.**

> everytime the user changes a control, automtically create a new section for that track named after a 3 digit counter that increments each time. that section ends when another control is changed or the end of the track. each section remembers the control change and re-applys it when that section is hit on replays

**10.**

> add instructions hover over everything that describes the functionality of the item

**11.**

> add confirmation for the reset mix and remove song buttons

**12.**

> the share mix should include the song title and all the sections data after a hash in the URL.  if a user opens up a link with the section data after the hash, recreate the section data for each track.  the section data contains all the data needed to recreate it such as the track number, the new control setting, the startand end time, etc.  find a good encoding method.  the session data is also saved per song.  If a user changes a song to play, then that song's session data is loaded

**13.**

> Update the mixer app with the ability to change the whole mix result of one song in the methods identified

The methods were those for combining two songs in a mashup: meter, tempo, key, chords, phrasing and arrangement.

**14.**

> Now update mixer to allow for 2 songs to play at the same time - each with multiple tracks.
> The overall timescale may need to be adjusted so one song starts before the other.  Update the match song ability to match from song1 to song2 or the other way around.

**15.**

> Update the ability to share mix for both songs

**16.**

> Update the prompt.md file with all the new features so that using the prompt will recreate everything

**17.**

> Try to find ways to allow 2 songs to play on a phone

**18.**

> Always update the prompt and check in in with each change

**19.**

> Try another trick to save memory:
> Save tracks to indexDb and only work with a section of the music at a time
