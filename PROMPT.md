# Web Audio Mixer: the full prompt

Part 1 is a single prompt that describes the whole app as it is now. Paste it into an AI coding tool to rebuild
the app or to give it the background for further work. Part 2 lists the original requests, word for word.

---

## Part 1: Ready-to-use prompt

Build a multitrack audio mixer that runs entirely in the browser.

### Constraints

- Plain JavaScript (ES modules), HTML and CSS. No framework and no build step.
- Hosted as static files on GitHub Pages from a subfolder (`/mixer/`), so all URLs are relative. No server code.
- The only library is Signalsmith Stretch (MIT), included in the repo with its license, for speed and pitch.
- Dark theme with a green accent. Works on desktop and phones, and with the keyboard and screen readers.
- Keep the code small and readable, with one file per concern.

### Songs

- `songs.json` lists the songs of the site: id, title, tracks (name and URL), optional credit, optional sections.
- Show the credit and license link for Creative Commons songs.
- People can add their own songs with an **Add song** button, or by dropping files or a folder anywhere on the page.
  - Read subfolders, ignore files that are not audio, and sort by name.
  - Suggest the folder name as the title, and show the number of tracks so that a wrong drop can be cancelled.
- Store imported songs in IndexedDB, and downloaded tracks in Cache Storage. Imported songs can be removed.
- Decode two tracks at a time to limit memory use. Show progress and clear error messages.

### Mixer

- One horizontal row per track, with the controls to the left of the waveform.
  - Always visible: the fader with its meter, SOLO and MUTE. A **MORE** button opens the rest in a row below,
    and turns green when one of those controls is in use.
  - The full mix is the first row, and has only the master fader and its meter.
- The controls of a track:
  - EQ: HIGH (10 kHz shelf), MID (100 Hz to 10 kHz, with a FREQ knob) and LOW (90 Hz shelf), each ±20 dB.
  - COMP and REVERB knobs, 0 to 100%, off by default.
  - PAN, an 80 Hz high-pass filter (HPF), SOLO, MUTE, a fader (-60 to +6 dB) and a peak meter.
- A safety limiter on the output.
- Knobs: drag up or down, Shift for fine control, mouse wheel, arrow keys, double-click to reset.
- The compressor is a one-knob control. A compressor delays the sound slightly, so put one in every channel
  to keep the stems in sync, and compensate for the level it adds.
- The reverb is one shared synthetic room of 2 seconds that is identical every time, so exports match playback.
- Save the mix of each song on the device automatically.

### Playback

- Play, pause, stop and a time display. All stems start at the same instant and stay sample-accurate.
- **Loop**: repeat a selected part or the whole song. Pad shorter stems with silence so that they stay in sync.
- **Speed** from 50 to 150% without changing the pitch, and **Pitch** of ±12 semitones without changing the speed.
  - Play the stems at the chosen speed, and correct the pitch with a single shifter on the whole mix.
  - Load the shifter when it is first used, and bypass it at 100% and 0 semitones.
  - Account for its delay in the playhead and in exports, and make the EQ frequencies follow the speed.
  - Speed, pitch and loops go back to normal when another song is opened.

### Waveforms and sections

- Show a waveform of the full mix, and below it a separate waveform for every track, next to its controls.
- The full mix always shows the whole song. The tracks show 10 seconds, or another length that people can choose,
  and scroll from left to right by themselves: the playhead runs to the middle, and then the waveforms move under it.
  - A slider and Shift with the mouse wheel scroll by hand. Playback takes over again after 3 seconds.
  - Mark the part in view on the full mix. When the device asks for reduced motion, jump instead of scrolling.
- Each waveform can be collapsed by clicking its name, and all of them with a **Fold all** button that becomes
  **Unfold all**. Remember this per song.
- The full mix follows the faders, mutes and solos. The waveform of a silent track is dimmed.
- Click any waveform to jump. Drag across it to select and loop a part, which is highlighted on all of them.
  Double-click clears the selection.
- The full mix and every track have their own named sections, shown as buttons above their waveform.
  - Clicking a section loops that part of the song, with all tracks playing.
  - **+ Section** names the selected part, on the full mix or on one track, and saves it on the device.
  - People can remove the sections they added.
  - Sections for everyone are listed in `songs.json`, with an optional `track`.

### Working on a mix

- **Undo** and **Redo** for every mix change, including **Reset mix**. One drag of a control is one step.
- **A/B**: two saved versions of the mix that can be switched while playing. B starts as a copy of A.
- **Share mix**: copy a link that holds the mix after the `#`, so that no server is needed.
  - Limit all values from a link to the range of the controls, because anyone can edit a link.
  - Open a shared mix next to the visitor's own mix, as the other version, instead of replacing it.
  - Links work for the songs of the site, not for imported songs.
- **Export WAV**: render the mix as heard to a 16-bit stereo file, faster than real time, including mutes, solos,
  effects, speed and pitch. Add 2 seconds when reverb is used, so that it can fade out.

### Keyboard shortcuts

- Space plays or pauses, and L turns the loop on or off.
- `[` and `]` set the start and end of the loop at the playhead.
- Ctrl+Z undoes. Ctrl+Y or Ctrl+Shift+Z redoes.

### App

- Installable on phones and computers, with a manifest and an icon of three faders.
- Works offline, including songs that have been opened before.

### Way of working

- Commit each feature separately, with a clear message, on a branch. Do not push without asking.
- Test in a real browser before each commit: compare rendered audio with the expected result, check that stems
  stay in sync, and check the layout on desktop and phone.
- Keep the README up to date.

---

## Part 2: Original requests

The mixer already existed when these began, with songs, channel strips, meters, saved mixes and offline use.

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
