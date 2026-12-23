const COLOR_COUNT = 8;
const SAMPLE_SIZE = 40;
const ROUNDS = 9;

type Rgb = [number, number, number];

const lightness = ([red, green, blue]: Rgb) => red * 0.3 + green * 0.59 + blue * 0.11;

function distance(a: Rgb, b: Rgb): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

function toHex(color: Rgb): string {
  const channels = color.map((channel) => Math.round(channel).toString(16).padStart(2, "0"));
  return `#${channels.join("")}`.toUpperCase();
}

/** The colors RGBA pixels are mostly made of, dark to light: k-means, seeded by lightness. */
export function mainColors(pixels: ArrayLike<number>, count = COLOR_COUNT): string[] {
  const colors: Rgb[] = [];
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    colors.push([pixels[index], pixels[index + 1], pixels[index + 2]]);
  }
  if (colors.length === 0) return [];
  const sorted = [...colors].sort((a, b) => lightness(a) - lightness(b));
  let means = Array.from(
    { length: count },
    (_, index) => sorted[Math.floor(((index + 0.5) / count) * sorted.length)],
  );
  for (let round = 0; round < ROUNDS; round += 1) {
    const sums = means.map(() => [0, 0, 0, 0]);
    for (const color of colors) {
      let nearest = 0;
      for (let index = 1; index < means.length; index += 1) {
        if (distance(color, means[index]) < distance(color, means[nearest])) nearest = index;
      }
      const sum = sums[nearest];
      sum[0] += color[0];
      sum[1] += color[1];
      sum[2] += color[2];
      sum[3] += 1;
    }
    means = means.map((mean, index) => {
      const [red, green, blue, size] = sums[index];
      return size > 0 ? [red / size, green / size, blue / size] : mean;
    });
  }
  means.sort((a, b) => lightness(a) - lightness(b));
  return [...new Set(means.map(toHex))];
}

const known = new Map<string, Promise<string[]>>();

/** The main colors of the picture at `url`; empty when it cannot be read. */
export function pictureColors(url: string): Promise<string[]> {
  const found = known.get(url);
  if (found) return found;
  const colors = new Promise<string[]>((resolve) => {
    const image = new Image();
    image.onerror = () => resolve([]);
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = SAMPLE_SIZE;
      canvas.height = SAMPLE_SIZE;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) {
        resolve([]);
        return;
      }
      context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      resolve(mainColors(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data));
    };
    image.src = url;
  });
  known.set(url, colors);
  return colors;
}
