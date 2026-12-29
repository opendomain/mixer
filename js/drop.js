// Track files and folders dropped on the page.

const AUDIO = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|aiff?|weba)$/i;
const isAudio = ({ name, type }) => !name.startsWith('.') && (type.startsWith('audio/') || AUDIO.test(name));

const result = request => new Promise((resolve, reject) => { request(resolve, reject); });

async function filesIn(entry) {
  if (entry instanceof File) return [entry];
  if (entry.isFile) return [await result((resolve, reject) => entry.file(resolve, reject))];
  const reader = entry.createReader();
  const files = [];
  for (;;) { // a folder is read in batches, and an empty batch is the end
    const batch = await result((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return files;
    files.push(...(await Promise.all(batch.map(filesIn))).flat());
  }
}

/** Returns the audio files, in order of name, and the name of the folder if a single folder was dropped. */
async function readDrop(items) {
  // Before the first await, because the browser empties the list after the event.
  const entries = [...items].filter(item => item.kind === 'file')
    .map(item => item.webkitGetAsEntry?.() ?? item.getAsFile()).filter(Boolean);
  const files = (await Promise.all(entries.map(filesIn))).flat().filter(isAudio);
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { files, folder: entries.length === 1 && entries[0].isDirectory ? entries[0].name : '' };
}

/** Accepts drops anywhere on the page, and shows that with the class "dropping" on the body. */
export function onDrop(callback) {
  let hide;
  const show = on => {
    clearTimeout(hide);
    document.body.classList.toggle('dropping', on);
  };
  const hasFiles = e => e.dataTransfer?.types.includes('Files');
  addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // allow the drop
    e.dataTransfer.dropEffect = 'copy';
    show(true);
    // This event repeats while files are over the page. When it stops, they left or the drag was cancelled.
    hide = setTimeout(show, 800, false);
  });
  addEventListener('drop', e => {
    show(false);
    if (!hasFiles(e)) return;
    e.preventDefault(); // or the browser would open the file
    callback(readDrop(e.dataTransfer.items));
  });
}
