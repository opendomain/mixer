# Web Audio Mixer: the full prompt

Part 1 is a single prompt that describes the whole app as it is now. Paste it into an AI coding tool to rebuild
the app or to give it the background for further work. Part 2 lists the requests that shaped it, word for word.

---

## Part 1: Ready-to-use prompt

Build a multitrack audio mixer that runs entirely in the browser.

### Constraints

- Plain JavaScript (ES modules), HTML and CSS. No framework and no build step.
- Hosted as static files on GitHub Pages from a subfolder (`/mixer/`), so all URLs are relative. No server code.
- The only library is Signalsmith Stretch (MIT), included in the repo with its license, for speed and pitch.
- Dark theme with a green accent. Works on desktop and phones, and with the keyboard and screen readers.
- Keep the code small and readable, with one file per concern.

### Page

- A side panel with the songs, and a main area. On phones, the side panel is above the main area.
- The main area has, from top to bottom:
  - Play/Pause, Stop, Loop, the time (`00:00.0 / 00:00.0`), Undo, Redo, A/B, Export WAV, Share mix, Reset mix, and
    Remove song for imported songs.
  - Fold all, the choice of how much the tracks show, and the slider that scrolls them.
  - The full mix, and one row per track.
  - Speed and Pitch, a line for messages, the credit of the song, and short instructions.
- The playback and mix controls are disabled until the song is loaded.
- Everything has a tooltip that says what it does, in plain words, with the keyboard shortcut and what a double-click does.
  Knobs also show their value, and disabled buttons say what is needed first.

### Songs

- `songs.json` lists the songs of the site. `credit`, `sections` and the `track` of a section are optional:

      { "songs": [ {
        "id": "my-song", "title": "My Song",
        "credit": { "artist": "…", "url": "…", "license": "CC BY 3.0", "licenseUrl": "…" },
        "sections": [ { "name": "Solo", "track": "Lead Guitar", "start": 60, "end": 75.5 } ],
        "tracks": [ { "name": "Lead Guitar", "url": "audio/my-song/lead-guitar.mp3" } ]
      } ] }

- Include two short original demo songs, made by a script, and two Creative Commons songs with 6 and 7 tracks.
- Show the credit of Creative Commons songs, with links to the song and the license.
- The side panel lists all songs and highlights the open one. For each it shows the number of tracks, and how many are
  downloaded or that the song is on this device. The first song opens with the page.
- People can add their own songs with an **Add song** button, or by dropping files or a folder anywhere on the page.
  - For a drop: show an overlay while files are over the page, read subfolders, ignore hidden files and files that are
    not audio, and sort by name with numbers in order (2 before 10).
  - Ask for a title. Suggest the folder name, and show the number of tracks so that a wrong drop can be cancelled.
  - Name the tracks after the files, without the extension and with spaces for underscores. Number equal names.
- Store imported songs in IndexedDB, and ask the browser not to clear them. **Remove song** asks for confirmation,
  because it cannot be undone, and also deletes the saved mix, sections and folded waveforms of the song.
- Keep downloaded tracks in Cache Storage by their URL, so a changed file needs a new URL. **Clear downloaded tracks** deletes them, and the panel shows the storage used.
- Download the tracks of a song at the same time, but decode two at a time to limit memory use.
- Show progress and clear error messages. Opening another song cancels the one that is loading.

### Mixer

- One horizontal row per track, with the controls to the left of the waveform. In narrow windows they are above it.
  - Always visible: the fader with its meter and level in dB, SOLO and MUTE. A **MORE** button opens the rest in a row
    below, and turns green when one of those controls is in use.
  - The full mix is the first row, and has only the master fader and its meter.
- The controls of a track:
  - EQ: HIGH (10 kHz shelf), MID (100 Hz to 10 kHz, with a FREQ knob) and LOW (90 Hz shelf), each ±20 dB.
  - COMP and REVERB knobs, 0 to 100%, off by default.
  - PAN, an 80 Hz high-pass filter (HPF), SOLO, MUTE, a fader and a peak meter.
- Faders go from -60 dB, which is silent and shown as -∞, to +6 dB in steps of 0.5. Double-click sets 0 dB.
- Several tracks can be soloed at once. MUTE wins over SOLO.
- Knobs: drag up or down, Shift for fine control, mouse wheel, arrow keys. Double-click or Home resets. FREQ is
  logarithmic.
- Signal path: high-pass filter, low, mid, high, pan, compressor, fader, master fader, limiter. The reverb is fed after
  the fader, so mutes, solos and the fader also apply to it.
- The compressor is a one-knob control: more means a lower threshold (down to -30 dB) and a higher ratio (up to 4:1).
  A compressor delays the sound slightly, so put one in every channel to keep the stems in sync, and compensate for the
  level it adds.
- The reverb is one shared synthetic room of 2 seconds that is identical every time, so exports match playback.
  Keep the bass out of it.
- A safety limiter on the output, at -1 dB. Changes to the controls are smoothed, so that they do not click.
- Meters run in an AudioWorklet, about 30 times a second.
- Save the mix of each song with its sections on the device automatically: shortly after a change, and when another song
  is opened or the page closes. Opening a song loads its own mix and sections.
  Saved mixes name their tracks, so they survive a change in the order of the tracks.

### Playback

- Play, pause, stop and a time display. All stems start at the same instant and stay sample-accurate.
- Stop returns to the start of the song, or of the loop when it is on. So does the end of the song.
- **Loop**: repeat a selected part or the whole song, exact to the sample. Pad shorter stems with silence so that they
  stay in sync.
  - Turning the loop on outside the part jumps to its start. Turning it off keeps the part selected.
  - Playback that starts after the loop runs on to the end of the song.
- **Speed** from 50 to 150% without changing the pitch, in steps of 5, and **Pitch** of ±12 semitones without changing
  the speed. They apply when the slider is released, and a double-click resets them.
  - Play the stems at the chosen speed, and correct the pitch with one shifter for each song.
  - Load the shifter when it is first used, and bypass it at 100% and 0 semitones. If it cannot be loaded, say so and
    go back to normal.
  - Account for its delay in the playhead and in exports, and make the EQ frequencies follow the speed.
  - They are not part of the mix: they are not saved, shared or reset with it.
- Speed, pitch and loops go back to normal when another song is opened, unless that song has a match that is on.

### Match to another song

- A panel that is closed at first, to make the whole of one song fit another one, as for a mashup.
- For this song: BPM, key, meter (4/4, 3/4, 6/8 or 12/8) and the time of bar 1, typed in, taken from `songs.json`
  (`"match": { "bpm": 104, "key": "Am", "meter": "4/4" }`) or estimated from the audio. Leave drum tracks out of the
  key estimate. For the other song: BPM, key and meter, typed in or copied from a song in the list.
- **Apply match** sets speed and pitch. Count the target in half or double time (also triplets with 6/8 and 12/8) when
  that needs less change. Shift the key by -6 to +5 semitones so that the notes agree; major and minor stay, so they
  meet as relatives. Moving a speed or pitch slider, or **Turn off**, ends the match.
- Say in plain words what is changed, and warn about large changes and meters that do not fit. Meter and chords are
  never changed.
- Optional sections of the full mix every 4, 8 or 16 bars from bar 1, and an export that starts at bar 1.
- Keep all this on the device for each song. It is not part of the mix or of links.

### Two songs together

- Choose a second song to play with the open one on one timeline. All tracks of both are rows, named `1 · …` and `2 · …`,
  and the rows of the second are marked. Everything that works on tracks works on them.
- Set when song 2 starts relative to song 1, also before it (-3600 to 3600 s), by typing, nudging, or lining up its
  bar 1 with a chosen bar of song 1. Put silence before the later song.
- Match song 2 to song 1, song 1 to song 2, or neither. Each song has its own speed, pitch shifter and reverb; delay an
  unshifted song by the latency of the shifter, so that both stay in time. The global sliders apply to both.
- Move changes and named sections of a track with its song. Start undo again when the timing or match changes.
- Show the named sections of both songs, optional bar sections of the unchanged song, and both credits.
- Save the pair's mix and timing on the device, starting from the track controls of each song.
- Share the pair by link when neither song is imported: add the timing, match and what is known of both songs as
  `two=<data>`. Use them for this pair only, do not overwrite what the visitor knows of each song, and store nothing
  from the link while the visitor's two versions are being kept.

### Waveforms and sections

- Show a waveform of the full mix, and below it a separate waveform for every track, next to its controls.
- The full mix always shows the whole song. The tracks show 5, 10, 20, 30 or 60 seconds or the whole song. The default is
  10 seconds, and the choice is remembered.
- The tracks scroll from left to right by themselves: the playhead runs to the middle, and then the waveforms move under
  it.
  - A slider and Shift with the mouse wheel scroll by hand. Playback takes over again after 3 seconds.
  - Mark the part in view on the full mix. When the device asks for reduced motion, jump instead of scrolling.
- Each waveform can be collapsed by clicking its name, and all of them with a **Fold all** button that becomes
  **Unfold all**. Remember this per song. The controls of a folded track stay visible.
- The full mix follows the faders, mutes and solos. The waveform of a silent track is dimmed.
- The part that has been played is green.
- Click any waveform to jump, also while playing. Drag across it to select and loop a part of at least 0.1 seconds, which
  is highlighted on all of them. Double-click clears the selection.
- With the keyboard, the full mix is a slider: the arrow keys move 5 seconds, and Home and End go to the start and end.
- The full mix and every track have their own named sections, shown as buttons above their waveform in the order of the
  song. The button of the selected part is highlighted, and its tooltip shows the times.
  - Clicking a section loops that part of the song, with all tracks playing.
  - **+ Section** asks for a name for the selected part, on the full mix or on one track, and saves it on the device.
    It is disabled when nothing is selected, or when that row already has a section for the part.
  - These sections are saved per song and included in shared links. They are the same for A and B, and stay after a reset.
  - People can remove the sections they added.
  - Sections for everyone are listed in `songs.json`, with an optional `track`.

### Changes during the song

- Every change of a control automatically makes a new section on that track, named by a counter with 3 digits: 001, 002
  and so on, with one counter for the whole song. The master fader makes sections on the full mix. Speed and pitch make none.
- The section starts at the playhead and ends at the next change on that track, or at the end of the song.
- The section remembers the change and makes it again whenever the song gets there. The controls on the page move along.
  - At any place, the controls are the mix without sections plus all changes up to that place. So before the first section
    of a track, its controls are as they were, and jumping, looping and stopping always give the right values.
  - A drag is one change, and is repeated as the same movement.
  - Changes at the same place, such as while the song is paused, share a section. This is also how to edit one.
  - A new change replaces the rest of an earlier drag of the same control. Later sections stay as they are.
- Schedule the changes ahead on the audio clock, so that they are on time in loops, at other speeds, in hidden tabs and
  in exports.
- Show these sections in violet between the named ones, highlight the current one, and mark their starts on the waveform.
  The tooltip shows the change. Clicking a section loops it, and × removes it together with its change.
- Keep the sections in one line that is always there and can be scrolled, so that the page does not move during use.
- The sections are part of the mix: saved, shared, undone, reset and exported with it, and separate for A and B.

### Working on a mix

- **Undo** and **Redo** for every mix change, including **Reset mix**. One drag of a control is one step. Keep up to 100
  steps for each version, until the song is closed.
- **Reset mix** asks for confirmation, and then puts all controls of the current version back to their defaults.
- **A/B**: two saved versions of the mix that can be switched while playing. B starts as a copy of A. Each has its own
  undo steps, and the version last used opens with the song.
- **Share mix**: copy a link that holds the title of the song and the mix with all sections after the `#`, so that no
  server is needed: `#song=Night+Drive&mix=<data>`.
  - The data has everything to make the sections of each track again: the track number, name, start and end, and every
    change with its control, value and time. It also has the song id, the names of the tracks, the counter, the master
    volume, the settings that differ from the defaults, and the sections that people named.
  - Encode it as a row of whole numbers of variable length, with differences within a drag, and then zlib and base64url.
    Start with a format number. Older links keep working.
  - If copying fails, show the link. Warn when it is so long that some apps may cut it off.
  - Limit all values from a link to the range of the controls, and the size of the unpacked data, because anyone can edit
    a link. A damaged link opens its song without the mix and says so.
  - Opening a link makes its sections again and saves them with the song. Named sections are added to the visitor's own,
    without doubles.
  - Open a shared mix next to the visitor's own mix, as the other version, instead of replacing it. If the visitor uses
    both versions, do not save it until they change something. If they already have the same mix, just show that version.
  - After a change, remove the mix from the page address.
  - A link that is pasted into the open page works too.
  - Links work for the songs of the site, not for imported songs.
- **Export WAV**: render the mix as heard to a 16-bit stereo file, faster than real time, including mutes, solos,
  effects, speed and pitch. Add 2 seconds when reverb is used, so that it can fade out.
  - Always export the whole song, also when a loop is on.
  - Name the file after the song, with the speed and pitch if they are changed: `Night Drive (75%).wav`.
  - The mixer stays usable during an export, and people can open another song.

### Keyboard shortcuts

- Space plays or pauses, unless a button or other control has the focus. L turns the loop on or off.
- `[` and `]` set the start and end of the loop at the playhead.
- Ctrl+Z undoes. Ctrl+Y or Ctrl+Shift+Z redoes. On a Mac, Cmd works too.

### App

- Installable on phones and computers, with a manifest and an icon of three faders.
- Works offline, including speed and pitch, and songs that have been opened before.
- When online, always load the newest version of the app, and use the stored one only when offline.

### Way of working

- Commit each feature separately, with a clear message, on a branch. Do not push without asking.
- Test in a real browser before each commit: compare rendered audio with the expected result, check that stems
  stay in sync, and check the layout on desktop and phone.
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
