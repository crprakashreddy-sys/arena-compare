import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

/**
 * Camera photos are 12–48 MP. Shrinking them on screen in one go makes skin look gritty and
 * over-sharp. We resize once, properly (high-quality filtering), to the size zings are posted at,
 * so the editor preview and the posted zing look as clean as the phone's own camera.
 */
const TARGET = 1440;
export async function prepPhoto(uri: string, width?: number): Promise<string> {
  try {
    if (width && width <= TARGET * 1.1) return uri;
    const img = await ImageManipulator.manipulate(uri).resize({ width: TARGET }).renderAsync();
    const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
    return out.uri;
  } catch {
    return uri;
  }
}
