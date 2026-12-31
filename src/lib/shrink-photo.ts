// BROWSER ONLY. A phone's photo is 3 to 8 MB; on these pages it is a small
// picture of a shop. Drawing it again at most 1280 px wide or high makes it
// about 150 KB, quick to send and to open, and leaves out what the camera
// wrote into the file (place, time, phone).

const LONGEST = 1280;
const SMALL_ENOUGH = 700_000; // a Server Action takes 1 MB

/** A small JPG of the picture. Throws when the browser can't read it. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const picture = await createImageBitmap(file); // turned the right way up, as the camera noted
  const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const draw = canvas.getContext("2d");
  if (!draw) throw new Error("no canvas");
  draw.fillStyle = "#fff"; // under a see-through PNG
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  for (const quality of [0.75, 0.55, 0.35]) {
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
    if (small && small.size <= SMALL_ENOUGH) return small;
  }
  throw new Error("still too large");
}
