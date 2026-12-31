# Web Audio Mixer

A multitrack mixer in plain JavaScript (ES modules, no build step). Its one library, for speed and pitch, is included.
Inspired by https://github.com/jamesfiltness/web-audio-mixer (MIT). The code here is newly written.

Point at anything on the page to read what it does.

## Run

Serve the folder over http(s); `file://` will not work.

    python3 -m http.server 3000      # or: npx serve

Open http://localhost:3000.

## Hosting on GitHub Pages

Live at https://opendomain.github.io/mixer/ (no custom domain needed).

Pages serves the root of the `main` branch, so every push to `main` redeploys the site.
To set it up on a fork: **Settings → Pages → Deploy from a branch → `main` / `(root)`**.

The site runs from a subpath (`/mixer/`), so keep URLs relative: `js/app.js`, not `/js/app.js`.
`.nojekyll` makes Pages publish the files as they are.

## Add songs

In the browser: **Add song…** and select all the track files, or drop the files or their folder on the page. They are stored in IndexedDB on that device.

On the server: put files under `audio/<song>/` and add an entry to `songs.json`.
Tracks are cached by URL, so give a changed file a new URL (for example `bass.mp3?v=2`).
For Creative Commons songs, add a `credit` object; the player shows it under the controls.

## Install as an app

The mixer can be installed: use the install button in the address bar of Chrome or Edge, **Add to Home Screen**
in the share menu on an iPhone or iPad, or **Install app** in the menu of Chrome on Android. It works offline,
with the songs that have been opened before.

## Tracks

Every track is a row, with its volume, **SOLO** and **MUTE** to the left of its waveform. **MORE** opens the EQ, effects,
pan and high-pass filter; it turns green when one of them is in use. The first row is the full mix, with the master volume.

The waveform of the full mix always shows the whole song, with the stems you can hear. Those of the tracks show a part
of it, 10 seconds unless you choose otherwise, and scroll along with the music. To look elsewhere, use the slider above
them, or Shift and the mouse wheel. The part in view is marked on the full mix. Silent tracks are dimmed.

Click a name to fold or unfold its waveform, or use **Fold all**; this is remembered per song.

## Changes during the song

Every change of a control makes a section on that track, named 001, 002 and so on. It starts at the playhead and ends at
the next change on that track, or at the end of the song. The section remembers the change, and makes it again whenever the
song gets there: the controls move by themselves, and exports have the change too.

- A drag is one change, and is repeated as the same movement.
- Before the first section of a track, its controls are as they were. To change a control for the whole song, press
  **Stop** first, so that the section starts at 0.
- Changes made at the same place, for example while the song is paused, share a section. To edit a section, click it,
  pause, and change its controls.
- A new change replaces the rest of an earlier drag of the same control. Later sections stay as they are.
- **×** removes a section and its change. The section before it then runs on.

The sections are part of the mix, so they are saved, shared, undone and reset with it, and versions A and B have their own.
Every song keeps its own on your device, and they come back when you open the song again.
The master volume makes sections on the full mix. Speed and pitch make none.

## Loop a section

Drag across a waveform to choose a section and repeat it; **Loop** turns the repeat on or off.

The buttons above a waveform are its sections; click one to loop that part, with all tracks playing.
**+ Section** names the part you have selected, on the full mix or on one track. Sections added that way are
stored on that device, and are included in the links of **Share mix**. To give a song sections for everyone, list them in `songs.json`, with times in
seconds, and with the name of a `track` if they belong to one:

    "sections": [
      { "name": "Intro", "start": 0, "end": 12.5 },
      { "name": "Verse 1", "start": 12.5, "end": 41 },
      { "name": "Solo", "track": "Lead Guitar", "start": 60, "end": 75.5 }
    ]

## Speed and pitch

**Speed** (50 to 150%) keeps the key, and **Pitch** (up to 12 semitones either way) keeps the speed. Double-click resets.
They apply to exports, but are not part of the saved mix or of links, and go back to normal when you open a song,
unless the song has a match that is on.

The stems play at the chosen speed, and a pitch shifter for each song corrects the key.
It is loaded when first used, and bypassed at 100% and 0 semitones.

## Match to another song

Open **Match to another song** to make a whole song fit a second one, for example for a mashup.

- **This song:** its BPM, key, meter and where bar 1 starts. Type them in from a chart, or use **Estimate from audio**.
  The estimate can be off: check the BPM for half or double, and the key by ear.
- **Make it fit:** the BPM, key and meter of the other song, typed in or copied from a song in the list.
- **Apply match** sets speed and pitch. A tempo may be counted in half or double time when that needs less change, and
  a major key is matched to its relative minor. The match is remembered on this device for each song.
- **Bar sections** marks every 4, 8 or 16 bars from bar 1, to loop phrases. **Export from bar 1** makes the WAV start
  on the downbeat, so that two exports line up when you put them together.

The meter and the chords stay as recorded: the panel warns when the meters do not fit, and looping the parts is the way
to compare the chords. These settings are not part of the saved mix or of links.

## Two songs together

Choose a **Second song** to play it at the same time as the one that is open. Every track of both has its own row, marked
`1 ·` or `2 ·`, with all the usual controls.

- **Timing:** set when song 2 starts, in seconds after song 1. A negative number makes it start first. **Line up** puts
  bar 1 of song 2 on the bar of song 1 that you choose, from the BPM, meter and bar 1 of the songs.
- **Match:** change song 2 to fit song 1, song 1 to fit song 2, or neither. Only that song gets another speed and pitch.
  The Speed and Pitch sliders still change both together.
- Changes and named sections on a track move along with their song. Changes on the full mix stay where they are.
  Moving a song or changing the match starts the undo steps again.

The pair has its own mix, saved on your device; at first it has the track controls that each song was left with.
**Share mix** works when both songs are in `songs.json`: the link also has the timing, the match and the BPM, key,
meter and bar 1 of both. They replace the visitor's timing and match for that pair; a visitor who has two versions of
their own keeps everything until they change something. **Save memory (mono)** loads both songs in mono at 32 kHz; they also export that way. See **Long songs** below.
Choose **none** to go back to one song.

## Long songs and phones

**Play from storage (saves memory)**, in the side panel, keeps the tracks in the storage of the device and only a few
seconds of each in memory. It is on by itself on phones and tablets for large songs and pairs. The first time takes a
little longer, because every track is decoded and stored; this takes about 10 MB per minute of a stereo track.
**Clear downloaded tracks** removes them.

## Effects

**COMP** evens out the loud and quiet parts of a stem. **REVERB** sends the stem to a shared room reverb.
Both are off at 0 %. An export with reverb is 2 seconds longer, so that the last echoes fade out.

## Undo and compare

**Undo** and **Redo** (Ctrl+Z, Ctrl+Y) cover every mix change, including **Reset mix**, until the song is closed.
**A** and **B** are two versions of the mix: B starts as a copy of A, and you can switch between them while playing.
Both are saved. Each has its own undo steps.

## Share a mix

**Share mix** copies a link that opens the song with your mix and all sections of its tracks: the numbered ones with their
changes, and those you named. Everything is in the link itself, so there is no server and nothing is uploaded:

    https://…/mixer/#song=Night+Drive&mix=eJxj4s7LTM8o0U0pyixLZWF1KSr…

The person opening it gets the mix saved with the song on their device. If they already have a mix of the song, the shared
one opens as their other version, and their own sections stay. If they use both versions, theirs is only replaced once they
change something. It works for songs in `songs.json`, not for songs added in the browser.

After `mix=` come the master volume, the settings of each track, and for each section its track number, name, start, end
and every change of a control with its time. They are packed as small numbers, compressed with zlib and written in base64url,
which takes a fifth to a tenth of the space of JSON; `js/share.js` describes the format. Many long drags still make a long link,
and the page warns about it. A link that was damaged or cut off opens its song without the mix.

Links refer to songs by `id`, or else by title, and to tracks by `name`. If you change the names of tracks, links that
people already have lose the settings of those tracks. Links from before this format still work.

## Export

**Export WAV** saves the mix as you hear it, including mutes and solos, as a 16-bit stereo file.
If you share a mix of a Creative Commons song, include its credit.

## Credits

"[Free Music and Free Beer](https://ccmixter.org/files/admiralbob77/38104)" by Admiral Bob feat. SackJo22,
© 2012, licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
The stems in `audio/free-music-and-free-beer/` are the original files, renamed only.

"[A Spatial Voyage From A To B](https://ccmixter.org/files/Kamihamiha/39405)" by Kamihamiha, © 2012,
a remix of "[Spatial voyage from A to B](https://ccmixter.org/files/hansatom/35912)" by Hans Atom, © 2012.
Both are licensed under [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/).
The stems in `audio/a-spatial-voyage-from-a-to-b/` are the original files, renamed only.

[Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) 1.3.2 by Geraint Luff / Signalsmith Audio Ltd.,
[MIT License](js/vendor/signalsmith-stretch.LICENSE.txt). The file is unchanged except for its name.

## Layout

| File | Purpose |
|---|---|
| js/engine.js | Web Audio graph and transport |
| js/match.js | Tempo, key and bar sums, and estimates from the audio |
| js/match-panel.js | The panel that matches a song to another |
| js/pair.js | Two songs on one timeline |
| js/pair-panel.js | The panel for a second song |
| js/meter-worklet.js | AudioWorklet peak meter |
| js/lanes.js | The rows of the full mix and the tracks: waveforms, scrolling and sections |
| js/strip.js | The controls in a row |
| js/automation.js | Changes of the controls, remembered in sections |
| js/waveform.js | `<wave-form>` custom element: drawing, seeking and loop selection |
| js/vendor/ | Signalsmith Stretch, for speed and pitch |
| js/drop.js | Files and folders dropped on the page |
| js/history.js | Undo steps of a mix version |
| js/share.js | Mixes in links |
| js/wav.js | WAV file encoder |
| js/store.js | Cache Storage, IndexedDB and preferences |
| js/knob.js | `<rotary-knob>` custom element |
| js/app.js | UI |
| manifest.webmanifest, icons/ | Name and icons of the installed app |
| sw.js | Offline support for the app files |
| tools/make_demo_audio.py | Regenerates the demo tracks |

Only publish audio you have the rights to. Every track is fully decoded into memory
(about 23 MB per stereo minute at 48 kHz), so very long multitracks may not fit on phones.
